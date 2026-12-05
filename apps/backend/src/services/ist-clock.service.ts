import {
  DEFAULT_AVAILABILITY_FREEZE_TIME_IST,
  DEFAULT_COLLECTOR_CUTOFF_TIME_IST,
  DEFAULT_DAILY_DRAW_TIME_IST,
  DEFAULT_INVITATION_EXPIRY_TIME_IST,
  getCutoffCalendarDateForTarget,
  isOperatingWeekday,
  istDateTimeToUtc,
  toIstDateString,
  type MondayCutoffMode,
} from '@batchbridge/shared';
import type { DbContext } from '../database/client.js';
import { systemSettings } from '../database/schema.js';

export interface ScheduleRules {
  mondayCutoffMode: MondayCutoffMode;
  availabilityFreezeTimeIst: string;
  collectorCutoffTimeIst: string;
  dailyDrawTimeIst: string;
  invitationExpiryTimeIst: string;
}

export async function loadScheduleRules(dbCtx: DbContext): Promise<ScheduleRules> {
  const rows = await dbCtx.db.select().from(systemSettings);
  const map = new Map<string, unknown>();
  for (const row of rows) {
    try {
      map.set(row.key, JSON.parse(row.valueJson));
    } catch {
      map.set(row.key, row.valueJson);
    }
  }

  return {
    mondayCutoffMode:
      (map.get('monday_cutoff_mode') as MondayCutoffMode | undefined) ??
      'PREVIOUS_OPERATING_DAY',
    availabilityFreezeTimeIst:
      (map.get('availability_freeze_time_ist') as string | undefined) ??
      DEFAULT_AVAILABILITY_FREEZE_TIME_IST,
    collectorCutoffTimeIst:
      (map.get('collector_cutoff_time_ist') as string | undefined) ??
      DEFAULT_COLLECTOR_CUTOFF_TIME_IST,
    dailyDrawTimeIst:
      (map.get('daily_draw_time_ist') as string | undefined) ??
      DEFAULT_DAILY_DRAW_TIME_IST,
    invitationExpiryTimeIst:
      (map.get('invitation_expiry_time_ist') as string | undefined) ??
      DEFAULT_INVITATION_EXPIRY_TIME_IST,
  };
}

export function getTargetDeadlinesUtc(
  targetOperatingDate: string,
  rules: ScheduleRules,
) {
  if (!isOperatingWeekday(targetOperatingDate)) {
    throw new Error(`Date ${targetOperatingDate} is not an operating weekday (Mon-Fri)`);
  }
  const cutoffDate = getCutoffCalendarDateForTarget(
    targetOperatingDate,
    rules.mondayCutoffMode,
  );
  return {
    targetDate: targetOperatingDate,
    cutoffDate,
    availabilityFreezeAtUtc: istDateTimeToUtc(
      cutoffDate,
      rules.availabilityFreezeTimeIst,
    ),
    collectorCutoffAtUtc: istDateTimeToUtc(
      cutoffDate,
      rules.collectorCutoffTimeIst,
    ),
    dailyDrawAtUtc: istDateTimeToUtc(cutoffDate, rules.dailyDrawTimeIst),
    invitationExpiryAtUtc: istDateTimeToUtc(
      targetOperatingDate,
      rules.invitationExpiryTimeIst,
    ),
  };
}

export function isPastAvailabilityFreeze(
  targetOperatingDate: string,
  rules: ScheduleRules,
  now: Date = new Date(),
): boolean {
  const { availabilityFreezeAtUtc } = getTargetDeadlinesUtc(
    targetOperatingDate,
    rules,
  );
  return now.getTime() >= availabilityFreezeAtUtc.getTime();
}

export function getCurrentIstDate(now: Date = new Date()): string {
  return toIstDateString(now);
}
