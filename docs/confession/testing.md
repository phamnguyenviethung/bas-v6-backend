# Confession Module — Testing

The confession module has **100% unit-test coverage** (functions, lines,
statements) across the five in-scope files. Tests are pure unit tests: no real
Postgres or Cloudinary is required.

## Running

```bash
bun test                                  # run all tests
bun test --coverage                       # with coverage report
bun test src/test/confession/             # only confession tests
bun test src/test/confession/confession.service.test.ts   # one file
```

Coverage and the preload are configured in [bunfig.toml](../../../bunfig.toml).
A `coverageThreshold` of 100% (lines/functions/statements) makes `bun test` exit
non-zero if coverage regresses.

## Layout

```
src/test/
  setup.ts                       # preload: registers all module mocks
  confession/
    _mocks.ts                    # shared mock handles + resetAllMocks() + factories
    cloudinary.test.ts           # covers src/lib/cloudinary.ts
    confession.tracking.test.ts  # covers confession.tracking.ts
    confession.service.test.ts   # covers confession.service.ts
    confession.module.test.ts    # covers confession.module.ts (Elysia in-memory)
```

## Mocking strategy

The modules under test have **import-time side effects** — `@/lib/db/orm` opens a
Postgres connection, and `cloudinary` runs `cloudinary.config(...)`. Bun only
prevents these when mocks are registered **before** the first import, so all mocks
live in the `--preload` file [src/test/setup.ts](../../test/setup.ts):

| Mocked                    | Replaced with                                                                                                                                               |
| ------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `@/lib/db/orm`            | A mutable fake `db` with `query.confessions.findMany/findFirst`, `select().from().where()`, and `transaction(cb)`. Tests script its behavior via `dbState`. |
| `cloudinary` (npm)        | Fake `v2.config / utils.api_sign_request / api.resource / api.delete_resources`. **The real `src/lib/cloudinary.ts` runs on top**, so it stays in coverage. |
| `@/configs/logger.config` | Silent `{ info, warn, error }` spies.                                                                                                                       |
| `@/lib/auth-guard`        | A deterministic `authenticated()` guard that returns `401` unless the `x-test-auth: ok` header is present (avoids remote JWKS).                             |

`src/lib/cloudinary.ts` is **not** module-mocked because it is in coverage scope —
only its underlying SDK dependency is faked.

### Controlling mock state

Tests import handles from `_mocks.ts` and call `resetAllMocks()` in `beforeEach`:

```ts
import { dbState, cloudinaryState, resetAllMocks } from './_mocks';

beforeEach(resetAllMocks);

test('404 when not found', async () => {
  dbState.findFirst = undefined; // script the fake db
  await expect(getConfessionById('x')).rejects.toMatchObject({ status: 404 });
});
```

Key `dbState` knobs: `findMany`, `findFirst`, `selectRows` (rate-limit count),
`transactionError`, `findManyError`, and the `insertedConfession` / `insertedMedia`
capture fields. Key `cloudinaryState` knobs: `signature`, `resources` (publicId →
asset, missing = "not found"), and `deleteRejects`.

## Route tests without a server

`confession.module.test.ts` exercises the real Elysia app in memory via
`confessionModule.handle(new Request(...))` — no socket is opened. This covers
TypeBox validation, the public/private guard split, and every branch of the
`onError` mapper (429 / `ConfessionError` / `VALIDATION` pass-through / 500 fallback).

> Note: the test guard mirrors the production guard's `.as('scoped')` so that the
> `beforeHandle` actually applies to the consuming instance's routes — without it,
> guarded routes would not be protected.
