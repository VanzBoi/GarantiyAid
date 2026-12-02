# Beneficiary notices, phone alerts and live updates

When staff change something about a beneficiary, the mobile app now hears about it in three ways:

- **Notice:** an in-app notice in the beneficiary's notification history.
- **Phone alert:** an Android push alert, only for phones that turned alerts on.
- **Live update:** the open app reads the changed records at once, over Socket.IO.

All three are sent after the staff change is saved. None of them can make a staff request fail.

Status (2 December 2026): the team merged these three patches into `main` as `31daa13`. That commit also adds physical cash and goods pickups. Production runs it, so nothing below needs to be applied again.

One small patch remains: `proposals-for-bryllando/mobile-pickup-fixes.patch` (rebased and checked on `0437366`; see `proposals-for-bryllando/README.md`).

1. **Live updates for pickups.** It adds `CASH_PICKUP_CREDITED`, `CASH_PICKUP_COMPLETED`, `PICKUP_RESCHEDULED` and `PICKUP_CANCELLED` to the live-update types in `src/realtime/socket.js`. Without it, the open app is not told when DSWD authorizes cash or staff record a cash handover. The app works around this by re-reading its records while a pickup is under way.
2. **Handover notice text.** It names the event in the handover notice. Today the notice reads "handed over for undefined".

Backend `npm test` with it: 537 pass, 0 fail.

The original notes follow.

Patch: `shared-backend/mobile-beneficiary-updates.patch`. Apply the patches to `main` (`a44c3df`, with simulated GCash payouts) in this order:

1. `mobile-smsgate.patch`: SMS codes through SMSGate. Production lost this fix when `a44c3df` was deployed from GitHub on 1 December at 23:33.
2. `mobile-wallet-actions.patch`: wallet creation and transfers. Transfers cannot spend an amount reserved for a payout.
3. `mobile-beneficiary-updates.patch`

All three were checked to apply in order on `a44c3df`.

## What staff do and what the beneficiary gets

Only beneficiaries whose phone account the office **linked** are told. Each event is told once: a replayed or repeated staff action adds no second notice. The texts are in English and Bisaya, in `mobileNotifications.service.js`.

| Staff action (existing route) | Notice type |
|---|---|
| Start review, request a correction, approve or reject an enrollment | `ENROLLMENT_FOR_VALIDATION`, `ENROLLMENT_NEEDS_CORRECTION`, `ENROLLMENT_APPROVED`, `ENROLLMENT_REJECTED` |
| Open a distribution, or create, generate or confirm schedules at an open one | `SCHEDULE_PUBLISHED` |
| Reschedule or reactivate a schedule | `SCHEDULE_CHANGED` |
| Cancel a schedule | `SCHEDULE_CANCELLED` |
| Verify a claim (QR, face, signature or manual review) | `CLAIM_VERIFIED` |
| Verify a claim at a wallet-paid event, or credit it later | `BENEFIT_CREDITED_SIMULATED` |
| Reverse a credit | `BENEFIT_REVERSED_SIMULATED` |
| Record a physical release | `ASSISTANCE_RELEASED` |
| A beneficiary sends a simulated transfer (mobile route) | `TRANSFER_RECEIVED_SIMULATED`, for the recipient |
| DSWD approves a simulated GCash payout (web) | `SIMULATED_PAYOUT_COMPLETED`. The payout service already saves this notice; the patch adds the phone alert and the live update. |

The hooks sit in the existing realtime publishers (`src/realtime/publishers.js`) and in the enrollment review handlers. No staff route changed its request or response.

## Live updates (Socket.IO)

- **Namespace:** `/mobile` on the existing Socket.IO server. The client sends `auth: { token: "<mobile session token>" }`.
- **Isolation:** the socket joins only `beneficiary:<id>` and `mobile-session:<id>`. It never joins a staff room and never receives a staff event.
- **Event:** `beneficiary.updated`, with `{ type, notificationId, claimId, distributionId, scheduleId }`. It carries no names, amounts or notes; the app reads the records through the normal routes.
- **Closing:** logout closes the session's sockets. A socket also closes when its session expires.
- **Clients:** a client cannot publish; anything it sends gets `realtime.error`.

## Phone alerts (Expo push → FCM)

- **Routes:** `GET`, `PUT` and `DELETE /api/v1/mobile/beneficiaries/me/push-device`. Each registration belongs to one signed-in session; the token is never returned.
- **Token storage:** the device token is encrypted with `FIELD_ENCRYPTION_KEY`. A keyed hash makes sure one phone has one owner.
- **Sending:** a dispatcher in the API process sends queued alerts through the Expo push service, retries, and reads receipts. A phone whose token is no longer valid is turned off.
- **Lock-screen text:** always generic ("You have a new account update…") in the chosen language. It has no names, programs, amounts or places.
- **Logout:** removes the session's registration in the same transaction.

## The profile now lists the server's features

`GET /beneficiaries/me` and the sign-in responses include `serverFeatures: ["notifications", "push_device", "realtime"]`. The app uses alerts and live updates only when they are listed, so one APK works with patched and unpatched servers.

## Deploy

```sh
git apply mobile-smsgate.patch mobile-wallet-actions.patch mobile-beneficiary-updates.patch
npx prisma migrate deploy   # adds 20261202010000_mobile_push_devices (two new tables, nothing changed)
npm test                    # 536 pass, 0 fail, 13 skipped on the patched tree
```

**Environment (Railway, API service):**

| Variable | Value | Needed for |
|---|---|---|
| `MOBILE_PUSH_MODE` | `EXPO` (default `DISABLED`) | Phone alerts. Notices and live updates work without it. |
| `MOBILE_PUSH_EXPO_ACCESS_TOKEN` | Only if "enhanced push security" is on for the Expo project | Phone alerts |
| `MOBILE_AUTH_SECRET`, `FIELD_ENCRYPTION_KEY` | Already set | Phone alerts (token protection) |

The Expo project also needs its FCM V1 service-account key uploaded to EAS (`eas credentials` → Android → Push Notifications). The app already ships `google-services.json`.

## Migration

`20261202010000_mobile_push_devices` creates `beneficiary_mobile_push_devices` and `beneficiary_mobile_push_deliveries`. Both are new; no existing table or row changes. Notices use the existing `notifications` table (`channel = IN_APP`, `status = SENT`).

## Tested

- **Backend:** `npm test` on the patched tree: 536 pass, 0 fail. The new `test/mobileUpdates.test.js` covers:
  - namespace isolation: no staff events, and only the person's own updates;
  - rejected tokens and client publishing;
  - logout closing the socket;
  - one notice per event key, only for linked accounts;
  - a database failure that never fails the staff request.

  `test/mobile-push.test.js` covers the dispatcher.
- **Mobile, against the patched backend on a local test database** (`mobile/test/shared-updates.integration.cjs`):
  - Two linked beneficiaries, with a real Socket.IO client.
  - Schedule published, saved twice: one notice.
  - QR verified at a wallet event: credit notice.
  - Transfer: notice for the recipient.
  - Enrollment start-review and request-correction through the staff routes.
  - Each person got only their own live updates, and the notification history came back in both languages.
  - The push dispatcher sent one generic alert to the registered token, through a fake provider.
  - Logout closed the socket and removed the registration.
- **Not tested:** a real push alert on a phone (needs `MOBILE_PUSH_MODE=EXPO`, the FCM key on EAS, and a phone), and live updates over Railway's network.
