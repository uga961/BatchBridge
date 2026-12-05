# BatchBridge

> *A little from you. A lot for someone.*

BatchBridge is a fair, weekday-only (`Monday–Friday`, `Asia/Kolkata`) allowance-sharing coordination platform built with **Flutter (Material 3)**, **Node.js + TypeScript + Fastify**, and **Turso / libSQL (Drizzle ORM)**.

## Monorepo Layout

- `apps/mobile` — Flutter Android client (Material Design 3)
- `apps/backend` — Fastify REST API (`/api/v1`), fairness/allocation engine, durable IST scheduler
- `packages/shared` — Shared constants, enums, error codes, integer-paise and IST weekday helpers
- `database/` — Drizzle SQL migrations and seed helpers
- `project-brain/` — Persistent engineering memory & architectural documentation
- `.github/workflows/` — CI checks & Android APK release workflow

## Quick Start (Backend)

```bash
cp .env.example .env
npm install
npm run build --workspace=@batchbridge/shared
npm run db:migrate
npm run db:seed
npm run dev:backend
```

API documentation (OpenAPI/Swagger) is served at `http://localhost:3000/api/v1/docs`.
