# Program applications from the mobile app

A beneficiary chooses an assistance program in the app and sends the photo ID, live selfie and supporting documents. They can choose it in the registration request, or after linking under **Documents → Choose a program and apply**.

- When staff link the account and every required document is on the record, the application goes to **Enrollments** as a `PENDING` enrollment for review. It has `source = MOBILE` and no staff submitter, so any reviewer can review it. Admins and DSWD staff get a `MOBILE_ENROLLMENT_SUBMITTED` notification.
- When documents are missing, the link still completes. The app lists what is missing, and the enrollment is created as soon as the beneficiary uploads the last document. Staff still approve the enrollment.
- Staff see the chosen program on the mobile request, including which required documents the request includes. They add only what is missing or extra.

## Patches

| Repo | Patch | Changes |
|---|---|---|
| garantiyaid-backend | `shared-backend/mobile-program-applications.patch` | New `mobile_program_applications` table. `enrollments.submitted_by` becomes nullable and `enrollments.source` is added. New routes `GET /mobile/programs`, `GET` and `POST /mobile/program-applications`. A registration intake can carry `programId`. Applications advance when staff link the account and when the app uploads a document. |
| garantiyaid-frontend | `shared-frontend/mobile-program-applications.patch` | The mobile request review shows "Program applied for in the app". An enrollment submitted from the app shows "Submitted by: Beneficiary · mobile app". |

Both patches apply to `main` (backend `96fd37d`, frontend `f178788`).

## Deploy (backend first)

```sh
git apply mobile-program-applications.patch
npm run prisma:migrate:deploy   # against the Railway database, before or with the deploy
npx prisma generate
npm test
```

Then apply the frontend patch and deploy the web app. Publish the mobile update only after the backend is live. Until then, the app's Program step reports that programs could not be loaded.

## Tested

- Backend `npm test` passes: 515 tests, 0 failures. Two link-decision mocks now include the new table.
- Frontend `npm test` passes: 330 tests. `oxlint` is clean and `vite build` succeeds.
- Mobile `test/shared-program-applications.integration.cjs` runs the app's real API client against this backend. The program chosen at registration waits for the link and then for the missing certificate. It becomes a `MOBILE` `PENDING` enrollment, and the reviewer is notified and starts the review. A second application from Documents is also covered.
