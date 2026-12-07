# Confession Data Model

Defined in [main-schema.ts](../../lib/db/schema/main-schema.ts) (Drizzle ORM,
PostgreSQL). Two tables in a 1-to-many relationship: one confession has many media.

## `confessions`

| Column                | Type                                  | Notes                                         |
| --------------------- | ------------------------------------- | --------------------------------------------- |
| `id`                  | text PK                               | UUID (`crypto.randomUUID()`)                  |
| `content`             | text, not null                        | Validated at least 100 chars at the API layer |
| `status`              | text, not null, default `'published'` | `pending \| published \| hidden \| rejected`  |
| `media_count`         | integer, not null, default `0`        | **Denormalized** count of attached media      |
| `visitor_id`          | text, nullable                        | FingerprintJS id (anonymous tracking)         |
| `ip_hash`             | text, nullable                        | Salted SHA-256 of the client IP               |
| `user_agent`          | text, nullable                        | Request user agent                            |
| `hidden_from_mine_at` | timestamp, nullable                   | Set when the author hides it from `GET /mine` |
| `created_at`          | timestamp, not null, default now      |                                               |
| `updated_at`          | timestamp, not null, auto-updated     |                                               |

**Why `media_count` is denormalized:** the feed can show "has media" / a count
badge without joining `confession_media` on every list query.

### Indexes

| Index                        | Columns            | Purpose                               |
| ---------------------------- | ------------------ | ------------------------------------- |
| `confessions_created_at_idx` | `(created_at, id)` | Keyset cursor feed ordering           |
| `confessions_status_idx`     | `(status)`         | Filter the public feed to `published` |
| `confessions_visitor_idx`    | `(visitor_id)`     | `GET /mine` + rate-limit lookups      |
| `confessions_ip_hash_idx`    | `(ip_hash)`        | Rate-limit lookups by IP              |

## `confession_media`

| Column          | Type                             | Notes                                               |
| --------------- | -------------------------------- | --------------------------------------------------- |
| `id`            | text PK                          | UUID                                                |
| `confession_id` | text, not null                   | FK → `confessions.id`, `ON DELETE CASCADE`          |
| `type`          | text, not null                   | `image \| video`                                    |
| `public_id`     | text, not null                   | Cloudinary `public_id` — the canonical asset handle |
| `url`           | text, not null                   | Cloudinary `secure_url`                             |
| `format`        | text, nullable                   | e.g. `jpg`, `mp4`                                   |
| `width`         | integer, nullable                | Server-fetched from Cloudinary                      |
| `height`        | integer, nullable                | Server-fetched                                      |
| `bytes`         | integer, nullable                | Server-fetched (drives size limits)                 |
| `duration`      | integer, nullable                | Video length in seconds (null for images)           |
| `position`      | integer, not null, default `0`   | Display order                                       |
| `created_at`    | timestamp, not null, default now |                                                     |

### Index

| Index                             | Columns                     | Purpose                                     |
| --------------------------------- | --------------------------- | ------------------------------------------- |
| `confession_media_confession_idx` | `(confession_id, position)` | Fetch a confession's media in display order |

All dimension/size/duration fields are populated from Cloudinary's own metadata at
create time (never from the client), so the stored values are trustworthy.

## `confession_reactions`

One reaction per staff user per confession. Emote codes are system-defined in
`CONFESSION_REACTIONS` (`red_flag`, `green_flag`, `yellow_flag`, `love`, `angry`); icons live in the dashboard.

| Column          | Type                             | Notes                                       |
| --------------- | -------------------------------- | ------------------------------------------- |
| `confession_id` | text, not null, FK               | `confessions.id`, cascade delete            |
| `user_id`       | text, not null, FK               | `users.id`, cascade delete                  |
| `reaction`      | text, not null                   | Check constraint limits it to the code list |
| `created_at`    | timestamp, not null, default now |                                             |
| `updated_at`    | timestamp, not null, default now | Bumped when the user switches emote         |

Primary key `(confession_id, user_id)` enforces one emote per user per confession; index
`confession_reactions_confession_reaction_idx` on `(confession_id, reaction)`.

## Relations

- `confessionsRelations`: `confessions` → **many** `confessionMedia` (exposed as `media`).
- `confessionMediaRelations`: `confessionMedia` → **one** `confessions`.

The relational query API (`db.query.confessions.findMany/findFirst` with
`with: { media: { orderBy: position } }`) loads a confession and its ordered media
in a single round-trip.

## Anonymity

Posts are anonymous **to other users** — `visitor_id`, `ip_hash`, and `user_agent`
exist only for backend rate limiting and abuse tracing. The raw IP is never stored;
only a salted hash (`IP_HASH_SALT`) is persisted, keeping tracking anonymous at rest.

## Migrations

Schema changes are applied manually by the maintainer via Drizzle Kit
(`bun run db:generate` / `bun run db:push`, configured in `drizzle.config.ts`).
