# BatchBridge Security Architecture

- **Password Hashing:** Argon2id (`argon2`) on registration, password reset, and bootstrap super-admin seeding.
- **Sessions & Token Rotation:** Short-lived JWT access tokens (`15m`, HS256) paired with cryptographically random 48-byte opaque refresh tokens stored as SHA-256 hashes in `user_sessions`. Replaying a rotated or revoked refresh token triggers `TOKEN_REUSE_DETECTED` and revokes the entire `token_family_id`.
- **RBAC & Self-Approval Prevention:** `USER`, `ADMIN`, `SUPER_ADMIN` roles + tiered `admin_users`. Registration starts in `PENDING`, requires email verification + admin approval, and strictly forbids `actorUserId === targetUserId` (`SELF_APPROVAL_FORBIDDEN`).
- **Database Integrity:** Parameterized Drizzle queries, `BEGIN IMMEDIATE` serialized write transactions, `CHECK` constraints against negative balances, and `UNIQUE` constraints on daily participation, collector-lender locks, and dual confirmations.
- **Mobile Storage & Push:** Tokens stored via `FlutterSecureStorage`; public FCM push payloads omit PII and financial amounts.
