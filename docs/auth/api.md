# Auth API Reference

Base path: `/api/auth`

All request/response bodies are JSON. Validation is enforced by TypeBox schemas in
[auth.module.ts](../../modules/auth/auth.module.ts); violations return `422` with
Elysia's validation error shape.

## Error shape

Better Auth `APIError`s are mapped to `{ "message": string }`:

| Status | When                                                       |
| ------ | ---------------------------------------------------------- |
| `401`  | Invalid credentials; private route without a valid session |
| `422`  | Body/param validation failure                              |
| `500`  | Unexpected server error                                    |

---

## POST /login

**Public.** Sign in with email and password.

**Request body:**

```json
{
  "email": "string (email, required)",
  "password": "string (required)",
  "rememberMe": "boolean (optional, default true)"
}
```

**Response `200`:**

```json
{
  "token": "<session token>",
  "user": {
    "id": "uuid",
    "email": "staff@example.com",
    "name": "Staff",
    "role": "staff"
  }
}
```

The response also carries the bearer credentials as headers:

| Header           | Purpose                                                                   |
| ---------------- | ------------------------------------------------------------------------- |
| `set-auth-token` | Better Auth session token                                                 |
| `set-auth-jwt`   | Signed JWT for the bearer flow ([auth-guard.ts](../../lib/auth-guard.ts)) |

Send the JWT on subsequent private requests as `Authorization: Bearer <jwt>`.

**Errors:** `401` (invalid email or password), `422` (validation).

---

## POST /logout

**Private (requires session).** End the current session.

**Request:** no body. Send `Authorization: Bearer <jwt>`.

**Response `200`:** `{ "success": true }`

**Errors:** `401` without a valid session.

---

## GET /me

**Private (requires session).** Resolve the current session + user.

**Response `200`:**

```json
{
  "session": { "id": "...", "userId": "...", "expiresAt": "..." },
  "user": { "id": "...", "email": "...", "role": "..." }
}
```

**Errors:** `401` without a valid session.

---

## GET /token

**Private (requires session).** Mint a fresh JWT for the current session — use it
to refresh an expired bearer token without re-entering credentials.

**Request:** no body. Send `Authorization: Bearer <jwt>`.

**Response `200`:** `{ "token": "<jwt>" }`

**Errors:** `401` without a valid session.

---

## GET /sessions

**Private (requires session).** List the current user's active sessions.

**Response `200`:** an array of session objects.

**Errors:** `401` without a valid session.

---

## DELETE /sessions/:token

**Private (requires session).** Revoke one of the current user's sessions by token.

**Path params:**
| Param | Type | Notes |
| ----- | ---- | ----- |
| `token` | string | The session token to revoke (required) |

**Response `200`:** `{ "status": true }`

**Errors:** `401` without a valid session; `422` on an empty token.
