# API_REFERENCE.md — BatchBridge REST API Contract (`/api/v1`)

All endpoints return JSON with a standard envelope and request trace ID (`X-Request-Id`):
- **Success:** `{ "success": true, "data": ..., "meta"?: ... , "requestId": "..." }`
- **Error:** `{ "success": false, "error": { "code": "ERROR_CODE", "message": "...", "details"?: ... }, "requestId": "..." }`

Mutating financial/allocation endpoints require `Idempotency-Key` header (`UUID`).  
OpenAPI 3.1 specification will be auto-generated from Zod schemas via `@fastify/swagger` at `/api/v1/docs`.

## Endpoint Modules

### 1. `/api/v1/health`
- `GET /health/live` — Process liveness check (public).
- `GET /health/ready` — DB connectivity + current `Asia/Kolkata` server date/time (public).

### 2. `/api/v1/auth`
- `POST /auth/register` — Register user (`fullName`, `email`, `employeeId`, `password`, `confirmPassword`). Starts `PENDING`.
- `POST /auth/verify-email` — Consume email verification token.
- `POST /auth/resend-verification` — Rate-limited verification email resend.
- `POST /auth/login` — Email/EmployeeID + password -> access token + rotating refresh token.
- `POST /auth/refresh` — Rotate refresh token (detects & revokes family on reuse).
- `POST /auth/logout` — Revoke current session.
- `POST /auth/logout-all` — Revoke all sessions for current user.
- `POST /auth/forgot-password` — Trigger password reset email (anti-enumeration response).
- `POST /auth/reset-password` — Consume reset token + set new Argon2id password + revoke sessions.

### 3. `/api/v1/users`
- `GET /users/me` — Current user profile, roles, account status, active device count.
- `PATCH /users/me` — Update allowed profile fields (`fullName`).
- `GET /users/approved` — Search approved participants by `employeeId` or `fullName` (for priority selection; excludes sensitive fields).
- `POST /users/me/devices` — Register/update Android FCM token.
- `DELETE /users/me/devices/:tokenId` — Deregister device token.

### 4. `/api/v1/participation`
- `GET /participation/today` — Current & upcoming day (`D`, `D+1`) role reservation & IST deadlines.
- `PUT /participation/:date/role` — Reserve daily role (`LENDER` or `COLLECTOR`) for `YYYY-MM-DD` (enforces 1 role/day + deadlines + cooldown guards).
- `DELETE /participation/:date` — Withdraw participation before cutoff if no active allocations exist.

### 5. `/api/v1/availability` & `/api/v1/lenders`
- `GET /availability/:date` — Get lender's declared/frozen availability & remaining balance for `date`.
- `PUT /availability/:date` — Declare or update offered amount in paise (must be `<= max_daily_allowance_paise`, weekday only, before 17:00 IST cutoff).
- `POST /availability/:date/withdraw` — Withdraw availability before 17:00 IST cutoff.
- `GET /lenders/schedules` — List lender's calendar date-range lending schedules.
- `POST /lenders/schedules` — Create calendar date-range schedule (`startDate`, `endDate`, `amountPaise`), reserving Mon–Fri operating days.
- `DELETE /lenders/schedules/:id` — Cancel future unfrozen dates in a lender schedule.
- `GET /lenders/priorities` — Get lender's ordered priority list.
- `PUT /lenders/priorities` — Replace/reorder priority list (for future draws; preserves past snapshots).
- `GET /lenders/assignments` — View current/recent allocations funded by this lender.

### 6. `/api/v1/collectors`
- `GET /collectors/requests/:date` — Get collector's request for `date`.
- `PUT /collectors/requests/:date` — Create/update collection request (`requestedAmountPaise`, `preferredTime`, `notes`).
- `DELETE /collectors/requests/:date` — Withdraw request before draw/assignment.
- `GET /collectors/offers` — View open partial offers & pending invitations eligible for this collector.
- `GET /collectors/status/:date` — Current day allocation & fairness/cooldown summary.

### 7. `/api/v1/draws`
- `GET /draws/:date` — User-safe draw summary for `date` (no private seeds or other users' private details).

### 8. `/api/v1/invitations`
- `GET /invitations` — List collector's pending & historical invitations.
- `POST /invitations/:id/accept` *(Idempotency-Key)* — Accept invitation (supports full or allowed partial acceptance).
- `POST /invitations/:id/decline` *(Idempotency-Key)* — Decline invitation (triggers release & immediate reassignment if eligible).

### 9. `/api/v1/allocations` & `/api/v1/contributions`
- `GET /allocations/:id` — Detailed status + dual confirmation timeline for participant/admin.
- `POST /allocations/partial/:availabilityId/claim` *(Idempotency-Key)* — Atomic first-valid claim against released partial lender balance.
- `GET /contributions/ad-hoc` — List user's ad-hoc contributions.
- `POST /contributions/ad-hoc` *(Idempotency-Key)* — Create voluntary ad-hoc contribution & trigger eligible matching.

### 10. `/api/v1/transfers`, `/api/v1/confirmations` & `/api/v1/disputes`
- `POST /confirmations/:allocationId/lender` *(Idempotency-Key)* — Lender confirms actual transfer sent.
- `POST /confirmations/:allocationId/collector` *(Idempotency-Key)* — Collector confirms actual transfer received.
- `POST /disputes` *(Idempotency-Key)* — Raise dispute on an allocation (`AMOUNT_MISMATCH`, `NOT_RECEIVED`, etc.).
- `GET /disputes` — View user's disputes.

### 11. `/api/v1/notifications`, `/api/v1/history` & `/api/v1/settings`
- `GET /notifications` — Paginated inbox + unread count.
- `PATCH /notifications/:id/read` — Mark single notification read.
- `POST /notifications/read-all` — Mark all read.
- `GET /history` — Paginated lender/collector history & ledger events.
- `GET /settings/public` — Public runtime rules (`maxDailyAllowancePaise`, IST cutoffs, `appVersions` check).

### 12. `/api/v1/admin` *(Requires `ADMIN` / `SUPER_ADMIN` RBAC)*
- `GET /admin/users`, `GET /admin/users/:id` — Search/filter users & participation history.
- `POST /admin/users/:id/approve`, `POST /admin/users/:id/reject` — Registration decisions (cannot self-approve).
- `POST /admin/users/:id/suspend`, `POST /admin/users/:id/reactivate` — Account moderation (with mandatory reason).
- `GET /admin/operations/:date` — Active lenders, eligible collectors, draw results, invitations, expired, unallocated balances, confirmations.
- `POST /admin/draws/:date/trigger` — Manual idempotent draw trigger/recovery (audited).
- `POST /admin/allocations/:id/reassign`, `POST /admin/allocations/:id/cancel` — Manual intervention (mandatory `reason` + `audit_logs`).
- `GET /admin/disputes`, `POST /admin/disputes/:id/resolve` — Resolve disputes (`RESOLVED_COMPLETED` / `RESOLVED_CANCELLED`).
- `GET /admin/reconciliation/:date` — Ledger vs balance integrity report.
- `GET /admin/settings`, `PUT /admin/settings/:key` — Update allowance, deadlines, cooldown/fairness policies, release times.
- `GET /admin/jobs`, `POST /admin/jobs/:id/retry` — Monitor & retry failed background jobs.
- `GET /admin/audit-logs` — Filterable immutable audit log viewer.
