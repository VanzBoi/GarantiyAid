# GarantiyAid mobile app audit — 1 December 2026

Scope: the beneficiary mobile app in `mobile/`, running against the staff team's backend (`/api/v1/mobile`) and checked against the staff web app's QR scanner. Only files in `mobile/` were changed.

| System | Status |
|---|---|
| Web application | NOT MODIFIED (clone at `1db05ae`, clean) |
| Backend application | NOT MODIFIED (clone at `97a60ed`, clean) |
| Database schema | NOT MODIFIED |
| Database migrations | NOT MODIFIED (none created or run) |
| Mobile application | AUDITED, FIXED AND TESTED |

## 1. How it was tested

- **Real release APK on an Android emulator.** An x86_64 release build (R8 on, same code and config as the shared APK) was pointed at a local copy of the team backend. The local copy ran on an isolated test database (PGlite, port 51244). A synthetic beneficiary was seeded through the real API, and the staff steps were done through the staff API the web app uses. No production records were created or changed.
- **QR readability.** The QR on the phone screen was captured with `adb screencap` and decoded with **jsQR, the decoder bundled in the web app**. The frame was first scaled to at most 960 px wide, as `shared-frontend/src/utils/camera.js` does. The decoded text was then sent to `preview-qr` and `verify-qr`, and the responses were checked the way `shared-frontend/src/auth/staffAuth.js` checks them.
- **Integration tests.** `npm run test:shared` runs the app's own `src/api.ts` client against the team backend's code in-process, on the isolated database.
- **Unit tests and type checking.** `npm test` and `npm run typecheck`.
- **Production.** Only read-only checks were made: the barangay list loads over HTTPS, a request without a login returns 401, and plain HTTP redirects to HTTPS.

## 2. QR code compatibility (highest priority): PASS

| What the web scanner expects | Where it is defined | Mobile app |
|---|---|---|
| The raw text of the QR, trimmed, sent as `{ token }` to `POST /distributions/:id/claims/preview-qr`, then `/verify-qr` | `FacilitatorOperationsPage.jsx:921`, `staffAuth.js:453-470` | The QR holds exactly `claimCode.trim()`. It has no JSON and no URL. |
| Token format `gya1_` + 43 base64url characters, at most 512 characters | `distributionClaim.service.js:262-267`, `distributionClaim.schemas.js:54` | The code is issued by the server (`POST /beneficiaries/me/claim-pass`). The app never makes up a token. |
| The server stores a SHA-256 hash and checks the distribution, schedule, allocation, expiry and revocation | `distributionClaim.service.js:295` | The app shows the server's errors (revoked, expired, used, staff-issued, QR not required, identity approval required, link required) in English and Bisaya. |

**Result on the emulator:**
1. The pass rendered as a black-on-white QR with error correction M and a quiet zone of about 4 modules.
2. jsQR decoded it at the web scanner's scale. The decoded text was identical to the code shown on screen.
3. `preview-qr` returned the right beneficiary and queue number #012.
4. `verify-qr` returned `VERIFIED`, `verificationComplete=true`.

**Not tested:** scanning a real phone screen with a webcam and the web app in a browser. The decoder and the payload are the same, but camera glare and focus can only be checked by hand (see section 9).

## 3. Issues found and fixed

| # | Issue | Root cause | Fix (mobile files) | Retest |
|---|---|---|---|---|
| 1 | After staff scanned the QR, the beneficiary saw no change until they refreshed by hand. | No screen read the claim records again. The team backend has no push or in-app notice for scans. | The QR pass screen reads `/wallet` every 15 s, only while it is open and the app is in front. It switches to "Your QR pass was scanned" (verified) and then "Assistance received" (released), from the server's claim record (`src/screens/details.tsx`, `src/format.ts` `scannedClaim`). | Emulator: switched within 15 s of the staff scan and of the release. Unit and regression tests added. |
| 2 | Home progress stayed at "3 of 4 done" after the assistance was released. | Home's schedule was older than the release, and the progress ignored a claim for the scheduled event. | `claimProgress` counts a finished claim for the scheduled event. The Wallet tab, "View claim status" and the pass screen also read the schedule again (`src/screens/main.tsx`, `details.tsx`). | Emulator: "Claim complete · 4 of 4". Unit test added. |
| 3 | Home and the Wallet tab showed old claim status and notices after returning to them. | The focus and foreground refresh only read the schedule. | Home also reads claims and notices when it is focused or the app returns (at most every 30 s). The Wallet tab reads claims and schedule when opened (at most every 15 s). | Regression tests. Emulator. |
| 4 | After a released claim, the QR screen said only "no eligible schedule". | The backend returns `CLAIM_PASS_UNAVAILABLE` once the allocation is claimed. | The screen shows "Your latest claim" with its status and a "View claim status" button (`details.tsx`). | Regression test. Integration test confirms the server code. |
| 5 | Empty Notifications said "Schedule and claim updates will appear here". | The team backend never creates in-app notices (see Blockers). | In shared mode, the empty state says updates come by text message and links to the schedule and claim status. | Emulator screenshot. |
| 6 | Opening the app offline showed "Check that the backend is running". | A developer-facing message. | It now reads "Cannot connect right now. Check your internet connection or mobile data…", in English and Bisaya (`app/_layout.tsx`). | Emulator: offline start, then Try again returned to Home. |
| 7 | Login showed the raw server text for rate limits, inactive accounts and network errors. | Only two error codes were mapped. | Added `RATE_LIMIT_EXCEEDED` and `ACCOUNT_INACTIVE` in English and Bisaya. A network error falls back to the connection message (`src/screens/login.tsx`). | Typecheck and unit tests. Wrong password checked on the emulator. |
| 8 | EAS APKs were 164 MB with emulator (x86) code that phones do not use. | The build-type `ndk.abiFilters` was joined with the ABIs the React Native Gradle plugin adds from `reactNativeArchitectures`. Local builds used a `-P` flag that hid this. | `app.config.js` sets `reactNativeArchitectures` for EAS builds other than `development` (ARM), or from `ANDROID_ABIS`. | A local build made exactly as EAS does (no flag): **84.2 MB**, ARM only. The new EAS builds are queued. |
| 9 | The APK requested `SYSTEM_ALERT_WINDOW` and legacy storage permissions it never uses. | Template defaults. | `app.json` `android.blockedPermissions`. | `aapt2 dump permissions`: the three are gone. |
| 10 | Four integration tests failed. | Two were written before the team required an ID, a selfie and a face check before linking. Two need backend patches the team did not take. | `test/shared-link.cjs` links a phone the current way. Biometrics and support use it. Push and notification-preferences tests skip, with the reason, when the backend lacks those features. The QR test now also covers relief goods (verified, then released), history, the pass after a claim, and logout. | 6 pass, 2 skipped, 0 fail. |
| 11 | Integration tests wrote synthetic upload files into `mobile/uploads/`. | `UPLOAD_ROOT` was not set in four tests. | Each test uses a temporary folder. The 16 synthetic 2 KB fixture files were removed. | No `uploads/` after a full run. |

## 4. API compatibility

Every route the app calls in shared mode exists in `shared-backend/src/modules/mobile/mobile.routes.js` with the same method. Calls to features the team backend lacks are stopped in the app (`SHARED_BACKEND_ROUTES` in `src/api.ts`). The backend answers unknown mobile paths with 401, which would otherwise sign the person out. The screens for those features say they are unavailable or are hidden.

| Area | Endpoints | Status |
|---|---|---|
| Sign-up, code, password log in and reset, logout | `/auth/register`, `/auth/otp/*`, `/auth/password/*`, `/auth/logout`, `PUT /beneficiaries/me/password` | Used |
| Profile, link status | `GET/PATCH /beneficiaries/me` | Used |
| Programs and applications | `/beneficiaries/me/document-requirements`, `POST /beneficiaries/me/enrollments`, `/intakes` | Used |
| Identity, documents, consent | `/beneficiaries/me/identity`, `/documents`, `/biometrics`, `/biometric-consents` | Used |
| Schedule, QR, claims, ledger | `/beneficiaries/me/overview`, `POST /claim-pass`, `/wallet` | Used |
| Notices, support | `/beneficiaries/me/notifications`, `/support` | Used |
| Push devices, notification preferences, assistant, face login, simulated wallet, email | — | Not on the team backend. Hidden or reported as unavailable. |

## 5. Feature inventory and results

PASS = actually tested and working. FIXED = was broken, fixed and retested. BLOCKED = needs an outside dependency or a backend or web change. NOT TESTED = not verified by running it.

### 5.1 Account and session

| Feature | Result | Evidence |
|---|---|---|
| Password log in | PASS | Emulator APK |
| Wrong-password message | PASS | Emulator APK |
| Session kept after closing the app | PASS | Emulator APK (force-stop, then relaunch) |
| Offline start and retry | FIXED | Emulator APK |
| Log out, then relaunch | PASS | Emulator APK. The server rejects the old token (integration test). |
| Sign-up with code | PASS | Integration test (development OTP mode) |
| Setting, changing and resetting a password, and the 5-try lock | PASS | Integration test |
| Login error messages (rate limit, inactive account) | FIXED | Typecheck and unit tests |
| Log in with a code | PASS | Integration test |
| Real SMS code delivery | BLOCKED | The team's SMS gateway was failing on 30 Nov. No SMS was sent during testing. |
| Token storage | PASS | expo-secure-store on Android; cleared on logout. A 401 signs out cleanly. |

### 5.2 Registration, programs and verification

| Feature | Result | Evidence |
|---|---|---|
| Registration request with ID, selfie and program | PASS | Integration tests (intakes, program applications) |
| Staff corrections shown, then resubmitted | PASS | Integration test |
| Applying for a program, with missing documents named | PASS | Integration test |
| Link status shown | PASS | Integration test. The emulator showed the linked account. |
| Identity (ID, consent, selfie, then approval) | PASS | Integration test |
| Document upload | PASS | Integration test |
| ID, document and selfie camera with cropping | NOT TESTED | Needs a camera on a phone (see section 9) |
| Biometric consent | PASS | Integration test |

### 5.3 Claiming

| Feature | Result | Evidence |
|---|---|---|
| Home with real data (name, program badge, schedule, venue, time) | PASS | Emulator APK |
| QR claim pass display | PASS | Emulator APK |
| QR read by the web decoder | PASS | Emulator APK and jsQR |
| Staff preview and verify accepted | PASS | Emulator APK and staff API |
| Scan shown in the app without refreshing | FIXED | Emulator APK |
| Release shown in the app (package, times) | FIXED | Emulator APK |
| Wallet claim status and history | PASS | Emulator APK; integration test (cash and goods) |
| Home progress after release | FIXED | Emulator APK |
| Cash (wallet ledger) claims | PASS | Integration test |
| QR error states | PASS | Regression tests (both languages) |

### 5.4 Notices, help and other features

| Feature | Result | Evidence |
|---|---|---|
| Support requests | PASS | Integration test |
| Notifications list | BLOCKED | Reads correctly, but the team backend creates no in-app notices. The empty state was FIXED. |
| Push notifications | BLOCKED | No push support on the team backend |
| Notification preferences | BLOCKED | No push support on the team backend; the screen says so |
| AI help, chat history, face login, email, simulated wallet | BLOCKED | Not on the team backend; hidden or shown as unavailable in shared mode |
| Bisaya translations | PASS | Unit and regression tests. Not checked screen by screen on a device. |

## 6. Data synchronisation

- **Data source.** The app reads everything from the team API, which uses the same database as the web app. Nothing is stored locally except the session token, a saved registration draft, and the language.
- **Refresh.**
  - Home: on focus and on return to the app (schedule, claims, notices, link status).
  - Wallet tab: on focus.
  - QR pass screen: every 15 s while open and in front, until the release is recorded.
  - Notifications: when opened.
  - Every list also has a manual refresh button.
- **Real-time.** The team backend has a staff-only Socket.IO channel. It has no beneficiary channel, so the app refreshes as above.
- **Failures.** A failed request shows an error with "Try again". No success is ever shown before the server confirms it.

## 7. Production APK configuration

| Item | Status |
|---|---|
| API URL in `shared-apk` and `shared-apk-arm64` | `https://api-production-7b41.up.railway.app/api/v1/mobile`. HTTPS only, no cleartext. |
| Production reachable | Barangay list: HTTP 200. Request without login: 401. |
| Permissions | Camera, internet, notifications, vibrate, biometric, network state. Overlay and legacy storage are blocked. |
| Secrets | None in the app: no keys, database URLs or staff credentials. No `console.log` calls in `src/` or `app/`. |
| Size | 84.2 MB for ARM phones (EAS builds before this fix were 164 MB) |
| Runtime version | `shared-apk-2`. Updates published to this runtime reach the builds made today. |

## 8. Blockers (outside the mobile app; nothing was changed there)

| Blocker | Where | What would fix it |
|---|---|---|
| No in-app notices for any event (link decision, enrollment, schedule, QR verified, released) | `shared-backend/src/modules/mobile/mobileNotifications.service.js` only reads `IN_APP` rows. No code creates them. Staff notices are SMS only (`notification.service.js:309, 435`). | When a claim is verified or released (`distributionClaim.controller.js`, `distributionClaimRelease.controller.js`), and when an enrollment or schedule changes, also create an `IN_APP` row with status `SENT`. The app already lists these rows and marks them read. |
| No push notifications | Team backend | Apply `integrations/shared-backend/mobile-push-notifications.patch` or an equivalent. |
| SMS codes | The team's SimGate gateway (failing on 30 Nov) | The SimGate owner checks the device and key. Password log in avoids codes after sign-up. |
| A claimed schedule hides a later one until its slot ends | `mobileOverview.service.js` returns the earliest SCHEDULED or CHECKED_IN schedule. A CHECKED_IN schedule whose allocation is claimed drops out, so this mostly matters while a claim is verified but not yet released. | No app change is needed for the normal flow (the integration test confirms the next event's pass is issued after a release). |

## 9. Manual tests still needed (on a real phone)

1. Install the new EAS APK on an Android phone. Log in with mobile data, then again on Wi-Fi.
2. Show the QR pass to the web app's camera scanner in a browser, at full screen brightness, then at lower brightness.
3. Take an ID photo, a document photo and a selfie. Check that the crop removes the background.
4. Sign up with a real number once the team's SMS gateway works again.
5. Switch to Bisaya and go through Home, Wallet, the QR pass and Profile.

## 10. Follow-up: QR pass after staff open the event (later on 1 December)

The staff backend was updated with `e4a721f` ("Fix mobile QR selection across distribution appointments"), deployed to Railway at 03:24. The overview now returns `nextQrSchedule`, and the claim pass is issued for the first appointment that uses QR, which can be later than `nextSchedule`.

**Why a linked account could still see "not linked".**
- The server reads the link on every request (`authenticateMobile`).
- The database does not allow a `LINKED` account without a beneficiary (`mobile_beneficiary_accounts_link_state_check`).
- So `LINK_REQUIRED` always reflects the server at that moment. The app showed an answer from *before* the link and did not ask again when the person came back to the screen. Only "Refresh pass" asked again, and it did not re-read the account or the schedule.

**Fixes (mobile only):**
- **Asking again.** On return to the screen or to the app, a refused pass is requested again with the account and schedule. "Refresh pass" also re-reads both. A pass that is already shown is kept.
- **No pass: reason and next step.** The screen names the reason from the account and schedule:
  - not linked;
  - identity matched and waiting for the office, or a correction requested;
  - application under review or needing correction;
  - no approved program;
  - approved but not assigned;
  - the appointment uses no QR.
- **Several appointments.** When the pass is for a later appointment than the next one, the pass names both, with their times.
- **No blank screen.** An incomplete pass response shows a retry. A session that ends while the pass loads shows "Log in" instead of an endless loading screen.
- **Wallet before the link** explains the link instead of showing an error, and no longer asks the server for records. Home's next step names the first unfinished step.

**Tested:**
- Integration test `shared-claim-pass-refresh` against `e4a721f`, with one session from sign-up to scan:
  - before the link: `LINK_REQUIRED`;
  - linked: `IDENTITY_APPROVAL_REQUIRED`;
  - approved, no event: `CLAIM_PASS_UNAVAILABLE`;
  - draft events: still unavailable;
  - events opened: the pass is for the QR event, not the earlier face-only one;
  - the face-only event refuses the pass, and the QR event verifies it.
- On the emulator release APK, with a signed-in account:
  1. The pass showed "not linked".
  2. Staff linked the account, approved the identity and opened both events.
  3. Returning to the app showed the QR without a tap; in a second run, "Refresh pass" did the same.
  4. jsQR decoded it, and `preview-qr` and `verify-qr` on the QR event (queue 9) accepted it. The app then showed "Your QR pass was scanned".
- One run stayed on the loading screen after "Refresh pass". The app had signed out, yet the server showed that session still active. This did not happen again in two identical runs. The signed-out case now shows "Log in" instead.

**Delivery:** JavaScript only. It reaches installed APKs through an update. No new APK and no server deploy are needed.

## 11. Commands

```sh
cd mobile
npm run typecheck          # TypeScript
npm test                   # 132 unit and regression tests
npm run test:shared        # 9 integration tests (needs ../shared-backend and the 51244 test database)

# Installable APK (EAS, the supported build process)
npx eas-cli build --platform android --profile shared-apk         # ARM phones, ~84 MB
npx eas-cli build --platform android --profile shared-apk-arm64   # 64-bit phones only, smaller
# The download link is on the build page on expo.dev.

# Local release build for an emulator (Windows: build from a short path outside OneDrive, JDK 21)
EXPO_PUBLIC_API_URL=<api>/api/v1/mobile ANDROID_ABIS=x86_64 npx expo prebuild --platform android --clean
cd android && ./gradlew assembleRelease   # android/app/build/outputs/apk/release/app-release.apk
```

**Results on 1 December 2026:**
- Typecheck: clean.
- Unit and regression tests: 125 pass.
- Integration tests: 6 pass, 2 skipped (blocked, see section 8), 0 fail.
- `expo install --check`: 9 Expo packages have newer patch releases within SDK 57. They were left unchanged because updating them is a native change that needs new APKs. Update them with the next planned APK build.
