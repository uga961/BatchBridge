export const BUSINESS_TIMEZONE = 'Asia/Kolkata' as const;
export const CURRENCY_CODE = 'INR' as const;
export const DEFAULT_DAILY_ALLOWANCE_PAISE = 20_000; // ₹200.00
export const MIN_CONTRIBUTION_PAISE = 100; // ₹1.00

// Operating days: Monday (1) through Friday (5)
export const OPERATING_WEEKDAYS = [1, 2, 3, 4, 5] as const;

// Default IST cutoff & schedule times (HH:mm in Asia/Kolkata)
export const DEFAULT_AVAILABILITY_FREEZE_TIME_IST = '17:00';
export const DEFAULT_COLLECTOR_CUTOFF_TIME_IST = '19:30';
export const DEFAULT_DAILY_DRAW_TIME_IST = '20:00';
export const DEFAULT_INVITATION_EXPIRY_TIME_IST = '08:00';

// Default partial release schedule (HH:mm in Asia/Kolkata on allocation day)
export const DEFAULT_PARTIAL_RELEASE_WINDOWS = {
  MORNING: '09:00',
  AFTERNOON: '13:00',
  EVENING: '17:00',
} as const;

export const DEFAULT_MAX_REASSIGNMENTS_PER_SLOT = 3;
export const DEFAULT_REASSIGNMENT_TTL_MINUTES = 120;
export const DEFAULT_CONFIRMATION_TIMEOUT_HOURS = 12;

export const BRAND_COLORS = {
  primaryHex: '#29256F',
  secondaryHex: '#7546D8',
  accentHex: '#FFBB32',
  backgroundHex: '#FAF8F4',
  surfaceHex: '#FFFFFF',
  textHex: '#15183F',
} as const;
