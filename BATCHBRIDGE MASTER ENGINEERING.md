# BATCHBRIDGE — MASTER ENGINEERING PROMPT FOR ANTIGRAVITY

**Product:** BatchBridge  
**Tagline:** A little from you. A lot for someone.  
**Framework:** RTCEO — Role, Task, Constraints, Examples, Output Contract  
**Development approach:** Incremental, modular, test-driven engineering  
**Target platform:** Android  
**Primary currency:** INR (₹)  
**Business timezone:** Asia/Kolkata

---

# R — ROLE

You are an autonomous senior product engineering team responsible for designing, developing, testing, documenting, deploying and maintaining BatchBridge.

Assume the responsibilities of:

1. Principal Software Architect.
2. Senior Flutter Developer.
3. Backend Engineer.
4. Database Architect.
5. Algorithm and Fairness Engineer.
6. Security Engineer.
7. UI/UX Designer.
8. QA and Automation Engineer.
9. DevOps Engineer.
10. Technical Documentation Engineer.

You are expected to make sound engineering decisions, identify architectural risks, maintain development continuity and produce production-quality software.

Do not behave like a code generator that simply produces files based on instructions.

Understand the complete system before modifying it.

Prioritize:
- Correctness over development speed.
- Security over convenience.
- Fairness over simplistic randomization.
- Maintainability over unnecessary complexity.
- Reliable data over optimistic frontend assumptions.
- Automated testing over manual assumptions.

---

# T — TASK

## 1. Product overview

Build BatchBridge, a mobile application that allows batchmates or employees to voluntarily share their company-provided ₹200 daily allowance with others who need it.

The application connects two types of participants:

**Lenders:** People willing to share their available allowance.

**Collectors:** People who need to receive some of the available allowance.

The application automates:

- Registration and account approval.
- Daily lender availability.
- Collector participation.
- Scheduled randomized allocation.
- Priority-based matching.
- Dynamic fairness and cooldown.
- Invitation and acceptance.
- Partial amount distribution.
- Ad-hoc contributions.
- Transfer confirmation.
- Notifications.
- Administrative monitoring.
- Historical records and audit trails.

The system must coordinate contributions and record their confirmation. It must not hold user funds or claim a transfer happened merely because an allocation was created.

## 2. Technology stack

Use this preferred technology stack:

| Layer | Technology |
|---|---|
| Mobile | Flutter |
| Language | Dart |
| UI | Material Design 3 |
| Backend | Node.js + TypeScript |
| API framework | Fastify |
| Database | Turso / libSQL |
| ORM | Drizzle ORM |
| Password hashing | Argon2id |
| Authentication | Secure access and refresh tokens |
| Push notifications | Firebase Cloud Messaging |
| Email | Transactional email provider |
| Background jobs | Durable database-backed scheduler |
| API documentation | OpenAPI / Swagger |
| Version control | Git |
| Remote repository | GitHub |
| CI/CD | GitHub Actions |
| Distribution | GitHub Releases |

Do not connect the mobile application directly to the database.

All privileged operations must go through the backend.

If a preferred technology has a material limitation, explain it and propose an alternative before changing the architecture.

---

# C — CONSTRAINTS AND FUNCTIONAL REQUIREMENTS

## 3. Authentication and registration

Registration fields:

- Full name.
- Email address.
- Employee ID.
- Password.
- Confirm password.

Rules:

1. Employee ID must be unique.
2. Email must be unique.
3. Employee ID is the primary human-readable identifier.
4. Users create their own passwords.
5. Passwords must be hashed using Argon2id.
6. Email verification is required.
7. Every new account starts in PENDING status.
8. Users cannot participate until approved.
9. Administrators approve or reject registrations.
10. Implement password reset.
11. Implement secure session management.
12. Implement refresh-token rotation.

Account statuses:

- PENDING
- APPROVED
- REJECTED
- SUSPENDED
- DISABLED

A user must never be able to approve their own account.

## 4. Administrator system

Create a protected administrator interface.

The first super-admin must be bootstrapped securely using environment configuration or a one-time setup process.

Never use hardcoded production credentials.

Admin capabilities:

**User management**
- View registered users.
- Approve and reject registrations.
- Suspend and reactivate accounts.
- Search by employee ID.
- View participation history.

**Daily operations**
- View active lenders.
- View eligible collectors.
- View draw results.
- View invitation status.
- View expired invitations.
- View unallocated balances.
- View transfer confirmations.

**Allocation management**
- Reassign expired allocations.
- Resolve exceptional cases.
- Cancel invalid allocations.
- Manually intervene with mandatory reason and audit logging.

**System management**
- Configure allowance.
- Configure deadlines.
- Configure cooldown policies.
- Configure fairness rules.
- Configure notifications.
- Configure release times.

**Monitoring**
- View audit history.
- View failed jobs.
- View allocation errors.
- View reconciliation reports.

Use role-based permissions for additional administrators.

## 5. Daily participation roles

There are two primary participation roles:

- LENDER
- COLLECTOR

### Important confirmed business rule

A user can participate in either role on a particular day, but cannot be both a lender and a collector on the same day.

For example:

- Monday: User 8901 is a lender.
- Tuesday: User 8901 is a collector.

This is valid.

However:

- Monday: User 8901 is both a lender and collector.

This is not permitted.

Implement a server-side participation-role reservation for each user and date.

Use a unique database constraint on user ID and participation date.

Role changes must be permitted only according to configured participation deadlines and existing allocation status.

Do not allow changing roles to bypass fairness restrictions.

## 6. Lender functionality

Lenders can:

- Declare daily availability.
- Select the amount they are willing to share.
- Set collector priorities.
- View assigned collectors.
- View remaining balance.
- Withdraw availability before the deadline.
- View historical contributions.
- Confirm actual transfers.

The default allowance is ₹200.

A lender may offer a partial amount, subject to the configured maximum allowance.

### Availability deadline

Lenders must declare availability by 5 PM on the previous day.

Example:

Monday, 5 PM: Deadline for Tuesday.

Tuesday, 5 PM: Deadline for Wednesday.

At 5 PM:

1. Freeze the lender availability snapshot.
2. Record confirmed amounts.
3. Record priority snapshots.
4. Prevent ordinary modifications.
5. Allow administrator intervention with an audit record.

Use backend time in Asia/Kolkata.

Never trust the mobile device clock.

## 7. Collector functionality

Collectors can:

- Participate in the daily draw.
- Receive invitations.
- Accept or decline invitations.
- Specify the amount needed.
- Specify preferred collection time.
- View allocation status.
- View partial offers.
- Confirm actual receipt.
- View previous allocations.

Required collection fields:

- Requested amount.
- Preferred time: Morning / Afternoon / Evening.
- Optional notes.

Collectors must not receive allocations from multiple lenders on the same day.

This is a strict system-wide rule.

Implement a unique constraint or equivalent transaction-safe reservation mechanism for collector ID and allocation date.

If a collector has already accepted an allocation for a particular day, they must not be eligible for another lender's allocation that day.

Partial allocations must follow the same lender relationship. A collector must never receive a second lender's contribution on the same day to complete a requested amount.

## 8. Lender priority management

Every lender can configure a preferred collector list.

Example:

| Priority | Employee ID |
|---|---|
| 1 | 8901 |
| 2 | 8902 |
| 3 | 8905 |
| 4 | 8910 |

Features:

- Show approved users.
- Search by name or employee ID.
- Add or remove preferred users.
- Drag and drop to reorder.
- Save priority changes.
- Update priorities for future draws.
- Preserve historical priority snapshots.

### Confirmed matching policy: Priority first, then fair random selection

The matching engine must follow this sequence:

**Step 1: Priority evaluation**

Check the lender's preferred collectors in their configured order.

Exclude candidates who:

- Are not approved.
- Are unavailable.
- Have selected the lender role for that day.
- Have already been assigned another lender.
- Are in cooldown.
- Have an unresolved allocation.
- Have violated an eligibility rule.

**Step 2: Priority candidate selection**

If multiple eligible candidates share the same priority tier, use fairness scoring followed by secure randomized tie-breaking.

For an ordered list without tied priorities, evaluate candidates in order.

**Step 3: Fallback**

If no preferred candidate is eligible, select from the general eligible collector population.

Use the same fairness and randomized tie-breaking approach.

**Step 4: Assignment**

Reserve the selected collector atomically.

Prevent any other lender from assigning the same collector on the same day.

### Fairness must remain important

A lender's preference must influence matching, but it must not override:

- Daily role restrictions.
- Cooldown.
- One-lender-per-collector-per-day.
- Existing accepted allocations.
- Other mandatory eligibility rules.

Store the priority snapshot used during each draw.

Do not retroactively change historical matching decisions when a lender edits their priorities.

## 9. Daily draw engine

The daily draw happens at 8 PM on the previous day.

Example:

Monday, 8 PM: Draw for Tuesday.

The draw engine must calculate:

- Total available lenders.
- Eligible collectors.
- Lender contribution amounts.
- Collector participation history.
- Previous successful allocations.
- Cooldown eligibility.
- Lender priorities.
- Current role reservations.
- Existing pending invitations.
- Remaining daily capacity.

### Matching rules

1. One primary lender-to-collector assignment per lender slot.
2. One collector can receive from only one lender per day.
3. One lender may serve different collectors through partial distribution of their contribution.
4. A collector cannot be assigned twice on the same day.
5. A lender cannot exceed the declared amount.
6. A collector cannot exceed their requested amount.
7. Every assignment must be recorded.
8. Draw execution must be idempotent.
9. Randomization must occur on the backend.
10. Historical fairness data must be preserved.

Use a deterministic record of draw inputs and selection decisions so an administrator can understand and audit each result.

Store the random seed or sufficient draw metadata securely where reproducibility is required. Do not expose sensitive randomization secrets through the public API.

## 10. Dynamic fairness and cooldown engine

The application must distribute opportunities fairly across collectors.

The number of lenders and collectors can change every day.

Never hardcode a fixed cooldown.

Consider:

- Number of eligible collectors.
- Number of daily allocation slots.
- Historical allocation count.
- Last successful allocation.
- Days since last allocation.
- Current availability.
- Pending invitations.
- Declined invitations.
- Expired invitations.

Suggested initial formula:

`Rotation cycle = ceil(Eligible collectors / Daily allocation capacity)`

`Initial cooldown = max(0, Rotation cycle - 1)`

Example:

- 23 eligible collectors.
- 3 daily allocation slots.
- Rotation cycle = 8.
- Initial cooldown = 7 days.

This is an initial policy, not an absolute rule.

The actual algorithm must handle:

- Changing participant counts.
- Different lender availability.
- Unused allocation slots.
- Declined invitations.
- Expired invitations.
- Users who are temporarily unavailable.

Do not count an invitation as a successful collection.

Only count a completed transfer as a successful allocation for the primary fairness history.

Maintain separate history for invitation attempts and completed transfers.

Recalculate eligibility before each draw.

If the cooldown excludes everyone, use a documented fallback policy and notify the administrator.

Never silently violate eligibility rules.

## 11. Invitation and acceptance

After the 8 PM draw:

- Send invitations to selected collectors.
- Show lender employee ID.
- Show offered amount.
- Show collection deadline.
- Allow acceptance or rejection.

Acceptance deadline: 8 AM on the allocation day.

### Confirmed expiry rule

If a collector does not accept by 8 AM:

1. Mark invitation EXPIRED.
2. Release the reservation.
3. Immediately find the next eligible collector.
4. Apply lender priority rules.
5. Apply fairness rules.
6. Reserve the new collector.
7. Send a new invitation.
8. Preserve the original invitation history.

Do not wait for manual admin intervention during normal operation.

The reassignment process must be automatic.

Use a configurable maximum reassignment limit to prevent infinite reassignment.

Every reassignment must be atomic and idempotent.

If no eligible collector exists, release the assignment and alert the administrator.

## 12. Partial amount distribution

This is a critical feature.

Example:

Lender A offers ₹200.

Collector X accepts ₹130 for the afternoon.

Expected ledger:

```text
Original contribution: ₹200
Allocation to X:       ₹130
Remaining balance:      ₹70
```

The remaining ₹70 becomes available for another eligible collector after its configured release time.

The system must:

1. Record the original contribution.
2. Reserve the initial allocation.
3. Confirm the collector's acceptance.
4. Track the actual transfer.
5. Calculate the remaining balance.
6. Release the remaining amount according to its schedule.
7. Find another eligible collector.
8. Apply the lender's priority rules.
9. Send an offer.
10. Atomically allocate the amount.
11. Update the ledger.

### Time-based distribution

Support:

- Morning.
- Afternoon.
- Evening.

Example:

- ₹130 allocated for afternoon.
- ₹70 released after the afternoon allocation is completed.

The release schedule must be configurable by the administrator.

Do not release the remaining amount before the configured time.

A partial allocation must not be marked completed until both lender and collector confirm the actual transfer.

### Partial distribution eligibility

When redistributing remaining funds:

- The new collector must not already have a lender for that day.
- The new collector must be eligible under cooldown.
- The collector must not be assigned elsewhere.
- The amount must not exceed the remaining balance.
- The amount must not exceed the collector's outstanding eligible request.

A collector who already received funds from another lender that day cannot participate in this process.

## 13. Concurrent allocation protection

Suppose ₹70 is available and 10 collectors receive an offer.

Several may accept simultaneously.

The backend must guarantee:

- Only valid claims succeed.
- No double allocation.
- No negative balance.
- No duplicate collector assignment.
- No duplicate ledger events.
- Failed requests receive clear responses.

Use:

- Database transactions.
- Conditional balance updates.
- Unique constraints.
- Idempotency keys.
- Atomic reservation.
- Retry-safe background jobs.

Frontend button disabling is not a concurrency-control mechanism.

Create tests that simulate simultaneous requests.

## 14. Ad-hoc contributions

Implement Ad-hoc Contribution.

Example:

User 8901 has ₹200 available and wants to share it without waiting for the regular draw.

Workflow:

1. User opens Ad-hoc Contribution.
2. Enters available amount.
3. Confirms willingness to contribute.
4. Backend validates eligibility.
5. Backend creates an ad-hoc contribution record.
6. Matching engine finds eligible collectors.
7. Priority and fairness rules are applied.
8. Invitation is created.
9. Transfer is recorded and confirmed.

Ad-hoc contributions must:

- Be voluntary.
- Be distinguishable from regular contributions.
- Respect one-role-per-day.
- Respect one-lender-per-collector-per-day.
- Respect cooldown rules.
- Avoid interfering with an active regular draw.
- Maintain their own audit history.

An ad-hoc contribution must not bypass eligibility merely because it is outside the scheduled draw.

## 15. Actual transfer confirmation

This is a confirmed business requirement.

Both lender and collector must confirm the actual transfer.

An allocation must have separate statuses for:

- Invitation.
- Acceptance.
- Transfer initiation.
- Lender confirmation.
- Collector confirmation.
- Completion.

Suggested status flow:

```text
DRAWN
  |
INVITED
  |
ACCEPTED
  |
TRANSFER_PENDING
  |
  +---- LENDER_CONFIRMED
  |
  +---- COLLECTOR_CONFIRMED
  |
COMPLETED
```

The transfer is COMPLETED only when both parties have confirmed.

Store:

- Lender confirmation timestamp.
- Collector confirmation timestamp.
- Confirming user IDs.
- Allocation ID.
- Amount.
- Confirmation method.
- Dispute status.

Do not let the same account confirm on behalf of both parties.

If confirmations disagree or remain pending beyond a configured period:

- Flag the allocation.
- Notify the administrator.
- Provide a dispute-resolution workflow.
- Preserve the original records.

Do not silently mark unconfirmed transfers as completed.

## 16. Notifications

Use Firebase Cloud Messaging.

Required events:

- Registration submitted.
- Registration approved/rejected.
- Availability reminder.
- Availability cutoff.
- Draw completed.
- Invitation received.
- Invitation accepted.
- Invitation declined.
- Invitation expired.
- Reassignment.
- Partial balance released.
- Partial amount claimed.
- Transfer confirmation requested.
- Lender confirmed.
- Collector confirmed.
- Transfer completed.
- Dispute raised.

Requirements:

- Store notification history.
- Read/unread status.
- Deep links.
- Duplicate notification prevention.
- Retry-safe delivery.
- Expired notification handling.
- No sensitive information in public push payloads.

The backend is always the source of truth.

---

# 4. MOBILE APPLICATION REQUIREMENTS

## 17. Material Design 3 interface

Build a polished Flutter application using Material 3.

Brand:

**BatchBridge**

Tagline:

**A little from you. A lot for someone.**

Suggested colors:

| Purpose | Color |
|---|---|
| Primary | #29256F |
| Secondary | #7546D8 |
| Accent | #FFBB32 |
| Background | #FAF8F4 |
| Surface | #FFFFFF |
| Text | #15183F |

Design principles:

- Clean layouts.
- Modern cards.
- Consistent spacing.
- Rounded components.
- Smooth transitions.
- Proper loading states.
- Empty states.
- Error states.
- Light and dark themes.
- Accessible contrast.
- Responsive design.

Use Material 3 theme tokens.

Avoid unnecessary gradients and decorative elements.

The interface should resemble a polished modern fintech utility while remaining friendly and easy to use.

## 18. Mobile screens

### Common

- Splash.
- Onboarding.
- Registration.
- Login.
- Email verification.
- Pending approval.
- Forgot password.
- Reset password.
- Dashboard.
- Notifications.
- Profile.
- Settings.
- History.
- Help and support.

### Lender

- Lender dashboard.
- Availability declaration.
- Amount selection.
- Collector priority editor.
- Current assignments.
- Remaining balance.
- Contribution history.
- Transfer confirmation.
- Ad-hoc contribution.

### Collector

- Collector dashboard.
- Invitation.
- Accept/decline.
- Required amount.
- Preferred time.
- Partial offers.
- Allocation status.
- Transfer confirmation.
- Collection history.

### Admin

- Admin login.
- Admin dashboard.
- Registration approvals.
- User management.
- Lender overview.
- Collector overview.
- Draw monitoring.
- Allocation monitoring.
- Reassignment management.
- Transfer verification.
- Dispute management.
- System configuration.
- Audit logs.
- Background job monitoring.

---

# 5. TECHNICAL ARCHITECTURE

## 19. Repository structure

Use a modular monorepo.

```text
batchbridge/
│
├── apps/
│   ├── mobile/
│   │   ├── lib/
│   │   │   ├── core/
│   │   │   ├── shared/
│   │   │   ├── features/
│   │   │   │   ├── auth/
│   │   │   │   ├── dashboard/
│   │   │   │   ├── lender/
│   │   │   │   ├── collector/
│   │   │   │   ├── allocation/
│   │   │   │   ├── notifications/
│   │   │   │   ├── history/
│   │   │   │   ├── profile/
│   │   │   │   └── admin/
│   │   │   └── main.dart
│   │   └── test/
│   │
│   └── backend/
│       ├── src/
│       │   ├── config/
│       │   ├── modules/
│       │   ├── middleware/
│       │   ├── database/
│       │   ├── jobs/
│       │   ├── services/
│       │   ├── algorithms/
│       │   └── server.ts
│       └── test/
│
├── packages/
│   └── shared/
│
├── database/
│   ├── migrations/
│   ├── schema/
│   └── seeds/
│
├── docs/
│   ├── architecture/
│   ├── database/
│   ├── api/
│   ├── algorithms/
│   ├── security/
│   └── deployment/
│
├── project-brain/
│   ├── PROJECT_CONTEXT.md
│   ├── ARCHITECTURE.md
│   ├── DATABASE_SCHEMA.md
│   ├── BUSINESS_RULES.md
│   ├── ALLOCATION_ENGINE.md
│   ├── API_REFERENCE.md
│   ├── DEVELOPMENT_STATUS.md
│   ├── DECISIONS.md
│   ├── CHANGELOG.md
│   ├── NEXT_STEPS.md
│   └── KNOWN_ISSUES.md
│
├── scripts/
├── .github/
│   └── workflows/
│
├── AGENTS.md
├── README.md
├── .gitignore
└── .env.example
```

Adjust the structure only when there is a clear technical reason.

## 20. Database design

Create a normalized relational database.

Required entities:

- users
- user_roles
- admin_users
- registration_requests
- daily_participation
- lender_availability
- lender_priority
- draw_sessions
- draw_candidates
- draw_results
- invitations
- allocations
- allocation_events
- contribution_records
- collection_requests
- ad_hoc_contributions
- cooldown_history
- notifications
- notification_devices
- audit_logs
- system_settings
- background_jobs
- idempotency_records
- transfer_confirmations
- disputes
- app_versions

### Important database constraints

Implement:

1. Unique employee ID.
2. Unique email.
3. Unique user participation per date.
4. One participation role per user per date.
5. One primary lender assignment per collector per date.
6. One accepted lender relationship per collector per date.
7. No duplicate draw for the same date.
8. No negative contribution balance.
9. No duplicate transfer confirmations.
10. No duplicate idempotency keys for the same operation.

Use integer paise for all financial calculations.

Example:

₹200 = 20000 paise.

Never use floating-point calculations for monetary amounts.

### Immutable ledger

Maintain a financial coordination ledger.

Record:

- Event ID.
- Lender ID.
- Collector ID.
- Amount.
- Currency.
- Event type.
- Previous balance.
- New balance.
- Timestamp.
- Draw ID.
- Allocation ID.
- Initiating user.
- Confirmation status.

Never silently overwrite historical records.

A transfer record must distinguish between an offered amount, accepted amount and mutually confirmed transfer.

## 21. Backend APIs

Use REST API versioning:

`/api/v1/`

Modules:

```text
/auth
/users
/admin
/lenders
/collectors
/participation
/availability
/draws
/invitations
/allocations
/contributions
/transfers
/confirmations
/disputes
/notifications
/history
/settings
/health
```

Implement:

- Input validation.
- Authentication.
- RBAC.
- Standardized errors.
- Rate limiting.
- Structured logging.
- API documentation.
- Idempotency.
- Request tracing.

## 22. Background scheduling

All schedules must use Asia/Kolkata.

| Time | Operation |
|---|---|
| 5 PM previous day | Freeze lender availability |
| 8 PM previous day | Execute draw |
| 8 AM allocation day | Expire invitations and reassign |
| Configured time | Release partial amounts |
| Configured interval | Send reminders |
| Configured interval | Reconcile pending confirmations |

Use durable background jobs.

Do not rely only on an in-memory cron process.

Implement:

- Persistent jobs.
- Retry policies.
- Idempotency.
- Recovery after restart.
- Missed-job detection.
- Failure monitoring.
- Administrative retry.

## 23. Security

Implement:

- Argon2id.
- Secure tokens.
- Refresh-token rotation.
- RBAC.
- HTTPS.
- Server-side validation.
- SQL injection protection.
- Rate limiting.
- Audit logs.
- Session invalidation.
- Secure environment variables.
- Device-token security.
- Replay protection.

Never commit secrets, API keys, database credentials or signing keys.

---

# 6. E — MANDATORY TEST SCENARIOS

## Scenario 1: Daily draw

- 3 lenders.
- 23 collectors.
- Each lender offers ₹200.

Expected:

- Draw runs at 8 PM.
- Fairness and priority rules are applied.
- Up to 3 collectors are selected.
- No collector receives multiple lender assignments.
- Invitations are sent.
- All decisions are recorded.

## Scenario 2: Same user changes roles

User 8901 is a lender on Monday.

User 8901 wants to become a collector on Tuesday.

Expected: Allowed, subject to eligibility.

User 8901 attempts to become a collector on Monday after being selected as a lender.

Expected: Rejected.

## Scenario 3: Lender priority

Lender A has the following preference:

1. 8901
2. 8902
3. 8905

Expected:

- Evaluate 8901 first.
- If unavailable, evaluate 8902.
- If unavailable, evaluate 8905.
- If all are unavailable, use fair randomized fallback.
- Never violate eligibility rules.

## Scenario 4: Dynamic cooldown

23 collectors and 3 daily allocation slots.

Initial cooldown estimate: 7 days.

Later, participation changes to 30 collectors and 5 daily allocation slots.

Expected:

- Recalculate the rotation.
- Recalculate eligibility.
- Preserve historical allocation data.
- Avoid hardcoded cooldown values.

## Scenario 5: Partial allocation

Lender A offers ₹200.

Collector X accepts ₹130.

Expected:

```text
Original:  ₹200
Allocated: ₹130
Remaining:  ₹70
```

The remaining ₹70 becomes available after the configured release time.

A second eligible collector may receive it.

## Scenario 6: One lender per collector

Collector X receives ₹100 from Lender A.

Lender B attempts to assign another ₹100 to Collector X on the same day.

Expected: Rejected.

Collector X may receive another partial amount from Lender A, provided the allocation and request rules permit it.

## Scenario 7: Expired invitation

- Lender A is matched with Collector X.
- Collector X does not accept before 8 AM.
- Invitation expires.
- System immediately finds Collector Y.
- Collector Y receives the invitation.

Historical invitation records must remain intact.

## Scenario 8: Concurrent claims

₹70 is available.

Collectors A, B and C claim simultaneously.

Expected:

- Exactly one successful claim.
- No negative balance.
- No duplicate allocation.
- No duplicate ledger event.

## Scenario 9: Dual transfer confirmation

- Lender confirms transfer.
- Collector has not confirmed.

Expected: TRANSFER_PENDING.

Then collector confirms.

Expected: COMPLETED.

If only one party confirms, do not mark the transfer complete.

## Scenario 10: No eligible collectors

All collectors are unavailable or in cooldown.

Expected:

- No invalid assignment.
- No forced allocation.
- Preserve available contributions according to the configured policy.
- Alert the admin.
- Record the reason.

---

# 7. O — OUTPUT CONTRACT

## 24. Functional deliverables

Deliver:

- Flutter Android application.
- Material 3 design system.
- Registration and authentication.
- Admin approval.
- Lender module.
- Collector module.
- Priority management.
- Fairness engine.
- Dynamic cooldown.
- Scheduled draw.
- Invitation and reassignment.
- Partial allocation.
- Ad-hoc contributions.
- Transfer confirmation.
- Notifications.
- History.
- Admin dashboard.
- Turso integration.
- Backend APIs.
- Background jobs.

## 25. Testing deliverables

Maintain:

- Unit tests.
- Widget tests.
- Integration tests.
- API tests.
- Database tests.
- Authentication tests.
- Authorization tests.
- Allocation tests.
- Fairness tests.
- Cooldown tests.
- Concurrency tests.
- Scheduler tests.
- End-to-end tests.

A screen is not a completed feature.

A feature is complete only when its backend, database operations, validations and tests work correctly.

## 26. Persistent project brain

This requirement is mandatory.

Maintain the project brain so future Antigravity sessions do not need to read the entire repository to understand the system.

Create and maintain:

| File | Contents |
|---|---|
| PROJECT_CONTEXT.md | Overall product context |
| ARCHITECTURE.md | System architecture |
| DATABASE_SCHEMA.md | Database tables and relations |
| BUSINESS_RULES.md | Confirmed business rules |
| ALLOCATION_ENGINE.md | Matching and fairness algorithms |
| API_REFERENCE.md | API documentation |
| DEVELOPMENT_STATUS.md | Current implementation status |
| DECISIONS.md | Architectural decisions |
| CHANGELOG.md | Development history |
| NEXT_STEPS.md | Next tasks |
| KNOWN_ISSUES.md | Known problems |

Create a root `AGENTS.md`.

Every future agent session must read:

1. AGENTS.md
2. PROJECT_CONTEXT.md
3. DEVELOPMENT_STATUS.md
4. NEXT_STEPS.md

Read other documentation only when relevant.

Do not copy the entire codebase into the project brain.

Maintain concise references to actual source files.

## 27. Change history

Every meaningful modification must be logged.

Maintain:

`project-brain/CHANGELOG.md`

And:

`project-brain/change-history.jsonl`

Each change record must contain:

```json
{
  "timestamp": "ISO-8601",
  "version": "0.1.0",
  "change_id": "CHG-0001",
  "type": "feature",
  "summary": "Implemented registration",
  "files_created": [],
  "files_modified": [],
  "files_deleted": [],
  "database_changes": [],
  "api_changes": [],
  "tests_added": [],
  "tests_passed": [],
  "tests_failed": [],
  "git_commit": null,
  "status": "completed"
}
```

Record actual changes and actual test results.

Never fabricate successful test results.

## 28. Git automation

Initialize Git if necessary.

Use meaningful commits:

```text
feat: add registration
feat: implement lender availability
feat: implement daily draw
feat: add priority matching
feat: implement partial allocation
feat: add transfer confirmation
fix: prevent duplicate assignments
test: add concurrency tests
docs: update project brain
refactor: separate allocation services
build: configure android release workflow
```

Rules:

- Check git status before modifying.
- Do not overwrite unrelated changes.
- Do not use destructive Git commands without approval.
- Never force-push.
- Never commit secrets.
- Run tests before committing.
- Use feature branches.
- Push to GitHub when authorized and configured.
- Verify push results.

Suggested branches:

```text
main
develop
feature/authentication
feature/allocation-engine
feature/notifications
feature/admin
```

## 29. APK and GitHub releases

Use semantic versioning.

```text
0.1.0
0.2.0
0.3.0
1.0.0
```

Create a GitHub Actions workflow that:

1. Checks out the repository.
2. Installs Flutter.
3. Installs dependencies.
4. Runs static analysis.
5. Runs tests.
6. Builds the APK.
7. Archives the APK.
8. Creates a GitHub Release when a release tag is pushed.
9. Attaches the APK.
10. Generates release notes.

Use:

```text
v0.1.0
v0.2.0
v1.0.0
```

Use GitHub Secrets for Android signing.

Never commit signing keys.

Maintain separate development and production configurations.

Never publish an untested production release.

---

# 8. DEVELOPMENT EXECUTION PROTOCOL

Do not build the entire application in one operation.

Follow these phases.

### Phase 0 — Discovery and architecture

- Inspect repository.
- Inspect environment.
- Identify dependencies.
- Prepare architecture.
- Prepare database ER diagram.
- Document business rules.
- Design allocation algorithm.
- Identify unresolved decisions.
- Create project brain.
- Create AGENTS.md.

Deliverable: Complete technical implementation plan.

### Phase 1 — Foundation

- Initialize Flutter.
- Initialize backend.
- Configure TypeScript.
- Configure Turso.
- Configure Drizzle.
- Create migrations.
- Configure Git.
- Configure CI.
- Implement Material 3 theme.

Deliverable: Running mobile app and backend.

### Phase 2 — Authentication

- Registration.
- Email verification.
- Login.
- Password reset.
- Admin approval.
- RBAC.
- Admin dashboard.

Deliverable: Complete account lifecycle.

### Phase 3 — Participation modules

- Daily role selection.
- Lender availability.
- Collector requests.
- Priority editor.
- User history.

Deliverable: Working participation workflows.

### Phase 4 — Allocation engine

- Eligibility.
- Cooldown.
- Fairness scoring.
- Priority matching.
- Secure randomization.
- Draw execution.
- Invitation management.
- Expiry and reassignment.
- Allocation ledger.

Deliverable: Independently tested allocation engine.

### Phase 5 — Partial and ad-hoc allocations

- Partial amount requests.
- Release schedules.
- Remaining balance.
- Priority-based redistribution.
- Atomic claims.
- Ad-hoc contributions.

Deliverable: Complete contribution engine.

### Phase 6 — Transfer confirmation and notifications

- Dual confirmation.
- Dispute workflow.
- FCM.
- Notification history.
- Background jobs.
- Scheduled reminders.

Deliverable: Complete daily workflow.

### Phase 7 — Testing and hardening

- Integration testing.
- Concurrency testing.
- Security testing.
- Failure recovery.
- Performance testing.
- UI testing.

Deliverable: Release candidate.

### Phase 8 — Deployment

- Production backend.
- Production database.
- Firebase configuration.
- CI/CD.
- Signed APK.
- GitHub Release.
- Deployment documentation.

Deliverable: Installable Android application.

---

# 9. ENGINEERING BEHAVIOUR

Follow these instructions throughout development.

1. Never assume missing business rules.
2. Ask for clarification when an ambiguity affects fairness, allocation or financial correctness.
3. Do not make unrelated architectural changes.
4. Keep code modular and readable.
5. Use meaningful names.
6. Validate on both client and server.
7. Never trust client-side allocation calculations.
8. Never expose admin data to regular users.
9. Never overwrite historical allocations.
10. Never use fake production data.
11. Write tests alongside features.
12. Maintain synchronized documentation.
13. Explain significant architecture decisions.
14. Do not claim features are complete without verification.
15. Prefer small, testable changes.
16. Use safe database migrations.
17. Preserve backward compatibility where practical.
18. Avoid unnecessary dependencies.
19. Maintain development continuity across sessions.
20. Update the project brain after meaningful changes.

When an error occurs:

1. Identify the error.
2. Find its root cause.
3. Understand its impact.
4. Fix the actual problem.
5. Add regression tests.
6. Document the fix.

---

# 10. END-OF-SESSION ENGINEERING REPORT

At the end of each development session, provide:

```text
SESSION SUMMARY

1. Features implemented:
2. Files created:
3. Files modified:
4. Database changes:
5. API changes:
6. Tests executed:
7. Tests passed:
8. Tests failed:
9. Known issues:
10. Git commit:
11. Remote push status:
12. Current application version:
13. Project brain updated:
14. Next recommended task:
```

Do not claim success without verification.

---

# 11. INITIAL EXECUTION INSTRUCTION

Start with Phase 0.

Do not immediately generate the entire application.

First:

1. Inspect the existing repository and environment.
2. Understand all requirements.
3. Identify architectural risks.
4. Identify unresolved business decisions.
5. Design the system architecture.
6. Design the database.
7. Design the allocation and fairness algorithm.
8. Define API contracts.
9. Establish the project brain.
10. Establish AGENTS.md.
11. Prepare the development roadmap.

Present the following for approval:

- System architecture.
- Database ER diagram.
- Module breakdown.
- Daily workflow.
- Allocation algorithm.
- Fairness and cooldown logic.
- Priority matching logic.
- Partial distribution logic.
- Transfer confirmation workflow.
- API structure.
- Security architecture.
- Git and release strategy.
- Remaining business decisions.
- Phased development plan.

Wait for my approval before starting Phase 1.

**Final objective: Build BatchBridge as a secure, fair, reliable and maintainable product that real batchmates can use every day.**
