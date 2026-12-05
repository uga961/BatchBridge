import { describe, expect, it } from 'vitest';
import {
  DEFAULT_DAILY_ALLOWANCE_PAISE,
  formatPaiseToInr,
  getCutoffCalendarDateForTarget,
  getOperatingWeekdaysInRange,
  isOperatingWeekday,
  istDateTimeToUtc,
} from '../src/index.js';

describe('shared IST weekday & paise utilities', () => {
  it('enforces Monday-Friday operating weekdays only', () => {
    expect(isOperatingWeekday('2026-12-04')).toBe(true);  // Friday
    expect(isOperatingWeekday('2026-12-05')).toBe(false); // Saturday
    expect(isOperatingWeekday('2026-12-06')).toBe(false); // Sunday
    expect(isOperatingWeekday('2026-12-07')).toBe(true);  // Monday
  });

  it('expands lender calendar range across operating weekdays only', () => {
    // Fri Dec 4 to Wed Dec 9 2026 -> skips Sat Dec 5 & Sun Dec 6
    const days = getOperatingWeekdaysInRange('2026-12-04', '2026-12-09');
    expect(days).toEqual(['2026-12-04', '2026-12-07', '2026-12-08', '2026-12-09']);
  });

  it('resolves cutoff date for Monday under both cutoff modes', () => {
    expect(getCutoffCalendarDateForTarget('2026-12-07', 'PREVIOUS_OPERATING_DAY')).toBe('2026-12-04');
    expect(getCutoffCalendarDateForTarget('2026-12-07', 'PREVIOUS_CALENDAR_DAY')).toBe('2026-12-06');
    expect(getCutoffCalendarDateForTarget('2026-12-08', 'PREVIOUS_OPERATING_DAY')).toBe('2026-12-07');
  });

  it('converts IST HH:mm accurately to UTC', () => {
    // 17:00 IST == 11:30 UTC
    const utc = istDateTimeToUtc('2026-12-07', '17:00');
    expect(utc.toISOString()).toBe('2026-12-07T11:30:00.000Z');
  });

  it('formats integer paise strictly without floating point', () => {
    expect(DEFAULT_DAILY_ALLOWANCE_PAISE).toBe(20000);
    expect(formatPaiseToInr(20000)).toBe('₹200.00');
    expect(formatPaiseToInr(13000)).toBe('₹130.00');
    expect(formatPaiseToInr(7050)).toBe('₹70.50');
    expect(() => formatPaiseToInr(199.99)).toThrow();
  });
});
