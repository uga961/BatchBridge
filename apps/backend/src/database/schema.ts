import { sql } from 'drizzle-orm';
import {
  check,
  index,
  integer,
  primaryKey,
  sqliteTable,
  text,
  uniqueIndex,
} from 'drizzle-orm/sqlite-core';

// 1. users
export const users = sqliteTable(
  'users',
  {
    id: text('id').primaryKey(),
    employeeId: text('employee_id').notNull(),
    email: text('email').notNull(),
    fullName: text('full_name').notNull(),
    passwordHash: text('password_hash').notNull(),
    status: text('status').notNull().default('PENDING'),
    emailVerifiedAt: text('email_verified_at'),
    approvedBy: text('approved_by'),
    approvedAt: text('approved_at'),
    rejectionReason: text('rejection_reason'),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull(),
  },
  (t) => [
    uniqueIndex('uq_users_employee_id').on(t.employeeId),
    uniqueIndex('uq_users_email').on(t.email),
    index('idx_users_status').on(t.status),
  ],
);

// 2. user_roles
export const userRoles = sqliteTable(
  'user_roles',
  {
    id: text('id').primaryKey(),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    role: text('role').notNull(), // USER | ADMIN | SUPER_ADMIN
    grantedBy: text('granted_by').references(() => users.id),
    grantedAt: text('granted_at').notNull(),
  },
  (t) => [uniqueIndex('uq_user_roles_user_role').on(t.userId, t.role)],
);

// 3. admin_users
export const adminUsers = sqliteTable('admin_users', {
  userId: text('user_id')
    .primaryKey()
    .references(() => users.id, { onDelete: 'cascade' }),
  adminTier: text('admin_tier').notNull(), // SUPER_ADMIN | OPS_ADMIN | AUDITOR
  permissionsJson: text('permissions_json').notNull().default('[]'),
  isActive: integer('is_active', { mode: 'boolean' }).notNull().default(true),
  createdAt: text('created_at').notNull(),
  updatedAt: text('updated_at').notNull(),
});

// 4. registration_requests
export const registrationRequests = sqliteTable(
  'registration_requests',
  {
    id: text('id').primaryKey(),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    submittedAt: text('submitted_at').notNull(),
    reviewedBy: text('reviewed_by').references(() => users.id),
    reviewedAt: text('reviewed_at'),
    decision: text('decision').notNull().default('PENDING'), // PENDING | APPROVED | REJECTED
    notes: text('notes'),
  },
  (t) => [
    uniqueIndex('uq_registration_requests_user').on(t.userId),
    index('idx_registration_requests_decision').on(t.decision),
  ],
);

// 5. user_sessions (refresh-token rotation & reuse detection)
export const userSessions = sqliteTable(
  'user_sessions',
  {
    id: text('id').primaryKey(),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    refreshTokenHash: text('refresh_token_hash').notNull(),
    tokenFamilyId: text('token_family_id').notNull(),
    deviceInfo: text('device_info'),
    ipAddress: text('ip_address'),
    expiresAt: text('expires_at').notNull(),
    rotatedAt: text('rotated_at'),
    revokedAt: text('revoked_at'),
    createdAt: text('created_at').notNull(),
  },
  (t) => [
    uniqueIndex('uq_user_sessions_refresh_hash').on(t.refreshTokenHash),
    index('idx_user_sessions_user_family').on(t.userId, t.tokenFamilyId),
  ],
);

// 6. verification_tokens (email verification & password reset)
export const verificationTokens = sqliteTable(
  'verification_tokens',
  {
    id: text('id').primaryKey(),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    tokenType: text('token_type').notNull(), // EMAIL_VERIFY | PASSWORD_RESET
    tokenHash: text('token_hash').notNull(),
    expiresAt: text('expires_at').notNull(),
    consumedAt: text('consumed_at'),
    createdAt: text('created_at').notNull(),
  },
  (t) => [
    uniqueIndex('uq_verification_tokens_hash').on(t.tokenHash),
    index('idx_verification_tokens_user_type').on(t.userId, t.tokenType),
  ],
);

// 7. daily_participation (enforces strictly 1 role per user per date)
export const dailyParticipation = sqliteTable(
  'daily_participation',
  {
    id: text('id').primaryKey(),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    participationDate: text('participation_date').notNull(), // YYYY-MM-DD (IST weekday)
    role: text('role').notNull(), // LENDER | COLLECTOR
    status: text('status').notNull().default('ACTIVE'), // ACTIVE | WITHDRAWN | LOCKED
    lockedAt: text('locked_at'),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull(),
  },
  (t) => [
    uniqueIndex('uq_daily_participation_user_date').on(t.userId, t.participationDate),
    index('idx_daily_participation_date_role').on(t.participationDate, t.role),
  ],
);

// 8. lender_schedules (calendar range "lend until date" across Mon-Fri)
export const lenderSchedules = sqliteTable(
  'lender_schedules',
  {
    id: text('id').primaryKey(),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    startDate: text('start_date').notNull(),
    endDate: text('end_date').notNull(),
    amountPaise: integer('amount_paise').notNull(),
    status: text('status').notNull().default('ACTIVE'), // ACTIVE | CANCELLED | COMPLETED
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull(),
  },
  (t) => [
    index('idx_lender_schedules_user_status').on(t.userId, t.status),
    check('chk_lender_schedules_amount_pos', sql`${t.amountPaise} > 0`),
  ],
);

// 9. lender_availability
export const lenderAvailability = sqliteTable(
  'lender_availability',
  {
    id: text('id').primaryKey(),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    participationDate: text('participation_date').notNull(),
    participationId: text('participation_id')
      .notNull()
      .references(() => dailyParticipation.id, { onDelete: 'cascade' }),
    scheduleId: text('schedule_id').references(() => lenderSchedules.id),
    declaredAmountPaise: integer('declared_amount_paise').notNull(),
    remainingAmountPaise: integer('remaining_amount_paise').notNull(),
    status: text('status').notNull().default('OPEN'), // OPEN | FROZEN | PARTIALLY_ALLOCATED | FULLY_ALLOCATED | WITHDRAWN | CLOSED
    prioritySnapshotJson: text('priority_snapshot_json'),
    frozenAt: text('frozen_at'),
    withdrawnAt: text('withdrawn_at'),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull(),
  },
  (t) => [
    uniqueIndex('uq_lender_availability_user_date').on(t.userId, t.participationDate),
    index('idx_lender_availability_date_status').on(t.participationDate, t.status),
    check('chk_lender_avail_declared_pos', sql`${t.declaredAmountPaise} > 0`),
    check(
      'chk_lender_avail_remaining_bounds',
      sql`${t.remainingAmountPaise} >= 0 AND ${t.remainingAmountPaise} <= ${t.declaredAmountPaise}`,
    ),
  ],
);

// 10. lender_priority
export const lenderPriority = sqliteTable(
  'lender_priority',
  {
    id: text('id').primaryKey(),
    lenderUserId: text('lender_user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    targetCollectorUserId: text('target_collector_user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    rankOrder: integer('rank_order').notNull(),
    isActive: integer('is_active', { mode: 'boolean' }).notNull().default(true),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull(),
  },
  (t) => [
    uniqueIndex('uq_lender_priority_pair').on(t.lenderUserId, t.targetCollectorUserId),
    index('idx_lender_priority_lender_rank').on(t.lenderUserId, t.rankOrder),
    check('chk_lender_priority_rank_pos', sql`${t.rankOrder} > 0`),
    check(
      'chk_lender_priority_not_self',
      sql`${t.lenderUserId} != ${t.targetCollectorUserId}`,
    ),
  ],
);

// 11. collection_requests
export const collectionRequests = sqliteTable(
  'collection_requests',
  {
    id: text('id').primaryKey(),
    collectorUserId: text('collector_user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    participationDate: text('participation_date').notNull(),
    participationId: text('participation_id')
      .notNull()
      .references(() => dailyParticipation.id, { onDelete: 'cascade' }),
    requestedAmountPaise: integer('requested_amount_paise').notNull(),
    allocatedAmountPaise: integer('allocated_amount_paise').notNull().default(0),
    preferredTime: text('preferred_time').notNull(), // MORNING | AFTERNOON | EVENING
    notes: text('notes'),
    status: text('status').notNull().default('OPEN'), // OPEN | MATCHED | PARTIALLY_FULFILLED | FULFILLED | WITHDRAWN | EXPIRED
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull(),
  },
  (t) => [
    uniqueIndex('uq_collection_requests_user_date').on(
      t.collectorUserId,
      t.participationDate,
    ),
    index('idx_collection_requests_date_status').on(t.participationDate, t.status),
    check('chk_collection_req_amount_pos', sql`${t.requestedAmountPaise} > 0`),
    check(
      'chk_collection_req_allocated_bounds',
      sql`${t.allocatedAmountPaise} >= 0 AND ${t.allocatedAmountPaise} <= ${t.requestedAmountPaise}`,
    ),
  ],
);

// 12. draw_sessions
export const drawSessions = sqliteTable(
  'draw_sessions',
  {
    id: text('id').primaryKey(),
    drawDate: text('draw_date').notNull(), // YYYY-MM-DD allocation date
    scheduledAt: text('scheduled_at').notNull(),
    startedAt: text('started_at'),
    completedAt: text('completed_at'),
    status: text('status').notNull().default('PENDING'), // PENDING | RUNNING | COMPLETED | COMPLETED_WITH_WARNINGS | FAILED
    totalLenders: integer('total_lenders').notNull().default(0),
    totalLenderCapacityPaise: integer('total_lender_capacity_paise').notNull().default(0),
    totalEligibleCollectors: integer('total_eligible_collectors').notNull().default(0),
    assignedCount: integer('assigned_count').notNull().default(0),
    unallocatedLenderPaise: integer('unallocated_lender_paise').notNull().default(0),
    algorithmVersion: text('algorithm_version').notNull().default('1.0.0'),
    seedCommitmentHash: text('seed_commitment_hash'),
    encryptedSeedPayload: text('encrypted_seed_payload'),
    notes: text('notes'),
    createdAt: text('created_at').notNull(),
  },
  (t) => [uniqueIndex('uq_draw_sessions_date').on(t.drawDate)],
);

// 13. draw_candidates
export const drawCandidates = sqliteTable(
  'draw_candidates',
  {
    id: text('id').primaryKey(),
    drawSessionId: text('draw_session_id')
      .notNull()
      .references(() => drawSessions.id, { onDelete: 'cascade' }),
    userId: text('user_id')
      .notNull()
      .references(() => users.id),
    role: text('role').notNull(), // LENDER | COLLECTOR
    isEligible: integer('is_eligible', { mode: 'boolean' }).notNull(),
    exclusionReason: text('exclusion_reason'),
    fairnessScore: integer('fairness_score'),
    daysSinceLastCollection: integer('days_since_last_collection'),
    completedCollectionsCount: integer('completed_collections_count').notNull().default(0),
    cooldownUntilDate: text('cooldown_until_date'),
    snapshotJson: text('snapshot_json').notNull(),
    createdAt: text('created_at').notNull(),
  },
  (t) => [uniqueIndex('uq_draw_candidates_session_user').on(t.drawSessionId, t.userId)],
);

// 14. draw_results
export const drawResults = sqliteTable(
  'draw_results',
  {
    id: text('id').primaryKey(),
    drawSessionId: text('draw_session_id')
      .notNull()
      .references(() => drawSessions.id, { onDelete: 'cascade' }),
    slotOrder: integer('slot_order').notNull(),
    lenderUserId: text('lender_user_id')
      .notNull()
      .references(() => users.id),
    lenderAvailabilityId: text('lender_availability_id')
      .notNull()
      .references(() => lenderAvailability.id),
    collectorUserId: text('collector_user_id').references(() => users.id),
    offeredAmountPaise: integer('offered_amount_paise').notNull().default(0),
    selectionSource: text('selection_source').notNull(), // PRIORITY | FAIR_RANDOM | REASSIGNMENT | FALLBACK | UNASSIGNED
    priorityRankUsed: integer('priority_rank_used'),
    fairnessScoreUsed: integer('fairness_score_used'),
    decisionReason: text('decision_reason').notNull(),
    createdAt: text('created_at').notNull(),
  },
  (t) => [index('idx_draw_results_session').on(t.drawSessionId, t.slotOrder)],
);

// 15. ad_hoc_contributions
export const adHocContributions = sqliteTable(
  'ad_hoc_contributions',
  {
    id: text('id').primaryKey(),
    lenderUserId: text('lender_user_id')
      .notNull()
      .references(() => users.id),
    contributionDate: text('contribution_date').notNull(),
    participationId: text('participation_id')
      .notNull()
      .references(() => dailyParticipation.id),
    offeredAmountPaise: integer('offered_amount_paise').notNull(),
    remainingAmountPaise: integer('remaining_amount_paise').notNull(),
    status: text('status').notNull().default('OPEN'), // OPEN | MATCHING | PARTIALLY_ALLOCATED | FULLY_ALLOCATED | WITHDRAWN | CLOSED
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull(),
  },
  (t) => [
    index('idx_ad_hoc_date_status').on(t.contributionDate, t.status),
    check('chk_ad_hoc_offered_pos', sql`${t.offeredAmountPaise} > 0`),
    check(
      'chk_ad_hoc_remaining_bounds',
      sql`${t.remainingAmountPaise} >= 0 AND ${t.remainingAmountPaise} <= ${t.offeredAmountPaise}`,
    ),
  ],
);

// 16. daily_collector_lender_locks (strictly 1 lender per collector per day)
export const dailyCollectorLenderLocks = sqliteTable(
  'daily_collector_lender_locks',
  {
    collectorUserId: text('collector_user_id')
      .notNull()
      .references(() => users.id),
    allocationDate: text('allocation_date').notNull(),
    lenderUserId: text('lender_user_id')
      .notNull()
      .references(() => users.id),
    activeAllocationCount: integer('active_allocation_count').notNull().default(1),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.collectorUserId, t.allocationDate] }),
    check('chk_lock_count_pos', sql`${t.activeAllocationCount} >= 1`),
  ],
);

// 17. allocations
export const allocations = sqliteTable(
  'allocations',
  {
    id: text('id').primaryKey(),
    allocationDate: text('allocation_date').notNull(),
    sourceType: text('source_type').notNull(), // REGULAR | PARTIAL_RELEASE | AD_HOC
    drawSessionId: text('draw_session_id').references(() => drawSessions.id),
    lenderUserId: text('lender_user_id')
      .notNull()
      .references(() => users.id),
    collectorUserId: text('collector_user_id')
      .notNull()
      .references(() => users.id),
    lenderAvailabilityId: text('lender_availability_id').references(
      () => lenderAvailability.id,
    ),
    adHocContributionId: text('ad_hoc_contribution_id').references(
      () => adHocContributions.id,
    ),
    collectionRequestId: text('collection_request_id').references(
      () => collectionRequests.id,
    ),
    offeredAmountPaise: integer('offered_amount_paise').notNull(),
    acceptedAmountPaise: integer('accepted_amount_paise').notNull().default(0),
    status: text('status').notNull().default('DRAWN'), // DRAWN | INVITED | ACCEPTED | TRANSFER_PENDING | LENDER_CONFIRMED | COLLECTOR_CONFIRMED | COMPLETED | DECLINED | EXPIRED | CANCELLED | DISPUTED
    preferredTime: text('preferred_time').notNull(),
    releaseWindow: text('release_window').notNull().default('INITIAL'),
    reassignmentCount: integer('reassignment_count').notNull().default(0),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull(),
  },
  (t) => [
    index('idx_allocations_date_status').on(t.allocationDate, t.status),
    index('idx_allocations_collector_date').on(t.collectorUserId, t.allocationDate),
    index('idx_allocations_lender_date').on(t.lenderUserId, t.allocationDate),
    check('chk_allocations_offered_pos', sql`${t.offeredAmountPaise} > 0`),
    check('chk_allocations_accepted_nonneg', sql`${t.acceptedAmountPaise} >= 0`),
    check('chk_allocations_distinct_parties', sql`${t.lenderUserId} != ${t.collectorUserId}`),
  ],
);

// 18. invitations
export const invitations = sqliteTable(
  'invitations',
  {
    id: text('id').primaryKey(),
    allocationId: text('allocation_id')
      .notNull()
      .references(() => allocations.id, { onDelete: 'cascade' }),
    drawSessionId: text('draw_session_id').references(() => drawSessions.id),
    invitationType: text('invitation_type').notNull(), // REGULAR_DRAW | REASSIGNMENT | PARTIAL_REDISTRIBUTION | AD_HOC
    lenderUserId: text('lender_user_id')
      .notNull()
      .references(() => users.id),
    collectorUserId: text('collector_user_id')
      .notNull()
      .references(() => users.id),
    allocationDate: text('allocation_date').notNull(),
    offeredAmountPaise: integer('offered_amount_paise').notNull(),
    expiresAt: text('expires_at').notNull(),
    status: text('status').notNull().default('PENDING'), // PENDING | ACCEPTED | DECLINED | EXPIRED | CANCELLED | SUPERSEDED
    respondedAt: text('responded_at'),
    declineReason: text('decline_reason'),
    attemptNumber: integer('attempt_number').notNull().default(1),
    createdAt: text('created_at').notNull(),
  },
  (t) => [
    index('idx_invitations_collector_status').on(t.collectorUserId, t.status),
    index('idx_invitations_status_expires').on(t.status, t.expiresAt),
  ],
);

// 19. allocation_events (append-only immutable ledger)
export const allocationEvents = sqliteTable(
  'allocation_events',
  {
    id: text('id').primaryKey(),
    allocationId: text('allocation_id').references(() => allocations.id),
    drawSessionId: text('draw_session_id').references(() => drawSessions.id),
    lenderUserId: text('lender_user_id')
      .notNull()
      .references(() => users.id),
    collectorUserId: text('collector_user_id').references(() => users.id),
    allocationDate: text('allocation_date').notNull(),
    eventType: text('event_type').notNull(),
    amountPaise: integer('amount_paise').notNull(),
    currency: text('currency').notNull().default('INR'),
    previousBalancePaise: integer('previous_balance_paise').notNull(),
    newBalancePaise: integer('new_balance_paise').notNull(),
    confirmationStatus: text('confirmation_status').notNull(),
    initiatingUserId: text('initiating_user_id')
      .notNull()
      .references(() => users.id),
    metadataJson: text('metadata_json').notNull().default('{}'),
    createdAt: text('created_at').notNull(),
  },
  (t) => [
    index('idx_allocation_events_allocation').on(t.allocationId, t.createdAt),
    index('idx_allocation_events_date_lender').on(t.allocationDate, t.lenderUserId),
  ],
);

// 20. contribution_records
export const contributionRecords = sqliteTable(
  'contribution_records',
  {
    id: text('id').primaryKey(),
    lenderUserId: text('lender_user_id')
      .notNull()
      .references(() => users.id),
    contributionDate: text('contribution_date').notNull(),
    sourceType: text('source_type').notNull(), // REGULAR | AD_HOC
    sourceId: text('source_id').notNull(),
    totalOfferedPaise: integer('total_offered_paise').notNull(),
    totalAllocatedPaise: integer('total_allocated_paise').notNull().default(0),
    totalConfirmedPaise: integer('total_confirmed_paise').notNull().default(0),
    remainingPaise: integer('remaining_paise').notNull(),
    status: text('status').notNull(),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull(),
  },
  (t) => [
    uniqueIndex('uq_contribution_records_source').on(t.sourceType, t.sourceId),
    check('chk_contrib_rec_remaining_nonneg', sql`${t.remainingPaise} >= 0`),
  ],
);

// 21. cooldown_history
export const cooldownHistory = sqliteTable(
  'cooldown_history',
  {
    id: text('id').primaryKey(),
    userId: text('user_id')
      .notNull()
      .references(() => users.id),
    calculatedForDate: text('calculated_for_date').notNull(),
    drawSessionId: text('draw_session_id').references(() => drawSessions.id),
    eligibleCollectorsCount: integer('eligible_collectors_count').notNull(),
    dailySlotsCount: integer('daily_slots_count').notNull(),
    rotationCycle: integer('rotation_cycle').notNull(),
    cooldownDays: integer('cooldown_days').notNull(),
    lastCompletedAllocationDate: text('last_completed_allocation_date'),
    cooldownUntilDate: text('cooldown_until_date'),
    isInCooldown: integer('is_in_cooldown', { mode: 'boolean' }).notNull(),
    fallbackApplied: integer('fallback_applied', { mode: 'boolean' })
      .notNull()
      .default(false),
    createdAt: text('created_at').notNull(),
  },
  (t) => [index('idx_cooldown_history_user_date').on(t.userId, t.calculatedForDate)],
);

// 22. transfer_confirmations (enforces dual confirmation by distinct parties)
export const transferConfirmations = sqliteTable(
  'transfer_confirmations',
  {
    id: text('id').primaryKey(),
    allocationId: text('allocation_id')
      .notNull()
      .references(() => allocations.id, { onDelete: 'cascade' }),
    confirmingUserId: text('confirming_user_id')
      .notNull()
      .references(() => users.id),
    partyRole: text('party_role').notNull(), // LENDER | COLLECTOR
    confirmedAmountPaise: integer('confirmed_amount_paise').notNull(),
    confirmationMethod: text('confirmation_method').notNull().default('IN_APP'), // IN_APP | ADMIN_OVERRIDE
    note: text('note'),
    confirmedAt: text('confirmed_at').notNull(),
    createdAt: text('created_at').notNull(),
  },
  (t) => [
    uniqueIndex('uq_transfer_conf_alloc_role').on(t.allocationId, t.partyRole),
    uniqueIndex('uq_transfer_conf_alloc_user').on(t.allocationId, t.confirmingUserId),
    check('chk_transfer_conf_amount_pos', sql`${t.confirmedAmountPaise} > 0`),
  ],
);

// 23. disputes
export const disputes = sqliteTable(
  'disputes',
  {
    id: text('id').primaryKey(),
    allocationId: text('allocation_id')
      .notNull()
      .references(() => allocations.id),
    raisedByUserId: text('raised_by_user_id')
      .notNull()
      .references(() => users.id),
    disputeType: text('dispute_type').notNull(), // AMOUNT_MISMATCH | NOT_RECEIVED | CONFIRMATION_TIMEOUT | OTHER
    description: text('description').notNull(),
    status: text('status').notNull().default('OPEN'), // OPEN | UNDER_REVIEW | RESOLVED_COMPLETED | RESOLVED_CANCELLED | CLOSED
    resolutionNotes: text('resolution_notes'),
    resolvedByAdminId: text('resolved_by_admin_id').references(() => users.id),
    resolvedAt: text('resolved_at'),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull(),
  },
  (t) => [index('idx_disputes_status').on(t.status)],
);

// 24. notifications
export const notifications = sqliteTable(
  'notifications',
  {
    id: text('id').primaryKey(),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    eventType: text('event_type').notNull(),
    title: text('title').notNull(),
    body: text('body').notNull(),
    deepLink: text('deep_link').notNull(),
    dedupeKey: text('dedupe_key').notNull(),
    payloadJson: text('payload_json').notNull().default('{}'),
    isRead: integer('is_read', { mode: 'boolean' }).notNull().default(false),
    readAt: text('read_at'),
    fcmStatus: text('fcm_status').notNull().default('PENDING'), // PENDING | SENT | FAILED | SKIPPED
    fcmSentAt: text('fcm_sent_at'),
    expiresAt: text('expires_at'),
    createdAt: text('created_at').notNull(),
  },
  (t) => [
    uniqueIndex('uq_notifications_dedupe').on(t.dedupeKey),
    index('idx_notifications_user_read').on(t.userId, t.isRead, t.createdAt),
  ],
);

// 25. notification_devices
export const notificationDevices = sqliteTable(
  'notification_devices',
  {
    id: text('id').primaryKey(),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    fcmToken: text('fcm_token').notNull(),
    platform: text('platform').notNull().default('ANDROID'),
    deviceName: text('device_name'),
    appVersion: text('app_version'),
    isActive: integer('is_active', { mode: 'boolean' }).notNull().default(true),
    lastSeenAt: text('last_seen_at').notNull(),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull(),
  },
  (t) => [
    uniqueIndex('uq_notification_devices_token').on(t.fcmToken),
    index('idx_notification_devices_user').on(t.userId, t.isActive),
  ],
);

// 26. audit_logs
export const auditLogs = sqliteTable(
  'audit_logs',
  {
    id: text('id').primaryKey(),
    actorUserId: text('actor_user_id').references(() => users.id),
    actorRole: text('actor_role').notNull(),
    action: text('action').notNull(),
    entityType: text('entity_type').notNull(),
    entityId: text('entity_id').notNull(),
    reason: text('reason'),
    beforeJson: text('before_json'),
    afterJson: text('after_json'),
    requestId: text('request_id'),
    ipAddress: text('ip_address'),
    createdAt: text('created_at').notNull(),
  },
  (t) => [
    index('idx_audit_logs_entity').on(t.entityType, t.entityId),
    index('idx_audit_logs_created').on(t.createdAt),
  ],
);

// 27. system_settings
export const systemSettings = sqliteTable('system_settings', {
  key: text('key').primaryKey(),
  valueJson: text('value_json').notNull(),
  valueType: text('value_type').notNull(), // NUMBER | STRING | BOOLEAN | JSON
  description: text('description').notNull(),
  updatedBy: text('updated_by').references(() => users.id),
  updatedAt: text('updated_at').notNull(),
});

// 28. background_jobs
export const backgroundJobs = sqliteTable(
  'background_jobs',
  {
    id: text('id').primaryKey(),
    jobType: text('job_type').notNull(),
    jobKey: text('job_key').notNull(),
    runForDate: text('run_for_date').notNull(),
    scheduledAt: text('scheduled_at').notNull(),
    status: text('status').notNull().default('PENDING'), // PENDING | RUNNING | COMPLETED | FAILED | CANCELLED
    attempts: integer('attempts').notNull().default(0),
    maxAttempts: integer('max_attempts').notNull().default(5),
    lockedBy: text('locked_by'),
    lockedUntil: text('locked_until'),
    lastError: text('last_error'),
    payloadJson: text('payload_json').notNull().default('{}'),
    startedAt: text('started_at'),
    completedAt: text('completed_at'),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull(),
  },
  (t) => [
    uniqueIndex('uq_background_jobs_key').on(t.jobKey),
    index('idx_background_jobs_due').on(t.status, t.scheduledAt),
  ],
);

// 29. idempotency_records
export const idempotencyRecords = sqliteTable(
  'idempotency_records',
  {
    id: text('id').primaryKey(),
    idempotencyKey: text('idempotency_key').notNull(),
    operation: text('operation').notNull(),
    userId: text('user_id').notNull(),
    requestHash: text('request_hash').notNull(),
    responseStatus: integer('response_status').notNull(),
    responseBodyJson: text('response_body_json').notNull(),
    expiresAt: text('expires_at').notNull(),
    createdAt: text('created_at').notNull(),
  },
  (t) => [
    uniqueIndex('uq_idempotency_key_op_user').on(
      t.idempotencyKey,
      t.operation,
      t.userId,
    ),
  ],
);

// 30. app_versions
export const appVersions = sqliteTable(
  'app_versions',
  {
    id: text('id').primaryKey(),
    platform: text('platform').notNull().default('ANDROID'),
    versionName: text('version_name').notNull(),
    versionCode: integer('version_code').notNull(),
    minSupportedVersionCode: integer('min_supported_version_code').notNull(),
    releaseNotes: text('release_notes').notNull(),
    downloadUrl: text('download_url').notNull(),
    isMandatoryUpdate: integer('is_mandatory_update', { mode: 'boolean' })
      .notNull()
      .default(false),
    publishedAt: text('published_at').notNull(),
    createdAt: text('created_at').notNull(),
  },
  (t) => [uniqueIndex('uq_app_versions_code').on(t.platform, t.versionCode)],
);
