import { describe, expect, it } from 'vitest';
import {
  getTargetDeadlinesUtc,
  isPastAvailabilityFreeze,
  type ScheduleRules,
} from '../src/services/ist-clock.service.js';

const DEFAULT_RULES: ScheduleRules = {
  mondayCutoffMode: 'PREVIOUS_OPERATING_DAY',
  availabilityFreezeTimeIst: '17:00',
  collectorCutoffTimeIst: '19:30',
  dailyDrawTimeIst: '20:00',
  invitationExpiryTimeIst: '08:00',
};

describe('IST Clock & Weekday Cutoff Service', () => {
  it('computes Friday 17:00 / 20:00 IST cutoffs for Monday allocation day', () => {
    const deadlines = getTargetDeadlinesUtc('2026-12-07', DEFAULT_RULES);
    expect(deadlines.cutoffDate).toBe('2026-12-04'); // Friday
    expect(deadlines.availabilityFreezeAtUtc.toISOString()).toBe(
      '2026-12-04T11:30:00.000Z',
    );
    expect(deadlines.dailyDrawAtUtc.toISOString()).toBe(
      '2026-12-04T14:30:00.000Z',
    );
    expect(deadlines.invitationExpiryAtUtc.toISOString()).toBe(
      '2026-12-07T02:30:00.000Z',
    );
  });

  it('rejects Saturday and Sunday target dates', () => {
    expect(() => getTargetDeadlinesUtc('2026-12-05', DEFAULT_RULES)).toThrow();
    expect(() => getTargetDeadlinesUtc('2026-12-06', DEFAULT_RULES)).toThrow();
  });

  it('evaluates availability freeze boundary accurately', () => {
    const beforeFreeze = new Date('2026-12-04T11:29:59.000Z'); // 16:59:59 IST
    const atFreeze = new Date('2026-12-04T11:30:00.000Z'); // 17:00:00 IST

    expect(isPastAvailabilityFreeze('2026-12-07', DEFAULT_RULES, beforeFreeze)).toBe(false);
    expect(isPastAvailabilityFreeze('2026-12-07', DEFAULT_RULES, atFreeze)).toBe(true);
  });
});
