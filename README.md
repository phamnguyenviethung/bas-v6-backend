# BAS v6 Backend

Elysia + Better Auth + Drizzle/Postgres API for the public Confessions app and internal dashboard.

## Local setup

```sh
bun install
bun run db:migrate
bun run dev
```

Development reads `.env.local`. Configure `DATABASE_URL`, `BETTER_AUTH_URL` (for example `http://localhost:3344`),
`BETTER_AUTH_SECRET`, `DASHBOARD_URL` (default `http://localhost:5235`), and the existing Cloudinary/IP-hashing settings.
`DASHBOARD_URL` is both a CORS credential origin and a Better Auth trusted origin; set it to the real dashboard origin in deployment.
Serve the dashboard and API on the same site or behind a reverse proxy for reliable session cookies.

Swagger UI is at `/openapi`; the schema is at `/openapi/json`.

## Initial administrator

Public email/password and social signup are disabled. Provision an administrator from a trusted terminal:

```sh
bun run staff:create-admin
# For a different environment:
bun --env-file=<your-env-file> scripts/create-admin.ts
```

The command prompts for name, email and a hidden password, hashes credentials through Better Auth,
and closes the database connection. It does not expose an HTTP bootstrap endpoint. Use an existing administrator
in the dashboard to create later staff accounts and manage their access.

## Dashboard API

- `/api/auth/*`: Better Auth login, session and logout. Cookie sessions are supported alongside existing JWT clients.
- `/api/admin/confessions`: staff/admin review across all statuses, search and cursor pagination.
- `/api/admin/confessions/summary`: live status counts.
- `POST /api/admin/confessions/approve`: approve up to 20 pending confessions at once; all status changes and audit entries commit together.
- `/api/admin/confessions/:id`: full moderation detail; `/status` updates and `/history` reads the audit trail.
- `/api/staff`: admin-only account/profile CRUD and typed filters.
- `/api/staff/me`: current active staff identity, profile and live roles.
- `PUT /api/staff/:id/roles`: replace all role assignments.
- `/api/roles`: admin-only role catalogue CRUD. Role codes are immutable; system roles cannot be removed.

New submissions start pending and appear in the public feed after approval. The existing status/history endpoints also require staff/admin roles.
Frontend clients are generated from these response schemas with Orval in the frontend repository.

## Verify

```sh
bun run type-check
bun test
bun run test:integration
bun run build
```

Unit tests use database/auth/Cloudinary doubles; the confession and session-resolver coverage gate stays at 100%.
`test:integration` creates and drops disposable databases on a local PostgreSQL server (requires CREATE DATABASE).
It exercises migrations from empty and legacy schemas, real password/cookie/JWT authentication, Google callbacks
with signed fixture ID tokens and mocked Google HTTP endpoints, live authorization, and transaction rollback.
It does not exercise a live Google account or replace checks against configured external services.

## Staff profiles, roles and login

Better Auth and its Drizzle adapter are pinned to 1.7.16. Identity stays in `users`/`accounts`;
`staff_profiles` owns optional positive `generation`, date-only `dob`, nullable `sex` (`male`, `female`, `other`),
`isActive` (default true), and `workingStatus` (`active`/`inactive`, default active). Work status does not lock login.
The `roles` catalogue and `staff_roles` join allow multiple roles without a hierarchy or role level.
Only `admin` and `staff` currently grant permissions: admin manages people/roles and moderation, staff moderates.
Custom role codes carry no access until supported in code. Existing legacy role/ban columns are retained but ignored.

`POST /api/staff` accepts `{ name, email, password?, profile?, roleIds? }`; omitted roles default to staff,
an empty role list gives no workspace permission, and an omitted password creates a Google-only account.
`PATCH /api/staff/:id` accepts only `{ name?, email?, profile? }`. Changing email clears its verification and
unlinks Google so the previous Google identity cannot keep access under a newly allowlisted address.
Self-deletion, self-deactivation and self-role changes are denied. Access-changing writes use a transaction lock
and recheck the acting admin to prevent concurrent privilege changes bypassing these checks.

Sessions live only in an encrypted HttpOnly cookie for a fixed eight hours, without rolling renewal.
The adapter never persists session data, including through transaction or atomic adapter methods.
Logout clears the browser cookie; individual copied tokens cannot be revoked before expiry.
Protected requests read the profile and role assignments from PostgreSQL every time, so deactivation, deletion
or role changes take effect for existing cookies and JWTs on the next request. A database failure denies access.
Session-management and unused stateful self-service auth endpoints are disabled; the library is not patched.

Google requires `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET`. Register
`<BETTER_AUTH_URL>/api/auth/callback/google` as an authorized redirect URI in Google Cloud.
The dashboard shows a Google button next to email/password login. Only a verified Google email matching a
pre-provisioned active staff account can link/sign in; public signup stays disabled. Local email verification
is not required for these admin-provisioned records, but Google email verification is always required.

## Database rollout

`bun run db:migrate` reads `.env.local`; for another environment run
`bun --env-file=<your-env-file> scripts/migrate.ts`. The migration runner serializes migration processes,
checks for duplicate provider/account keys, and applies Drizzle's migration journal. The initial additive
baseline adopts existing `db:push` installations or creates the original tables on an empty database.
The following migration adds profiles/roles, backfills all existing users and comma-separated role assignments,
preserves effective account bans and account/password rows, and deletes old sessions. Staff with no legacy role
remain without roles. The last migration enforces unique provider/account identities. Review a backup first;
apply the schema before deploying the coordinated backend/dashboard change. Existing sessions require login again.

## Required dashboard onboarding

Run `bun run db:migrate` before deploying. Existing profiles and new accounts start with
`onboardingCompleted=false`; every user (including administrators) completes onboarding once.
Authentication still works, and `GET /api/staff/me` is available, but workspace APIs return
`403` with `code: ONBOARDING_REQUIRED` until completion. The flag is checked live for cookies and JWTs.

- `POST /api/staff/me/onboarding`: save required full name/nickname, optional description (1,000 characters),
  optional avatar and birth date/sex. Separate `dobUndisclosed` and `sexUndisclosed` booleans clear hidden values.
  The name/profile/image/flag/timestamp are saved atomically. Valid retries return the completed profile without overwriting it.
- `POST /api/staff/me/avatar`: authenticated multipart `file` upload for users still onboarding. Accept JPG,
  PNG or WebP up to 5 MB, validate the image signature, and store a normalized 512×512 WebP in Cloudinary.
  Completion verifies the uploaded asset's owner prefix and server-fetched metadata. The avatar folder is
  configured with **`CLOUDINARY_AVATAR_UPLOAD_FOLDER`** (default `bas/staff-avatars`), with a per-user subfolder.
  Reuse the existing `CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY` and `CLOUDINARY_API_SECRET` settings.
- `POST /api/staff/import`: admin-only `{ emails: string[] }`, 1–100 emails. Trim/lowercase/deduplicate input,
  skip existing identities and create Google-only staff accounts in one transaction. No password, invitation,
  name, nickname or demographic fields are required for import. Users fill these in during onboarding.

The onboarding body cannot grant roles, change the login email, enable accounts or mark somebody else complete.
The admin staff editor intentionally cannot reset the completion flag. DiceBear selections use an allowlist of
`notionists`, `lorelei` and `shapes`, with an opaque seed; uploaded avatars must belong to the current staff member.
