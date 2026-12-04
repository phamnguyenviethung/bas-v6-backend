# Confession API Reference

Base path: `/api/confessions`

All request/response bodies are JSON. Validation is enforced by TypeBox schemas in
[confession.module.ts](../../modules/confession/confession.module.ts); violations
return `422` with Elysia's validation error shape.

## Limits

From [confession.constants.ts](../../modules/confession/confession.constants.ts):

| Rule                     | Value                                 |
| ------------------------ | ------------------------------------- |
| Content length           | at least 100 characters (required)    |
| Max media per confession | 10                                    |
| Max image size           | 10 MB                                 |
| Max video size           | 100 MB                                |
| Max video duration       | 60 s                                  |
| Page size                | default 20, max 50                    |
| Rate limit               | 5 posts / 10 minutes per visitor + IP |

## Error shape

Service and rate-limit errors are mapped to `{ "message": string }`:

| Status | When                                                               |
| ------ | ------------------------------------------------------------------ |
| `400`  | Invalid cursor; `GET /mine` without a visitorId                    |
| `401`  | Private route without a valid session                              |
| `404`  | Confession not found (or not published)                            |
| `422`  | Body/query validation failure; media verification or limit failure |
| `429`  | Rate limit exceeded                                                |
| `500`  | Unexpected server/persistence error                                |

---

## POST /upload/signature

**Public.** Returns signed parameters for a direct client→Cloudinary upload.

**Request:** no body required.

**Response `200`:**

```json
{
  "signature": "abc123...",
  "timestamp": 1700000000,
  "apiKey": "<cloudinary api key>",
  "cloudName": "<cloudinary cloud name>",
  "folder": "confessions"
}
```

The client uploads to `https://api.cloudinary.com/v1_1/<cloudName>/<image|video>/upload`
with `file`, `api_key`, `timestamp`, `folder`, and `signature`, and receives a
`public_id` to send back when creating the confession.

---

## POST /upload

**Development-only.** Mimics the FE direct Cloudinary upload step through the
backend. Disabled unless `NODE_ENV=development`.

**Request:** `multipart/form-data`

| Field   | Type     | Notes                                     |
| ------- | -------- | ----------------------------------------- |
| `files` | `File[]` | Required. 1–10 files. Images/videos only. |

The backend auto-detects `image` vs `video` from each file's MIME type, uploads
to Cloudinary, applies the same media limits, and returns media items that can be
passed into `POST /`.

**Response `200`:**

```json
{
  "media": [
    {
      "publicId": "confessions/abc",
      "type": "image",
      "position": 0,
      "url": "https://res.cloudinary.com/.../abc.jpg",
      "format": "jpg",
      "width": 1080,
      "height": 1080,
      "bytes": 250000,
      "duration": null
    }
  ]
}
```

**Errors:** `403` outside development, `422` for invalid files or limits, `500`
for Cloudinary upload failure.

---

## POST /

**Public.** Create a confession. Fingerprinted and rate-limited.

**Request body:**

```json
{
  "content": "string (at least 100 chars, required)",
  "visitorId": "string (optional; FingerprintJS id)",
  "media": [{ "publicId": "string", "type": "image | video", "position": 0 }]
}
```

- `media` is optional; at most 10 items. `position` is optional (defaults to array index).
- `visitorId` may also be supplied via the `x-visitor-id` header.

**Response `201`:** the created confession with its media (see [data-model.md](./data-model.md)):

```json
{
  "id": "uuid",
  "content": "...",
  "status": "published",
  "mediaCount": 1,
  "visitorId": "...",
  "ipHash": "...",
  "userAgent": "...",
  "createdAt": "2024-01-01T00:00:00.000Z",
  "updatedAt": "2024-01-01T00:00:00.000Z",
  "media": [
    {
      "id": "uuid",
      "confessionId": "uuid",
      "type": "image",
      "publicId": "confessions/abc",
      "url": "https://res.cloudinary.com/.../abc.jpg",
      "format": "jpg",
      "width": 1080,
      "height": 1080,
      "bytes": 250000,
      "duration": null,
      "position": 0,
      "createdAt": "2024-01-01T00:00:00.000Z"
    }
  ]
}
```

**Errors:** `422` (validation, unverifiable media, over-limit media), `429` (rate limit), `500`.

---

## GET /mine

**Public.** List the current visitor's own confessions (any status), by FingerprintJS id. Confessions the visitor hid are excluded.

**Query params:**
| Param | Type | Notes |
| ----- | ---- | ----- |
| `visitorId` | string | Required (or via `x-visitor-id` header) |
| `cursor` | string | Opaque pagination cursor |
| `limit` | integer | 1–50, default 20 |

**Response `200`:** `{ "items": Confession[], "nextCursor": string | null }`

**Errors:** `400` if no visitorId is provided.

---

## POST /mine/:id/hide

**Public.** Hide one of the visitor's own confessions from `GET /mine`. Sets `hidden_from_mine_at`; the moderation status and staff views are unchanged. Idempotent, no undo.

**Query params:** `visitorId` (required, or via `x-visitor-id` header).

**Response `204`:** no body.

**Errors:** `400` if no visitorId is provided; `404` if the id does not belong to this visitor.

---

## POST /mine/:id/cancel

**Public.** The author withdraws one of their own `pending` confessions. It becomes `rejected` (history reason `Người gửi không muốn đăng`, no staff actor) and is hidden from `GET /mine`.

**Query params:** `visitorId` (required, or via `x-visitor-id` header).

**Response `204`:** no body.

**Errors:** `400` if no visitorId is provided; `404` if the id does not belong to this visitor; `409` if it is no longer pending.

---

## GET /

**Private (requires session).** Cursor-paginated feed of `published` confessions.

**Query params:**
| Param | Type | Notes |
| ----- | ---- | ----- |
| `cursor` | string | Opaque pagination cursor |
| `limit` | integer | 1–50, default 20 |

**Response `200`:** `{ "items": Confession[], "nextCursor": string | null }`

---

## GET /:id

**Private (requires session).** Fetch a single `published` confession with ordered media.

**Response `200`:** a Confession object (with `media`).
**Errors:** `404` if not found or not published.

---

## Reactions (staff, `/api/admin/confessions`)

Every moderation confession (`GET /`, `GET /:id`, `PATCH /:id/status`) carries
`reactions: { counts: Record<code, number>, mine: code | null }`.

### PUT /:id/reaction

Body `{ "reaction": "red_flag" | "green_flag" | "yellow_flag" | "love" | "angry" | null }`. Sets or changes the
caller's single reaction; `null` removes it. Returns the updated `{ counts, mine }`.
Requires `confessions:read`. `404` if the confession does not exist, `422` for an unknown code.

## Pagination contract

Cursor pagination is **keyset-based** on `(createdAt, id)` descending — stable when
new posts are inserted, and O(1) regardless of depth.

- The response `nextCursor` is an **opaque** base64url string. Treat it as a token:
  pass it back unchanged as the `cursor` query param to fetch the next page.
- `nextCursor` is `null` when there are no more pages.
- Tampering with the cursor yields `400 Invalid cursor`.
