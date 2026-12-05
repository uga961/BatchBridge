# BatchBridge REST API (`/api/v1`)

- Interactive OpenAPI / Swagger UI is served at `/api/v1/docs` when running the backend (`apps/backend/src/server.ts`).
- All routes use `fastify-type-provider-zod` for runtime request/response validation and OpenAPI schema generation.
- Mutating financial/allocation operations (`POST /invitations/:id/accept`, `POST /invitations/:id/decline`, `POST /allocations/partial/:availabilityId/claim`, `POST /contributions/ad-hoc`, `POST /confirmations/:allocationId/*`) accept `Idempotency-Key` backed by `idempotency_records`.
