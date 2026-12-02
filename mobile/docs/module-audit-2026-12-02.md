# GarantiyAid beneficiary app: module audit against the team system

2 December 2026. This audit covers the beneficiary app on branch `mobile-p0-p3`, plus the uncommitted changes described below, checked against Bryllando's latest code:

- backend `ef75d45` ("Add program funding and archive controls and expose identity review evidence");
- web `6a43e34` ("Refine identity review and add program funding, intake, and recovery controls").

**Status key:**

- **Complete:** works end to end, from the screen through the API to the database, on Bryllando's backend.
- **Partial:** works, but something the requirement asks for needs a backend change that Bryllando has not approved. The proposal is named.

## 1. QR scan by the staff web app (end-to-end test)

The test used Bryllando's real web app and its real camera scanner (`/facilitator/qr-verification`, BarcodeDetector or jsQR) on backend `ef75d45`. The QR was a screenshot of the beneficiary app on the Android emulator, fed to Chrome as the camera.

| Step | Result |
|---|---|
| App shows **Show Claim QR** for the cash pickup | QR text `gya1_…` |
| Staff web: **Scan with this device's camera** | Read the QR. `preview-qr` returned 200 and showed the beneficiary's name, ₱1,000 and queue #7. |
| Staff web: **Confirm check-in** | `verify-qr` returned 201: "Claim verification complete", claim status Verified |
| The app, without a manual refresh | "Your QR pass was scanned · Verified · awaiting release" |
| The same QR scanned again | Refused: "Claim already verified" (409) |
| The QR scanned at a different event | Refused: "Credential not accepted" (404) |

Not yet done: the same test with a physical phone in front of a real webcam.

## 2. Audit table

| Module | Feature | Status | Mobile files | Backend endpoints | Notes |
|---|---|---|---|---|---|
| 1 Account | Register account | Complete | `screens/entry.tsx`, `screens/login.tsx`, `requests/registration` | `POST /auth/register`, `/auth/otp/verify` | SMS code through SMSGate on production |
| 1 Account | Login / logout | Complete | `screens/login.tsx`, `state.tsx`, `session-storage.ts` | `/auth/password/login`, `/auth/otp/*`, `/auth/logout` | The session is kept in SecureStore. A 401 clears it and returns to login. The team backend uses opaque session tokens (stored hashed), not JWT. |
| 1 Account | Email / OTP verification | Partial | `screens/account.tsx` | SMS OTP: yes. Email: none. | SMS OTP is complete. Email verification is not on the team backend; it is in the other session's `mobile-module-audit.patch`, and the Email row stays hidden until the server supports it. |
| 1 Account | Manage profile | Complete | `screens/main.tsx`, `screens/account.tsx` | `GET/PATCH /beneficiaries/me` | |
| 1 Account | Change password | Complete | `screens/account.tsx` | `PUT /beneficiaries/me/password` | |
| 1 Account | Forgot / reset password | Complete | `screens/login.tsx` | `/auth/password/reset/request`, `/auth/password/reset` | |
| 2 Biometrics | Register face | Complete | `requests/registration`, `screens/identity.tsx` | Registration intake (ID and live selfie); `/beneficiaries/me/identity` | Staff run the face check and approve on the web. |
| 2 Biometrics | Capture face (Expo Camera) | Complete | `screens/identity.tsx`, `face-detector.ts`, `automatic-face.ts` | — | Automatic capture with on-screen guidance |
| 2 Biometrics | Liveness detection | Complete | `face-guidance.ts` | The face service's anti-spoofing result | Checked on the server, not only on the phone |
| 2 Biometrics | Verify identity | Complete | `screens/identity.tsx` | Team face service; staff `/mobile-account-requests/:id/identity` | The team backend's face service is configured for DeepFace ArcFace. An InsightFace adapter (`face-service/office_face.py`) is part of the other session's proposal. |
| 3 Programs | View programs | Complete | `screens/program-apply.tsx` (Programs tab) | `GET /beneficiaries/me/document-requirements`, `/enrollments` | Updated today for `ef75d45`: it reads `acceptingApplications` and explains paused, closed and not-yet-open programs. |
| 4 Schedule | View assigned schedule | Complete | `screens/home.tsx`, `screens/pickup.tsx`, `screens/details.tsx` | `GET /beneficiaries/me/overview`, `/wallet` | Date, time slot, venue and queue number |
| 5 QR | Generate QR token | Complete | `screens/details.tsx` (QR pass) | `POST /beneficiaries/me/claim-pass?distributionId=` | `gya1_` token, stored hashed. It is tied to one beneficiary and one schedule, expires at the slot end, and is single use (tested above). |
| 5 QR | Scan QR code | Complete | `screens/scanner.tsx` (app); staff web scanner | `preview-qr`, `verify-qr` | Staff scan: tested above. The app's scanner reads wallet QR codes for transfers. |
| 6 Wallet | Create wallet | Complete | `screens/wallet-actions.tsx` | `POST /beneficiaries/me/wallet` | Simulated, saved in the database |
| 6 Wallet | Credit only after identity verification | Partial | `screens/wallet-actions.tsx` | DSWD `/claims/:id/credit` | A credit needs an approved identity (no QR pass without it), a staff QR check and DSWD authorization. A live face check at credit time is enforced only when the event requires biometrics. Making it required for every credit is in the other session's patch, which fails 4 of Bryllando's tests (section 4). |
| 6 Wallet | Simulated transfer | Complete | `screens/wallet-actions.tsx` | `POST /beneficiaries/me/wallet/simulated-transfers` | |
| 6 Wallet | View balance | Complete | `app/(tabs)/wallet.tsx` | `GET /beneficiaries/me/wallet` | |
| 6 Wallet | Transaction history | Complete | `screens/wallet-actions.tsx`, `screens/details.tsx` | same | |
| 6 Wallet | Generate receipt | Complete | `screens/pickup.tsx`, `screens/wallet-actions.tsx` | same | |
| 7 Dashboard | View claim status (Socket.IO) | Partial | `realtime.tsx`, `screens/details.tsx` | Socket.IO `/mobile` namespace, `beneficiary.updated` | Live updates work for a QR check, a release and wallet credits. Cash authorization and handover events are not sent yet (Proposal 1), so the app re-reads every 10 s during a pickup. |
| 8 Notices | Notification history | Complete | `screens/main.tsx`, `screens/details.tsx` | `GET /beneficiaries/me/notifications` | |
| 8 Notices | Push (FCM) and SMS | Complete in code | `push.ts`, `push-bridge.tsx` | `PUT /beneficiaries/me/push-device` (Expo push service, delivered through FCM) | Not yet tested on a physical phone. SMS is used for OTP. |
| 8 Chatbot | Ask chatbot and get an automatic answer | Complete | `screens/help.tsx` | `/api/v1/chatbot/sessions/*` | |
| 8 Chatbot | View chat history | Partial | `screens/chat-history.tsx` | Chatbot sessions | History is saved on the phone, per mobile number. Server-side history across phones is in the other session's patch. |
| 8 Chatbot | Escalate to staff | Complete | `screens/help.tsx`, `screens/support.tsx` | `/chatbot/sessions/:id/escalate`, `/beneficiaries/me/support` | Staff reply from the web app. |

## 3. Changes made today

**Mobile app:**

- `src/api.ts`: reads `acceptingApplications` from `ef75d45` and falls back to `status === 'active'` on older servers.
- `src/errors.ts`: plain messages for paused programs, closed application periods and periods that have not started. These replace the generic "changed at the office" message.
- `src/screens/main.tsx`: the Email row shows only when the server supports email. Production does not, so tapping it would have failed.
- `src/screens/wallet-actions.tsx`: the "live face check" text and button show only when the server does in-app face capture. Production does not.

**Tests:**

- `test/regressions.test.cjs`: fixed 3 tests broken by the other session's changes.
- `test/program-apply.test.cjs`: new test for the program error messages.
- The 5 integration tests the other session rewrote for its unapplied backend patch are back to their versions for Bryllando's backend. The other session's versions are saved in `integrations/shared-backend/mobile-module-audit-tests.patch`.

**Proposals for Bryllando:** the backend and web transfer patches are rebased on `ef75d45` and `6a43e34`. Nothing was applied, committed or pushed to Bryllando's repositories.

**Earlier uncommitted work (from another session), reviewed and kept:**

- chat history on the server, used only when the server offers `chat_history`;
- registering a face in the app, used only when the server reports `mobileFaceCapture`;
- automatic logout at `sessionExpiresAt`, which does nothing if the server does not send it;
- the scanner recognizes `gya1_` claim codes;
- a splash fix for Expo Go.

On Bryllando's current backend, each of these leaves the app working as before.

**New environment variables, migrations and packages in the app:** none.

## 4. Test results

| Check | Result |
|---|---|
| TypeScript | Clean |
| Unit tests (`npm test`) | 141 pass, 0 fail |
| Integration, against backend `ef75d45` on the local test database | 11 pass, 1 skipped |
| Staff web scanner reads the app's QR (section 1) | Pass |
| Backend `ef75d45` + `mobile-pickup-fixes.patch` | 540 pass, 0 fail |
| Backend `ef75d45` + `backend-account-transfer.patch`, plus the mobile transfer test | 540 pass; the transfer test passes |
| Web `6a43e34` + `web-account-transfer.patch` | 328 pass; build OK |
| Backend `ef75d45` + the other session's `mobile-module-audit.patch` | **536 pass, 4 fail** (biometric claim flows). Not ready to give to Bryllando. |
| Physical phones (Xiaomi, Samsung) | Not tested |

## 5. Manual test checklist for QA

Use synthetic test accounts only.

1. **Register:** Create Account, enter details, enter the SMS code. The account opens and shows "Not linked yet".
2. **Login and logout:** log in with the number and password, close the app and reopen it (still logged in), then Profile → Log out (returns to the welcome screen).
3. **Forgot password:** tap Forgot password and enter the SMS code. The new password works.
4. **Change password:** Profile → Change password. The old password stops working.
5. **Profile:** Profile → Name and address. Save, reopen, and check the change stayed.
6. **Register face and verify identity:** in My requests, send the registration with a photo ID and live selfie. Staff run the face check and link the account on the web. Profile → Identity shows Approved.
7. **Programs:** open the Programs tab and apply. Staff approve on the web. Pull down to refresh: "Application approved". A paused program shows no Apply button.
8. **Schedule:** Home → Next pickup shows the date, time, venue and queue number.
9. **QR:**
   1. Tap Show Claim QR.
   2. Staff choose the same event on the web QR verification page and use **Scan with this device's camera**.
   3. Staff confirm. The app shows "Your QR pass was scanned".
   4. Scan the same QR again: refused. Scan it at another event: refused.
10. **Wallet:**
    1. Open the wallet.
    2. After the staff QR check, DSWD authorizes the credit and the balance goes up.
    3. Send a simulated transfer.
    4. Check the history and open a receipt.
11. **Claim status:** with the app open, staff verify and then release. The status changes without pulling to refresh. Cash steps may take up to 10 s.
12. **Notifications:** the bell lists each staff decision, and tapping one opens the matching record. Push: lock the phone and have staff send a decision.
13. **Chatbot:**
    1. Help → ask a question and get an answer.
    2. Talk to staff, then staff reply on the web.
    3. Chat history lists the conversation.
