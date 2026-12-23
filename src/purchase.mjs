import { x402Client } from '@x402/core/client';
import { encodePaymentSignatureHeader, decodePaymentResponseHeader } from '@x402/core/http';
import { ExactEvmScheme } from '@x402/evm/exact/client';
import { createPublicClient, http, parseAbi, parseEventLogs, verifyTypedData } from 'viem';
import { base } from 'viem/chains';
import { ENDPOINT, NETWORK, TOKEN, SELLER, PRICE, readQuote, json, sha256, assert, sameAddress, checkSigningRequest, checkSettlement } from './policy.mjs';
import { Journal } from './ledger.mjs';

export async function verifyChain(reported,{nonce,address,rpc=createPublicClient({chain:base,transport:http(undefined,{timeout:10000,retryCount:0})})}) {
  const rc=await rpc.getTransactionReceipt({hash:reported.transaction});
  assert(rc.status==='success' && rc.transactionHash.toLowerCase()===reported.transaction.toLowerCase(),'Unsuccessful or mismatched on-chain receipt');
  const relevant=rc.logs.filter(l=>sameAddress(l.address,TOKEN));
  const events=parseEventLogs({abi:parseAbi(['event Transfer(address indexed from,address indexed to,uint256 value)','event AuthorizationUsed(address indexed authorizer,bytes32 indexed nonce)']),logs:relevant,strict:true});
  assert(events.some(e=>e.eventName==='Transfer' && sameAddress(e.args.from,address) && sameAddress(e.args.to,SELLER) && e.args.value===BigInt(PRICE)),'Expected exact USDC transfer absent');
  assert(events.some(e=>e.eventName==='AuthorizationUsed' && sameAddress(e.args.authorizer,address) && e.args.nonce.toLowerCase()===nonce.toLowerCase()),'Authorization nonce absent');
  return {chainVerified:true,blockNumber:rc.blockNumber.toString()};
}

export async function purchaseOnce({signer,approveHash,journal=new Journal(),fetcher=fetch,verify=verifyChain}) {
  assert(signer?.address && typeof signer?.signTypedData==='function','Wallet signer required');
  const {quote,quoteHash,observedAt}=await readQuote(fetcher);
  assert(approveHash===quoteHash,'Fresh quote differs from explicit approval; no payment');
  const previous=await journal.read();
  assert(!previous,'Purchase already reserved. No retry; reconcile it first.');
  const record={state:'reserved',quoteHash,observedAt,payer:signer.address,network:NETWORK,asset:TOKEN,recipient:SELLER,amountAtomic:PRICE};
  await journal.reserve(record); // durable one-shot fence before signer is invoked
  let calls=0,nonce;
  const guardedSigner={address:signer.address,signTypedData:async p=>{
    assert(++calls===1,'Second signature refused');
    checkSigningRequest(p,signer.address);
    nonce=p.message.nonce;
    record.authorizationNonce=nonce; record.signatureExpiresAt=String(p.message.validBefore);
    record.state='signing';
    await journal.update(record);
    const signature=await signer.signTypedData(p);
    assert(await verifyTypedData({...p,address:signer.address,signature}),'Signature does not match the approved authorization');
    return signature;
  }};
  try {
    const client=x402Client.fromConfig({schemes:[{network:NETWORK,client:new ExactEvmScheme(guardedSigner)}],spendControls:{maxAmountPerPayment:0.02}});
    const payload=await client.createPaymentPayload(quote);
    assert(calls===1 && payload.payload?.authorization?.nonce===nonce,'Unexpected x402 payload');
    record.state='sent'; await journal.update(record);
    // Exactly one paid request, no transport-level retry, no redirects.
    const res=await fetcher(ENDPOINT,{method:'GET',redirect:'error',cache:'no-store',headers:{'payment-signature':encodePaymentSignatureHeader(payload)},signal:AbortSignal.timeout(20000)});
    assert(res.ok,'Paid response failed; outcome unresolved; do not retry');
    const header=res.headers.get('payment-response');
    assert(header && header.length<65536,'Missing settlement receipt; outcome unresolved');
    record.settlement=checkSettlement(decodePaymentResponseHeader(header),signer.address);
    record.state='reported'; await journal.update(record);
    const body=await res.text();
    assert(Buffer.byteLength(body)<=10_000_000,'Response exceeds local size limit');
    record.dataHash=sha256(body);
    const data=JSON.parse(body);
    assert(data?.source==='Blockchain IQ' && Array.isArray(data?.data?.sellers),'Invalid seller roster response');
    // Hash binds the exact bytes locally; paid content is not written into a public repo.
    record.state='reported'; await journal.update(record);
    try {
      record.verification=await verify(record.settlement,{nonce,address:signer.address});
      record.state='verified'; await journal.update(record);
    } catch(e) {
      record.verification={chainVerified:false,reason:String(e?.shortMessage??e?.message??e).slice(0,300)};
      await journal.update(record);
    }
    return {record,roster:data};
  } catch(e) {
    record.state=record.settlement?'reported':'unresolved';
    record.error=String(e?.shortMessage??e?.message??e).slice(0,300);
    await journal.update(record);
    throw new Error(record.error+'; journal preserved; no automatic retry');
  }
}
