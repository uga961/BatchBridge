import crypto from 'node:crypto';
import { and, eq, inArray, lte, or } from 'drizzle-orm';
import {
  DEFAULT_PARTIAL_RELEASE_WINDOWS,
  getNextOperatingWeekday,
  isOperatingWeekday,
  istDateTimeToUtc,
  toIstDateString,
  type PreferredTime,
} from '@batchbridge/shared';
import { withImmediateTransaction, type DbContext } from '../database/client.js';
import { backgroundJobs, systemSettings } from '../database/schema.js';
import { createPartialService } from '../modules/allocations/partial.service.js';
import { createAvailabilityService } from '../modules/availability/availability.service.js';
import { createDrawEngineService } from '../modules/draws/draw-engine.service.js';
import { createInvitationsService } from '../modules/invitations/invitations.service.js';
import { createConfirmationsService } from '../modules/transfers/confirmations.service.js';
import type { FcmDispatcher } from '../services/fcm.service.js';
import {
  getTargetDeadlinesUtc,
  loadScheduleRules,
} from '../services/ist-clock.service.js';
import type { Clock } from '../services/settings.service.js';

export type JobType =
  | 'FREEZE_AVAILABILITY'
  | 'DAILY_DRAW'
  | 'EXPIRE_INVITATIONS'
  | 'RELEASE_PARTIAL_MORNING'
  | 'RELEASE_PARTIAL_AFTERNOON'
  | 'RELEASE_PARTIAL_EVENING'
  | 'RECONCILE_CONFIRMATIONS';

export function createSchedulerService(
  dbCtx: DbContext,
  clock: Clock,
  workerId = `worker-${crypto.randomUUID().slice(0, 8)}`,
  fcmDispatcher?: FcmDispatcher,
) {
  const availabilitySvc = createAvailabilityService(dbCtx, clock);
  const drawSvc = createDrawEngineService(dbCtx, clock);
  const invSvc = createInvitationsService(dbCtx, clock);
  const partialSvc = createPartialService(dbCtx, clock);
  const confSvc = createConfirmationsService(dbCtx, clock);

  async function ensureDailyJobsScheduled(targetOperatingDate: string) {
    if (!isOperatingWeekday(targetOperatingDate)) return;
    const rules = await loadScheduleRules(dbCtx);
    const deadlines = getTargetDeadlinesUtc(targetOperatingDate, rules);
    const nowIso = clock.now().toISOString();

    let windows = { ...DEFAULT_PARTIAL_RELEASE_WINDOWS };
    const winRows = await dbCtx.db
      .select()
      .from(systemSettings)
      .where(eq(systemSettings.key, 'partial_release_windows_ist'))
      .limit(1);
    if (winRows[0]) {
      try {
        windows = JSON.parse(winRows[0].valueJson);
      } catch {
        // keep default
      }
    }

    const jobsToEnsure: Array<{
      jobType: JobType;
      scheduledAt: Date;
    }> = [
      { jobType: 'FREEZE_AVAILABILITY', scheduledAt: deadlines.availabilityFreezeAtUtc },
      { jobType: 'DAILY_DRAW', scheduledAt: deadlines.dailyDrawAtUtc },
      { jobType: 'EXPIRE_INVITATIONS', scheduledAt: deadlines.invitationExpiryAtUtc },
      {
        jobType: 'RELEASE_PARTIAL_MORNING',
        scheduledAt: istDateTimeToUtc(targetOperatingDate, windows.MORNING),
      },
      {
        jobType: 'RELEASE_PARTIAL_AFTERNOON',
        scheduledAt: istDateTimeToUtc(targetOperatingDate, windows.AFTERNOON),
      },
      {
        jobType: 'RELEASE_PARTIAL_EVENING',
        scheduledAt: istDateTimeToUtc(targetOperatingDate, windows.EVENING),
      },
      {
        jobType: 'RECONCILE_CONFIRMATIONS',
        scheduledAt: istDateTimeToUtc(targetOperatingDate, '21:00'),
      },
    ];

    for (const j of jobsToEnsure) {
      const jobKey = `${j.jobType}:${targetOperatingDate}`;
      await dbCtx.db
        .insert(backgroundJobs)
        .values({
          id: crypto.randomUUID(),
          jobType: j.jobType,
          jobKey,
          runForDate: targetOperatingDate,
          scheduledAt: j.scheduledAt.toISOString(),
          status: 'PENDING',
          attempts: 0,
          maxAttempts: 5,
          createdAt: nowIso,
          updatedAt: nowIso,
        })
        .onConflictDoNothing({ target: backgroundJobs.jobKey });
    }
  }

  async function executeJob(job: typeof backgroundJobs.$inferSelect): Promise<void> {
    switch (job.jobType as JobType) {
      case 'FREEZE_AVAILABILITY':
        await availabilitySvc.freezeForDate(job.runForDate);
        return;
      case 'DAILY_DRAW':
        await drawSvc.executeDailyDraw(job.runForDate);
        return;
      case 'EXPIRE_INVITATIONS':
        await invSvc.expireAndReassignForDate(job.runForDate);
        return;
      case 'RELEASE_PARTIAL_MORNING':
        await partialSvc.releasePartialForWindow(job.runForDate, 'MORNING' as PreferredTime);
        return;
      case 'RELEASE_PARTIAL_AFTERNOON':
        await partialSvc.releasePartialForWindow(job.runForDate, 'AFTERNOON' as PreferredTime);
        return;
      case 'RELEASE_PARTIAL_EVENING':
        await partialSvc.releasePartialForWindow(job.runForDate, 'EVENING' as PreferredTime);
        return;
      case 'RECONCILE_CONFIRMATIONS':
        await confSvc.reconcileOverdueConfirmations();
        return;
    }
  }

  /**
   * Ensures jobs for today & next operating weekday exist, claims due jobs with lease locking
   * (including missed jobs after downtime), and executes them idempotently with retry backoff.
   */
  async function runTick(): Promise<{ processed: number; failed: number }> {
    const now = clock.now();
    const todayIst = toIstDateString(now);
    if (isOperatingWeekday(todayIst)) {
      await ensureDailyJobsScheduled(todayIst);
    }
    const nextOp = getNextOperatingWeekday(todayIst);
    await ensureDailyJobsScheduled(nextOp);

    let processed = 0;
    let failed = 0;

    while (true) {
      const nowIso = clock.now().toISOString();
      const leaseUntil = new Date(clock.now().getTime() + 60_000).toISOString();

      const claimed = await withImmediateTransaction(dbCtx, async (tx) => {
        const due = await tx
          .select()
          .from(backgroundJobs)
          .where(
            and(
              lte(backgroundJobs.scheduledAt, nowIso),
              or(
                eq(backgroundJobs.status, 'PENDING'),
                and(
                  eq(backgroundJobs.status, 'RUNNING'),
                  lte(backgroundJobs.lockedUntil, nowIso),
                ),
              ),
            ),
          )
          .limit(1);

        const job = due[0];
        if (!job) return null;

        await tx
          .update(backgroundJobs)
          .set({
            status: 'RUNNING',
            lockedBy: workerId,
            lockedUntil: leaseUntil,
            attempts: job.attempts + 1,
            startedAt: job.startedAt ?? nowIso,
            updatedAt: nowIso,
          })
          .where(
            and(
              eq(backgroundJobs.id, job.id),
              inArray(backgroundJobs.status, ['PENDING', 'RUNNING']),
            ),
          );

        return job;
      });

      if (!claimed) break;

      try {
        await executeJob(claimed);
        const doneIso = clock.now().toISOString();
        await dbCtx.db
          .update(backgroundJobs)
          .set({
            status: 'COMPLETED',
            completedAt: doneIso,
            lockedBy: null,
            lockedUntil: null,
            updatedAt: doneIso,
          })
          .where(eq(backgroundJobs.id, claimed.id));
        processed += 1;
      } catch (err) {
        const nextAttempt = claimed.attempts + 1;
        const errMsg = err instanceof Error ? err.message : String(err);
        const backoffMs = Math.min(300_000, 5_000 * 2 ** nextAttempt);
        const nextRetryIso = new Date(clock.now().getTime() + backoffMs).toISOString();
        const isExhausted = nextAttempt >= claimed.maxAttempts;

        await dbCtx.db
          .update(backgroundJobs)
          .set({
            status: isExhausted ? 'FAILED' : 'PENDING',
            scheduledAt: isExhausted ? claimed.scheduledAt : nextRetryIso,
            lastError: errMsg,
            lockedBy: null,
            lockedUntil: null,
            updatedAt: clock.now().toISOString(),
          })
          .where(eq(backgroundJobs.id, claimed.id));
        failed += 1;
      }
    }

    if (fcmDispatcher) {
      await fcmDispatcher.flushPending(50);
    }

    return { processed, failed };
  }

  return {
    ensureDailyJobsScheduled,
    runTick,
  };
}
