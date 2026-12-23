import { createServer } from 'node:http';
import { randomUUID, randomBytes } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { getAddress } from 'viem';
import { serializeWalletAuthorization } from './wallet-typed-data.mjs';
import { createSpendLensTools } from './tools.mjs';
import { Journal } from './ledger.mjs';
import { assert } from './policy.mjs';

const host='127.0.0.1',port=8787,origin='http://'+host+':'+port;
const csrf=randomBytes(32).toString('hex');
const journal=new Journal();
const opts={toolCallId:'operator-wallet',messages:[]};
const deferred=()=>{let resolve,reject;const promise=new Promise((r,j)=>{resolve=r;reject=j;}); return {promise,resolve,reject};};
let pending=null, tools=null;
function send(res,status,value,type='application/json; charset=utf-8'){
  res.writeHead(status,{'Content-Type':type,'Cache-Control':'no-store','Content-Security-Policy':"default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'",'X-Content-Type-Options':'nosniff'});
  res.end(type.startsWith('application/json')?JSON.stringify(value):value);
}
async function body(req){
  assert(req.headers.origin===origin || (req.headers.origin===undefined && req.headers['sec-fetch-site']==='same-origin'),'Invalid local origin; open the exact loopback URL and refresh');
  assert(req.headers['sec-fetch-site']!== 'cross-site','Cross-site request refused');
  assert(req.headers['x-operator-token']===csrf,'Expired or incorrect local page token; refresh the page and get the free quote again');
  assert(req.headers['content-type']?.startsWith('application/json'),'JSON request required');
  let data=''; for await(const c of req){data+=c;assert(Buffer.byteLength(data)<20000,'Request too large');} return JSON.parse(data);
}
const files={'/':'wallet.html','/wallet.js':'wallet.js','/wallet.css':'wallet.css'};
const server=createServer(async(req,res)=>{
  try {
    assert(req.headers.host===host+':'+port,'Invalid host');
    if(req.method==='GET'&&files[req.url]){
      let s=await readFile(new URL('./'+files[req.url],import.meta.url),'utf8');
      if(req.url==='/')s=s.replace('__CSRF__',csrf);
      return send(res,200,s,req.url==='/'?'text/html; charset=utf-8':req.url.endsWith('.js')?'text/javascript; charset=utf-8':'text/css; charset=utf-8');
    }
    if(req.method==='GET'&&req.url==='/quote') return send(res,200,{...await createSpendLensTools().quoteRoster.execute({},opts),operatorToken:csrf});
    if(req.method==='GET'&&req.url==='/status') return send(res,200,await journal.read());
    if(req.method==='POST'&&req.url==='/prepare'){
      const {address,quoteHash}=await body(req);
      assert(!pending,'An authorization is already in progress');
      const payer=getAddress(address);
      assert(/^[0-9a-f]{64}$/.test(quoteHash),'Explicit quote hash required');
      const ready=deferred(), response=deferred();
      const session={id:randomUUID(),response,submitted:false}; pending=session;
      const signer={address:payer,signTypedData:async typed=>{
        ready.resolve(serializeWalletAuthorization(typed));
        const timeout=setTimeout(()=>response.reject(new Error('Operator approval timed out')),240000);
        try{return await response.promise;}finally{clearTimeout(timeout);}
      }};
      tools=createSpendLensTools({signer,journal,approvedQuoteHash:quoteHash});
      session.result=tools.purchaseRoster.execute({},opts);
      // Catch rejection even when wallet is closed or prepare cannot return.
      session.result.catch(e=>{ready.reject(e);console.error('Purchase stopped:',e.message);});
      const typedData=await ready.promise;
      return send(res,200,{id:session.id,typedData});
    }
    if(req.method==='POST'&&req.url==='/submit'){
      const {id,signature}=await body(req);
      assert(pending?.id===id&&!pending.submitted,'Invalid or consumed authorization session');
      assert(typeof signature==='string'&&/^0x[0-9a-f]{130}$/i.test(signature),'Invalid EOA signature length');
      pending.submitted=true;pending.response.resolve(signature);
      return send(res,200,await pending.result);
    }
    if(req.method==='POST'&&req.url==='/cancel'){
      const {id}=await body(req);
      assert(pending?.id===id&&!pending.submitted,'Invalid or consumed authorization session');
      pending.submitted=true;pending.response.reject(new Error('Operator declined signature'));
      return send(res,200,{cancelled:true});
    }
    if(req.method==='POST'&&req.url==='/screen'){
      const input=await body(req);assert(tools,'No roster has been purchased in this run');
      return send(res,200,await tools.screenSeller.execute(input,opts));
    }
    send(res,404,{error:'Not found'});
  } catch(e){send(res,400,{error:e.message});}
});
server.listen(port,host,()=>console.log('Open '+origin+' in your local browser with MetaMask. No transaction is sent until you approve. Ctrl-C stops the local process.'));
