# Simulated wallet actions in the mobile app

Beneficiaries whose identity the office approved can open their own simulated wallet in the app. They can then send simulated transfers to another beneficiary's wallet. No real money moves.

Credits still come only from claims that staff verify. When staff verify a claim at a `SIMULATED_WALLET` distribution, the existing `BENEFIT_CREDIT` lands in the wallet. The app cannot add balance by itself.

Patch: `shared-backend/mobile-wallet-actions.patch`. It applies to `main` at `e4a721f`. It adds **no migration and no new environment variables**.

## Routes

All routes are under `/api/v1/mobile`, use the mobile session, and need a linked account.

| Route | Body | Result |
|---|---|---|
| `POST /beneficiaries/me/wallet` | `{}` | `201 { wallet, created: true }`, or `200` with the existing wallet |
| `GET /beneficiaries/me/wallet/recipients/:walletNumber` | — | `{ walletNumber, displayName }`. The name is masked, for example `B** W*****`. |
| `POST /beneficiaries/me/wallet/simulated-transfers` | `{ recipientWalletNumber, amount, requestId, note? }` | `201 { transaction, wallet }`. The same `requestId` returns the first result. |
| `GET /beneficiaries/me/wallet` (changed) | — | Adds `capabilities: ["create_wallet", "transfer"]`, `wallet.walletNumber`, and the person's transfers in `transactions` |

**Rules:**
- **Identity approval:** creating a wallet and sending a transfer need `identityStatus = APPROVED`. Otherwise the server returns `403 IDENTITY_APPROVAL_REQUIRED`.
- **Wallet number:** `GA-` followed by the first 8 hex digits of `walletId`. It is computed, not stored. A number that matches more than one wallet is treated as unknown.
- **Amounts:** ₱1–₱5,000 per transfer, with up to two decimals.
- **Transfer checks:** the source must have enough balance (`INSUFFICIENT_BALANCE`). A beneficiary cannot send to their own wallet (`SELF_TRANSFER`). The recipient wallet and the recipient beneficiary must both be `ACTIVE`.
- **Ledger:** each transfer writes `SIMULATED_TRANSFER_OUT` and `SIMULATED_TRANSFER_IN`, the same types staff transfers use. Both share `transferGroupId = requestId`, with `initiatedById = null`. `balanceBefore` and `balanceAfter` are recorded.
- **Audit:** the audit log gets `MOBILE_SIMULATED_WALLET_CREATED` and `MOBILE_SIMULATED_TRANSFER_COMPLETED` (actor `BENEFICIARY`, `realFundsMoved: false`).
- **Limits:** recipient lookup and transfers use `mobileAuthenticationRateLimiter`.

## The app

- The app shows **Create wallet**, **Transfer** and **My wallet QR** only when `capabilities` lists them, so APKs work before and after the deploy.
- "Wallet credit" explains that credit arrives after staff verify a claim.
- Balance, history, receipts, claim status and Talk to staff (support) already work on the current API.

## Deploy

```sh
git apply mobile-wallet-actions.patch
npm test   # 522 pass, 0 fail, 13 skipped on the patched tree
```

Deploy as usual. Nothing needs to be migrated or configured.

## Tested

- **Backend:** `npm test` on the patched tree gives 522 pass, 0 fail. The new file `test/mobileWalletActions.test.js` covers wallet numbers, name masking, request validation, and transfer amount signs.
- **Mobile:** `test/shared-wallet-actions.integration.cjs` runs the app's own API client against the patched backend on a local test database, with two approved beneficiaries. It checks:
  - wallet creation is refused before identity approval, then works once;
  - a claim credit after staff verify the QR (₱1,500);
  - recipient lookup, self-transfer and unknown-number refusals;
  - a ₱250.50 transfer, a safe replay, and an insufficient-balance refusal;
  - both balances and histories, the receipt fields, claim status, and escalation to staff.
