# GarantiyAid beneficiary app: feature audit and fixes (1 December 2026, second pass)

**Scope.** This pass covers:
- the beneficiary mobile app in `mobile/`;
- the staff team's backend that it uses in production (`https://api-production-7b41.up.railway.app/api/v1/mobile`);
- the face service behind that backend.

Admin, facilitator and DSWD screens are not part of the app.

**How backend changes are delivered.** Backend changes are delivered as patches for the team in `integrations/shared-backend/`; nothing was pushed to the team's repositories. A feature marked "after deploy" works in code and in tests, and reaches users when the team applies and deploys the patch.

## 1. Audit before the fixes

| Module | Feature | Status | Mobile file(s) | Backend endpoint(s) | Notes |
|---|---|---|---|---|---|
| 1 Account | Register account | Complete | `src/screens/entry.tsx`, `src/screens/requests.tsx` | `POST /auth/register`, `POST /intakes` | Registration request with ID and selfie |
| 1 Account | Login / logout | Complete | `src/screens/login.tsx`, `src/state.tsx`, `src/session-storage.ts` | `POST /auth/password/login`, `/auth/otp/*`, `POST /auth/logout` | Server session token in SecureStore. A 401 signs out. |
| 1 Account | OTP verification | Complete | `src/screens/entry.tsx` | `POST /auth/otp/request`, `POST /auth/otp/verify` | The team backend has no email; verification is by SMS code |
| 1 Account | Manage profile | Complete | `src/screens/account.tsx` | `GET`/`PATCH /beneficiaries/me` | After the link, staff correct the official record |
| 1 Account | Change password | Complete | `src/screens/account.tsx` | `PUT /beneficiaries/me/password` | |
| 1 Account | Forgot / reset password | Complete | `src/screens/details.tsx` (reset-password) | `POST /auth/password/reset/request`, `POST /auth/password/reset` | |
| 2 Biometrics | Register / capture face, liveness, verify identity | Complete | `src/screens/identity.tsx`, `face.tsx`, `src/automatic-face.ts` | `POST /beneficiaries/me/biometric-consents`, `/documents`, `/identity` | The selfie is matched to the photo ID by the face service (InsightFace), whose liveness check must pass; then staff approve |
| 3 Programs | View programs | Complete | `src/screens/main.tsx`, `program-apply.tsx` | `GET /beneficiaries/me/overview`, `/document-requirements`, `POST /enrollments` | |
| 4 Scheduler | View assigned schedule | Complete | `src/screens/main.tsx`, `details.tsx` | `GET /beneficiaries/me/overview` | Date, time slot, venue, queue number |
| 5 QR | Generate QR token | Complete | `src/screens/details.tsx` (ClaimPass) | `POST /beneficiaries/me/claim-pass` | Server-issued `gya1_` token; only its hash is stored. It expires, is tied to the beneficiary and schedule, and works once. |
| 5 QR | Scan QR code | **Missing** | `src/screens/scanner.tsx` | — | Office-system APKs were built without the barcode scanner |
| 6 Wallet | Create wallet, simulated transfer | **Partial** | `src/screens/wallet-actions.tsx` | Need `mobile-wallet-actions.patch` | Code ready, backend patch not deployed |
| 6 Wallet | Credit after verification | Complete | `src/screens/main.tsx` | `GET /beneficiaries/me/wallet` | The credit is posted when staff verify the claim. A claim pass needs an approved face match. |
| 6 Wallet | Balance, history, receipt | Complete | `src/screens/main.tsx` (Wallet, ReceiptBody) | `GET /beneficiaries/me/wallet` | |
| 7 Dashboard | Claim status in real time | **Partial** | `src/screens/details.tsx`, `main.tsx` | `GET /beneficiaries/me/wallet` | Updated on focus and every 15 s; no beneficiary Socket.IO channel |
| 8 Notifications | Notification history (push + SMS) | **Partial** | `src/screens/details.tsx` | `GET /beneficiaries/me/notifications` | The backend never wrote in-app notices; no push |
| 8 Chatbot | Ask chatbot, automated answer | **Partial** | `src/screens/help.tsx` | — | Answers came from fixed text on the phone; nothing was saved |
| 8 Chatbot | View chat history | **Missing** | `src/screens/chat-history.tsx` | — | "Not available on this server" |
| 8 Chatbot | Escalate to staff | Complete | `src/screens/support.tsx` | `/beneficiaries/me/support` | Support requests reach the staff queue |

## 2. Audit after the fixes

| Module | Feature | Status | Mobile file(s) | Backend endpoint(s) | Notes |
|---|---|---|---|---|---|
| 1 Account | Register, login/logout, OTP, profile, change and reset password | Complete | as above | as above | Unchanged. Pull down to refresh added to every signed-in screen. |
| 2 Biometrics | Register / capture face, liveness, verify identity | Complete | as above | as above | Unchanged |
| 3 Programs | View programs | Complete | as above | as above | |
| 4 Scheduler | View assigned schedule | Complete | as above | as above | Schedule notices and live updates once the patch is deployed |
| 5 QR | Generate QR token | Complete | as above | as above | Reuse is refused by the server (`QR_TOKEN_ALREADY_USED`, `DUPLICATE_CLAIM`) |
| 5 QR | Scan QR code | Complete (new APK) | `src/screens/scanner.tsx`, `src/build.ts`, `app.config.js`, `eas.json` | Wallet transfer routes | Scans another person's wallet QR to send a transfer. Needs an APK built with runtime `shared-apk-3`; older APKs hide it. |
| 6 Wallet | Create wallet, simulated transfer | Complete (after deploy) | `src/screens/wallet-actions.tsx`, `main.tsx` | `POST /beneficiaries/me/wallet`, `GET .../wallet/recipients/:n`, `POST .../wallet/simulated-transfers` | Shown when the server lists them in `capabilities` |
| 6 Wallet | Credit after verification | Complete | as above | as above | Credit notice and live update after deploy |
| 6 Wallet | Balance, history, receipt | Complete | as above | as above | |
| 7 Dashboard | Claim status in real time | Complete (after deploy) | `src/realtime.tsx`, `app/_layout.tsx`, `src/screens/details.tsx` | Socket.IO namespace `/mobile`, event `beneficiary.updated` | Live while the app is open; the 15 s timer is used only when live updates are unavailable |
| 8 Notifications | Notification history, push | Complete (after deploy) | `src/screens/details.tsx`, `phone-alerts.tsx`, `src/push.ts`, `src/push-bridge.tsx` | `GET /beneficiaries/me/notifications`, `GET`/`PUT`/`DELETE .../push-device` | Push needs `MOBILE_PUSH_MODE=EXPO` and the FCM key on EAS. Codes still arrive by SMS. |
| 8 Chatbot | Ask chatbot, automated answer | Complete (live now) | `src/screens/help.tsx`, `src/api.ts` | `POST /api/v1/chatbot/sessions`, `POST .../sessions/:id/messages` | The office's own chatbot, already in production. Schedule and claim questions also get an answer from the person's records. |
| 8 Chatbot | View chat history | Complete (live now) | `src/screens/chat-history.tsx`, `src/api.ts`, `src/session-storage.ts` | `GET /api/v1/chatbot/sessions/:id/messages` | Last 10 conversations, staff replies included. Cleared at logout and by "Clear". |
| 8 Chatbot | Escalate to staff | Complete (live now) | `src/screens/help.tsx`, `support.tsx` | `POST /api/v1/chatbot/sessions/:id/escalate`; `/beneficiaries/me/support` | "Ask staff to reply" sends the chat to the staff queue, and the staff reply shows in the chat. Support requests remain for record-specific help. |

**What "Complete (after deploy)" waits for:** the team applies `mobile-wallet-actions.patch` and `mobile-beneficiary-updates.patch`, runs the migration, and deploys. Until then, the app hides those actions or uses its fallback (fixed-text notice, 15 s refresh). It never shows an error.

## 3. Files changed

**Mobile (`mobile/`)**

| Module | Files |
|---|---|
| All signed-in screens (pull down to refresh) | `src/components.tsx` (`Page`, `usePullRefresh`), `src/state.tsx` (`refreshAll`), `src/screens/main.tsx`, `details.tsx`, `requests.tsx`, `support.tsx`, `office-link.tsx`, `chat-history.tsx` |
| QR: scan | `src/build.ts` (new), `src/screens/scanner.tsx`, `main.tsx`, `wallet-actions.tsx`, `app.config.js`, `eas.json` |
| Claim status in real time | `src/realtime.tsx` (new), `app/_layout.tsx`, `src/state.tsx` (`liveUpdates`), `src/screens/details.tsx` |
| Notifications and push | `src/api.ts` (`serverFeatures`, push routes), `src/screens/details.tsx` |
| Chatbot | `src/api.ts` (office chatbot client), `src/session-storage.ts`, `src/state.tsx`, `src/screens/help.tsx`, `chat-history.tsx` |
| Tests | `test/regressions.test.cjs`, `test/new-features.test.cjs`, `test/push-notifications.test.cjs`; new `test/shared-updates.integration.cjs` and `test/shared-chatbot.integration.cjs`; integration tests honour `SHARED_BACKEND_DIR`; `test/shared-push.integration.cjs` removed (written for an older patch, replaced by `shared-updates`) |

**Backend patch (`integrations/shared-backend/mobile-beneficiary-updates.patch`):**
- New:
  - `src/modules/mobile/mobileUpdates.service.js`
  - `mobilePush.service.js`, `mobilePush.dispatcher.js`, `mobilePush.expo.js`
  - `src/workers/mobilePush.worker.js`
  - the migration
  - `test/mobileUpdates.test.js`, `test/mobile-push.test.js`
- Changed:
  - `src/realtime/socket.js` (`/mobile` namespace)
  - `src/realtime/publishers.js`
  - `src/modules/enrollments/enrollment.controller.js`
  - `src/modules/mobile/mobile.routes.js`, `mobile.service.js`, `mobileNotifications.service.js`, `mobileWalletActions.service.js`
  - `src/config/env.js`, `src/server.js`
  - `prisma/schema.prisma`, `.env.example`

See `integrations/MOBILE-UPDATES.md`.

## 4. New environment variables, migrations and packages

| Kind | Name | Where |
|---|---|---|
| Env (backend) | `MOBILE_PUSH_MODE` (`DISABLED` or `EXPO`), `MOBILE_PUSH_EXPO_ACCESS_TOKEN` (optional) | Railway API service |
| Env (backend, optional tuning) | `MOBILE_PUSH_TIMEOUT_MS`, `MOBILE_PUSH_DISPATCH_INTERVAL_MS` | Railway API service |
| Migration | `20261202010000_mobile_push_devices` (two new tables only) | Team backend |
| Package (mobile) | `socket.io-client` 4.8.1 (JavaScript only; reaches installed APKs through an update) | `mobile/package.json` |
| Build | Runtime `shared-apk-3` for the next office-system APK (includes the barcode scanner, about 5 MB larger per ABI) | `mobile/eas.json` |

No secrets are in the app or the patches.

## 5. Test results

| Suite | Result |
|---|---|
| Mobile typecheck (`npm run typecheck`) | Clean |
| Mobile unit and regression tests (`npm test`) | 135 pass, 0 fail |
| Mobile integration tests, against the patched backend on a local test database | 10 pass, 0 fail, 1 skipped (notification preferences, a separate patch not taken) |
| Mobile integration tests, against the backend as deployed (unpatched) | 8 pass, 0 fail, 2 skipped (wallet actions and updates need the patches); the chatbot test passes |
| Backend tests on the patched tree (`npm test`) | 536 pass, 0 fail, 13 skipped |
| Android bundle (`expo export --platform android`, Hermes) | Builds (6.6 MB bytecode) |

**Not tested in this pass:**
- the app on a phone or emulator (live updates over Railway, the chatbot screens, the scanner in a `shared-apk-3` APK);
- a real push alert;
- Expo Go.

In Expo Go, push and the on-device face guidance are unavailable by design (the app says so), because they need the EAS APK.

## 6. Manual test checklist (QA)

Use two test phones (A and B), each with a test number, and a staff account in the web app. Run the wallet, notice and live-update checks after the team deploys the patches.

**Account**
1. Sign up on phone A with a new number. Enter the SMS code. You land on Home.
2. Log out, then log in with the number and password. Close the app fully, open it again: you are still logged in.
3. Profile › Change password: change it, log out, and log in with the new one.
4. Log in screen › Forgot password: enter the number and the SMS code, then set a new password and log in.
5. Edit the profile before the office links the account. After the link, check that the official record is shown read-only.

**Face and identity**
6. Requests › Registration: upload a photo ID, give consent, and take a selfie. Staff run the face check in the web app (MATCHED), link the account and approve the identity.
7. On Home, the identity step shows as done.

**Programs and schedule**
8. Home shows the approved program. Apply for another program from Programs and check that a missing document is named.
9. Staff assign a schedule at an open event. Within seconds, Home shows the date, time slot, venue and queue number, and a "Claiming schedule available" notice appears. Before the deploy, pull down to refresh instead.

**QR**
10. Open My QR claim pass. Staff scan it in the web app. The app switches to "Your QR pass was scanned" without a tap (within 15 s before the deploy).
11. Staff try the same QR again: the web app refuses it.
12. On a `shared-apk-3` APK, open Wallet › Scan QR and scan phone B's "My wallet QR". The transfer screen opens with B's number filled in.

**Wallet (after deploy)**
13. Wallet › Create wallet: you get a `GA-` number. Pressing it again shows the same wallet.
14. Staff verify A's claim at a wallet-paid event. The balance rises, a "Simulated benefit credit recorded" notice arrives, and the history shows the credit.
15. Send ₱100 from A to B's wallet number. A's balance goes down; B gets "Simulated transfer received" and sees ₱100.
16. Open a history entry: the receipt shows the reference, amount, date and the other wallet number. Share it.
17. Try sending more than the balance: the transfer is refused.

**Claim status**
18. Wallet › Claim status shows the steps. With the patch deployed, the subtitle says "Live". Each step changes as staff verify and release, without pulling down.

**Notifications (after deploy)**
19. Profile › Notification settings › Phone alerts: turn on and allow the permission. Close the app. Have staff release assistance: a generic alert ("You have a new account update…") appears. Tap it: the notice opens.
20. Notifications lists every update in English and Bisaya. Opening one marks it read.
21. Log out: no further alerts arrive for that account.

**Chatbot (works now)**
22. Open Help. Ask "What do I need to bring?" in English, then in Bisaya: you get an answer. Ask "When is my next claim?": you also get "From your records: …".
23. Tap "Ask staff to reply". In the web app, staff open the chatbot escalation and reply. Within about 20 seconds, the reply shows in Help with a staff icon.
24. Help › Chat history: the conversation is listed, with the staff reply marked. "Clear assistant history" empties it.
25. Help › Talk to staff: send a support request. Staff see it in their queue and reply; the reply shows in the request.

**General**
26. On every signed-in screen, pull down: a blue spinner shows and the data reloads.
27. Turn mobile data off and open the app: a "Cannot connect right now" message appears. Turn data back on and tap Try again.

## 7. My Assistance: cash and goods pickups (2 December 2026)

The team replaced simulated GCash payouts with physical pickups. These are in backend `31daa13` and web `a23ce6e`, and both are deployed: production answers on the `/mobile` socket namespace that `31daa13` added. The payout request route now returns `410 GCASH_PAYOUT_RETIRED`, so the app no longer offers payouts.

### What the beneficiary sees

- **Total cash remaining** sits at the top, with two parts under it:
  - **Scheduled for pickup:** cash at events that staff have not verified yet. Cash that is verified and waiting for DSWD, or under review, also counts here.
  - **Ready for handover:** staff verified the claim and DSWD authorized the cash.
  - The total falls only when staff record a cash handover.
- **Cash to pick up:** one card per cash pickup. Each card shows the program, event, amount, status, venue, date, time and queue number, plus **Show Claim QR**.
- **Goods to pick up:** the same cards for food packs, kits and other goods, with their quantities ("1 food pack", "2 hygiene kits").
- **Show Claim QR** asks the server for that event's pass (`POST /claim-pass?distributionId=…`). With several programs active, each card opens its own pass. On Home, the QR shortcut opens My Assistance when more than one pickup uses a QR.
- **Received history:** each handed-over pickup and its receipt. A receipt shows the program, the amount or goods, the pickup date, the time received, the receipt number, the ledger reference for cash, and **Simulation · No real funds transferred**.
- **Notices:** pickup notices name the aid and open the matching record. The app writes their text from the records, because the server's text carries raw timestamps.

  | Server notice | Shown as | Opens |
  |---|---|---|
  | Claiming schedule available (cash) | ₱1,000 cash pickup scheduled | Pickup details |
  | Claiming schedule available (goods) | 1 food pack ready for pickup | Pickup details |
  | Cash pickup ready | ₱1,000 cash ready for handover | Pickup details |
  | Cash handover recorded | Cash received | Receipt |
  | Assistance release recorded | Goods received | Receipt |

  Once a pickup is handed over, its earlier notices open the receipt instead.
- **Removed:** the GCash number form, the payout request, status and receipt screens, and the payout buttons. Older wallet-paid claims stay under "Earlier claim records". The demo wallet's transfers stay in a "Demo wallet" section.
- **Refresh after a handover:** while a pickup is verified or ready for handover and My Assistance is open, the app reads the records every 10 seconds. `31daa13` sends no live update for the cash authorization or the handover (see the backend patch below), so this keeps the screen current today.

### Backend patch for the team: `integrations/shared-backend/mobile-pickup-fixes.patch`

It was checked against `31daa13` and fixes two bugs found during the Android test:

1. `src/realtime/socket.js` drops these four live-update types: `CASH_PICKUP_CREDITED`, `CASH_PICKUP_COMPLETED`, `PICKUP_RESCHEDULED` and `PICKUP_CANCELLED`. The patch adds them, with a test.
2. The handover notice reads "₱1000.00 handed over for **undefined**". The release controller reads `currentDistribution.title`, which its query does not select. The patch uses the claim's own distribution title instead.

Backend `npm test` with the patch: 537 pass, 0 fail, 13 skipped.

### Tests

- **Unit (`npm test`):** 137 pass. They cover:
  - the totals, and the total falling only at a cash handover;
  - the goods quantities and plurals;
  - matching notices to pickups and receipts;
  - message text in Philippine time.
- **Integration against `31daa13` on the local test database:** 11 pass, 1 skipped (the skip is the notification-preferences patch, as before). The new `test/shared-pickup.integration.cjs` uses the web app's routes:
  - **Setup:** one beneficiary with two cash events (₱1,000 and ₱1,500) and two goods events (1 food pack, 2 hygiene kits); the admin opens all four.
  - **QR passes:** each event's pass belongs to that event, and a pass for one event is refused at another.
  - **Event A, verification:** the facilitator verifies A, which waits for DSWD; the total stays ₱2,500.
  - **Event A, DSWD authorization:** A becomes ready for handover; the total stays ₱2,500.
  - **Event A, handover:** A moves to Received history with its receipt and ledger reference; the total falls to ₱1,500 while B, C and D stay.
  - **Goods event C:** verified and handed over; the total does not move.
  - **Notices:** each one opens the right pickup or receipt.
- **Android emulator against `31daa13`:** the same account and the same steps, through the app's own screens:
  - The total, the breakdown and all four cards showed correctly.
  - Show Claim QR on B, D, A and C each opened that event's pass, decoded with the web app's QR decoder. D's pass scanned at event A was refused: "The QR token is invalid for this distribution event."
  - After the facilitator scanned A, the pass screen showed the scan, and the total stayed ₱2,500 ("Verified · waiting for DSWD").
  - After DSWD authorized A, the breakdown showed ₱1,500 scheduled and ₱1,000 ready, still ₱2,500 in total.
  - After the handover was recorded, the screen updated by itself to ₱1,500, without pulling down. A moved to Received history.
  - "₱1,000 cash ready for handover" opened A's pickup details.
  - "Cash received" and "Goods received" opened the right receipts.
  - "₱1,500 cash pickup scheduled" and "2 hygiene kits ready for pickup" opened B's and D's details.
  - The Bisaya screens were checked.
- **Not tested:** a real phone on production, and a rescheduled or cancelled pickup on the emulator. The unit tests cover both of those notices.
