# Step 2: face registration on the phone, chat history, live claim status

2 December 2026. Mobile branch `mobile-p0-p3`.

**Backends checked:**
- Bryllando's backend `26c273e` (`main`) and web `ce47af6`.
- The same backend with the new proposal patch, `integrations/proposals-for-bryllando/mobile-face-enrollment-and-chat-history.patch`.
- Nothing was pushed to Bryllando's repositories.

## 1. Final audit table

**What "Complete (needs patch)" means:**
- The feature works end to end with the proposal 6 patch.
- On the current backend, the app falls back:
  - face registration goes to the facilitator path;
  - chat history stays on the phone.

| Feature | Backend endpoint | Mobile UI | Status | Notes |
|---|---|---|---|---|
| Register | `POST /auth/register` | Create Account | Complete | |
| OTP | `POST /auth/otp/request`, `/auth/otp/verify` | Code screens | Complete | SMSGate in production |
| Password login | `POST /auth/password/login` | Login | Complete | Code login still works |
| Change password | `PUT /beneficiaries/me/password` | Profile → Change password | Complete | |
| Forgot / reset password | `POST /auth/password/reset/request`, `/auth/password/reset` | Forgot password | Complete | |
| Profile | `GET/PATCH /beneficiaries/me` | Profile | Complete | |
| Face register (enroll / re-enroll) | **new** `POST /me/biometrics/enroll`, `/me/biometrics/re-enroll` | Face setup for pickup → Take a live selfie | Complete (needs patch) | Uses the same enrollment service as the facilitator |
| Face capture (Expo Camera) | — | `SelfieCamera` (front camera, face framing, crop) | Complete | |
| Liveness | Face service anti-spoofing, during enrollment | Liveness explained before capture | Complete (needs patch) | A spoof gives `BIOMETRIC_LIVENESS_FAILED` and nothing is stored |
| Anti-impersonation | `compareIdentityPortrait` against the Admin-approved ID | Error text for a mismatch | Complete (needs patch) | `FACE_ID_MISMATCH` |
| Face status | `GET /me/biometrics` (`selfEnrollment`, `profile.selfEnrolled`) | Not enrolled / Pending review / Face setup complete / Re-enroll required | Complete | |
| View programs | `/me/document-requirements`, `/me/overview`, `/me/enrollments` | Programs tab | Complete | |
| View schedule | `/me/overview`, `/me/wallet` | Home, My Assistance | Complete | The verification method shows on each pickup (5a is merged) |
| QR claim pass | `POST /me/claim-pass` | Show Claim QR | Complete | A reused QR gives `QR_TOKEN_ALREADY_USED` |
| Wallet: create, balance, history | `/me/wallet` | Demo wallet | Complete | Simulated, stored on the server |
| Wallet: simulated transfer | `/me/wallet/recipients/:n`, `/me/wallet/simulated-transfers` | Transfer with confirmation | Complete | |
| Wallet: receipt | Wallet transactions | Receipt with Share | Complete | The Step 1 audit missed that `ReceiptBody` already shares |
| Claim status, real time | Socket.IO `/mobile` `beneficiary.updated` | The QR pass turns into "Assistance received" | Complete | Tested on the emulator; falls back to a 15-second check |
| Push on release | `notifyBeneficiaries` → `queueMobilePushDeliveries` | Phone alerts | Complete | Integration test: one alert for the release notice. Not yet tested on a physical phone. |
| Notification history | `/me/notifications` | Bell, Notifications | Complete | |
| Chatbot: ask and automated answer | `/me/chat/sessions/*` (new); `/chatbot/sessions` as the fallback | Help | Complete | |
| Chat history | **new** `/me/chat/sessions` | Chat history | Complete (needs patch) | Follows the account across phones; another account gets 404 |
| Escalate to staff | `/me/chat/sessions/:id/escalate`, `/me/support` | Talk to staff | Complete | |

## 2. Files changed

**Backend (as a patch, for Bryllando):**

| Status | Files |
|---|---|
| New | `src/modules/biometrics/biometricEnrollment.service.js`, `src/modules/mobile/mobileFaceEnrollment.service.js`, `src/modules/chatbot/mobileChat.routes.js` |
| Changed | `biometric.controller.js` (staff enrollment now uses the shared service), `biometric.service.js`, `chatbot.controller.js`, `chatbot.service.js`, `mobile.routes.js`, `mobile.service.js`, `mobileBiometrics.service.js`, `prisma/schema.prisma` |
| Migrations | `20261203010000_mobile_chat_history`, `20261203011000_mobile_self_biometric_enrollment` |

**Mobile:**

| Status | Files |
|---|---|
| Changed | `src/api.ts` (`registerFaceForPickup`, the `face_enrollment` route, biometric types), `src/screens/biometrics.tsx` (consent, capture and result), `src/status-guide.ts` (face statuses) |
| Tests | `test/shared-face-pickup.integration.cjs` (new), `test/status-guide.test.cjs`, `test/regressions.test.cjs`, `test/shared-biometrics.integration.cjs`, `test/shared-updates.integration.cjs` |

**Web:** no change.

## 3. New endpoints, migrations and environment variables

**Endpoints:**
- `POST /api/v1/mobile/beneficiaries/me/biometrics/enroll`
- `POST /api/v1/mobile/beneficiaries/me/biometrics/re-enroll`
- `GET/POST/DELETE /api/v1/mobile/beneficiaries/me/chat/sessions`, plus `/:id`, `/:id/messages`, `/:id/escalate` and `/:id/end`

**Migrations:** the two listed above. Both are additive.

**Environment variables:** none. The face service must run in `REMOTE` mode, as it does in production.

## 4. Test results

| Check | Result |
|---|---|
| Backend `npm test` with the patch | 540 pass, 0 fail |
| Mobile unit tests | 156 pass |
| Mobile integration, patched backend | 12 pass, 1 skipped |
| Mobile integration, current backend | 11 pass, 2 skipped |
| Emulator, end to end | Self-enrolled; facilitator face check refused another person and matched the beneficiary; QR scan; release; the open QR pass showed "Assistance received"; QR reuse refused |
| Physical phone: real selfie and real push alert | **Not yet tested** |

## 5. Manual QA checklist

Use test accounts only.

1. **Register, OTP and password:**
   1. Create an account and enter the SMS code.
   2. Set a password, log out, then log in with the password.
   3. Use Forgot password, then Change password.
2. **Identity:** send a photo ID and a live selfie. The app shows "Selfie matched · Waiting for Admin approval". The Admin approves on the web, and the app shows "Identity approved".
3. **Face registration** (patched backend):
   1. Open Profile → Face setup for pickup. It shows "Not enrolled", then **Take a live selfie**.
   2. Allow the camera and take the selfie.
   3. Expect "Face setup complete".
   4. Negative checks:
      - a photo of a photo should be refused, saying it could not confirm a live face;
      - another person should be refused with a face mismatch.
4. **Facilitator face check** (web, Facilitator → QR verification, a `QR_AND_BIOMETRIC` event):
   - another person's face gives "no match";
   - the beneficiary's face matches.
5. **QR and release:**
   1. Keep **Show Claim QR** open on the phone.
   2. Staff scan the QR and release the assistance.
   3. The phone changes to "Assistance received" without a refresh, and a push alert arrives.
   4. Scan the same QR again: "already used".
6. **Re-enroll:** after staff expire or replace the profile, the app shows "Re-enroll required", then take a new selfie.
7. **Wallet:** create the wallet; send a simulated transfer with confirmation; check the history; open and share a receipt.
8. **Chatbot:**
   1. Ask a question and get the automatic answer.
   2. Log in on a second phone: the history is there.
   3. Talk to staff. Staff reply on the web, and the reply shows in the app.
