import crypto from 'node:crypto';
import { and, asc, desc, eq, inArray } from 'drizzle-orm';
import {
  ERROR_CODES,
  MIN_CONTRIBUTION_PAISE,
  diffDays,
  getOperatingWeekdaysInRange,
} from '@batchbridge/shared';
import type { DbContext } from '../../database/client.js';
import { withImmediateTransaction } from '../../database/client.js';
import {
  allocations,
  dailyParticipation,
  lenderAvailability,
  lenderPriority,
  lenderSchedules,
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

export function createLendersService(dbCtx: DbContext, clock: Clock) {
  async function listSchedules(userId: string) {
    return dbCtx.db
      .select()
      .from(lenderSchedules)
      .where(eq(lenderSchedules.userId, userId))
      .orderBy(desc(lenderSchedules.createdAt));
  }

  async function createSchedule(
    userId: string,
    input: { startDate: string; endDate: string; amountPaise: number },
  ) {
    const span = diffDays(input.endDate, input.startDate);
    if (span < 0) {
      throw new AppError(
        400,
        ERROR_CODES.VALIDATION_ERROR,
        'endDate must be on or after startDate',
      );
    }
    if (span > 90) {
      throw new AppError(
        400,
        ERROR_CODES.VALIDATION_ERROR,
        'Calendar lending range cannot exceed 90 days',
      );
    }

    if (!Number.isInteger(input.amountPaise) || input.amountPaise < MIN_CONTRIBUTION_PAISE) {
      throw new AppError(
        400,
        ERROR_CODES.VALIDATION_ERROR,
        `Amount must be an integer >= ${MIN_CONTRIBUTION_PAISE} paise`,
      );
    }

    const maxAllowance = await getMaxDailyAllowancePaise(dbCtx);
    if (input.amountPaise > maxAllowance) {
      throw new AppError(
        400,
        ERROR_CODES.EXCEEDS_MAX_ALLOWANCE,
        `Declared amount (${input.amountPaise} paise) exceeds max allowance (${maxAllowance} paise)`,
      );
    }

    const weekdays = getOperatingWeekdaysInRange(input.startDate, input.endDate);
    if (weekdays.length === 0) {
      throw new AppError(
        400,
        ERROR_CODES.NON_OPERATING_DAY,
        'Selected calendar range contains no operating weekdays (Monday–Friday)',
      );
    }

    const now = clock.now();
    const nowIso = now.toISOString();
    const rules = await loadScheduleRules(dbCtx);
    const scheduleId = crypto.randomUUID();

    const reservedDates: string[] = [];
    const skippedPastDeadline: string[] = [];
    const skippedRoleConflicts: string[] = [];
    const skippedAlreadyLocked: string[] = [];

    await withImmediateTransaction(dbCtx, async (tx) => {
      await tx.insert(lenderSchedules).values({
        id: scheduleId,
        userId,
        startDate: input.startDate,
        endDate: input.endDate,
        amountPaise: input.amountPaise,
        status: 'ACTIVE',
        createdAt: nowIso,
        updatedAt: nowIso,
      });

      for (const dateStr of weekdays) {
        const deadlines = getTargetDeadlinesUtc(dateStr, rules);
        if (now.getTime() >= deadlines.availabilityFreezeAtUtc.getTime()) {
          skippedPastDeadline.push(dateStr);
          continue;
        }

        const partRows = await tx
          .select()
          .from(dailyParticipation)
          .where(
            and(
              eq(dailyParticipation.userId, userId),
              eq(dailyParticipation.participationDate, dateStr),
            ),
          )
          .limit(1);

        const existingPart = partRows[0];
        if (existingPart?.status === 'LOCKED') {
          skippedAlreadyLocked.push(dateStr);
          continue;
        }
        if (existingPart?.status === 'ACTIVE' && existingPart.role !== 'LENDER') {
          skippedRoleConflicts.push(dateStr);
          continue;
        }

        let participationId: string;
        if (!existingPart) {
          participationId = crypto.randomUUID();
          await tx.insert(dailyParticipation).values({
            id: participationId,
            userId,
            participationDate: dateStr,
            role: 'LENDER',
            status: 'ACTIVE',
            createdAt: nowIso,
            updatedAt: nowIso,
          });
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
              eq(lenderAvailability.participationDate, dateStr),
            ),
          )
          .limit(1);

        const existingAvail = availRows[0];
        if (!existingAvail) {
          await tx.insert(lenderAvailability).values({
            id: crypto.randomUUID(),
            userId,
            participationDate: dateStr,
            participationId,
            scheduleId,
            declaredAmountPaise: input.amountPaise,
            remainingAmountPaise: input.amountPaise,
            status: 'OPEN',
            createdAt: nowIso,
            updatedAt: nowIso,
          });
        } else if (
          existingAvail.status === 'OPEN' ||
          existingAvail.status === 'WITHDRAWN'
        ) {
          await tx
            .update(lenderAvailability)
            .set({
              scheduleId,
              declaredAmountPaise: input.amountPaise,
              remainingAmountPaise: input.amountPaise,
              status: 'OPEN',
              withdrawnAt: null,
              updatedAt: nowIso,
            })
            .where(eq(lenderAvailability.id, existingAvail.id));
        } else {
          skippedAlreadyLocked.push(dateStr);
          continue;
        }

        reservedDates.push(dateStr);
      }

      if (reservedDates.length === 0) {
        throw new AppError(
          409,
          ERROR_CODES.CONFLICT,
          'No weekdays in the selected range could be reserved',
          {
            skippedPastDeadline,
            skippedRoleConflicts,
            skippedAlreadyLocked,
          },
        );
      }
    });

    return {
      scheduleId,
      startDate: input.startDate,
      endDate: input.endDate,
      amountPaise: input.amountPaise,
      reservedDates,
      skippedPastDeadline,
      skippedRoleConflicts,
      skippedAlreadyLocked,
    };
  }

  async function cancelSchedule(userId: string, scheduleId: string) {
    const now = clock.now();
    const nowIso = now.toISOString();
    const rules = await loadScheduleRules(dbCtx);

    return withImmediateTransaction(dbCtx, async (tx) => {
      const rows = await tx
        .select()
        .from(lenderSchedules)
        .where(
          and(
            eq(lenderSchedules.id, scheduleId),
            eq(lenderSchedules.userId, userId),
          ),
        )
        .limit(1);
      const schedule = rows[0];
      if (!schedule) {
        throw new AppError(404, ERROR_CODES.NOT_FOUND, 'Lender schedule not found');
      }

      await tx
        .update(lenderSchedules)
        .set({ status: 'CANCELLED', updatedAt: nowIso })
        .where(eq(lenderSchedules.id, scheduleId));

      const linkedAvails = await tx
        .select()
        .from(lenderAvailability)
        .where(
          and(
            eq(lenderAvailability.scheduleId, scheduleId),
            eq(lenderAvailability.status, 'OPEN'),
          ),
        );

      const withdrawnDates: string[] = [];
      for (const avail of linkedAvails) {
        const deadlines = getTargetDeadlinesUtc(avail.participationDate, rules);
        if (now.getTime() < deadlines.availabilityFreezeAtUtc.getTime()) {
          await tx
            .update(lenderAvailability)
            .set({ status: 'WITHDRAWN', withdrawnAt: nowIso, updatedAt: nowIso })
            .where(eq(lenderAvailability.id, avail.id));
          await tx
            .update(dailyParticipation)
            .set({ status: 'WITHDRAWN', updatedAt: nowIso })
            .where(eq(dailyParticipation.id, avail.participationId));
          withdrawnDates.push(avail.participationDate);
        }
      }

      return { scheduleId, status: 'CANCELLED', withdrawnDates };
    });
  }

  async function getPriorities(lenderUserId: string) {
    return dbCtx.db
      .select({
        id: lenderPriority.id,
        targetCollectorUserId: lenderPriority.targetCollectorUserId,
        rankOrder: lenderPriority.rankOrder,
        employeeId: users.employeeId,
        fullName: users.fullName,
        userStatus: users.status,
      })
      .from(lenderPriority)
      .innerJoin(users, eq(lenderPriority.targetCollectorUserId, users.id))
      .where(
        and(
          eq(lenderPriority.lenderUserId, lenderUserId),
          eq(lenderPriority.isActive, true),
        ),
      )
      .orderBy(asc(lenderPriority.rankOrder));
  }

  async function replacePriorities(
    lenderUserId: string,
    items: Array<{ targetCollectorUserId: string; rankOrder: number }>,
  ) {
    const seenTargets = new Set<string>();
    for (const item of items) {
      if (item.targetCollectorUserId === lenderUserId) {
        throw new AppError(
          400,
          ERROR_CODES.VALIDATION_ERROR,
          'Cannot add yourself to your priority list',
        );
      }
      if (seenTargets.has(item.targetCollectorUserId)) {
        throw new AppError(
          400,
          ERROR_CODES.VALIDATION_ERROR,
          'Duplicate collector in priority list',
        );
      }
      seenTargets.add(item.targetCollectorUserId);
    }

    const nowIso = clock.now().toISOString();

    await withImmediateTransaction(dbCtx, async (tx) => {
      if (items.length > 0) {
        const targetIds = items.map((i) => i.targetCollectorUserId);
        const foundUsers = await tx
          .select({ id: users.id, status: users.status })
          .from(users)
          .where(inArray(users.id, targetIds));

        const approvedSet = new Set(
          foundUsers.filter((u) => u.status === 'APPROVED').map((u) => u.id),
        );
        for (const id of targetIds) {
          if (!approvedSet.has(id)) {
            throw new AppError(
              400,
              ERROR_CODES.VALIDATION_ERROR,
              `Priority target ${id} is not an approved user`,
            );
          }
        }
      }

      await tx
        .delete(lenderPriority)
        .where(eq(lenderPriority.lenderUserId, lenderUserId));

      if (items.length > 0) {
        const sorted = [...items].sort((a, b) => a.rankOrder - b.rankOrder);
        await tx.insert(lenderPriority).values(
          sorted.map((item, idx) => ({
            id: crypto.randomUUID(),
            lenderUserId,
            targetCollectorUserId: item.targetCollectorUserId,
            rankOrder: item.rankOrder > 0 ? item.rankOrder : idx + 1,
            isActive: true,
            createdAt: nowIso,
            updatedAt: nowIso,
          })),
        );
      }
    });

    return getPriorities(lenderUserId);
  }

  async function getAssignments(lenderUserId: string) {
    return dbCtx.db
      .select({
        id: allocations.id,
        allocationDate: allocations.allocationDate,
        sourceType: allocations.sourceType,
        collectorUserId: allocations.collectorUserId,
        collectorEmployeeId: users.employeeId,
        collectorFullName: users.fullName,
        offeredAmountPaise: allocations.offeredAmountPaise,
        acceptedAmountPaise: allocations.acceptedAmountPaise,
        status: allocations.status,
        preferredTime: allocations.preferredTime,
        createdAt: allocations.createdAt,
      })
      .from(allocations)
      .innerJoin(users, eq(allocations.collectorUserId, users.id))
      .where(eq(allocations.lenderUserId, lenderUserId))
      .orderBy(desc(allocations.allocationDate), desc(allocations.createdAt));
  }

  return {
    listSchedules,
    createSchedule,
    cancelSchedule,
    getPriorities,
    replacePriorities,
    getAssignments,
  };
}
