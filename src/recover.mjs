import { createPublicClient,http,parseAbi } from 'viem';
import { base } from 'viem/chains';
import { readFile, rename } from 'node:fs/promises';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { assert, sameAddress, TOKEN, SELLER, NETWORK, PRICE } from './policy.mjs';

export function checkRecoverable(record) {
  assert(record?.state==='unresolved' && record.error==='Signature does not match the approved authorization' && !record.settlement,
    'Not the specific synchronous signature-verification failure; no recovery permitted');
  assert(record.network===NETWORK && sameAddress(record.asset,TOKEN) && sameAddress(record.recipient,SELLER) && record.amountAtomic===PRICE,'Journal terms do not match this incident');
  assert(/^0x[0-9a-f]{40}$/i.test(record.payer) && /^0x[0-9a-f]{64}$/i.test(record.authorizationNonce) && /^\d+$/.test(record.signatureExpiresAt),'Malformed authorization record');
}
export async function reconcileRejectedSignature(record,rpc) {
  checkRecoverable(record);
  assert(await rpc.getChainId()===8453,'RPC is not Base mainnet');
  // Read a block slightly behind the tip: public RPC load balancers may
  // return a new head which another node has not yet indexed for eth_call.
  const head=await rpc.getBlock({blockTag:'latest'});
  assert(head.number>15n,'RPC returned an invalid head');
  const block=await rpc.getBlock({blockNumber:head.number-15n});
  const expires=BigInt(record.signatureExpiresAt);
  assert(block.timestamp>expires,'Wait for original authorization expiry on Base. Seconds remaining: '+String(expires-block.timestamp+1n));
  const used=await rpc.readContract({address:TOKEN,abi:parseAbi(['function authorizationState(address authorizer,bytes32 nonce) view returns (bool)']),functionName:'authorizationState',args:[record.payer,record.authorizationNonce],blockNumber:block.number});
  assert(used===false,'The nonce is used or canceled; preserve journal and investigate');
  return {blockNumber:block.number.toString(),blockTimestamp:block.timestamp.toString(),nonceUsed:used};
}
export async function archiveRejectedSignature({dir='state',rpc=createPublicClient({chain:base,transport:http('https://mainnet.base.org',{timeout:15000,retryCount:0})})}={}) {
  const file=join(dir,'purchase.json');
  const raw=await readFile(file,'utf8');
  const result=await reconcileRejectedSignature(JSON.parse(raw),rpc);
  // Stop all wallet servers before calling recovery. Ensure the record did not
  // change while checking the chain; archive intact, never delete it.
  assert(await readFile(file,'utf8')===raw,'Journal changed while reconciling; stop');
  const archive=join(dir,'pre-dispatch-signature-rejection-'+randomUUID()+'.json');
  await rename(file,archive);
  return {...result,archive};
}
if(process.argv[1]?.endsWith('/recover.mjs')){
  try {console.log(JSON.stringify(await archiveRejectedSignature(),null,2));console.log('Archived the expired, unused and specifically rejected authorization. You may now start the corrected wallet server for one new quote.');}
  catch(e){console.error(e.message);process.exitCode=1;}
}
