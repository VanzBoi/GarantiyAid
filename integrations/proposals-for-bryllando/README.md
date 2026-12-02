# Backend and web proposals for the beneficiary app

**For:** Bryllando, owner of `garantiyaid-backend` and `garantiyaid-frontend`.

**Status (2 December 2026, evening):**
- **Merged and deployed:** proposals 1 and 2, in backend `07a1495` and web `71a1f35`, running on Railway.
  - The mobile integration suite (11 pass) and the transfer test pass against `07a1495`.
  - Android emulator runs of the ₱1,000 pickup and of the move to a new number pass.
  - Still open from proposal 1: the `pickup_updates` server feature. Without it the app keeps its 10-second check until the first live pickup update arrives.
- **Waiting for review:** proposal 5. Proposals 3 and 4 are designs only.

**Checked against:**
- backend `main` at `ef75d45` ("Add program funding and archive controls and expose identity review evidence");
- web `main` at `6a43e34` ("Refine identity review and add program funding, intake, and recovery controls").

| # | Proposal | What changes | Ready |
|---|---|---|---|
| 1 | Pickup live updates and handover notice | Backend, 3 files | Patch and tests |
| 2 | Move a beneficiary record to a new mobile number | Backend and web | Patches and tests |
| 3 | Program details for the app | Backend, 1 file | Design only |
| 4 | Raw notice type on mobile notices | Backend, 1 file | Design only |
| 5 | How each pickup checks the beneficiary, and one API quota per signed-in phone | Backend, 2 files and 1 test | Patch and tests |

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

**Patch:** `mobile-pickup-checks-and-session-quota.patch`. It applies cleanly on `ef75d45`, and Proposal 1 still applies after it.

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
