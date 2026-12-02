# GarantiyAid beneficiary app: implementation report (P0 to P3)

2 December 2026. Branch `mobile-p0-p3`. The backup of the starting point is `backup/before-p0-2026-12-02`, at `2ab7719`.

Only mobile files were changed. The backend and web proposals are in `integrations/proposals-for-bryllando/` and have not been applied to Bryllando's repositories.

## Commits

| Commit | What |
|---|---|
| `79ca530` | P0: one account status for every screen, the Programs tab, plain error messages |
| `2864ae2` | P1/P2: update banner and version, Help center, Profile, web colors |
| `47c1d52` | Tests: staff decisions on applications reach the app; used and revoked QR passes are refused |
| `996d230` | Tab labels stay readable and uncut with large system fonts |
| `2655128` | Proposals for Bryllando (documents and patches only) |

## Completed improvements and fixed bugs

1. **Account state is one model used on every screen** (`src/account-state.ts`, `useAccountStatus`).
   - **The states:**
     - not linked, under review, needs correction, linked to another account (recovery);
     - linked, with the identity check kept as a separate state;
     - unavailable.
   - **Telling states apart:** the state reads the registration request, so "not sent" and "under review" are different. A failed read is "unavailable" with Retry, never "not linked".
   - **Fixed (Xiaomi):** Home no longer shows "Enrollment approved · No enrollment recorded yet" for an account that is not linked, and the Profile face card no longer shows "Status unavailable".
2. **Home redesigned by state** (`src/screens/home.tsx`). It shows:
   - one account card with its single action;
   - the next pickup with its claim QR;
   - program statuses ("You are not currently enrolled in an assistance program." when there are none; never an approved badge without an approved enrollment);
   - the latest notices;
   - only the shortcuts the account can use.
3. **Navigation:** Home · Programs · Assistance · Help · Profile.
   - Claim status, schedule and history moved to Assistance.
   - Enrollment details and documents moved to Programs.
   - Detail pages highlight the tab they belong to.
   - No feature was removed.
4. **Programs tab.**
   - Each program's label follows the saved enrollment status: Apply now, Submitting…, Application pending, Under review, Needs correction · resubmit, Application approved, Application not approved (with the staff reason), Enrollment not active, Applications closed.
   - Buttons are disabled while a request is in flight.
   - One application per program; the server also enforces this.
5. **Account recovery screen**, with the office's real options. No transfer to a new number is offered or implied, because the deployed backend has none. **Fixed (Samsung):** the "already linked" message now leads to clear next steps.
6. **Plain, translated errors** (`src/errors.ts`) instead of server wording, for: network down, session ended, permission, a changed record, file too large, too many tries, and server error.
7. **Over-the-air updates.**
   - The app checks again when it returns to the front and shows "Update ready · Tap to restart". It never restarts by itself, so a form in progress is not lost.
   - Profile shows the running version and update id.
8. **Help center:**
   - an FAQ that matches how the app and office system work;
   - the assistant;
   - talk to staff (when linked);
   - account recovery;
   - how to contact the barangay office.
9. **Profile reorganized:** beneficiary account (linking status, identity), face verification, personal information, account security, language, logout, version.
10. **Look and feel.**
    - Colors and shadows now match the staff web app: brand blue `#0A5CA8`, navy `#06264D`, and the same text and line colors.
    - Tab labels stay readable at 130% system font.
11. **Removed** two unreachable "preview" screens that used made-up appointment data.

## Test results

| Check | Result |
|---|---|
| TypeScript (`tsc --noEmit`) | Clean |
| Unit tests (`npm test`) | **139 pass, 0 fail.** The 137-test baseline is kept; 3 Home tests and 2 account-state and application tests were added; tests for the removed old Home were replaced. |
| Integration, mobile API code against the team backend `0437366` on a local test database | **11 pass, 1 skipped.** The skip is the notification-preferences patch, which is not deployed. |
| Android bundle (local Gradle release build) | Builds |
| EAS production APKs (`shared-apk-3`, production API) | **Built:** arm64 `8fefc068`, universal `30846519`. Verified that the bundle has the production URL and no account-transfer wording. |

## Feature status

**Key:**
- **Passed:** verified on the emulator, by integration tests against the team backend, or both.
- **Not tested:** no physical-device run.

| Feature | Status | How verified |
|---|---|---|
| Login (password), session restore, logout | Passed | Emulator; integration |
| SMS OTP on production (SMSGate) | Not tested | Railway settings match the gateway phone; no code requested since the deploy |
| Account states: not linked, under review, correction, recovery, unavailable | Passed | Unit tests; emulator (correction, recovery, linked) |
| Linked account: no linking prompts | Passed | Unit tests; emulator |
| Program application: apply, staff review, approve and reject on web routes, app status | Passed | Integration (new) |
| Programs: description, eligibility, deadline | Blocked by backend | Proposal 3 |
| Pickups (cash and goods), totals, receipts | Passed | Integration; emulator |
| QR: correct pass per event, scanner decode, wrong event refused, used pass refused, revoked pass refused | Passed | Integration (new checks); emulator with jsQR |
| QR on a real phone scanned by the web app | Not tested | — |
| Live update when cash is authorized or handed over | Blocked by backend | Proposal 1. The app re-reads every 10 s while a pickup is under way. |
| Wallet: create, transfer, balance, history, receipts | Passed | Integration |
| Notifications: list, open the right record | Passed | Emulator; integration |
| Phone push alerts on a device | Not tested | — |
| Chatbot and staff escalation | Passed | Integration |
| Move record to a new number | Blocked by backend | Proposal 2 |
| Offline: data kept, plain error, Try again | Passed | Emulator with the server stopped |
| Large system font (130%) | Passed | Emulator |
| Physical Xiaomi and Samsung | Not tested | I cannot reach physical phones |

## Remaining limitations

- **Physical devices:** the new APKs have not been installed on a physical phone. The emulator is x86, and the production APKs are ARM-only, so they cannot run on it.
- **Older APKs:** phones with the shared-apk-1 or shared-apk-2 APK get this version only after an OTA update is published to those runtimes. That has not been done yet.
- **Shortcut for the Programs tab:** program notices still open the notice detail, not the tab.

## Defense checklist (to do on the real phones)

1. Install the arm64 APK on the Xiaomi and the Samsung over the existing app.
2. Log in. Check the Home account card against each account's real state.
3. **Samsung account (linked to another number):** the recovery screen should show the office's steps and offer no move.
4. On a linked account:
   - Open Programs and apply.
   - Staff approve on the web.
   - Pull down in Programs and check the status.
5. Open a pickup's Show Claim QR. Staff scan it with the web scanner.
6. Request an SMS code once, to confirm SMSGate on production.
