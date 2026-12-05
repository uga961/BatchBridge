# DATABASE_SCHEMA.md — BatchBridge Turso / libSQL Schema

All monetary values are stored as **INTEGER paise** (`₹200 = 20000`).  
All business dates (`participation_date`, `allocation_date`, `draw_date`) use `TEXT` in `YYYY-MM-DD` (`Asia/Kolkata`).  
All timestamps use `TEXT` ISO-8601 UTC (`YYYY-MM-DDTHH:MM:SS.sssZ`) or `INTEGER` epoch ms (standardized to ISO-8601 UTC `TEXT` with millisecond precision for readability and deterministic lexicographical ordering).

## 1. Entity Relationship Diagram

```mermaid
erDiagram
    users ||--o{ user_roles : has
    users ||--o| admin_users : "may be"
    users ||--o| registration_requests : submits
    users ||--o{ user_sessions : owns
    users ||--o{ verification_tokens : receives
    users ||--o{ daily_participation : reserves
    users ||--o{ lender_availability : declares
    users ||--o{ lender_priority : configures
    users ||--o{ collection_requests : requests
    users ||--o{ ad_hoc_contributions : contributes
    users ||--o{ notification_devices : registers
    users ||--o{ notifications : receives

    daily_participation ||--o| lender_availability : backs
    daily_participation ||--o| collection_requests : backs
    daily_participation ||--o| ad_hoc_contributions : backs

    draw_sessions ||--o{ draw_candidates : evaluates
    draw_sessions ||--o{ draw_results : produces
    draw_sessions ||--o{ cooldown_history : records
    draw_sessions ||--o{ allocations : generates

    lender_availability ||--o{ allocations : funds
    ad_hoc_contributions ||--o{ allocations : funds
    collection_requests ||--o{ allocations : fulfills

    users ||--o{ daily_collector_lender_locks : "locked as collector"
    allocations ||--o{ invitations : issues
    allocations ||--o{ allocation_events : "appends ledger"
    allocations ||--o{ transfer_confirmations : confirms
    allocations ||--o{ disputes : "may raise"
```

## 2. Core Tables & Constraints

### Identity, Auth & RBAC
- **`users`**: `id` (PK, UUIDv7/ULID), `employee_id` (`UNIQUE`), `email` (`UNIQUE`), `full_name`, `password_hash` (Argon2id), `status` (`PENDING|APPROVED|REJECTED|SUSPENDED|DISABLED`), `email_verified_at`, `approved_by` (FK `users.id`), `approved_at`, `rejection_reason`, `created_at`, `updated_at`.
- **`user_roles`**: `id` (PK), `user_id` (FK `users.id`), `role` (`USER|ADMIN|SUPER_ADMIN`), `granted_by`, `granted_at`. `UNIQUE(user_id, role)`.
- **`admin_users`**: `user_id` (PK, FK `users.id`), `admin_tier` (`SUPER_ADMIN|OPS_ADMIN|AUDITOR`), `permissions_json`, `is_active`, `created_at`, `updated_at`.
- **`registration_requests`**: `id` (PK), `user_id` (`UNIQUE`, FK `users.id`), `submitted_at`, `reviewed_by` (FK `users.id`), `reviewed_at`, `decision` (`PENDING|APPROVED|REJECTED`), `notes`.
- **`user_sessions`**: `id` (PK), `user_id` (FK `users.id`), `refresh_token_hash` (`UNIQUE`), `token_family_id`, `device_info`, `ip_address`, `expires_at`, `rotated_at`, `revoked_at`, `created_at`.
- **`verification_tokens`**: `id` (PK), `user_id` (FK `users.id`), `token_type` (`EMAIL_VERIFY|PASSWORD_RESET`), `token_hash` (`UNIQUE`), `expires_at`, `consumed_at`, `created_at`.

### Daily Participation & Preferences
- **`daily_participation`**: `id` (PK), `user_id` (FK `users.id`), `participation_date` (`YYYY-MM-DD`), `role` (`LENDER|COLLECTOR`), `status` (`ACTIVE|WITHDRAWN|LOCKED`), `locked_at`, `created_at`, `updated_at`.
  - **Constraint:** `UNIQUE(user_id, participation_date)` — guarantees one role per user per day.
- **`lender_schedules`**: `id` (PK), `user_id` (FK `users.id`), `start_date` (`YYYY-MM-DD`), `end_date` (`YYYY-MM-DD`), `amount_paise` (`CHECK > 0`), `status` (`ACTIVE|CANCELLED|COMPLETED`), `created_at`, `updated_at`.
  - Tracks multi-day weekday calendar commitments ("lend until date") that materialize `daily_participation` and `lender_availability` rows across Mon–Fri.
- **`lender_availability`**: `id` (PK), `user_id` (FK `users.id`), `participation_date`, `participation_id` (FK `daily_participation.id`), `schedule_id` (nullable FK `lender_schedules.id`), `declared_amount_paise` (`CHECK > 0`), `remaining_amount_paise` (`CHECK >= 0 AND remaining_amount_paise <= declared_amount_paise`), `status` (`OPEN|FROZEN|PARTIALLY_ALLOCATED|FULLY_ALLOCATED|WITHDRAWN|CLOSED`), `priority_snapshot_json`, `frozen_at`, `withdrawn_at`, `created_at`, `updated_at`.
  - **Constraint:** `UNIQUE(user_id, participation_date)`.
- **`lender_priority`**: `id` (PK), `lender_user_id` (FK `users.id`), `target_collector_user_id` (FK `users.id`), `rank_order` (`INTEGER CHECK > 0`), `is_active`, `created_at`, `updated_at`.
  - **Constraint:** `UNIQUE(lender_user_id, target_collector_user_id)` and `CHECK(lender_user_id != target_collector_user_id)`.
- **`collection_requests`**: `id` (PK), `collector_user_id` (FK `users.id`), `participation_date`, `participation_id` (FK `daily_participation.id`), `requested_amount_paise` (`CHECK > 0`), `allocated_amount_paise` (`CHECK >= 0 AND allocated_amount_paise <= requested_amount_paise`), `preferred_time` (`MORNING|AFTERNOON|EVENING`), `notes`, `status` (`OPEN|MATCHED|PARTIALLY_FULFILLED|FULFILLED|WITHDRAWN|EXPIRED`), `created_at`, `updated_at`.
  - **Constraint:** `UNIQUE(collector_user_id, participation_date)`.

### Draw, Fairness, Invitations & Allocations
- **`draw_sessions`**: `id` (PK), `draw_date` (`UNIQUE`), `scheduled_at`, `started_at`, `completed_at`, `status` (`PENDING|RUNNING|COMPLETED|COMPLETED_WITH_WARNINGS|FAILED`), `total_lenders`, `total_lender_capacity_paise`, `total_eligible_collectors`, `assigned_count`, `unallocated_lender_paise`, `algorithm_version`, `seed_commitment_hash`, `encrypted_seed_payload`, `notes`.
- **`draw_candidates`**: `id` (PK), `draw_session_id` (FK), `user_id` (FK), `role` (`LENDER|COLLECTOR`), `is_eligible`, `exclusion_reason`, `fairness_score`, `days_since_last_collection`, `completed_collections_count`, `cooldown_until_date`, `snapshot_json`. `UNIQUE(draw_session_id, user_id)`.
- **`draw_results`**: `id` (PK), `draw_session_id` (FK), `slot_order`, `lender_user_id` (FK), `lender_availability_id` (FK), `collector_user_id` (FK, nullable if unassigned), `offered_amount_paise`, `selection_source` (`PRIORITY|FAIR_RANDOM|REASSIGNMENT|FALLBACK|UNASSIGNED`), `priority_rank_used`, `fairness_score_used`, `decision_reason`.
- **`daily_collector_lender_locks`**: `collector_user_id` (FK `users.id`), `allocation_date` (`YYYY-MM-DD`), `lender_user_id` (FK `users.id`), `active_allocation_count` (`CHECK >= 1`), `created_at`, `updated_at`.
  - **Constraint:** `PRIMARY KEY (collector_user_id, allocation_date)`. Enforces strictly one lender per collector per day while permitting multiple partial allocations from that *same* lender on that day. Released only when all invitations/allocations for that pair on that date are `DECLINED`/`EXPIRED`/`CANCELLED`.
- **`allocations`**: `id` (PK), `allocation_date`, `source_type` (`REGULAR|PARTIAL_RELEASE|AD_HOC`), `draw_session_id` (nullable FK), `lender_user_id` (FK), `collector_user_id` (FK), `lender_availability_id` (nullable FK), `ad_hoc_contribution_id` (nullable FK), `collection_request_id` (nullable FK), `offered_amount_paise` (`CHECK > 0`), `accepted_amount_paise` (`CHECK >= 0`), `status` (`DRAWN|INVITED|ACCEPTED|TRANSFER_PENDING|LENDER_CONFIRMED|COLLECTOR_CONFIRMED|COMPLETED|DECLINED|EXPIRED|CANCELLED|DISPUTED`), `preferred_time`, `release_window` (`INITIAL|MORNING|AFTERNOON|EVENING|IMMEDIATE`), `reassignment_count`, `created_at`, `updated_at`.
- **`invitations`**: `id` (PK), `allocation_id` (FK), `draw_session_id` (nullable FK), `invitation_type` (`REGULAR_DRAW|REASSIGNMENT|PARTIAL_REDISTRIBUTION|AD_HOC`), `lender_user_id` (FK), `collector_user_id` (FK), `allocation_date`, `offered_amount_paise`, `expires_at`, `status` (`PENDING|ACCEPTED|DECLINED|EXPIRED|CANCELLED|SUPERSEDED`), `responded_at`, `decline_reason`, `attempt_number`, `created_at`.
- **`cooldown_history`**: `id` (PK), `user_id` (FK), `calculated_for_date`, `draw_session_id` (nullable FK), `eligible_collectors_count`, `daily_slots_count`, `rotation_cycle`, `cooldown_days`, `last_completed_allocation_date`, `cooldown_until_date`, `is_in_cooldown`, `fallback_applied`, `created_at`.

### Contributions, Immutable Ledger, Confirmations & Disputes
- **`ad_hoc_contributions`**: `id` (PK), `lender_user_id` (FK), `contribution_date`, `participation_id` (FK), `offered_amount_paise` (`CHECK > 0`), `remaining_amount_paise` (`CHECK >= 0`), `status` (`OPEN|MATCHING|PARTIALLY_ALLOCATED|FULLY_ALLOCATED|WITHDRAWN|CLOSED`), `created_at`, `updated_at`.
- **`contribution_records`**: `id` (PK), `lender_user_id` (FK), `contribution_date`, `source_type` (`REGULAR|AD_HOC`), `source_id`, `total_offered_paise`, `total_allocated_paise`, `total_confirmed_paise`, `remaining_paise` (`CHECK >= 0`), `status`, `created_at`, `updated_at`. `UNIQUE(source_type, source_id)`.
- **`allocation_events`** *(append-only immutable ledger)*: `id` (PK), `allocation_id` (nullable FK), `draw_session_id` (nullable FK), `lender_user_id` (FK), `collector_user_id` (nullable FK), `allocation_date`, `event_type`, `amount_paise`, `currency` (`'INR'`), `previous_balance_paise`, `new_balance_paise`, `confirmation_status`, `initiating_user_id` (FK), `metadata_json`, `created_at`.
- **`transfer_confirmations`**: `id` (PK), `allocation_id` (FK), `confirming_user_id` (FK), `party_role` (`LENDER|COLLECTOR`), `confirmed_amount_paise` (`CHECK > 0`), `confirmation_method` (`IN_APP|ADMIN_OVERRIDE`), `note`, `confirmed_at`, `created_at`.
  - **Constraints:** `UNIQUE(allocation_id, party_role)` AND `UNIQUE(allocation_id, confirming_user_id)` — guarantees no duplicate confirmations and prevents one user from confirming both sides.
- **`disputes`**: `id` (PK), `allocation_id` (FK), `raised_by_user_id` (FK), `dispute_type` (`AMOUNT_MISMATCH|NOT_RECEIVED|CONFIRMATION_TIMEOUT|OTHER`), `description`, `status` (`OPEN|UNDER_REVIEW|RESOLVED_COMPLETED|RESOLVED_CANCELLED|CLOSED`), `resolution_notes`, `resolved_by_admin_id` (nullable FK), `resolved_at`, `created_at`, `updated_at`.

### Operations, Notifications, Audit & Metadata
- **`notifications`**: `id` (PK), `user_id` (FK), `event_type`, `title`, `body`, `deep_link`, `dedupe_key` (`UNIQUE`), `payload_json`, `is_read`, `read_at`, `fcm_status` (`PENDING|SENT|FAILED|SKIPPED`), `fcm_sent_at`, `expires_at`, `created_at`.
- **`notification_devices`**: `id` (PK), `user_id` (FK), `fcm_token` (`UNIQUE`), `platform` (`ANDROID`), `device_name`, `app_version`, `is_active`, `last_seen_at`, `created_at`, `updated_at`.
- **`audit_logs`**: `id` (PK), `actor_user_id` (nullable FK), `actor_role`, `action`, `entity_type`, `entity_id`, `reason`, `before_json`, `after_json`, `request_id`, `ip_address`, `created_at`.
- **`system_settings`**: `key` (PK), `value_json`, `value_type`, `description`, `updated_by`, `updated_at`.
- **`background_jobs`**: `id` (PK), `job_type`, `job_key` (`UNIQUE`), `run_for_date`, `scheduled_at`, `status` (`PENDING|RUNNING|COMPLETED|FAILED|CANCELLED`), `attempts`, `max_attempts`, `locked_by`, `locked_until`, `last_error`, `payload_json`, `started_at`, `completed_at`, `created_at`, `updated_at`.
- **`idempotency_records`**: `id` (PK), `idempotency_key`, `operation`, `user_id`, `request_hash`, `response_status`, `response_body_json`, `expires_at`, `created_at`. `UNIQUE(idempotency_key, operation, user_id)`.
- **`app_versions`**: `id` (PK), `platform` (`ANDROID`), `version_name`, `version_code` (`UNIQUE`), `min_supported_version_code`, `release_notes`, `download_url`, `is_mandatory_update`, `published_at`, `created_at`.
