# SpendLens — Blockchain IQ × Vercel AI SDK

An operator-approved x402 data purchase and seller-conformance screening tool. It is designed for agents that need to inspect evidence before deciding whether to buy data elsewhere, without turning a protocol grade into a security guarantee.

![Flow](docs/flow.svg)

**Implemented:** Vercel AI SDK tool definitions with Zod inputs, official x402 v2 client and Base exact EIP-3009 signer, an operator-approved 0.02 USDC roster request, a durable one-shot purchase journal, independent chain receipt checks, and a local MetaMask approval page. No paid model/API key is needed.

**Live validation (Dec 23, 2026):** A wallet operator completed exactly one successful 0.02 USDC x402 purchase on Base mainnet. The API returned the dated 1,000-seller roster and a settlement transaction hash; an independent Base RPC check confirmed the exact native USDC transfer and authorization nonce use in block 74,224,401. No purchased dataset, wallet signature, operator wallet address or private journal is published here. The contest submission supplies the transaction hash separately. All 23 automated tests pass and npm audit reported zero known vulnerabilities after the Zod 4.6.7 update.

## Quick start

Node.js 22.18+ (tested on 24.24.0) and npm.

```sh
npm ci --ignore-scripts
npm test
npm run demo
npm run quote
```

- demo: Synthetic roster, explicitly marked simulation; no network or payment.
- quote: Unpaid GET to Blockchain IQ, validates and prints quote hash, price, recipient, network and token. No signing.
- test: Actual AI SDK tool callbacks and x402 EIP-712 signing against a mock transport, plus receipt log decoding.

## Make the required real paid call (MetaMask, no private key export)

1. Use a dedicated, low-balance account in your own MetaMask extension on Base Mainnet (chain 8453). It needs at least 0.02 native Base USDC; Blockchain IQ describes Base settlement as gas-sponsored, so the payer does not need ETH for this authorization. Never share a seed, private key or account credential. If you lack Base USDC, stop; there is no swap or top-up in this app.
2. Run **npm run wallet** in the unpacked project directory on your computer.
3. Open **http://127.0.0.1:8787** in the browser with MetaMask installed. Click **Get current quote (free)**. The quote must ask for exactly 0.02 USDC, Base mainnet, the pinned merchant recipient and USDC token below.
4. Click **Connect wallet & approve 0.02 USDC** only if you agree. MetaMask requests an EIP-712 signature for TransferWithAuthorization. Inspect sender, recipient, value (**20000** atomic units), token, Base chain and short expiration. Reject any other request. This is a payment authorization, not a harmless login signature.
5. A successful response displays the settlement transaction hash and independent Base RPC verification if available. Copy the real transaction hash for contest submission. The app can then screen an exact hostname against the purchased roster locally. Do not publish raw paid data, your journal, signatures or credentials.
6. If the response is ambiguous or fails, stop and inspect state/purchase.json and the wallet explorer. The journal deliberately blocks a retry across process restarts, including if payment was never settled. Do not blindly delete it or repeat a signature.

| Field | Pinned value |
|---|---|
| Resource | https://www.blockchainiq.co/api/x402/v1/x402-market |
| Network | Base mainnet, eip155:8453 |
| Token | Native USDC: 0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913 |
| Merchant | 0x617dA9383fbA67e86137BC4924b8b7E400fB7C9e |
| Amount | 0.02 USDC (20000 atomic), at most one authorization |
| Authorization | EIP-3009, at most 300 seconds, no token allowance |

The program refuses a changed price (even lower), different recipient, asset, network, unknown version, Permit2, redirect, second signature or approval hash mismatch. If the provider legitimately changes terms, review the new terms and update policy deliberately. It does not automatically discover or trust new payees.

## Automated judge / builder-owned Linux wallet

A judge may use their own disposable payment account instead of browser MetaMask. Set BIQ_TEST_WALLET_KEY locally through a secret manager or private terminal session; never put it in a repository, argument, prompt, shell history or screenshot. Do not export a primary account's key.

```sh
npm run quote
# After reviewing the exact terms, copy the printed quoteHash.
npm run live -- --approve=<quoteHash> api.example.com
```

This invokes the same official AI SDK purchase tool as browser MetaMask. It requires an explicit current quote hash. state/purchase.json is an exclusive one-purchase journal; use a clean folder for the judging run. No automatic retries occur after reservation.

## Integration for Vercel AI SDK applications

```js
import { generateText } from 'ai';
import { createSpendLensTools } from './src/tools.mjs';

// Use a configured model in your application; operatorSigner is an injected
// signer, never a secret sent to the model. The operator must review the
// exact quote hash through a trusted external interface.
const tools = createSpendLensTools({
  signer: operatorSigner,
  journal: operatorJournal,
  approvedQuoteHash,
});
const result = await generateText({
  model: configuredModel,
  tools,
  prompt: 'Inspect the current roster quote, then ask for approval if needed.',
});
```

Three actual AI SDK tools:
- **quoteRoster:** obtain the unpaid, strictly pinned quote.
- **purchaseRoster:** call x402 once with a pre-approved quote hash; declares needsApproval: true for applications implementing AI SDK tool approvals. That flag is not a replacement for the local approval hash, journal and signer guard.
- **screenSeller:** screen an exact hostname and minimum grade using the already purchased roster without another paid call or arbitrary URI. Returns the probe date, staleness, evidence and explicit limitations; stale or missing records cannot pass.

Runnable command-line and browser examples call the exact tool execute methods directly; no paid LLM call needed. A production app can wire them into normal AI SDK tool calling with its own trusted human confirmation workflow.

## Threat model and limitations

The operator controls the wallet; models and server-supplied content are untrusted. They cannot choose arbitrary URLs, change price, approve token allowances, switch networks or activate payment without an approved quote and signer. Atomic exclusive file creation reserves one purchase before signing. Network failure, process crash or rejected signature leaves the purchase reserved rather than assuming non-execution. Chain verification matches the authorization nonce, payer, merchant and exact expected transfer amount to the native USDC logs in the Base transaction. The HTTP response hash binds bytes locally; it is not a merchant signature over the dataset. Grades are not security certification, and Chain confirmation is not finality. The journal distinguishes a server-reported settlement from independently verified settlement. This demo only supports one EOA signature and the specific token/merchant. The independent live run verifies one successful payment; it is not a production wallet, financial advice or audit certification.

No paid payloads or wallet credentials included. Sample roster is synthetic. The unpaid quote fixture contains public terms only.

## Sources

- [Blockchain IQ API and catalog](https://www.blockchainiq.co/agents)
- [Blockchain IQ spending safeguards](https://www.blockchainiq.co/agents/spending-safeguards)
- [Blockchain IQ protocol walkthrough and published merchant address](https://www.blockchainiq.co/blog/pay-per-call-crypto-data-x402)
- [Blockchain IQ conformance index](https://www.blockchainiq.co/x402/index)
- [Vercel AI SDK tools](https://ai-sdk.dev/docs/ai-sdk-core/tools-and-tool-calling)
- [x402 client and EVM exact scheme](https://github.com/coinbase/x402)
- [Holiday build contest](https://promo.blockchainiq.co/happy-holidays/)

MIT licensed. Independent contest entry, not endorsed by Blockchain IQ or Vercel.

### Known pre-dispatch rejection recovery (wallet serializer)

In the original wallet adapter, x402 supplied a valid domain but viem's serialization omitted it because the EIP712Domain field schema was not provided. The guarded signer rejected the corresponding signature before any paid request was dispatched. The revised adapter explicitly adds the domain schema and verifies digest equality before requesting MetaMask's signature.

For **only** that exact error, stop the old wallet process and run node src/recover.mjs from its existing project folder. This helper does not send a transaction: it checks the exact pre-dispatch error and pinned terms, confirms the injured authorization has expired according to Base's block timestamp and that native USDC's authorizationState is false, then archives the original journal intact. It refuses generic ambiguous errors, reported/verified settlements, wrong networks, unexpired authorizations, consumed nonces and changed journals. A nonce read alone is not proof of past non-execution; this recovery is restricted to the known error preceding paid dispatch. No recovery is allowed for a generic network failure. Only after successful reconciliation can the corrected wallet accept a new operator approval.
