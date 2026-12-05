import crypto from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import argon2 from 'argon2';
import { eq } from 'drizzle-orm';
import {
  DEFAULT_AVAILABILITY_FREEZE_TIME_IST,
  DEFAULT_COLLECTOR_CUTOFF_TIME_IST,
  DEFAULT_CONFIRMATION_TIMEOUT_HOURS,
  DEFAULT_DAILY_ALLOWANCE_PAISE,
  DEFAULT_DAILY_DRAW_TIME_IST,
  DEFAULT_INVITATION_EXPIRY_TIME_IST,
  DEFAULT_MAX_REASSIGNMENTS_PER_SLOT,
  DEFAULT_PARTIAL_RELEASE_WINDOWS,
  DEFAULT_REASSIGNMENT_TTL_MINUTES,
  OPERATING_WEEKDAYS,
} from '@batchbridge/shared';
import { loadEnv, type AppEnv } from '../config/env.js';
import { createDatabase, type DbContext } from './client.js';
import {
  adminUsers,
  registrationRequests,
  systemSettings,
  userRoles,
  users,
} from './schema.js';

const DEFAULT_SETTINGS: Array<{
  key: string;
  value: unknown;
  valueType: 'NUMBER' | 'STRING' | 'BOOLEAN' | 'JSON';
  description: string;
}> = [
  {
    key: 'max_daily_allowance_paise',
    value: DEFAULT_DAILY_ALLOWANCE_PAISE,
    valueType: 'NUMBER',
    description: 'Maximum daily allowance a lender can share in integer paise (₹200 = 20000).',
  },
  {
    key: 'operating_weekdays',
    value: OPERATING_WEEKDAYS,
    valueType: 'JSON',
    description: 'ISO weekdays (1=Mon .. 5=Fri) on which BatchBridge operates.',
  },
  {
    key: 'monday_cutoff_mode',
    value: 'PREVIOUS_OPERATING_DAY',
    valueType: 'STRING',
    description: 'Whether Monday freeze/draw runs on Friday (PREVIOUS_OPERATING_DAY) or Sunday (PREVIOUS_CALENDAR_DAY).',
  },
  {
    key: 'availability_freeze_time_ist',
    value: DEFAULT_AVAILABILITY_FREEZE_TIME_IST,
    valueType: 'STRING',
    description: 'Lender availability freeze time in Asia/Kolkata (HH:mm).',
  },
  {
    key: 'collector_cutoff_time_ist',
    value: DEFAULT_COLLECTOR_CUTOFF_TIME_IST,
    valueType: 'STRING',
    description: 'Collector request submission/edit cutoff time in Asia/Kolkata (HH:mm).',
  },
  {
    key: 'daily_draw_time_ist',
    value: DEFAULT_DAILY_DRAW_TIME_IST,
    valueType: 'STRING',
    description: 'Daily draw execution time in Asia/Kolkata (HH:mm).',
  },
  {
    key: 'invitation_expiry_time_ist',
    value: DEFAULT_INVITATION_EXPIRY_TIME_IST,
    valueType: 'STRING',
    description: 'Allocation-day invitation expiration & reassignment time in Asia/Kolkata (HH:mm).',
  },
  {
    key: 'partial_release_windows_ist',
    value: DEFAULT_PARTIAL_RELEASE_WINDOWS,
    valueType: 'JSON',
    description: 'Partial balance release times in Asia/Kolkata per preferred window.',
  },
  {
    key: 'max_reassignments_per_slot',
    value: DEFAULT_MAX_REASSIGNMENTS_PER_SLOT,
    valueType: 'NUMBER',
    description: 'Maximum automatic reassignment attempts per lender slot.',
  },
  {
    key: 'reassignment_ttl_minutes',
    value: DEFAULT_REASSIGNMENT_TTL_MINUTES,
    valueType: 'NUMBER',
    description: 'Acceptance TTL in minutes for reassigned invitations.',
  },
  {
    key: 'confirmation_timeout_hours',
    value: DEFAULT_CONFIRMATION_TIMEOUT_HOURS,
    valueType: 'NUMBER',
    description: 'Hours after allocation day end before unconfirmed transfers are flagged overdue.',
  },
  {
    key: 'cooldown_exhausted_policy',
    value: 'PRESERVE_AND_ALERT',
    valueType: 'STRING',
    description: 'Behavior when all collectors are in cooldown: PRESERVE_AND_ALERT or RELAX_OLDEST.',
  },
];

export async function seedDefaults(ctx: DbContext, env?: AppEnv): Promise<void> {
  const now = new Date().toISOString();

  for (const s of DEFAULT_SETTINGS) {
    await ctx.db
      .insert(systemSettings)
      .values({
        key: s.key,
        valueJson: JSON.stringify(s.value),
        valueType: s.valueType,
        description: s.description,
        updatedAt: now,
      })
      .onConflictDoNothing({ target: systemSettings.key });
  }

  if (
    env?.BOOTSTRAP_SUPER_ADMIN_EMAIL &&
    env.BOOTSTRAP_SUPER_ADMIN_PASSWORD &&
    env.BOOTSTRAP_SUPER_ADMIN_EMPLOYEE_ID
  ) {
    const existing = await ctx.db
      .select({ id: users.id })
      .from(users)
      .where(eq(users.email, env.BOOTSTRAP_SUPER_ADMIN_EMAIL.toLowerCase()))
      .limit(1);

    if (existing.length === 0) {
      const userId = crypto.randomUUID();
      const passwordHash = await argon2.hash(env.BOOTSTRAP_SUPER_ADMIN_PASSWORD, {
        type: argon2.argon2id,
      });
      await ctx.db.insert(users).values({
        id: userId,
        employeeId: env.BOOTSTRAP_SUPER_ADMIN_EMPLOYEE_ID,
        email: env.BOOTSTRAP_SUPER_ADMIN_EMAIL.toLowerCase(),
        fullName: env.BOOTSTRAP_SUPER_ADMIN_NAME ?? 'BatchBridge Super Admin',
        passwordHash,
        status: 'APPROVED',
        emailVerifiedAt: now,
        approvedAt: now,
        createdAt: now,
        updatedAt: now,
      });
      await ctx.db.insert(userRoles).values([
        { id: crypto.randomUUID(), userId, role: 'USER', grantedAt: now },
        { id: crypto.randomUUID(), userId, role: 'ADMIN', grantedAt: now },
        { id: crypto.randomUUID(), userId, role: 'SUPER_ADMIN', grantedAt: now },
      ]);
      await ctx.db.insert(adminUsers).values({
        userId,
        adminTier: 'SUPER_ADMIN',
        permissionsJson: JSON.stringify(['*']),
        isActive: true,
        createdAt: now,
        updatedAt: now,
      });
      await ctx.db.insert(registrationRequests).values({
        id: crypto.randomUUID(),
        userId,
        submittedAt: now,
        reviewedBy: userId,
        reviewedAt: now,
        decision: 'APPROVED',
        notes: 'Bootstrapped super administrator',
      });
    }
  }
}

if (
  process.argv[1] &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  const env = loadEnv();
  const ctx = await createDatabase(env.TURSO_DATABASE_URL, env.TURSO_AUTH_TOKEN);
  try {
    await seedDefaults(ctx, env);
    console.log('Seed defaults completed.');
  } finally {
    ctx.client.close();
  }
}
