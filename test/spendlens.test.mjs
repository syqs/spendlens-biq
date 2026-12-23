import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp,readFile,rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { privateKeyToAccount,generatePrivateKey } from 'viem/accounts';
import { encodePaymentRequiredHeader,encodePaymentResponseHeader,decodePaymentSignatureHeader } from '@x402/core/http';
import { encodeEventTopics,encodeAbiParameters,parseAbi } from 'viem';
import { acceptQuote,readQuote,checkSettlement,SELLER,TOKEN,NETWORK,PRICE,ENDPOINT } from '../src/policy.mjs';
import { Journal } from '../src/ledger.mjs';
import { purchaseOnce,verifyChain } from '../src/purchase.mjs';
import { createSpendLensTools,screenRoster } from '../src/tools.mjs';
const fixture=JSON.parse(await readFile(new URL('../fixtures/quote.json',import.meta.url),'utf8'));
const roster=JSON.parse(await readFile(new URL('../fixtures/roster.json',import.meta.url),'utf8'));
const hash='0x'+'ab'.repeat(32);
const account=privateKeyToAccount(generatePrivateKey()); // ephemeral, no balance, test only
const quoteRes=q=>new Response('',{status:402,headers:{'payment-required':encodePaymentRequiredHeader(q)}});
const mutate=fn=>{const q=structuredClone(fixture);fn(q);return q;};
const opts={toolCallId:'test',messages:[]};
test('selects only pinned Base offer despite other networks',()=>{
  const q=acceptQuote(fixture);assert.equal(q.accepts.length,1);assert.equal(q.accepts[0].amount,PRICE);assert.equal(q.accepts[0].network,NETWORK);
});
for(const [name,fn] of [
 ['price hike',q=>q.accepts[0].amount='20001'],
 ['wrong token',q=>q.accepts[0].asset=SELLER],
 ['wrong seller',q=>q.accepts[0].payTo=TOKEN],
 ['wrong network',q=>q.accepts[0].network='eip155:1'],
 ['untrusted URL',q=>q.resource.url='https://evil.example/x402'],
 ['v1',q=>q.x402Version=1],
 ['unbounded authorization',q=>q.accepts[0].maxTimeoutSeconds=301],
 ['permit2',q=>q.accepts[0].extra.assetTransferMethod='permit2'],
 ['incorrect domain',q=>q.accepts[0].extra.name='Fake USD'],
 ['ambiguous quote',q=>q.accepts.push(q.accepts[0])]
])test('rejects '+name,()=>assert.throws(()=>acceptQuote(mutate(fn))));
test('rejects a missing settlement receipt',()=>assert.throws(()=>checkSettlement({},account.address)));
test('rejects wrong settlement amount',()=>assert.throws(()=>checkSettlement({success:true,network:NETWORK,payer:account.address,transaction:hash,amount:'99'},account.address)));
test('rejects wrong payer',()=>assert.throws(()=>checkSettlement({success:true,network:NETWORK,payer:SELLER,transaction:hash},account.address)));
function mockFetcher({fail=false,badReceipt=false,price=fixture}={}) {
  let paid=0;let auth;
  const fetcher=async(url,init)=>{
    assert.equal(url,ENDPOINT);assert.equal(init.redirect,'error');
    if(!init.headers?.['payment-signature']) return quoteRes(price);
    paid++;
    const payload=decodePaymentSignatureHeader(init.headers['payment-signature']);
    auth=payload.payload.authorization;
    assert.equal(auth.value,PRICE);
    assert.equal(auth.to.toLowerCase(),SELLER.toLowerCase());
    assert.equal(auth.from.toLowerCase(),account.address.toLowerCase());
    if(fail)throw new Error('Network dropped after paid request');
    const settlement={success:true,network:NETWORK,payer:account.address,transaction:hash};
    return new Response(JSON.stringify(roster),{status:200,headers:badReceipt?{}:{'payment-response':encodePaymentResponseHeader(settlement)}});
  };
  return {fetcher,paid:()=>paid,auth:()=>auth};
}
async function withJournal(fn){const dir=await mkdtemp(join(tmpdir(),'biq-test-'));try{await fn(new Journal(dir));}finally{await rm(dir,{recursive:true,force:true});}}
test('real AI SDK execute -> real x402 signing -> mocked paid transport -> receipt -> seller screening',()=>withJournal(async journal=>{
  const m=mockFetcher();
  const {quoteHash}=await readQuote(m.fetcher);
  const tools=createSpendLensTools({signer:account,journal,approvedQuoteHash:quoteHash,fetcher:m.fetcher,verify:async()=>({chainVerified:true,blockNumber:'100'}),clock:()=>Date.parse('2026-12-23T13:00:00Z')});
  const data=await tools.purchaseRoster.execute({},opts);
  assert.equal(data.receipt.state,'verified');assert.equal(m.paid(),1);
  const screen=await tools.screenSeller.execute({host:'api.example.com',minGrade:'B'},opts);
  assert.equal(screen.matches[0].verdict,'MEETS_CONFORMANCE_THRESHOLD');
  assert.equal(screen.receipt.transaction,hash);
  await assert.rejects(()=>tools.purchaseRoster.execute({},opts),/already reserved/); assert.equal(m.paid(),1);
}));
test('approval hash mismatch has zero signed requests and no reservation',()=>withJournal(async journal=>{
  const m=mockFetcher();await assert.rejects(()=>purchaseOnce({signer:account,approveHash:'not-approved',journal,fetcher:m.fetcher}),/differs/);assert.equal(m.paid(),0);assert.equal(await journal.read(),null);
}));
test('ambiguous network failure blocks duplicate even after process restart',()=>withJournal(async journal=>{
  const m=mockFetcher({fail:true});const {quoteHash}=await readQuote(m.fetcher);
  await assert.rejects(()=>purchaseOnce({signer:account,approveHash:quoteHash,journal,fetcher:m.fetcher}),/no automatic retry/);
  assert.equal((await journal.read()).state,'unresolved');
  await assert.rejects(()=>purchaseOnce({signer:account,approveHash:quoteHash,journal:new Journal(journal.dir),fetcher:m.fetcher}),/already reserved/);
  assert.equal(m.paid(),1);
}));
test('two simultaneous calls cannot sign twice',()=>withJournal(async journal=>{
  const m=mockFetcher();const {quoteHash}=await readQuote(m.fetcher);
  const call=()=>purchaseOnce({signer:account,approveHash:quoteHash,journal,fetcher:m.fetcher,verify:async()=>({chainVerified:true,blockNumber:'100'})});
  const result=await Promise.allSettled([call(),call()]);assert.equal(result.filter(r=>r.status==='fulfilled').length,1);assert.equal(m.paid(),1);
}));
test('missing settlement header locks after a single request',()=>withJournal(async journal=>{
  const m=mockFetcher({badReceipt:true});const {quoteHash}=await readQuote(m.fetcher);
  await assert.rejects(()=>purchaseOnce({signer:account,approveHash:quoteHash,journal,fetcher:m.fetcher}),/Missing settlement/);
  assert.equal((await journal.read()).state,'unresolved');assert.equal(m.paid(),1);
}));
test('chain verification independently matches USDC transfer and authorization nonce',async()=>{
  const nonce='0x'+'42'.repeat(32);
  const abi=parseAbi(['event Transfer(address indexed from,address indexed to,uint256 value)','event AuthorizationUsed(address indexed authorizer,bytes32 indexed nonce)']);
  const logs=[{address:TOKEN,topics:encodeEventTopics({abi,eventName:'Transfer',args:{from:account.address,to:SELLER}}),data:encodeAbiParameters([{type:'uint256'}],[BigInt(PRICE)])},{address:TOKEN,topics:encodeEventTopics({abi,eventName:'AuthorizationUsed',args:{authorizer:account.address,nonce}}),data:'0x'}];
  const rpc={getTransactionReceipt:async()=>({status:'success',transactionHash:hash,blockNumber:99n,logs})};
  assert.equal((await verifyChain({transaction:hash},{nonce,address:account.address,rpc})).chainVerified,true);
  await assert.rejects(()=>verifyChain({transaction:hash},{nonce:'0x'+'43'.repeat(32),address:account.address,rpc}),/nonce absent/);
});
test('seller evidence stale, missing, low grade and exact hostname',()=>{
  const now=Date.parse('2026-12-23T13:00:00Z');
  assert.equal(screenRoster(roster,{host:'api.example.com'}, {now}).matches[0].verdict,'MEETS_CONFORMANCE_THRESHOLD');
  assert.equal(screenRoster(roster,{host:'risky.example.com'}, {now}).matches[0].verdict,'REVIEW_REQUIRED');
  assert.equal(screenRoster(roster,{host:'api.example.com.evil'}, {now}).verdict,'NOT_IN_ROSTER');
  assert.equal(screenRoster(roster,{host:'api.example.com'}, {now:now+49*3600000}).verdict,'STALE_REVIEW_REQUIRED');
});

test('MetaMask EIP-712 serialization keeps domain and signing digest; old serialization loses domain',async()=>{
  const {serializeWalletAuthorization}=await import('../src/wallet-typed-data.mjs');
  const {serializeTypedData,hashTypedData,verifyTypedData}=await import('viem');
  const now=Math.floor(Date.now()/1000);
  const typed={domain:{name:'USD Coin',version:'2',chainId:8453,verifyingContract:TOKEN},primaryType:'TransferWithAuthorization',types:{TransferWithAuthorization:[{name:'from',type:'address'},{name:'to',type:'address'},{name:'value',type:'uint256'},{name:'validAfter',type:'uint256'},{name:'validBefore',type:'uint256'},{name:'nonce',type:'bytes32'}]},message:{from:account.address,to:SELLER,value:20000n,validAfter:0n,validBefore:BigInt(now+300),nonce:'0x'+'32'.repeat(32)}};
  const old=JSON.parse(serializeTypedData(typed));
  assert.notEqual(hashTypedData(old),hashTypedData(typed));
  assert.deepEqual(old.domain,{});
  const wire=JSON.parse(serializeWalletAuthorization(typed));
  assert.equal(hashTypedData(wire),hashTypedData(typed));
  assert.equal(Number(wire.domain.chainId),8453);
  assert.equal(wire.domain.verifyingContract.toLowerCase(),TOKEN.toLowerCase());
  assert.ok(wire.types.EIP712Domain);
  const signature=await account.signTypedData(wire);
  assert.equal(await verifyTypedData({...typed,address:account.address,signature}),true);
});

test('specific recovery requires expired and unused authorization on Base, not generic failure',async()=>{
  const {reconcileRejectedSignature}=await import('../src/recover.mjs');
  const record={state:'unresolved',error:'Signature does not match the approved authorization',payer:account.address,network:NETWORK,asset:TOKEN,recipient:SELLER,amountAtomic:PRICE,authorizationNonce:'0x'+'32'.repeat(32),signatureExpiresAt:'1000'};
  const rpc={getChainId:async()=>8453,getBlock:async(opts)=>opts.blockTag?({timestamp:1031n,number:515n}):({timestamp:1001n,number:500n}),readContract:async()=>false};
  assert.equal((await reconcileRejectedSignature(record,rpc)).nonceUsed,false);
  await assert.rejects(()=>reconcileRejectedSignature({...record,error:'Network dropped'},rpc),/no recovery/);
  await assert.rejects(()=>reconcileRejectedSignature(record,{...rpc,getBlock:async(opts)=>opts.blockTag?({timestamp:1029n,number:515n}):({timestamp:999n,number:500n})}),/Wait/);
  await assert.rejects(()=>reconcileRejectedSignature(record,{...rpc,readContract:async()=>true}),/used or canceled/);
  await assert.rejects(()=>reconcileRejectedSignature(record,{...rpc,getChainId:async()=>1}),/not Base/);
});
