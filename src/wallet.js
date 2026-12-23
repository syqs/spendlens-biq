const $=id=>document.getElementById(id);
let token=document.querySelector('meta[name="operator-token"]').content;
const render=(id,value)=>{$(id).textContent=typeof value==='string'?value:JSON.stringify(value,null,2);};
let quote=null;
async function api(path,data){
  const response=await fetch(path,data===undefined?{}:{method:'POST',headers:{'Content-Type':'application/json','x-operator-token':token},body:JSON.stringify(data)});
  const result=await response.json();if(!response.ok)throw Error(result.error??'Request failed');return result;
}
$('quote').onclick=async()=>{
  try {const {operatorToken,...currentQuote}=await api('/quote');if(operatorToken)token=operatorToken;quote=currentQuote;render('terms',quote);const prior=await api('/status');if(prior){render('receipt',prior);$('pay').disabled=true;}else $('pay').disabled=false;}
  catch(e){render('terms',e.message);$('pay').disabled=true;}
};
$('pay').onclick=async()=>{
  $('pay').disabled=true;
  let id;
  try {
    if(!window.ethereum)throw Error('MetaMask is not available in this browser. Open this local page in the browser with your wallet.');
    const accounts=await window.ethereum.request({method:'eth_requestAccounts'});
    const address=accounts[0];
    const chain=await window.ethereum.request({method:'eth_chainId'});
    if(chain!=='0x2105')throw Error('Switch MetaMask to Base Mainnet (chain 8453) manually, then inspect the quote again.');
    const preparation=await api('/prepare',{address,quoteHash:quote.quoteHash});id=preparation.id;
    // Wallet displays exact typed data for the operator to inspect. Never ask for a key.
    const signature=await window.ethereum.request({method:'eth_signTypedData_v4',params:[address,preparation.typedData]});
    const result=await api('/submit',{id,signature});
    render('receipt',result);$('screen').disabled=false;
  } catch(e) {
    if(id)try{await api('/cancel',{id});}catch{}
    render('receipt',{error:e.message,notice:'Review the journal; do not retry an ambiguous payment.'});
  }
};
$('screen').onclick=async()=>{try{render('analysis',await api('/screen',{host:$('host').value,minGrade:'B'}));}catch(e){render('analysis',e.message);}};
