import { tool } from 'ai';
import { z } from 'zod';
import { readQuote } from './policy.mjs';
import { purchaseOnce } from './purchase.mjs';

const criteria=z.object({host:z.string().min(1).max(253),minGrade:z.enum(['A','B','C','D','F']).default('B')});
const rank={A:4,B:3,C:2,D:1,F:0};

// No arbitrary URI fetching. The model sees a compact assessment of a purchased roster,
// not instructions embedded in remote descriptions or advertisements.
export function screenRoster(roster,criteriaInput,{now=Date.now(),simulation=false}={}) {
  const {host,minGrade}=criteria.parse(criteriaInput);
  const normalized=host.toLowerCase().trim();
  if(!/^[a-z0-9.-]+$/.test(normalized)) throw new Error('Provide a hostname, not a URL');
  const data=roster?.data ?? {};
  const probed=Date.parse(data.lastProbeAt);
  const stale=!Number.isFinite(probed) || probed>now+300000 || now-probed>48*3600000;
  const hits=(data.sellers??[]).filter(s=>Array.isArray(s.hostnames)&&s.hostnames.some(h=>typeof h==='string'&&h.toLowerCase()===normalized))
    .slice(0,10).map(s=>({grade:rank[s.grade]===undefined?'unknown':s.grade,score:typeof s.score==='number'?s.score:null,network:s.network??null,resources:s.resources??null,uptime7d:s.uptime7d??null,
      verdict:!stale && rank[s.grade]>=rank[minGrade]?'MEETS_CONFORMANCE_THRESHOLD':'REVIEW_REQUIRED'}));
  return {simulation,host:normalized,asOf:data.asOf??null,lastProbeAt:data.lastProbeAt??null,stale,matched:hits.length,verdict:stale?'STALE_REVIEW_REQUIRED':hits.length?'EVIDENCE_AVAILABLE':'NOT_IN_ROSTER',matches:hits,limit:'Protocol conformance and reported uptime are not proof of seller identity, security, data quality or future performance. Never authorize a payment solely from this result.'};
}

export function createSpendLensTools({signer,journal,fetcher,verify,approvedQuoteHash,initialRoster=null,simulation=false,clock=()=>Date.now()}={}) {
  let roster=initialRoster;
  let receipt=null;
  return {
    quoteRoster:tool({description:'Read the Blockchain IQ fixed roster price without signing or spending.',inputSchema:z.object({}),execute:()=>readQuote(fetcher)}),
    purchaseRoster:tool({description:'Buy one fixed Blockchain IQ roster on Base for exactly 0.02 USDC, only with an operator-approved quote. Never retry a pending transaction.',inputSchema:z.object({}),needsApproval:true,execute:async()=>{
      if(!approvedQuoteHash || !signer) throw new Error('Operator approval and signer are required');
      const result=await purchaseOnce({signer,approveHash:approvedQuoteHash,journal,fetcher,verify});
      roster=result.roster; receipt=result.record;
      return {receipt,asOf:roster.data.asOf,sellerCount:roster.data.sellers.length};
    }}),
    screenSeller:tool({description:'Screen an exact seller hostname against the supplied roster; conformance evidence only, not a safety verdict.',inputSchema:criteria,execute:async input=>{
      if(!roster) throw new Error('No roster loaded; obtain approval and purchase first');
      return {...screenRoster(roster,input,{now:clock(),simulation}),receipt:receipt?{transaction:receipt.settlement.transaction,state:receipt.state}:null};
    }})
  };
}
