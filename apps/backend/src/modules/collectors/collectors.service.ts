import crypto from 'node:crypto';
import { and, desc, eq } from 'drizzle-orm';
import {
  ERROR_CODES,
  MIN_CONTRIBUTION_PAISE,
  isOperatingWeekday,
  type PreferredTime,
} from '@batchbridge/shared';
import type { DbContext } from '../../database/client.js';
import { withImmediateTransaction } from '../../database/client.js';
import {
  allocations,
  collectionRequests,
  dailyParticipation,
  users,
} from '../../database/schema.js';
import { AppError } from '../../middleware/error-handler.js';
import {
  getTargetDeadlinesUtc,
  loadScheduleRules,
} from '../../services/ist-clock.service.js';
import {
  getMaxDailyAllowancePaise,
  type Clock,
} from '../../services/settings.service.js';

export function createCollectorsService(dbCtx: DbContext, clock: Clock) {
  async function getRequestForDate(userId: string, targetDate: string) {
    const rows = await dbCtx.db
      .select()
      .from(collectionRequests)
      .where(
        and(
          eq(collectionRequests.collectorUserId, userId),
          eq(collectionRequests.participationDate, targetDate),
        ),
      )
      .limit(1);
    return rows[0] ?? null;
  }

  async function upsertRequest(
    userId: string,
    targetDate: string,
    input: {
      requestedAmountPaise: number;
      preferredTime: PreferredTime;
      notes?: string | null;
    },
  ) {
    if (!isOperatingWeekday(targetDate)) {
      throw new AppError(
        400,
        ERROR_CODES.NON_OPERATING_DAY,
        `BatchBridge operates Monday–Friday only; ${targetDate} is a weekend`,
      );
    }

    if (
      !Number.isInteger(input.requestedAmountPaise) ||
      input.requestedAmountPaise < MIN_CONTRIBUTION_PAISE
    ) {
      throw new AppError(
        400,
        ERROR_CODES.VALIDATION_ERROR,
        `Requested amount must be an integer >= ${MIN_CONTRIBUTION_PAISE} paise`,
      );
    }

    const maxAllowance = await getMaxDailyAllowancePaise(dbCtx);
    if (input.requestedAmountPaise > maxAllowance) {
      throw new AppError(
        400,
        ERROR_CODES.EXCEEDS_MAX_ALLOWANCE,
        `Requested amount (${input.requestedAmountPaise} paise) exceeds max allowance (${maxAllowance} paise)`,
      );
    }

    const now = clock.now();
    const nowIso = now.toISOString();
    const rules = await loadScheduleRules(dbCtx);
    const deadlines = getTargetDeadlinesUtc(targetDate, rules);

    if (now.getTime() >= deadlines.collectorCutoffAtUtc.getTime()) {
      throw new AppError(
        409,
        ERROR_CODES.PAST_DEADLINE,
        `Collector request deadline for ${targetDate} has passed`,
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
          role: 'COLLECTOR',
          status: 'ACTIVE',
          createdAt: nowIso,
          updatedAt: nowIso,
        });
      } else if (existingPart.status === 'LOCKED') {
        throw new AppError(
          409,
          ERROR_CODES.PAST_DEADLINE,
          `Participation for ${targetDate} is locked`,
        );
      } else if (
        existingPart.status === 'ACTIVE' &&
        existingPart.role !== 'COLLECTOR'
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
          .set({ role: 'COLLECTOR', status: 'ACTIVE', updatedAt: nowIso })
          .where(eq(dailyParticipation.id, participationId));
      }

      const reqRows = await tx
        .select()
        .from(collectionRequests)
        .where(
          and(
            eq(collectionRequests.collectorUserId, userId),
            eq(collectionRequests.participationDate, targetDate),
          ),
        )
        .limit(1);

      const existingReq = reqRows[0];
      if (!existingReq) {
        const id = crypto.randomUUID();
        await tx.insert(collectionRequests).values({
          id,
          collectorUserId: userId,
          participationDate: targetDate,
          participationId,
          requestedAmountPaise: input.requestedAmountPaise,
          allocatedAmountPaise: 0,
          preferredTime: input.preferredTime,
          notes: input.notes ?? null,
          status: 'OPEN',
          createdAt: nowIso,
          updatedAt: nowIso,
        });
        return {
          id,
          collectorUserId: userId,
          participationDate: targetDate,
          requestedAmountPaise: input.requestedAmountPaise,
          allocatedAmountPaise: 0,
          preferredTime: input.preferredTime,
          notes: input.notes ?? null,
          status: 'OPEN',
        };
      }

      if (existingReq.status !== 'OPEN' && existingReq.status !== 'WITHDRAWN') {
        throw new AppError(
          409,
          ERROR_CODES.INVALID_STATE_TRANSITION,
          `Cannot modify collection request in ${existingReq.status} status`,
        );
      }

      await tx
        .update(collectionRequests)
        .set({
          requestedAmountPaise: input.requestedAmountPaise,
          preferredTime: input.preferredTime,
          notes: input.notes ?? null,
          status: 'OPEN',
          updatedAt: nowIso,
        })
        .where(eq(collectionRequests.id, existingReq.id));

      return {
        ...existingReq,
        requestedAmountPaise: input.requestedAmountPaise,
        preferredTime: input.preferredTime,
        notes: input.notes ?? null,
        status: 'OPEN',
        updatedAt: nowIso,
      };
    });
  }

  /**
   * Lets a collector withdraw/reject their open collection request if they no longer want it.
   */
  async function withdrawRequest(userId: string, targetDate: string) {
    const nowIso = clock.now().toISOString();

    return withImmediateTransaction(dbCtx, async (tx) => {
      const rows = await tx
        .select()
        .from(collectionRequests)
        .where(
          and(
            eq(collectionRequests.collectorUserId, userId),
            eq(collectionRequests.participationDate, targetDate),
          ),
        )
        .limit(1);

      const req = rows[0];
      if (!req || req.status === 'WITHDRAWN') {
        throw new AppError(
          404,
          ERROR_CODES.NOT_FOUND,
          'Active collection request not found',
        );
      }

      if (req.allocatedAmountPaise > 0) {
        throw new AppError(
          409,
          ERROR_CODES.INVALID_STATE_TRANSITION,
          'Cannot withdraw request with active allocation; decline pending invitation instead',
        );
      }

      await tx
        .update(collectionRequests)
        .set({ status: 'WITHDRAWN', updatedAt: nowIso })
        .where(eq(collectionRequests.id, req.id));

      await tx
        .update(dailyParticipation)
        .set({ status: 'WITHDRAWN', updatedAt: nowIso })
        .where(eq(dailyParticipation.id, req.participationId));

      return { withdrawn: true, participationDate: targetDate };
    });
  }

  async function getAllocationsForCollector(userId: string) {
    return dbCtx.db
      .select({
        id: allocations.id,
        allocationDate: allocations.allocationDate,
        sourceType: allocations.sourceType,
        lenderUserId: allocations.lenderUserId,
        lenderEmployeeId: users.employeeId,
        lenderFullName: users.fullName,
        offeredAmountPaise: allocations.offeredAmountPaise,
        acceptedAmountPaise: allocations.acceptedAmountPaise,
        status: allocations.status,
        preferredTime: allocations.preferredTime,
        createdAt: allocations.createdAt,
      })
      .from(allocations)
      .innerJoin(users, eq(allocations.lenderUserId, users.id))
      .where(eq(allocations.collectorUserId, userId))
      .orderBy(desc(allocations.allocationDate), desc(allocations.createdAt));
  }

  return {
    getRequestForDate,
    upsertRequest,
    withdrawRequest,
    getAllocationsForCollector,
  };
}
