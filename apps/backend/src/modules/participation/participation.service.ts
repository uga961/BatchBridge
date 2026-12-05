import crypto from 'node:crypto';
import { and, eq } from 'drizzle-orm';
import {
  ERROR_CODES,
  getNextOperatingWeekday,
  isOperatingWeekday,
  toIstDateString,
  type ParticipationRole,
} from '@batchbridge/shared';
import type { DbContext } from '../../database/client.js';
import { withImmediateTransaction } from '../../database/client.js';
import {
  allocations,
  collectionRequests,
  dailyParticipation,
  lenderAvailability,
} from '../../database/schema.js';
import { AppError } from '../../middleware/error-handler.js';
import {
  getTargetDeadlinesUtc,
  loadScheduleRules,
} from '../../services/ist-clock.service.js';
import type { Clock } from '../../services/settings.service.js';

export function createParticipationService(dbCtx: DbContext, clock: Clock) {
  async function getOverview(userId: string) {
    const now = clock.now();
    const todayIst = toIstDateString(now);
    const rules = await loadScheduleRules(dbCtx);
    const nextOperating = getNextOperatingWeekday(todayIst);
    const targetDates = isOperatingWeekday(todayIst)
      ? [todayIst, nextOperating]
      : [nextOperating, getNextOperatingWeekday(nextOperating)];

    const entries = await dbCtx.db
      .select()
      .from(dailyParticipation)
      .where(eq(dailyParticipation.userId, userId));

    const entryMap = new Map(entries.map((e) => [e.participationDate, e]));

    const upcoming = targetDates.map((d) => ({
      date: d,
      deadlines: getTargetDeadlinesUtc(d, rules),
      participation: entryMap.get(d) ?? null,
    }));

    return {
      istDate: todayIst,
      isOperatingWeekday: isOperatingWeekday(todayIst),
      upcoming,
    };
  }

  async function setRole(
    userId: string,
    targetDate: string,
    role: ParticipationRole,
  ) {
    if (!isOperatingWeekday(targetDate)) {
      throw new AppError(
        400,
        ERROR_CODES.NON_OPERATING_DAY,
        `BatchBridge operates Monday–Friday only; ${targetDate} is a weekend`,
      );
    }

    const now = clock.now();
    const nowIso = now.toISOString();
    const rules = await loadScheduleRules(dbCtx);
    const deadlines = getTargetDeadlinesUtc(targetDate, rules);

    // Role reservations/changes must occur before the 17:00 IST availability freeze
    // (for COLLECTOR new signups without prior role, collectorCutoffAtUtc applies)
    return withImmediateTransaction(dbCtx, async (tx) => {
      const existingRows = await tx
        .select()
        .from(dailyParticipation)
        .where(
          and(
            eq(dailyParticipation.userId, userId),
            eq(dailyParticipation.participationDate, targetDate),
          ),
        )
        .limit(1);

      const existing = existingRows[0];

      if (!existing) {
        const cutoff =
          role === 'LENDER'
            ? deadlines.availabilityFreezeAtUtc
            : deadlines.collectorCutoffAtUtc;
        if (now.getTime() >= cutoff.getTime()) {
          throw new AppError(
            409,
            ERROR_CODES.PAST_DEADLINE,
            `Participation deadline for ${role} on ${targetDate} has passed`,
          );
        }

        const id = crypto.randomUUID();
        await tx.insert(dailyParticipation).values({
          id,
          userId,
          participationDate: targetDate,
          role,
          status: 'ACTIVE',
          createdAt: nowIso,
          updatedAt: nowIso,
        });
        return {
          id,
          userId,
          participationDate: targetDate,
          role,
          status: 'ACTIVE',
        };
      }

      if (existing.role === role && existing.status === 'ACTIVE') {
        return existing;
      }

      // Cannot hold both roles or switch after 17:00 freeze / lock / allocation
      if (existing.status === 'LOCKED') {
        throw new AppError(
          409,
          ERROR_CODES.ROLE_CONFLICT_SAME_DAY,
          `Participation for ${targetDate} is locked`,
        );
      }

      if (existing.role !== role && existing.status === 'ACTIVE') {
        throw new AppError(
          409,
          ERROR_CODES.ROLE_CONFLICT_SAME_DAY,
          `User already holds ${existing.role} role on ${targetDate}; withdraw before switching`,
        );
      }

      // Re-activating a previously WITHDRAWN row before deadline
      const cutoff =
        role === 'LENDER'
          ? deadlines.availabilityFreezeAtUtc
          : deadlines.collectorCutoffAtUtc;
      if (now.getTime() >= cutoff.getTime()) {
        throw new AppError(
          409,
          ERROR_CODES.PAST_DEADLINE,
          `Participation deadline for ${targetDate} has passed`,
        );
      }

      // Check no active allocations exist for this user on targetDate
      const activeAlloc = await tx
        .select({ id: allocations.id })
        .from(allocations)
        .where(
          and(
            eq(allocations.allocationDate, targetDate),
            eq(allocations.collectorUserId, userId),
          ),
        )
        .limit(1);
      if (activeAlloc.length > 0) {
        throw new AppError(
          409,
          ERROR_CODES.ROLE_CONFLICT_SAME_DAY,
          'Cannot switch role after receiving an allocation',
        );
      }

      await tx
        .update(dailyParticipation)
        .set({ role, status: 'ACTIVE', updatedAt: nowIso })
        .where(eq(dailyParticipation.id, existing.id));

      return { ...existing, role, status: 'ACTIVE', updatedAt: nowIso };
    });
  }

  async function withdrawParticipation(userId: string, targetDate: string) {
    if (!isOperatingWeekday(targetDate)) {
      throw new AppError(
        400,
        ERROR_CODES.NON_OPERATING_DAY,
        `BatchBridge operates Monday–Friday only; ${targetDate} is a weekend`,
      );
    }

    const now = clock.now();
    const nowIso = now.toISOString();
    const rules = await loadScheduleRules(dbCtx);
    const deadlines = getTargetDeadlinesUtc(targetDate, rules);

    return withImmediateTransaction(dbCtx, async (tx) => {
      const existingRows = await tx
        .select()
        .from(dailyParticipation)
        .where(
          and(
            eq(dailyParticipation.userId, userId),
            eq(dailyParticipation.participationDate, targetDate),
          ),
        )
        .limit(1);

      const existing = existingRows[0];
      if (!existing || existing.status === 'WITHDRAWN') {
        throw new AppError(
          404,
          ERROR_CODES.NOT_FOUND,
          'Active participation not found for date',
        );
      }
      if (existing.status === 'LOCKED') {
        throw new AppError(
          409,
          ERROR_CODES.PAST_DEADLINE,
          'Locked participation cannot be withdrawn',
        );
      }

      const cutoff =
        existing.role === 'LENDER'
          ? deadlines.availabilityFreezeAtUtc
          : deadlines.collectorCutoffAtUtc;
      if (now.getTime() >= cutoff.getTime()) {
        throw new AppError(
          409,
          ERROR_CODES.PAST_DEADLINE,
          'Withdrawal deadline has passed',
        );
      }

      if (existing.role === 'LENDER') {
        await tx
          .update(lenderAvailability)
          .set({ status: 'WITHDRAWN', withdrawnAt: nowIso, updatedAt: nowIso })
          .where(
            and(
              eq(lenderAvailability.userId, userId),
              eq(lenderAvailability.participationDate, targetDate),
            ),
          );
      } else {
        await tx
          .update(collectionRequests)
          .set({ status: 'WITHDRAWN', updatedAt: nowIso })
          .where(
            and(
              eq(collectionRequests.collectorUserId, userId),
              eq(collectionRequests.participationDate, targetDate),
            ),
          );
      }

      await tx
        .update(dailyParticipation)
        .set({ status: 'WITHDRAWN', updatedAt: nowIso })
        .where(eq(dailyParticipation.id, existing.id));

      return { withdrawn: true, participationDate: targetDate };
    });
  }

  return {
    getOverview,
    setRole,
    withdrawParticipation,
  };
}
