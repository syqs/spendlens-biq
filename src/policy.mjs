import { createHash } from 'node:crypto';
import { decodePaymentRequiredHeader } from '@x402/core/http';

export const ENDPOINT = 'https://www.blockchainiq.co/api/x402/v1/x402-market';
export const NETWORK = 'eip155:8453';
export const TOKEN = '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913';
export const SELLER = '0x617dA9383fbA67e86137BC4924b8b7E400fB7C9e';
export const PRICE = '20000'; // 0.02 USDC at six decimals
export const sha256 = s => createHash('sha256').update(s).digest('hex');
export const sameAddress = (a,b) => typeof a === 'string' && a.toLowerCase() === b.toLowerCase();
export const json = value => JSON.stringify(value, (_,v) => typeof v==='bigint' ? v.toString() : v);
export const assert = (condition, reason) => { if (!condition) throw new Error(reason); };

export function acceptQuote(q) {
  assert(q?.x402Version === 2, 'Only x402 v2 is supported');
  assert(q.resource?.url === ENDPOINT && q.resource?.mimeType === 'application/json', 'Unexpected resource URL or media type');
  assert(Array.isArray(q.accepts), 'Missing payment options');
  const found = q.accepts.filter(a => a?.network === NETWORK && a?.scheme === 'exact');
  assert(found.length === 1, 'Require one unambiguous Base exact offer');
  const r = found[0];
  assert(sameAddress(r.asset,TOKEN), 'Refusing non-USDC asset');
  assert(sameAddress(r.payTo,SELLER), 'Refusing unpinned recipient');
  assert(r.amount === PRICE, 'Refusing price change: expected exactly 0.02 USDC');
  assert(Number.isInteger(r.maxTimeoutSeconds) && r.maxTimeoutSeconds > 0 && r.maxTimeoutSeconds <= 300, 'Authorization expiry outside policy');
  assert(r.extra?.name === 'USD Coin' && r.extra?.version === '2', 'Wrong USDC signing domain');
  assert(!r.extra.assetTransferMethod || r.extra.assetTransferMethod === 'eip3009', 'Only EIP-3009 exact transfer is allowed');
  // Rebuild rather than forward server-provided extensions or arbitrary extra options.
  const accepted={scheme:'exact',network:NETWORK,amount:PRICE,asset:TOKEN,payTo:SELLER,maxTimeoutSeconds:r.maxTimeoutSeconds,extra:{name:'USD Coin',version:'2'}};
  const resource={url:ENDPOINT,mimeType:'application/json'};
  return {x402Version:2,resource,accepts:[accepted]};
}
export async function readQuote(fetcher=fetch) {
  const res=await fetcher(ENDPOINT,{method:'GET',redirect:'error',cache:'no-store',signal:AbortSignal.timeout(15000)});
  assert(res.status===402,'Expected an unpaid HTTP 402 quote; no payment sent');
  const header=res.headers.get('payment-required');
  assert(header && header.length <= 262144,'Missing or excessive payment-required header');
  const q=acceptQuote(decodePaymentRequiredHeader(header));
  await res.body?.cancel();
  return {quote:q,quoteHash:sha256(json(q)),observedAt:new Date().toISOString()};
}
export function checkSigningRequest(p,address,now=Math.floor(Date.now()/1000)) {
  const d=p.domain; const m=p.message;
  assert(p.primaryType==='TransferWithAuthorization' && d?.name==='USD Coin' && d?.version==='2' && Number(d.chainId)===8453 && sameAddress(d.verifyingContract,TOKEN),'Unexpected typed signing domain or action');
  assert(Object.keys(p.types ?? {}).length === 1 && Array.isArray(p.types.TransferWithAuthorization),'Unexpected typed data schema');
  const expected=[['from','address'],['to','address'],['value','uint256'],['validAfter','uint256'],['validBefore','uint256'],['nonce','bytes32']];
  assert(json(p.types.TransferWithAuthorization.map(x=>[x.name,x.type]))===json(expected),'Unexpected authorization fields');
  assert(sameAddress(m?.from,address) && sameAddress(m?.to,SELLER) && String(m?.value)===PRICE,'Wrong payer, recipient or value');
  assert(String(m.validAfter)==='0' && Number(m.validBefore)>now && Number(m.validBefore)<=now+300,'Invalid validity interval');
  assert(/^0x[0-9a-f]{64}$/i.test(m.nonce),'Invalid authorization nonce');
}
export function checkSettlement(r,address) {
  assert(r?.success===true && r.network===NETWORK && sameAddress(r.payer,address),'Invalid or mismatched settlement response');
  assert(typeof r.transaction==='string' && /^0x[0-9a-f]{64}$/i.test(r.transaction),'Missing valid settlement transaction hash');
  if (r.amount !== undefined) assert(String(r.amount)===PRICE,'Reported settlement amount mismatch');
  return {transaction:r.transaction,network:r.network,payer:r.payer,expectedAmountAtomic:PRICE,serverReported:true};
}
