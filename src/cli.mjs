import { readFile } from 'node:fs/promises';
import { privateKeyToAccount } from 'viem/accounts';
import { createSpendLensTools } from './tools.mjs';
import { readQuote } from './policy.mjs';
import { Journal } from './ledger.mjs';

const mode=process.argv[2];
const options={toolCallId:'operator-cli',messages:[]};
try {
  if(mode==='demo') {
    const roster=JSON.parse(await readFile(new URL('../fixtures/roster.json',import.meta.url),'utf8'));
    const tools=createSpendLensTools({initialRoster:roster,simulation:true,clock:()=>Date.parse('2026-12-23T13:00:00Z')});
    console.log(JSON.stringify(await tools.screenSeller.execute({host:'api.example.com',minGrade:'B'},options),null,2));
  } else if(mode==='quote') {
    const tools=createSpendLensTools();
    console.log(JSON.stringify(await tools.quoteRoster.execute({},options),null,2));
  } else if(mode==='live') {
    const approval=process.argv[3];
    if(!approval || !/^--approve=[a-f0-9]{64}$/.test(approval)) throw Error('Run npm run quote, review terms, then pass --approve=<quoteHash>. No payment was made.');
    if(!process.env.BIQ_TEST_WALLET_KEY) throw Error('Set your own dedicated test wallet key in the environment, never paste it into a chat or repository. Or use npm run wallet for MetaMask.');
    const signer=privateKeyToAccount(process.env.BIQ_TEST_WALLET_KEY);
    const tools=createSpendLensTools({signer,journal:new Journal(),approvedQuoteHash:approval.slice(10)});
    console.log(JSON.stringify(await tools.purchaseRoster.execute({},options),null,2));
    if(process.argv[4]) console.log(JSON.stringify(await tools.screenSeller.execute({host:process.argv[4],minGrade:'B'},options),null,2));
  } else throw Error('Usage: npm run demo | quote | wallet | live -- --approve=<quoteHash> [hostname]');
} catch(e) { console.error(e.message); process.exitCode=1; }
