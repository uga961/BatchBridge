export const ACCOUNT_STATUSES = [
  'PENDING',
  'APPROVED',
  'REJECTED',
  'SUSPENDED',
  'DISABLED',
] as const;
export type AccountStatus = (typeof ACCOUNT_STATUSES)[number];

export const USER_ROLES = ['USER', 'ADMIN', 'SUPER_ADMIN'] as const;
export type UserRole = (typeof USER_ROLES)[number];

export const ADMIN_TIERS = ['SUPER_ADMIN', 'OPS_ADMIN', 'AUDITOR'] as const;
export type AdminTier = (typeof ADMIN_TIERS)[number];

export const PARTICIPATION_ROLES = ['LENDER', 'COLLECTOR'] as const;
export type ParticipationRole = (typeof PARTICIPATION_ROLES)[number];

export const PARTICIPATION_STATUSES = ['ACTIVE', 'WITHDRAWN', 'LOCKED'] as const;
export type ParticipationStatus = (typeof PARTICIPATION_STATUSES)[number];

export const LENDER_AVAILABILITY_STATUSES = [
  'OPEN',
  'FROZEN',
  'PARTIALLY_ALLOCATED',
  'FULLY_ALLOCATED',
  'WITHDRAWN',
  'CLOSED',
] as const;
export type LenderAvailabilityStatus = (typeof LENDER_AVAILABILITY_STATUSES)[number];

export const COLLECTION_REQUEST_STATUSES = [
  'OPEN',
  'MATCHED',
  'PARTIALLY_FULFILLED',
  'FULFILLED',
  'WITHDRAWN',
  'EXPIRED',
] as const;
export type CollectionRequestStatus = (typeof COLLECTION_REQUEST_STATUSES)[number];

export const PREFERRED_TIMES = ['MORNING', 'AFTERNOON', 'EVENING'] as const;
export type PreferredTime = (typeof PREFERRED_TIMES)[number];

export const ALLOCATION_SOURCE_TYPES = [
  'REGULAR',
  'PARTIAL_RELEASE',
  'AD_HOC',
] as const;
export type AllocationSourceType = (typeof ALLOCATION_SOURCE_TYPES)[number];

export const ALLOCATION_STATUSES = [
  'DRAWN',
  'INVITED',
  'ACCEPTED',
  'TRANSFER_PENDING',
  'LENDER_CONFIRMED',
  'COLLECTOR_CONFIRMED',
  'COMPLETED',
  'DECLINED',
  'EXPIRED',
  'CANCELLED',
  'DISPUTED',
] as const;
export type AllocationStatus = (typeof ALLOCATION_STATUSES)[number];

export const INVITATION_STATUSES = [
  'PENDING',
  'ACCEPTED',
  'DECLINED',
  'EXPIRED',
  'CANCELLED',
  'SUPERSEDED',
] as const;
export type InvitationStatus = (typeof INVITATION_STATUSES)[number];

export const SELECTION_SOURCES = [
  'PRIORITY',
  'FAIR_RANDOM',
  'REASSIGNMENT',
  'FALLBACK',
  'UNASSIGNED',
] as const;
export type SelectionSource = (typeof SELECTION_SOURCES)[number];

export const DISPUTE_TYPES = [
  'AMOUNT_MISMATCH',
  'NOT_RECEIVED',
  'CONFIRMATION_TIMEOUT',
  'OTHER',
] as const;
export type DisputeType = (typeof DISPUTE_TYPES)[number];

export const DISPUTE_STATUSES = [
  'OPEN',
  'UNDER_REVIEW',
  'RESOLVED_COMPLETED',
  'RESOLVED_CANCELLED',
  'CLOSED',
] as const;
export type DisputeStatus = (typeof DISPUTE_STATUSES)[number];

export const PARTY_ROLES = ['LENDER', 'COLLECTOR'] as const;
export type PartyRole = (typeof PARTY_ROLES)[number];

export const MONDAY_CUTOFF_MODES = [
  'PREVIOUS_OPERATING_DAY', // Friday 17:00 / 20:00 IST
  'PREVIOUS_CALENDAR_DAY',  // Sunday 17:00 / 20:00 IST
] as const;
export type MondayCutoffMode = (typeof MONDAY_CUTOFF_MODES)[number];
