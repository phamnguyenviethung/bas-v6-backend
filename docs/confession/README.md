# Confession Module

Anonymous confession posting with attached images/videos on Cloudinary, plus
backend tracking via FingerprintJS — posts stay anonymous to other users while
the server can still rate-limit and trace abuse.

## What it does

- **Text confessions** — required content, at least 100 characters.
- **Media attachments** — up to 10 images/videos per post, stored on Cloudinary.
  Images ≤ 10 MB; videos ≤ 100 MB and ≤ 60 s.
- **Anonymous tracking** — each post records a FingerprintJS `visitorId`, a
  salted SHA-256 hash of the client IP, and the user agent. None of this is
  exposed to other users.
- **Rate limiting** — at most 5 posts per 10 minutes per visitor/IP.
- **Moderation-ready** — every confession carries a `status`
  (`pending | published | hidden | rejected`); new posts default to `published`.

## Public vs. private routes

| Visibility  | Routes                                                          | Auth               |
| ----------- | --------------------------------------------------------------- | ------------------ |
| **Public**  | `POST /upload/signature`, `POST /upload`, `POST /`, `GET /mine` | none               |
| **Private** | `GET /` (feed), `GET /:id`                                      | Bearer JWT session |

Sending a confession and reading back your own posts (by fingerprint) are public.
Browsing the global feed and opening a single confession require a logged-in
session via the shared `authenticated()` guard ([src/lib/auth-guard.ts](../../lib/auth-guard.ts)).

See [api.md](./api.md) for the full endpoint reference.

## Upload flow (direct, signed)

Files are uploaded **directly from the client to Cloudinary** — the backend never
streams file bytes, which keeps it fast and cheap. The backend only signs the
upload and later verifies the resulting asset.

For local development, `POST /upload` can mimic that client upload step by
accepting `multipart/form-data` files and uploading them through the backend. It
is disabled unless `NODE_ENV=development`.

```
Client                         Backend                        Cloudinary
  |   POST /upload/signature       |                                |
  |------------------------------->|                                |
  |   { signature, timestamp,      |                                |
  |     apiKey, cloudName, folder }|                                |
  |<-------------------------------|                                |
  |                                                                 |
  |   POST <cloudinary upload> (file + signed params)               |
  |---------------------------------------------------------------->|
  |                          { public_id, ... }                     |
  |<----------------------------------------------------------------|
  |                                                                 |
  |   POST /  { content, media:[{ publicId, type }], visitorId }    |
  |------------------------------->|                                |
  |                                |  resource(publicId)  (verify)  |
  |                                |------------------------------->|
  |                                |  real bytes/dims/duration      |
  |                                |<-------------------------------|
  |                                |  enforce limits, persist (tx)  |
  |   201 { confession + media }   |                                |
  |<-------------------------------|                                |
```

The backend re-reads each asset's real metadata from Cloudinary
(`verifyAndFetchAsset`) and enforces size/duration limits on the **server-fetched**
values — client-supplied metadata is never trusted. If anything fails, already
uploaded assets are deleted best-effort (`deleteAssets`) so no orphans linger.

## Source layout

| File                                                                        | Responsibility                                                 |
| --------------------------------------------------------------------------- | -------------------------------------------------------------- |
| [confession.module.ts](../../modules/confession/confession.module.ts)       | Elysia routes, TypeBox validation, error mapping               |
| [confession.service.ts](../../modules/confession/confession.service.ts)     | Business logic: create, list (cursor), get, media verification |
| [confession.tracking.ts](../../modules/confession/confession.tracking.ts)   | Fingerprint extraction, IP hashing, rate limiting              |
| [confession.constants.ts](../../modules/confession/confession.constants.ts) | Limits and rate-limit configuration                            |
| [cloudinary.ts](../../lib/cloudinary.ts)                                    | Cloudinary SDK config + sign/verify/delete helpers             |

Related docs: [api.md](./api.md) · [data-model.md](./data-model.md) · [testing.md](./testing.md)
