# Backend and web proposals for the beneficiary app

**For:** Bryllando, owner of `garantiyaid-backend` and `garantiyaid-frontend`.

**Status (2 December 2026, evening):**
- **Merged and deployed:** proposals 1 and 2, in backend `07a1495` and web `71a1f35`, running on Railway.
  - The mobile integration suite (11 pass) and the transfer test pass against `07a1495`.
  - Android emulator runs of the ₱1,000 pickup and of the move to a new number pass.
  - Still open from proposal 1: the `pickup_updates` server feature. Without it the app keeps its 10-second check until the first live pickup update arrives.
- **Merged:** the `verificationRequirement` field on each pickup (proposal 5a), in `26c273e`.
- **Waiting for review:**
  - proposal 5b: one API quota per signed-in phone, `mobile-session-quota.patch`;
  - proposal 6: face registration on the phone and chat history per account, `mobile-face-enrollment-and-chat-history.patch`;
  - proposal 7: the app's identity check and the facilitator's face setup no longer undo each other, `mobile-identity-consent.patch`.
- **Designs only:** proposals 3 and 4.

**Checked against:**
- backend `main` at `ef75d45` ("Add program funding and archive controls and expose identity review evidence");
- web `main` at `6a43e34` ("Refine identity review and add program funding, intake, and recovery controls").

| # | Proposal | What changes | Ready |
|---|---|---|---|
| 1 | Pickup live updates and handover notice | Backend, 3 files | Patch and tests |
| 2 | Move a beneficiary record to a new mobile number | Backend and web | Patches and tests |
| 3 | Program details for the app | Backend, 1 file | Design only |
| 4 | Raw notice type on mobile notices | Backend, 1 file | Design only |
| 5 | How each pickup checks the beneficiary (5a, merged), and one API quota per signed-in phone (5b) | Backend, 1 file and 1 test | Patch and tests |
| 6 | Face registration on the phone, and chatbot history per account | Backend, 2 migrations, 11 files | Patch and tests |
| 7 | One biometric consent for the app's identity check and the facilitator's face setup | Backend, 2 files | Patch and tests |

The app works today without any of these. Each one, once deployed, makes a screen more accurate or removes a workaround, as described below.

---

## 1. Pickup live updates and the handover notice

**Patch:** `mobile-pickup-fixes.patch`. It applies cleanly on `ef75d45`.

**Problem.** Two things go wrong with pickups:
- The open app is not told when DSWD authorizes a cash credit, when staff record a cash handover, or when a pickup is moved or cancelled. The beneficiary sees the change only after a refresh.
- The handover notice reads "₱1000.00 handed over for **undefined**. Receipt …".

**Root cause.**
- `src/realtime/socket.js` `MOBILE_UPDATE_TYPES` does not list `CASH_PICKUP_CREDITED`, `CASH_PICKUP_COMPLETED`, `PICKUP_RESCHEDULED` or `PICKUP_CANCELLED`. `publishBeneficiaryEvent` therefore drops them, even though `notifyBeneficiaries` and `announceStoredPickupNotices` send them.
- `distributionClaimRelease.controller.js` builds the notice text from `currentDistribution.title`. `getDistributionClaimParentOrThrow` does not select `title`.

**Proposed change.**
- Add the four types to `MOBILE_UPDATE_TYPES`.
- Build the notice text from `claim.distribution.title`, which `claimPublicSelect` already selects.
- Add `"pickup_updates"` to `MOBILE_SERVER_FEATURES` (`src/modules/mobile/mobile.service.js`), so the app knows the pickup steps arrive live. The app then stops re-reading its pickups every 10 seconds while it is connected, and keeps the 10-second check only when the connection drops.

**Affected files:**
- `src/realtime/socket.js`
- `src/modules/distributions/distributionClaimRelease.controller.js`
- `src/modules/mobile/mobile.service.js`
- `test/mobileUpdates.test.js`

**API contract.** No route, request or response changes. The `beneficiary.updated` Socket.IO event now also carries these four types, with the same payload shape (`type`, `notificationId`, `claimId`, `distributionId`, `scheduleId`).

**Security.** None new. The events still go only to the beneficiary's own room, and they carry no names or amounts.

**Tests.**
- Backend `npm test` on `ef75d45`: 540 pass, 0 fail, 13 skipped. `test/mobileUpdates.test.js` now checks that the four types reach the open app and that the profile lists `pickup_updates`.
- **Android emulator, ₱1,000 cash pickup, with My Assistance open:**
  - Without the patch (as deployed), the credit and the handover showed through the app's 10-second check.
  - With the patch, the credit showed in about 3 seconds and the handover in about 2, with no timed reads while connected.
  - Both runs ended at ₱0.00 with one "Cash received" notice and one receipt.

**Deploy.** Apply the patch and redeploy the API. No migration and no new variables.

**Rollback.** Revert the commit and redeploy. The app already handles both cases: without the live update it re-reads every 10 seconds while a pickup is under way, and it writes its own notice text.

---

## Combined check

All three backend patches (1, 2 and 5) apply together on `ef75d45`:

| Run | Result |
|---|---|
| Backend `npm test` | 541 pass, 0 fail |
| Mobile integration suite | 11 pass, 1 skipped |
| Mobile transfer test | Pass |

**Android emulator, transfer:**
- After the move, the old number's open app was signed out and told why.
- The new number opened the same record, the same two applications and the same ₱1,000 receipt.
- The old number, after logging in again, saw "Your record moved to another number", with account help and no "resubmit".

---

## 2. Move a beneficiary record to a new mobile number (assisted recovery)

**Patches:**
- `backend-account-transfer.patch`, rebased on `ef75d45` (the decision result now also carries the registration program and staff notices that `ef75d45` added);
- `web-account-transfer.patch`, for `MobileAccountRequestsDialog.jsx`, rebased on `6a43e34`.

**Mobile test (written, waiting for the backend):** `shared-transfer.integration.cjs`.

**Problem.** A beneficiary who lost the SIM linked to their record registers from a new number. Staff can only choose **Refer to account recovery**. The app then tells the person to log in with the old number, which they no longer have, so they cannot get back in.

**Root cause.** `POST /mobile-account-requests/:accountId/decision` accepts LINK, REGISTER_AND_LINK, RECOVERY and REJECT. Nothing moves an existing link to a new phone login.

**Proposed change.** A new decision, `TRANSFER` (web label: **Move record to this number**).

**Who can do it:**
- **System Administrators only.** Any other role gets `403 MOBILE_TRANSFER_FORBIDDEN`.

**What must already be true:**
- **Identity check:** the request must have a submitted photo ID and live selfie, and a face check that matches this record (the same `assertIntakeMatch` rule as LINK).
- **Staff confirmation:** `confirmedIdentity: true` and a note of at least 5 characters, like LINK.
- **Same barangay:** the target must be the record's active, linked mobile account in the same barangay and within the staff member's scope.

**What happens:**
- **The link stays with the record:** the identity approval, consent, documents, applications and claims do not change.
- **Only the phone login moves:** the new number's login is attached to the record's link.
- **Duplicate links are prevented:** `linkId` is unique, so the change frees the new login's pointer first, moves the old login onto the request, and then points the new login at the record. One phone login per link at all times.
- **The old number is shut out:**
  - its sessions are revoked in the same transaction;
  - its live sockets close after commit;
  - its push registrations are deleted;
  - after logging in again it opens nothing and sees: "This record now opens with another mobile number. Contact the barangay office if this was not you."
- **Audit:** the change is logged as `MOBILE_ACCOUNT_TRANSFERRED`, with the record, the request, whether a session was revoked, and the staff note.
- **Concurrency:** the whole change runs as one Serializable transaction with revision checks, the same as the other decisions.

**Web.** When the selected record already has a mobile account, a System Administrator sees **Move record to this number**. It is enabled only after a matching face check. The confirmation dialog explains that the old number will be signed out, and asks for the "I verified …" checkbox and a reason.

**API contract.** One additive branch in the decision body: `{ decision: "TRANSFER", beneficiaryId, confirmedIdentity: true, revision, intakeRevision, note }`. The existing decisions are unchanged.

**Security.**
- Admin-only, with a face match required.
- The old sessions are revoked in the same transaction, so there is no window in which both numbers work.
- The note "This record now opens with another number" warns the old number's holder if the move was not requested.

**Tests:**
- **Backend** (`ef75d45` + patch): `npm test`, 540 pass, 0 fail.
- **Web** (`6a43e34` + patch): `npm test`, 328 pass; `vite build` succeeds.
- **Mobile integration test against the patched backend** (pass), which covers the whole flow:
  1. The old number is linked.
  2. The new number registers and is referred to recovery.
  3. It registers again.
  4. A facilitator gets 403.
  5. An admin moves the record.
  6. The new number opens the record with the same identity status.
  7. The old number gets 401, and after logging in again sees the "moved" note.
  8. The move is audited.

**Deploy.** Apply both patches and redeploy the API and the web app. No migration. After that, the app can offer "Use this number instead" again. That button is currently removed, because the deployed backend cannot move a record.

**Rollback.** Revert both commits. Records already moved stay valid, because they use ordinary LINKED rows. Recovery referrals keep working as before.

---

## 3. Program details for the app (design only)

**Problem.** The app's program list shows only the name and required documents. It cannot show a description, eligibility or deadline, although the backend enforces application dates.

**Root cause.** `GET /beneficiaries/me/document-requirements` (`mobileDocuments.controller.js`) selects only `programId`, `programCode`, `programName`, `status` and the document fields.

**Proposed change.** Also return:
- `description`;
- the active eligibility criteria as plain text (`criterionName`; no hidden thresholds);
- `applicationStartDate` and `applicationEndDate`.

**Affected file:** `src/modules/mobile/mobileDocuments.controller.js`.

**API contract.** Additive fields in each program object. Older apps ignore them.

**Security.** Public program information only.

**Tests.** None yet: this is a design. Extend the controller test to check the new fields.

**Deploy.** No migration. **Rollback:** revert the commit. The app keeps working without the fields.

---

## 4. Raw notice type on mobile notices (design only)

**Problem.** The app matches pickup notices to their records by their English title. That works, but it breaks if a title is reworded.

**Root cause.** `getMobileNotifications` maps `notificationType` to a broad group (`claim`, `schedule`, `account`) and drops the original type.

**Proposed change:**
- Add `event: row.notificationType` (for example `CASH_PICKUP_COMPLETED`) to each item.
- Optionally, change "Open Wallet" to "Open My Assistance" in the notice texts.

**Affected file:** `src/modules/mobile/mobileNotifications.service.js`.

**API contract.** One additive field.

**Security.** None: these are the beneficiary's own notices.

**Tests.** None yet: this is a design.

**Deploy and rollback.** No migration. Revert to roll back; the app falls back to matching by title.

---

## 5. How each pickup checks the beneficiary, and one API quota per signed-in phone

**Patch:** `mobile-session-quota.patch` (5b only). It applies cleanly on `26c273e`. Part 5a is already in `main`.

### 5a. `verificationRequirement` on each pickup

**Problem.** The app should ask for face setup before a pickup that checks the face. It can only tell this for the next schedule (`overview.nextSchedule`). For a second pickup that uses `BIOMETRIC` or `QR_AND_BIOMETRIC`, the app cannot know until that pickup becomes the next one.

**Root cause.** `src/modules/mobile/mobileWallet.service.js` already selects `distribution.verificationRequirement` for each pickup, and uses it to compute `canShowQr`, but does not return it.

**Proposed change.** Add `verificationRequirement: distribution.verificationRequirement` to each item in `wallet.pickups`.

**API contract.** One additive field on each pickup. Older apps ignore it.

**Security.** None new. It is the beneficiary's own event, and the overview already sends the same field for the next schedule.

### 5b. One API quota per signed-in phone

**Problem.** `apiRateLimiter` allows 300 requests per 15 minutes for each key. Staff get a key per user. Beneficiary app sessions use opaque `gya_mobile_` tokens, which `verifyMobileAccessToken` (JWT) does not accept, so every phone falls back to `ip:…`.

At the defense, or in a barangay hall, every phone on the same Wi-Fi shares one address. Together they share 300 requests. In local testing, one phone and the staff fixture calls on one address reached the limit within minutes.

**Root cause.** `apiRateLimitKey` keys only signed staff or mobile JWTs. Opaque mobile session tokens get the address key.

**Proposed change** (`src/middleware/rateLimit.js`):
- A new async key, `apiRateLimitKeyForRequest`, used by `apiRateLimiter`. When the bearer token has the exact `gya_mobile_` session format, it looks up the session by its HMAC hash (`hashMobileSecret`, the same as `authenticateMobile`).
- Only an **active** session gets its own key, `mobile-session:<sessionId>`: it exists, is not revoked, is not expired, and has the current `MOBILE_AUTH_MODE`.
- Anything else keeps the shared `ip:` key. This covers malformed, unknown, revoked and expired tokens, so made-up tokens cannot add quotas.
- Lookups are cached for 60 seconds (at most 5,000 entries), so a phone costs at most one small indexed query per minute.
- The existing synchronous `apiRateLimitKey` is unchanged, so its tests and callers stay the same.

**API contract.** No change. Clients still get `429 RATE_LIMIT_EXCEEDED` with `retryAfterSeconds`.

**Security.**
- The limit per phone stays at `API_RATE_LIMIT_PER_15_MINUTES`.
- A token is trusted for the key only after the database confirms an active session.
- Signed-out or revoked sessions return to the address quota within 60 seconds.

### Tests

| Run | Result |
|---|---|
| Backend `npm test` on `ef75d45` + patch | 541 pass, 0 fail, 13 skipped |
| New `test/mobileRateLimit.test.js` | 2 active sessions on one address get separate keys; unknown, revoked, expired, malformed and wrong-mode tokens get none; a session is looked up at most once a minute |
| Mobile integration `shared-pickup`, against the patched backend | Checks `verificationRequirement === 'QR'` on each pickup |

**The app works with or without this patch.**
- **Pickup checks:** the app reads the new field when it is there, else the matching next schedule. When neither says, it shows "Staff verify you at the pickup" instead of guessing face or ID.
- **429s:** after a 429 the app waits the server's `retryAfterSeconds` before any automatic refresh or polling.

**Deploy.** Apply the patch and redeploy the API. No migration and no new variables.

**Rollback.** Revert the commit. Phones return to the shared address quota, and the app falls back to the next schedule.

---

## 6. Face registration on the phone, and chatbot history per account

**Patch:** `mobile-face-enrollment-and-chat-history.patch`. It applies cleanly on `26c273e`, and proposal 5b still applies after it.

### 6a. The beneficiary registers their face on the phone

**Problem.** Only a Barangay Facilitator can create the face profile (`POST /beneficiaries/:id/biometrics/enroll`), so a beneficiary must visit the barangay before any pickup that checks the face (`BIOMETRIC` or `QR_AND_BIOMETRIC`).

**Proposed change.**
- **One shared enrollment service:** the staff enrollment logic moves, unchanged, into `src/modules/biometrics/biometricEnrollment.service.js`. Staff (`enroll`, `re-enroll`) and the phone use the same code, so the web face check (`claims/verify-biometric`) matches the same profile. The staff responses and checks are the same as before.
- **New routes:**
  - `POST /api/v1/mobile/beneficiaries/me/biometrics/enroll`
  - `POST /api/v1/mobile/beneficiaries/me/biometrics/re-enroll`
  - Both take multipart `faceCapture` and an optional `consentId`, and use `biometricRateLimiter`.
- **When the phone may register a face.** All of these must hold:
  - the account is linked and the record is active;
  - the **Admin has approved the identity** (`identityStatus = APPROVED`);
  - the face service runs in `REMOTE` mode, never simulated;
  - there is an active biometric consent;
  - the capture passes the liveness (anti-spoofing) check.
- **Anti-impersonation.** The selfie must match the **accepted photo ID the Admin approved** (`compareIdentityPortrait`, the same check as `/me/identity`). Otherwise it is refused with `FACE_ID_MISMATCH` and nothing is stored.
- **Duplicates.** The existing duplicate-face scan runs. A match sets `PENDING_DUPLICATE_REVIEW` and opens a duplicate case, exactly as for staff.
- **Audit.** Every outcome is recorded: `BIOMETRIC_PROFILE_ENROLLED`, `BIOMETRIC_PROFILE_REENROLLED`, `BIOMETRIC_POSSIBLE_DUPLICATE_FLAGGED` and `BIOMETRIC_ENROLLMENT_REJECTED`. The `actorType` is `BENEFICIARY`, and the details include `selfEnrolled: true`.
- **What the app is told.**
  - `GET /me/biometrics` returns `selfEnrollment: { available, reason }`, and `profile.selfEnrolled`.
  - The profile lists the `face_enrollment` server feature.

### 6b. Chatbot history per account

**Problem.** Mobile chatbot sessions are anonymous and use a device token. The history is lost when the beneficiary changes phones, and `/chatbot/history` is for System Administrators only.

**Proposed change.**
- `chatbot_sessions` gets `mobile_account_id` and `mobile_hidden_at`.
- New routes under `/api/v1/mobile/beneficiaries/me/chat/sessions`: list, create, read, messages, escalate, end, and hide all. They reuse the chatbot controller, use the account's session instead of a device token, and are rate limited.
- An account can read only its own conversations; another account gets 404. A hand-off to staff uses the existing escalation queue.
- The profile lists the `chat_history` server feature.

### Database

Two additive migrations; no old migration is changed:
- `20261203010000_mobile_chat_history`: `chatbot_sessions.mobile_account_id` (a foreign key, `ON DELETE SET NULL`) and `mobile_hidden_at`, plus an index.
- `20261203011000_mobile_self_biometric_enrollment`: `biometric_data.enrolled_by` becomes nullable, and the patch adds `self_enrolled BOOLEAN NOT NULL DEFAULT false`. Staff enrollments keep recording the staff member.

### API contract

- New routes only. The existing routes and responses are unchanged.
- The responses gain additive fields: `selfEnrollment`, `profile.selfEnrolled`, the `face_enrollment` and `chat_history` server features, and `biometricProfile.selfEnrolled` on the staff side.

### Web

No change is needed. The web app does not read `enrolledBy`, and face verification reads the profile by beneficiary.

### Security

- Face registration is allowed only after the Admin's identity approval, and only for a face that matches the approved photo ID and passes liveness.
- The duplicate scan, encryption of the template, the raw capture (never stored) and the rate limits are the same as for staff.

### Tests

| Run | Result |
|---|---|
| Backend `npm test` on `26c273e` + patch | 540 pass, 0 fail, 13 skipped |
| Mobile integration `shared-face-pickup.integration.cjs` (new, patched backend) | Pass. The test checks: no registration before the Admin's approval; a spoof and another person's face are refused and nothing is stored; the beneficiary's own face is self-enrolled and audited; the facilitator's face check refuses another person's face and matches the beneficiary's; then QR scan, release, the live `ASSISTANCE_RELEASED` update and one phone alert for the release notice; the released QR is refused; re-enrollment after expiry; chatbot history and the hand-off to staff on a second phone of the same account, and refused for another account |
| Whole mobile integration suite, patched backend | 12 pass, 1 skipped |
| Whole mobile integration suite, current backend `26c273e` (without the patch) | 11 pass, 2 skipped. The app falls back to the facilitator path and to chats kept on the phone. |

**Android emulator, against the patched backend:** the beneficiary was shown "Not enrolled" with **Take a live selfie**, and the camera opened. After the selfie, "Face setup complete". On the facilitator's face check, another person's face gave `BIOMETRIC_NO_MATCH` and the beneficiary's own face matched. The QR scan and the release followed, and the open QR pass changed by itself to "Assistance received". Scanning the same QR again gave `QR_TOKEN_ALREADY_USED`.

### Deploy

1. Apply the patch.
2. Run `npx prisma migrate deploy`.
3. Redeploy the API.

There are no new environment variables. The face service must run in `REMOTE` mode, as it does in production.

### Rollback

Revert the commit.
- The two columns can stay; they are nullable or defaulted.
- Self-enrolled profiles stay valid for face verification.
- The app goes back to the facilitator path when `face_enrollment` is not listed.

---

## 7. One biometric consent for the app's identity check and the facilitator's face setup

**Patch:** `mobile-identity-consent.patch`. It applies cleanly on `7cc46bc`. Proposals 5b and 6 still apply after it.

**Problem.** The app and the web app each record a biometric consent, and each one revokes the other. Found by running both orders against `7cc46bc`:

| Order | What happens today |
|---|---|
| The facilitator records consent and saves the face on the web, then the beneficiary verifies identity in the app | The app's selfie is refused with `CONSENT_REQUIRED`, because `submitIdentity` accepts only a consent with `recordedByBeneficiaryId`. The app shows the consent as active, so the beneficiary cannot continue. If they agree in the app, `giveMobileBiometricConsent` revokes the facilitator's consent **and the face profile saved with it**. |
| The beneficiary's selfie matched, then the facilitator records a consent on the web | The web revokes the app's consent. The Admin's approval then fails with `IDENTITY_REVIEW_CHANGED`, and the app stays at "Waiting for Admin approval". |

**Proposed change** (`mobileIdentity.service.js`, `mobileBiometrics.service.js`):
- The identity check accepts the beneficiary's active consent, whether they agreed in the app or the facilitator recorded it in person.
- The Admin's approval needs an active consent for the beneficiary, not the exact consent used for the selfie. A withdrawn consent still blocks the approval.
- When the beneficiary agrees in the app while a consent the facilitator recorded is active, that consent and the saved face profile stay.

**Not changed:** routes, responses, the schema, the web app, and the staff consent form.

### Tests

| Run | Result |
|---|---|
| Backend `npm test` on `7cc46bc` + patch | 541 pass, 0 fail, 13 skipped |
| Mobile `shared-face-consent.integration.cjs`, patched backend | Pass. Web first: the identity selfie matches with the facilitator's consent, the face profile stays enrolled, and the Admin approves. A consent renewed on the web after the selfie: the Admin approves. A consent withdrawn in the app: the approval is refused. |
| The same test on `7cc46bc` without the patch | Shows `CONSENT_REQUIRED` for the web-first order |

### Deploy

Apply the patch and redeploy the API. No migration or environment variable.

### Rollback

Revert the commit.

---

## 9. The photo ID is read without the anti-spoofing check

**Status:** merged by the teammate as `18bb208` (the same change) and deployed to Railway on December 3, 2026.

**Patch:** `id-portrait-anti-spoofing.patch`, 2 files. It applies cleanly on `1160f33`.

**Problem.** Since the phone uploads reach the API, every identity selfie returns CORRECTION with "Upload a clear ID with one visible portrait." The Biometric AI log shows one `/represent` call per attempt, and each returns `400 Spoof detected in the given image`.

`remoteRepresentation` sends `anti_spoofing` as the text `"false"` for the ID portrait. DeepFace's API reads form fields as text, and `"false"` is non-empty, so the running image runs the spoofing model on the ID. A photo of an ID card is a printed picture, so it is always marked a spoof. `compareIdentityPortrait` then reports the ID as unreadable, and the selfie is never compared. The registration face check goes through the same function.

**Proposed change.** Send `anti_spoofing` only for a live capture, and leave the field out for the ID portrait. Live selfies keep the check.

**Tests:**
- Backend `npm test`: 542 pass, 0 fail.
- `RUN_MOBILE_INTAKE_INTEGRATION=1` `mobileIntake.integration.test.js`: pass. The ID call carries no `anti_spoofing` field, and each selfie sends `"true"`.

**Deploy.** Redeploy the API. No migration and no environment variable.

---

## 10. The ID and selfie go to the Admin even when the automatic check cannot confirm them

**Status:**
- Merged by the teammate as `ec38adb` and deployed: the ID's main portrait, using the largest face.
- Not merged yet: sending an unconfirmed check to the Admin with the reason, and the web note.

**Patches:** `identity-to-admin-review.patch` (backend, 3 files) and `web-identity-note.patch` (web, 1 file). They apply cleanly on backend `18bb208` and web `5b144c9`.

**Problem.** After `18bb208`, the face service reads the photo ID (`200`). Its answer holds two faces (20,964 bytes, two embeddings): many IDs print a second, smaller "ghost" portrait. `parseDeepFaceRepresentation` requires exactly one face, so the ID is still refused with "Upload a clear ID with one visible portrait". The beneficiary is sent back without end. The team asked that a submitted photo ID and live selfie be enough to reach the Admin.

**Proposed change:**
- **Backend:**
  - The ID portrait is read with `max_faces=1`. DeepFace keeps the largest face, which is the main portrait. Live selfies keep `max_faces=2`, so a second person is still caught.
  - `submitIdentity` always sends the ID and selfie to the Admin (`MATCHED`):
    - When the automatic check confirms the match, the note is empty, as before.
    - When it cannot confirm (no match, a face it cannot read, or the service unavailable), the note gives the reason and asks the Admin to compare the person with the photo ID.
  - `CORRECTION` remains only for an ID file the office cannot open or read as an image.
  - The Admin still approves or returns every identity. Approval still needs the accepted photo ID and active consent.
- **Web:** for `MATCHED` with a note, Identity approval shows "Automatic face check not confirmed" and the reason, instead of "matched the selfie to the photo ID".
- **Mobile (already in the app):** the status reads "ID and selfie sent · Waiting for Admin approval".

**Tests:**

| Run | Result |
|---|---|
| Backend `npm test` | 542 pass, 0 fail |
| `RUN_MOBILE_CLAIM_INTEGRATION=1` `mobileClaims.integration.test.js` | Pass. Unconfirmed checks reach the Admin with the reason; a confirmed check has no note; the Admin's approval and the wallet credit follow. |
| `RUN_MOBILE_INTAKE_INTEGRATION=1` `mobileIntake.integration.test.js` | Pass |
| Web `npm test` and `vite build` | 328 pass, and the build succeeds |
| Mobile integration suite against the patched backend | 14 pass, 1 skipped |

**Deploy.** Redeploy the API and the web app. There is no migration or environment variable.

## 11. Verification codes that SimGate accepted but the phone never sent

**Status:** proposed 2026-12-03. Patch: `simgate-otp-delivery.patch` (backend only, applies on `ac304b1`). No migration and no API change.

**What happened:** new beneficiaries registered on 2026-12-03 but got no verification code. In the API logs, `/auth/register` and `/auth/otp/request` returned 202 (accepted) at about 05:00 UTC, and the retries returned 409 PHONE_ALREADY_REGISTERED and 429 OTP_TOO_SOON, as designed. So the server handed every code to SimGate, and SimGate accepted it. The text was lost after that, between SimGate and the gateway phone (`SIMGATE_DEVICE_ID`).

**Why the server did not notice:** SimGate answers `202` with `queued: true` when the gateway phone is reconnecting. A queued text waits up to 10 minutes and then expires unsent (SimGate docs, "Message status"). The backend treats any 200/202 as sent and logs nothing about the SMS, so neither the app nor the logs could tell.

**Check now (no code change):**
1. Open the SimGateway app on the gateway phone. It must show as connected, with mobile data or Wi-Fi.
2. The SIM must have load or an SMS promo, and must be able to send a normal text.
3. Turn off battery optimization for SimGateway, and allow its SMS permission.
4. In the simgate.app dashboard, look at today's messages. If they show `expired` or `failed`, the phone was offline or rejected them.

**What the patch does:**
- `simgateSms.provider.js` returns SimGate's `queued` flag. It adds `status(messageId)`, which reads `GET /v1/messages/{id}` (the reply masks the recipient and never holds the text).
- `simgateOtpDelivery.js` asks for the status for up to `MOBILE_SMS_TIMEOUT_MS` (8 s), once a second, and decides:

  | Status from SimGate | Treated as |
  |---|---|
  | `accepted` or `dispatching` | Sent. |
  | `failed`, `expired`, or still `queued` when the time is up | `503 OTP_DELIVERY_FAILED`. The app already explains it: "the office's SMS service is not working right now; your number is fine; try again in a minute". |
  | Status cannot be read | Sent, as before. |

- Every outcome is logged as `MOBILE_OTP_SMS`, with messageId, status, errorCode and wait time, and never the number or the code. After this, `railway logs` shows why codes are not arriving.
- The notification worker is unchanged. It only gets the extra `queued` field in the send result.

**Tests:** backend 560 tests, 547 pass, 0 fail (the rest are skipped). New: `test/simgateOtpDelivery.test.js`, and a status test in `test/simgateSms.test.js`.

**Mobile side (already in the app):** after a minute without a code, the code screen now says what to do. It says the sign-up is already saved, gives a "Wrong number? Change it" link, and after two resends says the office's SMS phone may be offline and how to finish later with Log in.

## 12. The identity is approved at linking, so there is no second selfie

**Status:** proposed 2026-12-03. Patch: `identity-at-link.patch` (backend only, applies on `ac304b1`). No migration and no API change.

**Problem:** a beneficiary registers in the app with a photo ID and a live selfie. Staff can LINK only after the face check is `MATCHED` (liveness, plus the selfie against the photo ID or the saved face profile), and they also confirm the identity (`confirmedIdentity: true`). After the link, `identityStatus` stays `REQUIRED`. The app then has to ask for the ID and a selfie again, and the Admin approves a second time. That repeats the check the link already passed.

**What the patch does:**
- In `LINK` or `REGISTER_AND_LINK`, when the link is not in-person and the intake face check is `MATCHED`, the same transaction:
  - sets `identityStatus = APPROVED`, with `identityDocumentId` set to the registration's photo ID document;
  - marks that document `ACCEPTED`, reviewed by the linking staff user, with the note "Accepted at mobile account linking (face check matched)".
- It adds `identityAutoApproved`, `faceCheckSource` and `identityDocumentId` to the `MOBILE_ACCOUNT_LINKED` audit row.
- It sends the existing `IDENTITY_APPROVED` notice to the beneficiary.
- Only portrait IDs qualify (`VALID_ID`, `PWD_ID`, `SENIOR_CITIZEN_ID`).
- What stays the same:
  - In-person links (no face check) keep `REQUIRED`, and the app still asks for the ID and selfie.
  - A face profile for pickups still needs its own biometric consent. No consent is created automatically.
- `attachIntakeFiles` now also returns the photo ID's document ID. The burial path uses `{ attachments }`.

**Tests:**
- Backend: 556 tests, 543 pass, 0 fail, 13 skipped. `mobileIntake.integration.test.js` passes 5/5. It now checks the approval at link, the accepted ID, the audit row and the app profile (`isVerified: true`), and still covers the selfie review that follows an in-person link.
- Mobile: all 15 integration tests pass against this patch when run one at a time; one more is skipped as before.
  - New: `shared-identity-at-link.integration.cjs`. It checks that the app shows "Identity verified" and opens the QR pass with no selfie. On a backend without this patch it is skipped.
  - In one long local run, some tests hit Prisma's 5-second transaction limit on the slow local test database. Unmodified `ac304b1` hits the same limit (3 of 4 failed in the same run), so it is not caused by this patch.

**Mobile side (in the app):** the verified status now reads "Identity verified · Your face matched your photo ID and the office confirmed it. You do not need to send another selfie." The app already skips the selfie screen when `identityStatus` is `APPROVED`.

**Accounts linked before this patch** stay `REQUIRED`. Approving them too would need a one-time script for links whose registration face check was `MATCHED`. That is not included.

---

## 13. In-person links are verified too, and older links catch up

**Status:** proposed 2026-12-03. Patch: `identity-at-link-in-person.patch` (backend only, applies on `cb4ba67`). No migration, no API change and no web change.

**Problem:**
- Proposal 12 (deployed in `8fe24ae`) approves the identity when staff link on a `MATCHED` face check.
- A System Administrator's in-person link (`verificationMethod: "IN_PERSON"`) is different. The route sets `identityStatus = REQUIRED` on purpose, so the app asks the beneficiary for the photo ID and a live selfie again.
  - The Admin has already checked the original photo ID with the person at the office.
  - If the face service then fails ("The selfie did not match a live face and the ID portrait"), the beneficiary is stuck. The Admin can only approve from `MATCHED`.
- Accounts linked before `8fe24ae` also stayed `REQUIRED` or `CORRECTION`.

**What the patch does:**
1. **In-person link approves the identity.**
   - `approveIdentityAtLink` takes `inPerson`. An in-person `REGISTER_AND_LINK` approves the identity with the registration's photo ID, the same way a face-matched link does.
   - The photo ID document becomes `ACCEPTED`, reviewed by the linking Admin, with the note "original ID checked in person by a System Administrator".
   - The `MOBILE_ACCOUNT_LINKED` audit row gets `identityAutoApproved: true` and `identityCheck: "IN_PERSON"`.
   - The beneficiary gets the existing `IDENTITY_APPROVED` notice.
   - The explicit `identityStatus: "REQUIRED"` on in-person links is removed.
   - Only portrait IDs qualify (`VALID_ID`, `PWD_ID`, `SENIOR_CITIZEN_ID`), as before.
2. **One-time catch-up script:** `scripts/approve-linked-identities.js`.
   - **Which accounts:** `LINKED` accounts on `ACTIVE` records whose identity is not `APPROVED`, but whose link rested on a `MATCHED` registration face check or on an in-person Admin review (`MOBILE_ACCOUNT_LINKED.details.verificationMethod = "IN_PERSON"`).
   - **What it does:** approves each one with its registration photo ID. Each approval adds a revision, an audit row `MOBILE_IDENTITY_APPROVED_FROM_LINK` (`actorType: SYSTEM`) and an `IDENTITY_APPROVED` notice.
   - **What it skips:** accounts with no registration evidence or no link record. It lists each with a reason.
   - **Dry run by default.** It writes nothing until `--apply`. It prints account IDs and counts only, never names or numbers.

**How to run the catch-up on Railway (once, after deploying):**
```
node scripts/approve-linked-identities.js            # dry run: review the list
node scripts/approve-linked-identities.js --apply    # approve the listed accounts
```
A second `--apply` finds nothing more to do.

**What stays the same:**
- A face profile for pickups still needs its own biometric consent. Facilitators can still send the face-setup reminder.
- An account linked without a matched face check or an in-person review still goes through the ID-and-selfie review.

**Tests:** `mobileIntake.integration.test.js` passes 8/8 on the local test database. It now checks:
- the in-person link approves the identity, accepts the ID, writes the audit fields, and sends the notice, and the app profile shows `isVerified: true`;
- the dry run lists an older in-person account without changing it, and the account then still goes through the post-link review;
- `--apply` approves a face-matched account that was in `CORRECTION`, exactly once.

**Mobile side:** the verified status now reads "Identity verified · The office confirmed your identity with your photo ID when it linked your account. You do not need to send another selfie."

---

## 14. A matching selfie verifies the identity at once

**Status:** proposed 2026-12-03. Patch: `identity-on-matching-selfie.patch` (backend only). It applies on top of proposal 13 (`identity-at-link-in-person.patch` on `cb4ba67`). No migration, no API change and no web change.

**Problem:** on "Verify your identity" in the app, a linked beneficiary sends a photo ID and a live selfie. The face service compares them. If they match, the account only reaches `MATCHED`. A System Administrator must then accept the photo ID and approve the identity before the QR pass opens. The beneficiary waits for a second, manual check of something the face service already confirmed.

**What the patch does** (`submitIdentity` in `mobileIdentity.service.js`):
- **When the selfie matches** (liveness and match passed, not simulated), the account is LINKED to an `ACTIVE` record, and the consent and photo ID are valid, the same transaction:
  - sets `identityStatus = APPROVED` directly, not `MATCHED`;
  - marks the photo ID `ACCEPTED`, with the note "Accepted automatically: the beneficiary's live selfie matched this photo ID";
  - adds `identityAutoApproved: true` to the `MOBILE_IDENTITY_COMPARED` audit row.
- After the transaction, it sends the `IDENTITY_APPROVED` notice and the realtime `MOBILE_ACCOUNT_UPDATED` event.
- **When the selfie does not match,** nothing changes: `CORRECTION` with the reason, and the beneficiary retakes the selfie or visits the office.
- **What stays the same:** the Admin's identity review (`POST /mobile-account-requests/:id/identity`) still works for accounts already waiting at `MATCHED` from before this change.

**Tests:**
- `mobileIntake.integration.test.js` passes 8/8 on the local test database. It checks:
  - a matching selfie gives `APPROVED` and `isVerified: true`, accepts the ID and writes the audit field;
  - sending the selfie again is refused, and the Admin queue no longer lists the account;
  - an account waiting at `MATCHED` can still be returned by the Admin, and its retaken selfie verifies it at once;
  - three notices are sent and pushed.
- `mobileClaims.integration.test.js` is updated to expect `APPROVED` after the selfie. It needs a real PostgreSQL database named `garantiyaid_mobile_test` and could not be run here.

**Mobile side:** the app already shows "Identity verified" when the selfie answer is `APPROVED`. The texts that said "after the Admin approves your identity" now say "after your identity is verified". The app's integration tests accept both behaviours, so they pass before and after this patch.

## 15. Live updates for the Program and Distribution Location on My Assistance

**Status:** proposed 2026-12-04, as a prompt (no patch yet). Backend only. No migration, no change to existing API replies, no web change.

**What the app does now** (mobile `src/assistance.ts`, `assistancePrograms`): the blue "Total cash remaining" card on My Assistance shows **Program** and **Distribution Location** instead of the two peso amounts. Both come from replies the server already sends:
- `GET /beneficiaries/me/wallet` → `pickups[]`, each with `program {id, name}` and `location` (the slot venue) of the same allocation and schedule. For each program the app shows the venue of its soonest open pickup.
- `GET /beneficiaries/me/overview` → `enrollments[]`: an `approved` or `active` program with no open pickup shows "Not yet assigned" for the venue.
- With two or more programs, the beneficiary picks one, and the venue follows that program.
- Nothing assigned: "No program assigned" and "Not yet assigned". No values are made up.

**What already reaches the app live:**
- A reschedule to another slot or venue sends `PICKUP_RESCHEDULED`, and a cancelled pickup sends `PICKUP_CANCELLED`. The app reads the wallet again.
- Enrollment decisions send `ENROLLMENT_<STATUS>`. From this change, the app reads both the overview and the wallet, because pickups are listed only for `APPROVED` enrollments.
- A slot's venue cannot be edited on an open event (`updateDistributionSlotSchema` accepts only `capacity`), so the venue changes only through a reschedule.

**Gap 1, a program change has no live event.**
- When staff rename a program, or change its status (paused, inactive), the wallet reply changes too: it filters `program.status = ACTIVE`.
- No event is sent to the beneficiaries, so the app shows the old program until it is refreshed or the tab is reopened.

**Gap 2, allocation cancellation.** Allocations are editable only on `DRAFT` events (`DISTRIBUTION_ALLOCATIONS_NOT_EDITABLE`), so there is no gap today. If cancelling an allocation on an `OPEN` event is ever allowed, call `notifyScheduleChange(distributionId, "CANCELLED", scheduleId)` for that person's schedule.

**Prompt for Bryllando:**

> In garantiyaid-backend, send a silent mobile update when a program changes, so the app's My Assistance card (Program and Distribution Location) refreshes by itself.
>
> 1. In `src/realtime/socket.js`, add `"PROGRAM_UPDATED"` to `MOBILE_UPDATE_TYPES`.
> 2. After a successful `updateProgram` (PATCH `/programs/:programId`) and `updateProgramIntake` (pause or reopen), find the beneficiaries with an `APPROVED` enrollment in that program, and call `publishBeneficiaryEvent(beneficiaryId, { type: "PROGRAM_UPDATED" })` for each.
>    - Send it only when the name, code or status changed.
>    - Send it after the transaction commits, so the app reads the new values.
>    - Do not create an inbox notification or a push for it: it is a refresh signal only, like `MOBILE_ACCOUNT_UPDATED`.
> 3. Do not change any reply shape. The app already reads `pickups[].program` and `pickups[].location` from `GET /beneficiaries/me/wallet`, and `enrollments[]` from `GET /beneficiaries/me/overview`.
> 4. Test: an integration test where a beneficiary with an approved enrollment has a mobile socket open. Rename the program and expect one `PROGRAM_UPDATED` event in the `beneficiary:<id>` room. Pause it and expect another. A beneficiary without an enrollment in that program gets nothing.

**Mobile side:**
- The app already treats every `PROGRAM_*` event as "read the wallet and overview again" (`recordsForUpdate` in `src/realtime.tsx`), so it works as soon as the backend sends it.
- Until then, the card updates when the tab is opened (at most every 15 s), on pull-to-refresh, and on any pickup or enrollment event.
