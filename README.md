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
- `/api/staff`: Super Admin-only account/profile CRUD and typed filters.
- `/api/staff/me`: current active identity, profile, roles, `isSuperAdmin` and effective `permissions`.
- `GET /api/permissions`: static permission catalogue (code, name, description, implied codes).
- `PUT /api/staff/:id/roles`: replace all role assignments.
- `/api/roles`: Super Admin-only role CRUD; create/update accept `permissions[]`. Role codes are immutable; system roles cannot be removed.

New submissions start pending and appear in the public feed after approval. Reading CFS needs `confessions:read`; every CFS write needs `confessions:manage`.
Frontend clients are generated from these response schemas with Orval in the frontend repository.

## MCP server

The Streamable HTTP MCP endpoint runs inside this API process at `POST /mcp` (stateless, no separate service or port).
Authenticate with a staff account: send the personal key (`cfs_pat_…`, from `POST /api/staff/me/mcp-key/regenerate`) in an
`apiKey` header. A dashboard session cookie or `Authorization: Bearer` JWT also works. Each tool re-checks `confessions:read` / `confessions:manage` for that account.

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
The `roles` catalogue and `staff_roles` join allow multiple roles without a hierarchy. Roles carry permissions
via `role_permissions`; a user's permissions are the union over all roles. Role names (including `admin`) grant nothing.

| Permission           | Grants                                                                                        |
| -------------------- | --------------------------------------------------------------------------------------------- |
| `confessions:read`   | View CFS, history, analytics and categories (read-only)                                       |
| `confessions:manage` | Everything in read, plus approve, change status, assign categories, re-classify, AI highlight |
| `content:manage`     | View and manage FAQs                                                                          |

`users.is_super_admin` bypasses all role/permission checks and is the only way to manage staff, roles, CFS categories
(CRUD) and site appearance. Permissions are loaded from the database on every request, so cookie and JWT holders see
changes immediately. Grant access by creating a role with permissions, assigning it to a user, or setting the flag
via `PATCH /api/staff/:id` (`isSuperAdmin`). The last active Super Admin cannot be removed, locked or unflagged,
and nobody can unflag themselves. Local bootstrap: `scripts/create-admin.ts` creates a Super Admin.
Migration `0009` promotes existing `admin`-role users to Super Admin and gives `staff` the read permission only.
Existing legacy role/ban columns are retained but ignored.

`POST /api/staff` accepts `{ name, email, password?, profile?, roleIds? }`; omitted roles default to staff,
an empty role list gives no workspace permission, and an omitted password creates a Google-only account.
`PATCH /api/staff/:id` accepts only `{ name?, email?, profile? }`. Changing email clears its verification and
unlinks Google so the previous Google identity cannot keep access under a newly allowlisted address.
Self-deletion, self-deactivation and self-role changes are denied. Access-changing writes use a transaction lock
and recheck the acting Super Admin to prevent concurrent privilege changes bypassing these checks.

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

## Confession categories and AI classification

Run `bun run db:migrate` before starting the updated API. Migration `0005` adds category,
assignment and classification-outbox tables without queueing old confessions or seeding categories.
Administrators create categories on dashboard `/categories`; a useful description defines the topic for AI.
Staff and administrators can edit a confession's categories or request classification again from moderation.
Existing inactive assignments remain visible; a category in use can be deactivated but cannot be deleted.

New submissions atomically create a `pending` confession and classification task. The API returns without
waiting for Redis or AI. An in-process BullMQ worker and a dispatcher (startup and every five seconds) recover
pending tasks from PostgreSQL. Configure `REDIS_URL` to enable the runtime; without it the outbox is retained
and the API logs a warning. Redis outages likewise leave submissions accepted and recoverable.

Configure these backend-only variables (see `.env.example`):

| Variable                              | Default                                                     |
| ------------------------------------- | ----------------------------------------------------------- |
| `NODE_ENV`                            | `development`; also accepts `test`, `staging`, `production` |
| `REDIS_URL`                           | Required to run the queue, e.g. `redis://127.0.0.1:6379`    |
| `OPENROUTER_API_KEY`                  | Required to call AI                                         |
| `OPENROUTER_MODEL`                    | `openai/gpt-6-luna-decisions`                               |
| `OPENROUTER_FALLBACK_MODEL`           | `typesafe/jev-1.14`; empty disables fallback                |
| `OPENROUTER_HIGHLIGHT_MODEL`          | `openai/gpt-6-luna`; model for AI summary and highlight     |
| `OPENROUTER_HIGHLIGHT_FALLBACK_MODEL` | `google/gemini-2.5-flash-lite`; empty disables fallback     |
| `CFS_CATEGORY_THRESHOLD`              | `0.7`, inclusive, in `[0,1]`                                |
| `CFS_CLASSIFICATION_CONCURRENCY`      | `2` per API instance                                        |
| `CFS_CLASSIFICATION_TIMEOUT_MS`       | `30000` per model, including all chunks                     |
| `CFS_CLASSIFICATION_ATTEMPTS`         | `3`, exponential backoff beginning at two seconds           |

The queue name is `confession-classification`. Its BullMQ prefix is always **`bas:v6:${NODE_ENV}`**;
there is no separate environment/prefix variable and an unsupported `NODE_ENV` fails startup.
Producer connections fail promptly, while worker connections reconnect until Redis returns.
Use matching `NODE_ENV`/`REDIS_URL` across replicas of one environment and distinct database configuration
for each environment. Docker defaults to `production`; override with `-e NODE_ENV=staging` for staging.
Configure Redis with persistence (AOF) and `maxmemory-policy noeviction`. For a local Redis service:

```sh
docker compose -f compose.redis.yml up -d
```

The OpenRouter SDK uses its Decisions endpoint (`alpha.decisions.create`), not chat completions.
The primary model is Luna; `typesafe/jev-1.14` is the default fallback. Model access/not-found errors
(403/404), network/timeouts, 429/5xx and invalid decisions trigger one complete attempt on the fallback
within the same BullMQ attempt. Authentication (401), credit (402) and input errors do not trigger fallback.
The effective successful model is recorded on the task; probabilities from different models are never mixed.
Fallback gets its own timeout, so a job attempt can take twice the configured model timeout.

Each active category becomes an independent `noul` question, in batches of at most 200.
Only confession text and category definitions are sent; visitor IDs, IP hashes, user agents and media are omitted.
All decisions must be valid probabilities before any assignments are applied. Categories are rechecked as active
when results commit. No matching categories is a successful empty assignment; no active categories skips AI.
The moderation response exposes status/source, model, attempt count, sanitized error and completion time.
Public confession responses expose category summaries only.

A manual edit advances the task generation so in-flight or duplicated AI jobs cannot overwrite it.
A requested rerun retains current assignments until its successful result replaces them. Retry requests reuse
pending work; permanent provider/auth/credit errors fail immediately, transient errors exhaust bounded retries.
Completed/failed BullMQ records have bounded retention; PostgreSQL retains the current task and assignments.
Inspect pending/failed counts in PostgreSQL and sanitized backend warnings when troubleshooting.

```sh
bun run test:classification:integration
```

This creates/drops a local PostgreSQL database and a disposable Docker Redis with persistence/noeviction.
It covers outage recovery, restart, two worker instances, duplicate delivery, transaction rollback,
manual-edit/deactivation races, retries and environment isolation. AI is injected and is **not a live Luna test**.
Unit tests additionally validate the actual SDK request shape with a local HTTP double.

To explicitly test real Luna inference using your configured OpenRouter key:

```sh
bun run test:classification:live
```

This opt-in command makes billable requests with synthetic Vietnamese text, validates the configured
Redis connection, and exercises public submission → BullMQ → live Decisions → PostgreSQL → Mine.
It uses a disposable database/Redis container and cleans up fixtures on success or failure. It checks
single-category, multiple-category and no-match examples, and excludes an inactive category from requests.
The key must have access to the primary or fallback Decisions model. A valid key can still receive a
provider/project permission error for Luna; the smoke test verifies the fallback when configured. The smoke test stops on a provider failure and reports all semantic mismatches with sanitized diagnostics.
