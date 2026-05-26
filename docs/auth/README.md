# Auth Module

First-party login / logout / session API for staff and admins, built on top of
[Better Auth](../../lib/auth.ts). Better Auth's raw handler is mounted at
`/auth/*` for its own internal flows; this module adds a thin, typed, documented
surface under `/api/auth` for the frontend.

## What it does

- **Email + password login** — `POST /login` via Better Auth's `signInEmail`.
- **Session + JWT** — login forwards the `set-auth-token` / `set-auth-jwt`
  response headers and returns the token in the body, so the client can use the
  bearer-JWT flow that the shared guard ([auth-guard.ts](../../lib/auth-guard.ts))
  verifies against the JWKS endpoint.
- **Logout** — `POST /logout` ends the current session.
- **Current session** — `GET /me` resolves the session + user for the bearer token.
- **Fresh JWT** — `GET /token` mints a new JWT for the current session, so a
  client can refresh an expired bearer token without re-entering credentials.
- **Self-service sessions** — `GET /sessions` lists, `DELETE /sessions/:token`
  revokes the current user's sessions.

## Public vs. private routes

| Visibility  | Routes                                                                              | Auth               |
| ----------- | ----------------------------------------------------------------------------------- | ------------------ |
| **Public**  | `POST /login`                                                                       | none               |
| **Private** | `POST /logout`, `GET /me`, `GET /token`, `GET /sessions`, `DELETE /sessions/:token` | Bearer JWT session |

Private routes use the shared `authenticated()` guard
([src/lib/auth-guard.ts](../../lib/auth-guard.ts)) — a missing/invalid bearer
token returns `401`.

See [api.md](./api.md) for the full endpoint reference.

## Login flow (bearer JWT)

```
Client                              Backend                         Better Auth
  |  POST /api/auth/login              |                                |
  |  { email, password }              |                                |
  |---------------------------------->|  signInEmail (returnHeaders)   |
  |                                   |------------------------------->|
  |                                   |  { headers, { token, user } }  |
  |                                   |<-------------------------------|
  |  200 { token, user }              |                                |
  |  + set-auth-token / set-auth-jwt  |                                |
  |<----------------------------------|                                |
  |                                                                    |
  |  GET /api/auth/me                                                  |
  |  Authorization: Bearer <jwt>                                       |
  |---------------------------------->|  getSession (verifies session) |
  |  200 { session, user }            |                                |
  |<----------------------------------|                                |
```

The service never touches the users/sessions tables directly — every call goes
through `auth.api.*`, forwarding the request `headers` so Better Auth runs its
own validation, hashing, and session checks.

## Source layout

| File                                                  | Responsibility                                                      |
| ----------------------------------------------------- | ------------------------------------------------------------------- |
| [auth.module.ts](../../modules/auth/auth.module.ts)   | Elysia routes, TypeBox validation, header forwarding, error mapping |
| [auth.service.ts](../../modules/auth/auth.service.ts) | Thin wrappers over `auth.api.*` (login, logout, session)            |
| [auth.ts](../../lib/auth.ts)                          | Better Auth instance + plugins                                      |
| [auth-guard.ts](../../lib/auth-guard.ts)              | Bearer-JWT verification guard (`authenticated`)                     |

Related docs: [api.md](./api.md)
