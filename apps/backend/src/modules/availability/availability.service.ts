import crypto from 'node:crypto';
import { and, asc, eq } from 'drizzle-orm';
import {
  ERROR_CODES,
  MIN_CONTRIBUTION_PAISE,
  isOperatingWeekday,
} from '@batchbridge/shared';
import type { DbContext } from '../../database/client.js';
import { withImmediateTransaction } from '../../database/client.js';
import {
  contributionRecords,
  dailyParticipation,
  lenderAvailability,
  lenderPriority,
  users,
} from '../../database/schema.js';
import { AppError } from '../../middleware/error-handler.js';
import {
  getTargetDeadlinesUtc,
  loadScheduleRules,
} from '../../services/ist-clock.service.js';
import { getMaxDailyAllowancePaise, type Clock } from '../../services/settings.service.js';

export function createAvailabilityService(dbCtx: DbContext, clock: Clock) {
  async function getForDate(userId: string, targetDate: string) {
    const rows = await dbCtx.db
      .select()
      .from(lenderAvailability)
      .where(
        and(
          eq(lenderAvailability.userId, userId),
          eq(lenderAvailability.participationDate, targetDate),
        ),
      )
      .limit(1);
    return rows[0] ?? null;
  }

  async function declareForDate(
    userId: string,
    targetDate: string,
    amountPaise: number,
  ) {
    if (!isOperatingWeekday(targetDate)) {
      throw new AppError(
        400,
        ERROR_CODES.NON_OPERATING_DAY,
        `BatchBridge operates Monday–Friday only; ${targetDate} is a weekend`,
      );
    }

    if (!Number.isInteger(amountPaise) || amountPaise < MIN_CONTRIBUTION_PAISE) {
      throw new AppError(
        400,
        ERROR_CODES.VALIDATION_ERROR,
        `Amount must be an integer >= ${MIN_CONTRIBUTION_PAISE} paise`,
      );
    }

    const maxAllowance = await getMaxDailyAllowancePaise(dbCtx);
    if (amountPaise > maxAllowance) {
      throw new AppError(
        400,
        ERROR_CODES.EXCEEDS_MAX_ALLOWANCE,
        `Declared amount (${amountPaise} paise) exceeds max allowance (${maxAllowance} paise)`,
      );
    }

    const now = clock.now();
    const nowIso = now.toISOString();
    const rules = await loadScheduleRules(dbCtx);
    const deadlines = getTargetDeadlinesUtc(targetDate, rules);

    if (now.getTime() >= deadlines.availabilityFreezeAtUtc.getTime()) {
      throw new AppError(
        409,
        ERROR_CODES.PAST_DEADLINE,
        `Lender availability cutoff (17:00 IST) for ${targetDate} has passed`,
      );
    }

    return withImmediateTransaction(dbCtx, async (tx) => {
      const partRows = await tx
        .select()
        .from(dailyParticipation)
        .where(
          and(
            eq(dailyParticipation.userId, userId),
            eq(dailyParticipation.participationDate, targetDate),
          ),
        )
        .limit(1);

      let participationId: string;
      const existingPart = partRows[0];

      if (!existingPart) {
        participationId = crypto.randomUUID();
        await tx.insert(dailyParticipation).values({
          id: participationId,
          userId,
          participationDate: targetDate,
          role: 'LENDER',
          status: 'ACTIVE',
          createdAt: nowIso,
          updatedAt: nowIso,
        });
      } else if (existingPart.status === 'LOCKED') {
        throw new AppError(
          409,
          ERROR_CODES.PAST_DEADLINE,
          `Participation for ${targetDate} is frozen`,
        );
      } else if (
        existingPart.status === 'ACTIVE' &&
        existingPart.role !== 'LENDER'
      ) {
        throw new AppError(
          409,
          ERROR_CODES.ROLE_CONFLICT_SAME_DAY,
          `Already registered as ${existingPart.role} on ${targetDate}`,
        );
      } else {
        participationId = existingPart.id;
        await tx
          .update(dailyParticipation)
          .set({ role: 'LENDER', status: 'ACTIVE', updatedAt: nowIso })
          .where(eq(dailyParticipation.id, participationId));
      }

      const availRows = await tx
        .select()
        .from(lenderAvailability)
        .where(
          and(
            eq(lenderAvailability.userId, userId),
            eq(lenderAvailability.participationDate, targetDate),
          ),
        )
        .limit(1);

      const existingAvail = availRows[0];
      if (!existingAvail) {
        const id = crypto.randomUUID();
        await tx.insert(lenderAvailability).values({
          id,
          userId,
          participationDate: targetDate,
          participationId,
          declaredAmountPaise: amountPaise,
          remainingAmountPaise: amountPaise,
          status: 'OPEN',
          createdAt: nowIso,
          updatedAt: nowIso,
        });
        return {
          id,
          userId,
          participationDate: targetDate,
          declaredAmountPaise: amountPaise,
          remainingAmountPaise: amountPaise,
          status: 'OPEN',
        };
      }

      if (existingAvail.status !== 'OPEN' && existingAvail.status !== 'WITHDRAWN') {
        throw new AppError(
          409,
          ERROR_CODES.INVALID_STATE_TRANSITION,
          `Cannot modify availability in ${existingAvail.status} status`,
        );
      }

      await tx
        .update(lenderAvailability)
        .set({
          declaredAmountPaise: amountPaise,
          remainingAmountPaise: amountPaise,
          status: 'OPEN',
          withdrawnAt: null,
          updatedAt: nowIso,
        })
        .where(eq(lenderAvailability.id, existingAvail.id));

      return {
        ...existingAvail,
        declaredAmountPaise: amountPaise,
        remainingAmountPaise: amountPaise,
        status: 'OPEN',
        withdrawnAt: null,
        updatedAt: nowIso,
      };
    });
  }

  async function withdrawForDate(userId: string, targetDate: string) {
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

    if (now.getTime() >= deadlines.availabilityFreezeAtUtc.getTime()) {
      throw new AppError(
        409,
        ERROR_CODES.PAST_DEADLINE,
        `Cannot withdraw after 17:00 IST cutoff for ${targetDate}`,
      );
    }

    return withImmediateTransaction(dbCtx, async (tx) => {
      const availRows = await tx
        .select()
        .from(lenderAvailability)
        .where(
          and(
            eq(lenderAvailability.userId, userId),
            eq(lenderAvailability.participationDate, targetDate),
          ),
        )
        .limit(1);

      const existing = availRows[0];
      if (!existing || existing.status === 'WITHDRAWN') {
        throw new AppError(404, ERROR_CODES.NOT_FOUND, 'Open lender availability not found');
      }
      if (existing.status !== 'OPEN') {
        throw new AppError(
          409,
          ERROR_CODES.INVALID_STATE_TRANSITION,
          `Cannot withdraw availability in ${existing.status} status`,
        );
      }

      await tx
        .update(lenderAvailability)
        .set({ status: 'WITHDRAWN', withdrawnAt: nowIso, updatedAt: nowIso })
        .where(eq(lenderAvailability.id, existing.id));

      await tx
        .update(dailyParticipation)
        .set({ status: 'WITHDRAWN', updatedAt: nowIso })
        .where(eq(dailyParticipation.id, existing.participationId));

      return { withdrawn: true, participationDate: targetDate };
    });
  }

  /**
   * Freezes all OPEN lender availabilities for targetDate (17:00 IST job)
   * and captures priority snapshots. Idempotent.
   */
  async function freezeForDate(targetDate: string) {
    const nowIso = clock.now().toISOString();

    return withImmediateTransaction(dbCtx, async (tx) => {
      const openRows = await tx
        .select()
        .from(lenderAvailability)
        .where(
          and(
            eq(lenderAvailability.participationDate, targetDate),
            eq(lenderAvailability.status, 'OPEN'),
          ),
        );

      let frozenCount = 0;
      for (const avail of openRows) {
        const priorities = await tx
          .select({
            targetCollectorUserId: lenderPriority.targetCollectorUserId,
            rankOrder: lenderPriority.rankOrder,
            employeeId: users.employeeId,
          })
          .from(lenderPriority)
          .innerJoin(users, eq(lenderPriority.targetCollectorUserId, users.id))
          .where(
            and(
              eq(lenderPriority.lenderUserId, avail.userId),
              eq(lenderPriority.isActive, true),
            ),
          )
          .orderBy(asc(lenderPriority.rankOrder));

        await tx
          .update(lenderAvailability)
          .set({
            status: 'FROZEN',
            frozenAt: nowIso,
            prioritySnapshotJson: JSON.stringify(priorities),
            updatedAt: nowIso,
          })
          .where(eq(lenderAvailability.id, avail.id));

        await tx
          .update(dailyParticipation)
          .set({ status: 'LOCKED', lockedAt: nowIso, updatedAt: nowIso })
          .where(eq(dailyParticipation.id, avail.participationId));

        await tx
          .insert(contributionRecords)
          .values({
            id: crypto.randomUUID(),
            lenderUserId: avail.userId,
            contributionDate: targetDate,
            sourceType: 'REGULAR',
            sourceId: avail.id,
            totalOfferedPaise: avail.declaredAmountPaise,
            totalAllocatedPaise: 0,
            totalConfirmedPaise: 0,
            remainingPaise: avail.remainingAmountPaise,
            status: 'FROZEN',
            createdAt: nowIso,
            updatedAt: nowIso,
          })
          .onConflictDoNothing();

        frozenCount += 1;
      }

      return { targetDate, frozenCount };
    });
  }

  return {
    getForDate,
    declareForDate,
    withdrawForDate,
    freezeForDate,
  };
}
