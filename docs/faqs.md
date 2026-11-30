# FAQ content management

Administrators manage the Confessions FAQ list in the dashboard at `/faqs`.
Saving replaces the complete ordered list atomically; there is no separate publication step.

## Data and API

`site_faqs` contains the `confessions` singleton, an ordered JSONB item list,
a revision and the last update's time/actor. Migration `0008_melodic_inertia.sql`
seeds the five original questions exactly once. An empty list is valid and hides
FAQ on the public site. Hidden items remain editable and keep their position.

- `GET /api/faqs`: public `{ items: [{ id, question, answer }] }`, visible items only.
- `GET /api/admin/faqs`: `{ items, revision, updatedAt, updatedBy }`.
- `PUT /api/admin/faqs`: accepts only `{ items, revision }`; returns the updated
  admin record. Each item is `{ id: UUID, question, answer, visible }`.

Admin operations reuse live role, active-account and completed-onboarding checks.
Reads disable caching. Writes compare the supplied revision in PostgreSQL and
increment it in the same transaction as the list update. A stale revision returns
409 without writing anything; clients must compare and choose the newer record
or explicitly replace it using its revision. A second intervening update still
returns 409. Audit identity always comes from the session.

Answers use a restricted Tiptap JSON document: `doc` → `paragraph` → `text` or
`hardBreak`. Text supports `bold`, `italic` and `textStyle` marks, with color limited
to `var(--faq-color-red|orange|green|blue|purple)` (one complete CSS variable per
value). These are theme-aware tokens, not arbitrary CSS. Empty questions/answers,
duplicate IDs, unsupported nodes/marks and unknown JSON properties return 422.
Raw HTML, links, embeds and attachments are not supported. Public rendering uses
React text nodes, never raw HTML injection.

## Rollout and verification

Apply the generated migration manually using the project's normal migration
workflow before deploying the new backend and frontend. Do not use `db:push` as
a substitute: it does not seed the original FAQs. Existing published questions
are then maintained in the database; there is no hardcoded runtime fallback.
The integration suite uses a disposable database rather than the configured application tables.

Run `bun run test:faqs:integration` with a local PostgreSQL `DATABASE_URL`. The
script creates and drops a uniquely named disposable database, applies migrations
twice, and checks real cookie auth, live access revocation, validation, formatting,
persistence, visibility, empty lists and concurrent/stale writes. It never updates
the configured database's application tables.

Confessions loads the public list through its server-only backend adapter for
SSR and its same-origin `/api/faqs` endpoint for browser refreshes. Upstream
failures produce a generic retry state rather than restoring deleted questions.

## Local verification — 2026-11-06

At the user's explicit request, the migration runner applied the pending 0007
AI-highlight migration and 0008 FAQ migration to `bas` on `localhost:5432`.
The migration journal contains nine entries; `site_faqs` starts at revision zero
with the five original questions. The running local API and Confessions SSR both
return the seeded FAQ list.

- Frontend architecture, typechecking, both builds and 88 unit tests passed.
- Backend typechecking, build and 152 unit tests passed, with 100% lines/functions
  coverage in the configured coverage scope. Missing AI-highlight workflow/route
  tests were added; the coverage threshold was not reduced.
- Real integration suites passed: staff 111 checks, appearance 19, classification
  39 (PostgreSQL/Redis with injected AI), FAQ 32.
- Live classification passed three synthetic cases. The configured primary model
  returned HTTP 403 because the project lacks model access; the configured Jev
  fallback completed all cases. No model configuration was changed.
- Browser checks passed against real cookie auth and disposable PostgreSQL: rich
  formatting, save failures, revision conflicts, navigation guard, visibility/order,
  deletion/empty lists, SSR/hydration and desktop/tablet/mobile in light/dark modes.
  Supplemental checks cover undo/redo, all five colors, clearing formatting,
  pasted HTML sanitization, public failure/retry and focus refresh.

The appearance integration fixture now waits for PostgreSQL connections to close
before dropping its disposable database, avoiding a cleanup-only shutdown race.
These checks do not establish production deployment status.
