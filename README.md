<div align="center">

# BAS v6 Backend

**Single-process Bun + ElysiaJS backend powering anonymous confession ingest, staff moderation RBAC, asynchronous OpenRouter AI classification & highlights, remote seasonal theming, structured FAQs, and an integrated MCP server.**

</div>

---

## Overview

**BAS v6 Backend** runs a modular monolith on **Bun** and **ElysiaJS** (port `3344`), serving three consumers from one unified runtime:

- **Public Confessions Portal (`apps/confessions`)** — Same-origin SSR BFF APIs for anonymous submissions, FingerprintJS visitor archive (`/mine`), signed Cloudinary media uploads, FAQs, and seasonal theme settings.
- **Internal Staff Workspace (`apps/dashboard`)** — Authenticated cookie/JWT endpoints for moderation queues, batch approvals, staff reactions, analytics, onboarding, RBAC administration, FAQ editing, and dual-app appearance management.
- **AI Assistants (`/mcp`)** — Streamable HTTP Model Context Protocol server (`POST /mcp`) and stdio bridge (`scripts/mcp-stdio.ts`) exposing 12 RBAC-guarded workspace tools authenticated with personal `cfs_pat_...` keys.

### Tech Stack

<p align="center">
  <a href="https://bun.sh/"><img src="./docs/assets/logos/bun.svg" height="32" alt="Bun" title="Bun" /></a>&nbsp;&nbsp;&nbsp;&nbsp;
  <a href="https://elysiajs.com/"><img src="./docs/assets/logos/elysiajs.svg" height="32" alt="ElysiaJS" title="ElysiaJS" /></a>&nbsp;&nbsp;&nbsp;&nbsp;
  <a href="https://www.typescriptlang.org/"><img src="./docs/assets/logos/typescript.svg" height="32" alt="TypeScript" title="TypeScript" /></a>&nbsp;&nbsp;&nbsp;&nbsp;
  <a href="https://zod.dev/"><img src="./docs/assets/logos/zod.svg" height="32" alt="Zod" title="Zod" /></a>&nbsp;&nbsp;&nbsp;&nbsp;
  <a href="https://swagger.io/"><img src="./docs/assets/logos/swagger.svg" height="32" alt="OpenAPI / Swagger" title="OpenAPI / Swagger" /></a>&nbsp;&nbsp;&nbsp;&nbsp;
  <a href="https://www.better-auth.com/"><picture><source media="(prefers-color-scheme: dark)" srcset="./docs/assets/logos/better-auth-dark.svg" /><img src="./docs/assets/logos/better-auth-light.svg" height="32" alt="Better Auth" title="Better Auth" /></picture></a>&nbsp;&nbsp;&nbsp;&nbsp;
  <a href="https://accounts.google.com/"><img src="./docs/assets/logos/google.svg" height="32" alt="Google OAuth" title="Google OAuth" /></a>
  <br /><br />
  <a href="https://www.postgresql.org/"><img src="./docs/assets/logos/postgresql.svg" height="32" alt="PostgreSQL" title="PostgreSQL" /></a>&nbsp;&nbsp;&nbsp;&nbsp;
  <a href="https://orm.drizzle.team/"><picture><source media="(prefers-color-scheme: dark)" srcset="./docs/assets/logos/drizzle-orm-dark.svg" /><img src="./docs/assets/logos/drizzle-orm-light.svg" height="32" alt="Drizzle ORM" title="Drizzle ORM" /></picture></a>&nbsp;&nbsp;&nbsp;&nbsp;
  <a href="https://redis.io/"><img src="./docs/assets/logos/redis.svg" height="32" alt="Redis" title="Redis" /></a>&nbsp;&nbsp;&nbsp;&nbsp;
  <a href="https://openrouter.ai/"><picture><source media="(prefers-color-scheme: dark)" srcset="./docs/assets/logos/openrouter-dark.svg" /><img src="./docs/assets/logos/openrouter-light.svg" height="32" alt="OpenRouter" title="OpenRouter" /></picture></a>&nbsp;&nbsp;&nbsp;&nbsp;
  <a href="https://cloudinary.com/"><img src="./docs/assets/logos/cloudinary.svg" height="32" alt="Cloudinary" title="Cloudinary" /></a>&nbsp;&nbsp;&nbsp;&nbsp;
  <a href="https://www.docker.com/"><img src="./docs/assets/logos/docker.svg" height="32" alt="Docker" title="Docker" /></a>
</p>

<p align="center">
  <sub>Bun · ElysiaJS · TypeScript · Zod · OpenAPI · Better Auth · Google OAuth · PostgreSQL · Drizzle ORM · Redis + BullMQ · OpenRouter · Cloudinary · Docker</sub><br />
  <sub>Icons sourced from <a href="https://svgl.app/">svgl.app</a></sub>
</p>

---

## Features

- **Anonymous Submission & Visitor Archive** — Accepts confessions and Cloudinary media metadata with hashed IP tracking, immutable `confession_status_history` audit rows, signed upload params, and sanitized visitor `/mine` feeds.
- **Transactional Outbox AI Classification** — Writes `confession_classification_tasks` in PostgreSQL before returning HTTP responses; a 5s BullMQ worker (`redis:7.4-alpine` AOF + `noeviction`) classifies via OpenRouter (`openai/gpt-6-luna-decisions` + `typesafe/jev-1.14` fallback, threshold `0.7`) with task-version conflict guards and PII stripping.
- **AI Moderation Highlights** — `POST /api/admin/confessions/:id/ai-highlight` summarizes confessions and flags sensitive/key spans via `openai/gpt-6-luna` (fallback `google/gemini-2.5-flash-lite`) into `confession_ai_highlights`.
- **Moderation Queue, Reactions & Analytics** — Supports batch approvals, category links, pending queue insights, per-staff reactions (`PUT /api/admin/confessions/:id/reaction`), and team/personal review metrics.
- **Staff Identity & Live RBAC** — Better Auth (`1.7.16`) with 8h HttpOnly cookies, JWT (`jwkss`), allowlisted Google OAuth login, mandatory onboarding, and per-request non-hierarchical RBAC checks across `staff_profiles`, `roles`, `role_permissions`, and `staff_roles`.
- **Optimistic FAQs & Seasonal Appearance** — Ordered rich-text JSON FAQs (`/api/faqs`) guarded by monotonic `revision` checks (`409` on conflict), plus remote `site_appearance` (`default` / `xmas`) controlling both `confessions` and `dashboard` themes, with time-boxed `site_theme_schedules` overriding both defaults while they run.
- **OpenAPI & Streamable HTTP MCP** — Live Swagger/OpenAPI spec (`/openapi`, `/openapi/json`) for frontend Orval codegen and `POST /mcp` exposing 12 tools (`get_moderation_summary`, `list_confessions`, `get_confession_detail`, `approve_confessions`, `reject_confession`, `update_confession_status`, `get_confession_history`, `get_pending_insights`, `request_ai_highlight`, `list_categories`, `update_confession_categories`, `check_auth_status`) via `cfs_pat_...`.

---

## Architecture

### System Architecture

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="./docs/diagrams/backend-architecture.dark.svg" />
    <source media="(prefers-color-scheme: light)" srcset="./docs/diagrams/backend-architecture.light.svg" />
    <img src="./docs/diagrams/backend-architecture.light.svg" alt="BAS v6 Backend System Architecture" width="100%" />
  </picture>
</p>

> Interactive diagram: [`docs/diagrams/backend-architecture.html`](./docs/diagrams/backend-architecture.html)

### Confession Submission & AI Classification Pipeline

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="./docs/diagrams/submission-classification-pipeline.dark.svg" />
    <source media="(prefers-color-scheme: light)" srcset="./docs/diagrams/submission-classification-pipeline.light.svg" />
    <img src="./docs/diagrams/submission-classification-pipeline.light.svg" alt="Confession Submission and AI Classification Pipeline" width="100%" />
  </picture>
</p>

> Interactive diagram: [`docs/diagrams/submission-classification-pipeline.html`](./docs/diagrams/submission-classification-pipeline.html)

### Modular Composition

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="./docs/diagrams/backend-modules.dark.svg" />
    <source media="(prefers-color-scheme: light)" srcset="./docs/diagrams/backend-modules.light.svg" />
    <img src="./docs/diagrams/backend-modules.light.svg" alt="BAS v6 Backend Modular Composition" width="100%" />
  </picture>
</p>

> Interactive diagram: [`docs/diagrams/backend-modules.html`](./docs/diagrams/backend-modules.html)

### Database Schema (19 Drizzle Tables)

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="./docs/diagrams/database-schema.dark.svg" />
    <source media="(prefers-color-scheme: light)" srcset="./docs/diagrams/database-schema.light.svg" />
    <img src="./docs/diagrams/database-schema.light.svg" alt="BAS v6 Backend PostgreSQL and Drizzle Schema" width="100%" />
  </picture>
</p>

> Interactive diagram: [`docs/diagrams/database-schema.html`](./docs/diagrams/database-schema.html)

| Schema (`src/lib/db/schema/`)           | Tables                                                                                                                                                                                                      | Scope                                                                 |
| :-------------------------------------- | :---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | :-------------------------------------------------------------------- |
| `auth-schema.ts`                        | `users`, `sessions`, `accounts`, `verifications`, `jwkss`                                                                                                                                                   | Better Auth identity, 8h sessions & JWT JWKS                          |
| `staff-schema.ts`                       | `staff_profiles`, `roles`, `role_permissions`, `staff_roles`                                                                                                                                                | Onboarding state, active flags, MCP PAT keys & RBAC                   |
| `main-schema.ts`                        | `confessions`, `confession_media`, `confession_status_history`, `confession_reactions`, `confession_categories`, `confession_category_links`, `confession_ai_highlights`, `confession_classification_tasks` | Confessions, audit log, reactions, categories, AI outbox & highlights |
| `faq-schema.ts`, `appearance-schema.ts` | `site_faqs`, `site_appearance`                                                                                                                                                                              | Revision-locked FAQs & `confessions`/`dashboard` themes               |

---

## Scripts & Verification

| Command                                   | Purpose                                              |
| :---------------------------------------- | :--------------------------------------------------- |
| `bun run dev`                             | Start Elysia API (`:3344`) and classification worker |
| `bun run build`                           | Bundle production build (`dist/main.js`)             |
| `bun run type-check`                      | Run TypeScript type checks                           |
| `bun run prettier`                        | Check formatting across codebase                     |
| `bun run db:migrate`                      | Apply Drizzle PostgreSQL migrations                  |
| `bun run staff:create-admin`              | Bootstrap initial Super Admin account                |
| `bun run test:integration`                | Run backend integration suite                        |
| `bun run test:classification:integration` | Run outbox & classification integration tests        |
| `bun run test:classification:live`        | Run live OpenRouter classification test              |
| `bun run test:appearance:integration`     | Run appearance endpoint integration tests            |
| `bun run test:faqs:integration`           | Run FAQ & revision conflict integration tests        |

## Deployment

Runs via [`Dockerfile`](./Dockerfile) on `oven/bun:1` (port `3344`) alongside persistent Redis (`compose.redis.yml` with `--appendonly yes --maxmemory-policy noeviction`). Apply PostgreSQL migrations via your controlled release workflow before rolling traffic.
