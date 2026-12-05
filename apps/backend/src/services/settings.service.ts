import { DEFAULT_DAILY_ALLOWANCE_PAISE } from '@batchbridge/shared';
import { eq } from 'drizzle-orm';
import type { DbContext } from '../database/client.js';
import { systemSettings } from '../database/schema.js';

export interface Clock {
  now(): Date;
}

export const SYSTEM_CLOCK: Clock = {
  now: () => new Date(),
};

export async function getNumericSetting(
  dbCtx: DbContext,
  key: string,
  fallback: number,
): Promise<number> {
  const rows = await dbCtx.db
    .select()
    .from(systemSettings)
    .where(eq(systemSettings.key, key))
    .limit(1);
  if (!rows[0]) return fallback;
  try {
    const val = JSON.parse(rows[0].valueJson);
    return typeof val === 'number' && Number.isFinite(val) ? val : fallback;
  } catch {
    return fallback;
  }
}

export async function getStringSetting(
  dbCtx: DbContext,
  key: string,
  fallback: string,
): Promise<string> {
  const rows = await dbCtx.db
    .select()
    .from(systemSettings)
    .where(eq(systemSettings.key, key))
    .limit(1);
  if (!rows[0]) return fallback;
  try {
    const val = JSON.parse(rows[0].valueJson);
    return typeof val === 'string' ? val : fallback;
  } catch {
    return fallback;
  }
}

export async function getMaxDailyAllowancePaise(dbCtx: DbContext): Promise<number> {
  return getNumericSetting(
    dbCtx,
    'max_daily_allowance_paise',
    DEFAULT_DAILY_ALLOWANCE_PAISE,
  );
}
