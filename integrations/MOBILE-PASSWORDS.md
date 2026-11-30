# Password sign-in for the mobile app

Beneficiaries can now set a password after they verify their number with a texted code. After that, they sign in with their number and password instead of waiting for a new code. Code sign-in still works.

Patch: `shared-backend/mobile-passwords.patch` (applies to `main` at `43f864c`).

## What it adds

| Route | Body | Result |
|---|---|---|
| `POST /api/v1/mobile/auth/password/login` | `{ contactNumber, password }` | The same session as `/auth/otp/verify` |
| `PUT /api/v1/mobile/beneficiaries/me/password` | `{ newPassword, currentPassword? }` | The profile, now with `hasPassword: true` |
| `POST /api/v1/mobile/auth/password/reset/request` | `{ contactNumber }` | Texts a code (OTP purpose `reset`) |
| `POST /api/v1/mobile/auth/password/reset` | `{ contactNumber, code, newPassword }` | `{ passwordReset: true }` |

- Passwords must have 8–128 characters, including at least one letter and one number, within bcrypt's 72-byte limit. They are hashed with bcrypt (cost 12), the same as staff passwords.
- `PUT …/password` works before the office links the account. It needs the current password once one is set. Changing the password signs out the account's other sessions.
- Five wrong passwords lock password sign-in for 15 minutes. A reset unlocks it and signs out every session.
- An unknown number, a wrong password, and an account without a password all return `401 INVALID_CREDENTIALS`.
- The mobile profile gains `hasPassword`. The phone account gains `password_hash`, `failed_password_attempts` and `password_locked_until`, through migration `20261201020000_mobile_account_passwords`.
- `mobile.service.js` now shares `consumeMobileOtp` and `issueMobileSession` between code sign-in and the new routes. Code sign-in behaves as before.

## Deploy

```sh
git apply mobile-passwords.patch
npx prisma generate
npm test   # 515 pass
```

Deploy as usual; the migration runs with your deploy. After the backend is live, the app update can be published.

## Tested

- `npm test` in the backend passes: 515 tests, 0 failures.
- The mobile integration test `test/shared-password.integration.cjs` runs the app's API client against this backend. It covers sign-up by code, saving a password, password log in, changing the password (which signs out the other session), the lock after five wrong tries, reset by code, and code log in still working. The program-application, claim-pass and intake tests also still pass.
