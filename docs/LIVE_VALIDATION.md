# Live validation report — Dec 23, 2026

- **Observed:** request to Blockchain IQ seller-conformance roster required x402 v2 and exactly 0.02 native USDC on Base; operator approved one fresh quote and signed EIP-3009 using MetaMask.
- **Response:** live 2026-12-23 roster, 1,000 seller records. Client reported successful settlement, hashed the original response bytes and independently checked the Base transaction.
- **Independent check:** confirmed Base chain ID 8453, transaction status successful, block 74,224,401, exact native USDC Transfer from the authorized payer to the pinned merchant for 20,000 atomic units, and matching AuthorizationUsed event. Transaction hash is supplied separately to contest organizers. This is an independent check of payment, not proof of the roster's accuracy or finality.
- **Fault encountered:** initial wallet adapter serialized EIP-712 without domain schema; signature check rejected locally before dispatch. On-chain nonce remained unused after expiry. Kept original journal and recovered only this specific pre-dispatch failure. Fixed domain serialization and digest-equivalence test.
- **Tests:** 23 passes; dependency audit zero known vulnerabilities at check time. No paid data or credentials in release.
