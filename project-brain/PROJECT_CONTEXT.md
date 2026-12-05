# PROJECT_CONTEXT.md — BatchBridge

## Overview

**BatchBridge** (*"A little from you. A lot for someone."*) is an Android mobile application and backend coordination platform enabling batchmates or employees to voluntarily share their company-provided daily ₹200 (20000 paise) allowance with peers who need it.

BatchBridge **coordinates** commitments, matching, partial allocations, and mutual transfer confirmations. It **does not** custody money, process payments, or mark a transfer completed merely because an allocation was drawn.

## Primary Participants

- **Lender:** Voluntarily offers up to the configured daily allowance (default ₹200 / 20000 paise) before 5:00 PM IST on the previous day, optionally configures a prioritized list of preferred collectors, and confirms actual transfers.
- **Collector:** Requests needed allowance (amount + preferred Morning/Afternoon/Evening slot) for the allocation day, responds to invitations before 8:00 AM IST on the allocation day, and confirms actual receipt.
- **Administrator:** Approves/rejects registrations, monitors daily draws, resolves disputes, manages overrides (with mandatory reason + audit log), and configures system rules.

## Technology Stack

| Layer | Choice | Notes |
|---|---|---|
| Mobile | Flutter (Dart, Material 3) | Android target; brand colors `#29256F`, `#7546D8`, `#FFBB32`, `#FAF8F4` |
| Backend | Node.js 22 + TypeScript + Fastify | REST `/api/v1/`, Zod validation, OpenAPI/Swagger |
| Database | Turso / libSQL + Drizzle ORM | Local libSQL file for dev/test; remote Turso for staging/prod |
| Auth | Argon2id + JWT access + rotating opaque refresh tokens | Strict RBAC (`USER`, `ADMIN`, `SUPER_ADMIN`) |
| Jobs | Durable DB-backed `background_jobs` table | IST (`Asia/Kolkata`) scheduling, restart recovery, retries |
| Push / Email | Firebase Cloud Messaging + Transactional Email | Non-sensitive push payloads; deep links |
| CI/CD | GitHub Actions + GitHub Releases | Automated checks + signed APK releases (`vX.Y.Z`) |

## Core Daily Cadence (`Asia/Kolkata`)

- **D-1, 17:00 IST:** Freeze lender availability & priority snapshots for day `D`.
- **D-1, 20:00 IST:** Execute idempotent daily draw for day `D`; issue invitations.
- **D, 08:00 IST:** Expire unaccepted invitations and automatically reassign to next eligible collectors.
- **D, configured slot times:** Release unallocated partial balances for Morning / Afternoon / Evening windows.
- **Continuous / Periodic:** Ad-hoc contributions, dual transfer confirmation tracking, dispute escalation, and reconciliation.
