<div align="center">

# BAS v6 Backend

**Modular Bun + ElysiaJS backend powering anonymous confession ingest, staff moderation RBAC, asynchronous OpenRouter AI classification & highlights, remote seasonal theming, structured FAQs, and an integrated MCP server.**

<br />

<p>
  <a href="https://bun.sh/"><img src="./docs/assets/logos/bun.svg" height="28" alt="Bun" title="Bun" /></a>&nbsp;&nbsp;&nbsp;
  <a href="https://elysiajs.com/"><img src="./docs/assets/logos/elysiajs.svg" height="28" alt="ElysiaJS" title="ElysiaJS" /></a>&nbsp;&nbsp;&nbsp;
  <a href="https://www.typescriptlang.org/"><img src="./docs/assets/logos/typescript.svg" height="28" alt="TypeScript" title="TypeScript" /></a>&nbsp;&nbsp;&nbsp;
  <a href="https://www.postgresql.org/"><img src="./docs/assets/logos/postgresql.svg" height="28" alt="PostgreSQL" title="PostgreSQL" /></a>&nbsp;&nbsp;&nbsp;
  <a href="https://orm.drizzle.team/"><picture><source media="(prefers-color-scheme: dark)" srcset="./docs/assets/logos/drizzle-orm-dark.svg" /><img src="./docs/assets/logos/drizzle-orm-light.svg" height="28" alt="Drizzle ORM" title="Drizzle ORM" /></picture></a>&nbsp;&nbsp;&nbsp;
  <a href="https://redis.io/"><img src="./docs/assets/logos/redis.svg" height="28" alt="Redis" title="Redis" /></a>&nbsp;&nbsp;&nbsp;
  <a href="https://www.better-auth.com/"><picture><source media="(prefers-color-scheme: dark)" srcset="./docs/assets/logos/better-auth-dark.svg" /><img src="./docs/assets/logos/better-auth-light.svg" height="28" alt="Better Auth" title="Better Auth" /></picture></a>&nbsp;&nbsp;&nbsp;
  <a href="https://accounts.google.com/"><img src="./docs/assets/logos/google.svg" height="28" alt="Google OAuth" title="Google OAuth" /></a>&nbsp;&nbsp;&nbsp;
  <a href="https://openrouter.ai/"><picture><source media="(prefers-color-scheme: dark)" srcset="./docs/assets/logos/openrouter-dark.svg" /><img src="./docs/assets/logos/openrouter-light.svg" height="28" alt="OpenRouter" title="OpenRouter" /></picture></a>&nbsp;&nbsp;&nbsp;
  <a href="https://cloudinary.com/"><img src="./docs/assets/logos/cloudinary.svg" height="28" alt="Cloudinary" title="Cloudinary" /></a>&nbsp;&nbsp;&nbsp;
  <a href="https://swagger.io/"><img src="./docs/assets/logos/swagger.svg" height="28" alt="OpenAPI / Swagger" title="OpenAPI / Swagger" /></a>&nbsp;&nbsp;&nbsp;
  <a href="https://zod.dev/"><img src="./docs/assets/logos/zod.svg" height="28" alt="Zod" title="Zod" /></a>&nbsp;&nbsp;&nbsp;
  <a href="https://www.docker.com/"><img src="./docs/assets/logos/docker.svg" height="28" alt="Docker" title="Docker" /></a>
</p>

<sub>Brand icons sourced from <a href="https://svgl.app/">svgl.app</a></sub>

</div>

---

## Overview

**BAS v6 Backend** is a single-process modular monolith built on **Bun** and **ElysiaJS** that serves the entire BAS v6 Confessions platform from port `3344`:

- **Public Confessions Portal (`apps/confessions`)** via server-to-server SSR BFF endpoints (`/api/*`) for anonymous confession submissions, FingerprintJS-scoped visitor archive lookups (`/mine`), signed Cloudinary media uploads, published FAQs, and remote seasonal theme configuration.
- **Internal Staff Workspace (`apps/dashboard`)** via Better Auth encrypted session cookies and JWTs for confession triage, batch moderation, staff reactions, pending insights, team analytics, role/permission management, FAQ editing, and dual-app appearance configuration.
- **External AI Assistants** via a built-in **Streamable HTTP MCP server** (`POST /mcp`) and stdio bridge (`scripts/mcp-stdio.ts`) exposing 12 structured workspace tools authenticated by personal API keys (`cfs_pat_...`) and live RBAC permissions.

---

## Features

### Anonymous Submission & Visitor Archive

- **Public Confession Ingestion**: Validates anonymous text and media metadata (`confessions`, `confession_media`), stores hashed client IP context, and records immutable lifecycle transitions in `confession_status_history`.
- **Visitor Archive (`mine`)**: Exposes sanitized status DTOs scoped cleanly by visitor fingerprint without exposing internal moderation notes or reporter metadata to unauthenticated visitors.
- **Cloudinary Signed Uploads**: Generates scoped upload parameters so clients upload media and staff avatars directly to Cloudinary without leaking API secrets.

### Asynchronous AI Classification Outbox & Highlights

- **Transactional Outbox Durability**: Public confession submissions commit a pending task row to `confession_classification_tasks` inside PostgreSQL and return immediately—decoupled from Redis and upstream LLM availability.
- **In-Process BullMQ + OpenRouter Worker**: Every 5 seconds (`src/jobs/confession-classification.ts`), the outbox dispatcher enqueues pending tasks into Redis-backed BullMQ (`redis:7.4-alpine` with `--appendonly yes --maxmemory-policy noeviction`), calling OpenRouter (`openai/gpt-6-luna-decisions` primary with `typesafe/jev-1.14` fallback, `0.7` confidence threshold, concurrency `2`, `30000ms` timeout, `3` retry attempts).
- **Concurrency & Privacy Guards**: Strips visitor IDs, IP hashes, and user agents before inference, keeps primary/fallback probability scales isolated, and increments task versions on manual human edits so delayed AI jobs cannot overwrite staff category choices.
- **On-Demand AI Highlights**: `POST /api/admin/confessions/:id/ai-highlight` calls `openai/gpt-6-luna` (fallback `google/gemini-2.5-flash-lite`) to persist concise moderation summaries and flagged spans in `confession_ai_highlights`.

### Moderation Workflow, Reactions & Analytics

- **Batch Moderation & Insights**: Supports batch approvals, status transitions, confession categorization (`confession_categories`, `confession_category_links`), and pending queue insights.
- **Staff Reactions**: `PUT /api/admin/confessions/:id/reaction` tracks per-staff moderation sentiment in `confession_reactions`.
- **Activity & SLA Telemetry**: Aggregates personal and team review velocity across configurable day windows for the Dashboard overview.

### Staff Authentication & Live RBAC

- **Better Auth (`1.7.16`)**: Mounts `/auth/*` with Google OAuth login, 8-hour encrypted HttpOnly session cookies, and JWT verification backed by `users`, `sessions`, `accounts`, `verifications`, and `jwkss`.
- **Allowlisted Provisioning & Mandatory Onboarding**: Google OAuth callbacks admit pre-provisioned active staff profiles (`staff_profiles`) and gate workspace access behind first-login onboarding completion.
- **Non-Hierarchical Permissions Matrix**: Every protected `/api/*` and `/mcp` call re-validates the caller's active status and effective permissions across `roles`, `role_permissions`, and `staff_roles` in real time (`src/lib/auth.ts`, `src/lib/access-control.ts`).

### Structured FAQs & Remote Seasonal Appearance

- **Optimistic FAQ Management (`/api/faqs`)**: Stores ordered Q&A entries in `site_faqs` using structured rich-text JSON documents with optimistic revision concurrency checking to prevent silent overwrites (`409` on stale revisions).
- **Dual-App Appearance Configuration**: Persists theme presets (`default` and `xmas`) plus independent `decorEnabled` and `effectsEnabled` flags in `site_appearance`, driving both the public Confessions site and internal Dashboard Workspace remotely.

### OpenAPI & Model Context Protocol (MCP)

- **Live OpenAPI Schema (`/openapi`, `/openapi/json`)**: Generates typed Elysia route contracts consumed directly by the frontend monorepo's Orval code generator (`@bas/api`).
- **Streamable HTTP MCP (`POST /mcp`)**: Exposes 12 typed tools (`get_moderation_summary`, `list_confessions`, `get_confession_detail`, `approve_confessions`, `reject_confession`, `update_confession_status`, `get_confession_history`, `get_pending_insights`, `request_ai_highlight`, `list_categories`, `update_confession_categories`, `check_auth_status`) authorized via `apiKey` header or `Bearer cfs_pat_...`.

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

> Interactive diagram (with guided views, path tracing, and pan/zoom): [`docs/diagrams/backend-architecture.html`](./docs/diagrams/backend-architecture.html)

### Confession Submission & AI Classification Pipeline

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="./docs/diagrams/submission-classification-pipeline.dark.svg" />
    <source media="(prefers-color-scheme: light)" srcset="./docs/diagrams/submission-classification-pipeline.light.svg" />
    <img src="./docs/diagrams/submission-classification-pipeline.light.svg" alt="Confession Submission and AI Classification Pipeline" width="100%" />
  </picture>
</p>

> Interactive diagram (with stage walkthroughs and focus filters): [`docs/diagrams/submission-classification-pipeline.html`](./docs/diagrams/submission-classification-pipeline.html)

### Modular Composition (`src/app.ts`)

| Boundary                     | Path / Module                                                 | Responsibility                                                                         |
| :--------------------------- | :------------------------------------------------------------ | :------------------------------------------------------------------------------------- |
| **App Entry**                | `src/main.ts`, `src/app.ts`                                   | Boots Elysia server on port `3344` and mounts auth, OpenAPI, MCP, and API routes       |
| **Auth & Security**          | `/auth/*`, `src/lib/auth.ts`, `src/lib/access-control.ts`     | Better Auth cookie/JWT validation, Google OAuth callbacks, live RBAC permission checks |
| **Public & Moderation API**  | `src/modules/confession/`, `src/modules/moderation.module.ts` | Anonymous submissions, `/mine` feed, queue filters, reactions, AI highlight endpoint   |
| **Staff & RBAC API**         | `src/modules/staff/`, `roles/`, `permissions/`                | Pre-provisioning, onboarding state, custom roles, granular permission assignments      |
| **Categories, FAQs & Theme** | `src/modules/confession-categories/`, `faqs/`, `appearance/`  | Taxonomy rules, revision-checked FAQs, Confessions & Dashboard appearance settings     |
| **Async AI Worker**          | `src/jobs/confession-classification.ts`                       | 5s PostgreSQL outbox poller, BullMQ queue worker, OpenRouter classifier with fallback  |
| **MCP & OpenAPI**            | `src/modules/mcp/`, `/openapi`, `/openapi/json`               | 12 Streamable HTTP MCP tools (`POST /mcp`) + live OpenAPI specification                |

### Database Schema (19 Drizzle Tables)

Defined across `src/lib/db/schema/` using Drizzle ORM:

- **`staff-schema.ts`**: `users`, `sessions`, `accounts`, `verifications`, `jwkss`, `staff_profiles`, `roles`, `role_permissions`, `staff_roles`
- **`main-schema.ts`**: `confessions`, `confession_media`, `confession_status_history`, `confession_reactions`, `confession_categories`, `confession_category_links`, `confession_ai_highlights`, `confession_classification_tasks`
- **`faq-schema.ts`**: `site_faqs`
- **`appearance-schema.ts`**: `site_appearance`

---

## Tech Stack

| Layer                           | Technology                                                         |
| :------------------------------ | :----------------------------------------------------------------- |
| **Runtime & Framework**         | Bun (`oven/bun:1`), ElysiaJS, TypeScript                           |
| **Database & ORM**              | PostgreSQL (`pg`), Drizzle ORM                                     |
| **Queue & Cache**               | Redis (`redis:7.4-alpine`, AOF + `noeviction`), BullMQ (`ioredis`) |
| **Authentication & Security**   | Better Auth (`1.7.16`), Google OAuth, `jose`                       |
| **AI & Media**                  | `@openrouter/sdk`, Cloudinary                                      |
| **API Contracts & Agent Tools** | Zod, OpenAPI / Swagger, `@modelcontextprotocol/sdk`                |
| **Logging & Containers**        | Winston, Docker & Docker Compose                                   |

---

## Getting Started

### Prerequisites

- **Bun** installed locally
- **PostgreSQL** database
- **Redis** instance (or Docker to run the bundled Redis service)
- Configured **Google OAuth**, **Cloudinary**, and **OpenRouter** credentials in `.env`

### Local Development Setup

1. **Install dependencies and configure environment variables**:

   ```bash
   bun install
   cp .env.example .env
   ```

   Update `.env` with your PostgreSQL connection string, Redis URL, Better Auth secret/Google OAuth keys, Cloudinary credentials, and OpenRouter model settings.

2. **Start Redis (optional local container)**:

   ```bash
   docker compose -f compose.redis.yml up -d
   ```

3. **Run database migrations and bootstrap an initial Super Admin**:

   ```bash
   bun run db:migrate
   bun run staff:create-admin
   ```

4. **Start the development server** (listens on port `3344`):

   ```bash
   bun run dev
   ```

   Once running, interactive API documentation is served at `/openapi` and the machine-readable schema at `/openapi/json`.

---

## Scripts & Verification

| Command                                   | Purpose                                                           |
| :---------------------------------------- | :---------------------------------------------------------------- |
| `bun run dev`                             | Start Elysia API and in-process outbox worker in development mode |
| `bun run build`                           | Build production bundle                                           |
| `bun run type-check`                      | Run TypeScript type checking across the backend                   |
| `bun run prettier`                        | Verify code and Markdown formatting                               |
| `bun run db:migrate`                      | Apply Drizzle database migrations                                 |
| `bun run staff:create-admin`              | Create/bootstrap an initial Super Admin staff account             |
| `bun run test:integration`                | Run backend integration test suite                                |
| `bun run test:classification:integration` | Run outbox & AI classification pipeline integration tests         |
| `bun run test:classification:live`        | Run live OpenRouter classification verification                   |
| `bun run test:appearance:integration`     | Run appearance configuration integration tests                    |
| `bun run test:faqs:integration`           | Run FAQ CRUD & revision conflict integration tests                |

---

## Deployment

Production builds run via [`Dockerfile`](./Dockerfile) on `oven/bun:1` exposing port `3344`, alongside a persistent Redis 7.4 AOF queue (`compose.redis.yml` uses `--appendonly yes --maxmemory-policy noeviction` so queued BullMQ jobs are never evicted under memory pressure). Ensure production database migrations are applied through your release workflow before promoting traffic.
