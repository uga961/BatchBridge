import crypto from 'node:crypto';
import { and, eq } from 'drizzle-orm';
import { afterEach, describe, expect, it } from 'vitest';
import { loadEnv } from '../src/config/env.js';
import {
  allocationEvents,
  allocations,
  backgroundJobs,
  lenderAvailability,
} from '../src/database/schema.js';
import { createSchedulerService } from '../src/jobs/scheduler.service.js';
import { createDrawEngineService } from '../src/modules/draws/draw-engine.service.js';
import { buildApp, type BuiltApp } from '../src/server.js';
import { ConsoleEmailProvider } from '../src/services/email.service.js';
import { createTempDb, type TempDbHandle } from './helpers/test-db.js';

function extractLastToken(ep: ConsoleEmailProvider): string {
  return ep.sentEmails[ep.sentEmails.length - 1]!.text.split(': ').pop()!.trim();
}

describe('Phases 5, 6 & 7 — Partial Distribution, Concurrency, Ad-Hoc, Dual Confirmation, Disputes & Scheduler', () => {
  let built: BuiltApp | undefined;
  let tempDb: TempDbHandle | undefined;

  afterEach(async () => {
    if (built) {
      await built.app.close();
      built = undefined;
    }
    if (tempDb) {
      tempDb.cleanup();
      tempDb = undefined;
    }
  });

  async function setupEnv(fixedIso: string) {
    tempDb = createTempDb();
    const emailProvider = new ConsoleEmailProvider(true);
    let now = new Date(fixedIso);
    const clock = { now: () => now };

    const env = loadEnv({
      NODE_ENV: 'test',
      TURSO_DATABASE_URL: tempDb.url,
      SCHEDULER_ENABLED: 'false',
      BOOTSTRAP_SUPER_ADMIN_EMAIL: 'admin@batchbridge.test',
      BOOTSTRAP_SUPER_ADMIN_EMPLOYEE_ID: 'ADMIN001',
      BOOTSTRAP_SUPER_ADMIN_NAME: 'Root Admin',
      BOOTSTRAP_SUPER_ADMIN_PASSWORD: 'SuperSecretAdminPassword123!',
    });

    built = await buildApp({
      env,
      emailProvider,
      clock,
      autoMigrate: true,
      autoSeed: true,
    });
    const app = built.app;
    const adminLogin = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/login',
      payload: { identifier: 'ADMIN001', password: 'SuperSecretAdminPassword123!' },
    });
    const adminToken = adminLogin.json().data.accessToken as string;

    async function createUser(empId: string) {
      const reg = await app.inject({
        method: 'POST',
        url: '/api/v1/auth/register',
        payload: {
          fullName: `Batchmate ${empId}`,
          email: `${empId.toLowerCase()}@company.com`,
          employeeId: empId,
          password: 'StrongPassword123!',
          confirmPassword: 'StrongPassword123!',
        },
      });
      const userId = reg.json().data.userId as string;
      await app.inject({
        method: 'POST',
        url: '/api/v1/auth/verify-email',
        payload: { token: extractLastToken(emailProvider) },
      });
      await app.inject({
        method: 'POST',
        url: `/api/v1/admin/users/${userId}/approve`,
        headers: { authorization: `Bearer ${adminToken}` },
      });
      const login = await app.inject({
        method: 'POST',
        url: '/api/v1/auth/login',
        payload: { identifier: empId, password: 'StrongPassword123!' },
      });
      return {
        userId,
        empId,
        token: login.json().data.accessToken as string,
      };
    }

    return {
      app,
      dbCtx: built.dbCtx,
      clock,
      setTime: (iso: string) => {
        now = new Date(iso);
      },
      adminToken,
      createUser,
    };
  }

  it('Scenario 5 & Scenario 9 — Partial allocation release schedule + Dual transfer confirmation', async () => {
    // Thu Dec 3, 2026 10:00 IST -> preparing for Fri Dec 4
    const { app, dbCtx, clock, setTime, adminToken, createUser } = await setupEnv(
      '2026-12-03T04:30:00.000Z',
    );
    const lenderA = await createUser('LA');
    const collectorX = await createUser('CX');
    const collectorY = await createUser('CY');

    await app.inject({
      method: 'PUT',
      url: '/api/v1/lenders/priorities',
      headers: { authorization: `Bearer ${lenderA.token}` },
      payload: {
        priorities: [{ targetCollectorUserId: collectorX.userId, rankOrder: 1 }],
      },
    });
    await app.inject({
      method: 'PUT',
      url: '/api/v1/availability/2026-12-04',
      headers: { authorization: `Bearer ${lenderA.token}` },
      payload: { amountPaise: 20000 },
    });
    await app.inject({
      method: 'PUT',
      url: '/api/v1/collectors/requests/2026-12-04',
      headers: { authorization: `Bearer ${collectorX.token}` },
      payload: { requestedAmountPaise: 13000, preferredTime: 'AFTERNOON' },
    });
    await app.inject({
      method: 'PUT',
      url: '/api/v1/collectors/requests/2026-12-04',
      headers: { authorization: `Bearer ${collectorY.token}` },
      payload: { requestedAmountPaise: 7000, preferredTime: 'EVENING' },
    });

    // Run draw at Thu 20:00 IST
    setTime('2026-12-03T14:30:00.000Z');
    await createDrawEngineService(dbCtx, clock).executeDailyDraw('2026-12-04');

    // Collector X accepts ₹130 at Fri 07:30 IST
    setTime('2026-12-04T02:00:00.000Z');
    const xInvs = await app.inject({
      method: 'GET',
      url: '/api/v1/invitations',
      headers: { authorization: `Bearer ${collectorX.token}` },
    });
    const xInvId = xInvs.json().data.invitations[0].id as string;
    const acceptRes = await app.inject({
      method: 'POST',
      url: `/api/v1/invitations/${xInvId}/accept`,
      headers: {
        authorization: `Bearer ${collectorX.token}`,
        'idempotency-key': 'accept-x-1',
      },
    });
    expect(acceptRes.statusCode).toBe(200);
    const allocXId = acceptRes.json().data.allocationId as string;

    // Verify ₹70 remains on Lender A
    const avail = (
      await dbCtx.db
        .select()
        .from(lenderAvailability)
        .where(eq(lenderAvailability.userId, lenderA.userId))
    )[0]!;
    expect(avail.remainingAmountPaise).toBe(7000);

    // Before 13:00 IST release window (Fri 10:00 IST), Collector Y CANNOT claim ₹70 yet
    setTime('2026-12-04T04:30:00.000Z');
    const earlyClaim = await app.inject({
      method: 'POST',
      url: `/api/v1/allocations/partial/${avail.id}/claim`,
      headers: { authorization: `Bearer ${collectorY.token}` },
    });
    expect(earlyClaim.statusCode).toBe(409);

    // Scenario 9: Dual confirmation — Lender confirms first -> LENDER_CONFIRMED (NOT COMPLETED)
    const lenderConf = await app.inject({
      method: 'POST',
      url: `/api/v1/confirmations/${allocXId}/lender`,
      headers: { authorization: `Bearer ${lenderA.token}` },
      payload: { note: 'Sent via canteen coupon' },
    });
    expect(lenderConf.statusCode).toBe(200);
    expect(lenderConf.json().data.status).toBe('LENDER_CONFIRMED');
    expect(lenderConf.json().data.completed).toBe(false);

    // Collector confirms -> COMPLETED!
    const collectorConf = await app.inject({
      method: 'POST',
      url: `/api/v1/confirmations/${allocXId}/collector`,
      headers: { authorization: `Bearer ${collectorX.token}` },
    });
    expect(collectorConf.statusCode).toBe(200);
    expect(collectorConf.json().data.status).toBe('COMPLETED');
    expect(collectorConf.json().data.completed).toBe(true);

    // Now at 13:05 IST (07:35 UTC), Collector Y claims remaining ₹70!
    setTime('2026-12-04T07:35:00.000Z');
    const yClaim = await app.inject({
      method: 'POST',
      url: `/api/v1/allocations/partial/${avail.id}/claim`,
      headers: {
        authorization: `Bearer ${collectorY.token}`,
        'idempotency-key': 'claim-y-70',
      },
    });
    expect(yClaim.statusCode).toBe(200);
    expect(yClaim.json().data.claimedAmountPaise).toBe(7000);
    expect(yClaim.json().data.remainingLenderBalancePaise).toBe(0);

    // Reconciliation balances cleanly (discrepancy = 0)
    const recon = await app.inject({
      method: 'GET',
      url: '/api/v1/admin/reconciliation/2026-12-04',
      headers: { authorization: `Bearer ${adminToken}` },
    });
    expect(recon.statusCode).toBe(200);
    expect(recon.json().data.balanced).toBe(true);
    expect(recon.json().data.discrepancyPaise).toBe(0);
  });

  it('Scenario 6 — blocks second lender for locked collector while allowing same-lender second partial', async () => {
    const { app, dbCtx, clock, setTime, createUser } = await setupEnv(
      '2026-12-03T04:30:00.000Z',
    );
    const lenderA = await createUser('LA');
    const lenderB = await createUser('LB');
    const collectorX = await createUser('CX');

    await app.inject({
      method: 'PUT',
      url: '/api/v1/lenders/priorities',
      headers: { authorization: `Bearer ${lenderA.token}` },
      payload: {
        priorities: [{ targetCollectorUserId: collectorX.userId, rankOrder: 1 }],
      },
    });
    // Only lenderA participates in the initial draw; lenderB freezes later or via a second frozen slot
    await app.inject({
      method: 'PUT',
      url: '/api/v1/availability/2026-12-04',
      headers: { authorization: `Bearer ${lenderA.token}` },
      payload: { amountPaise: 20000 },
    });
    await app.inject({
      method: 'PUT',
      url: '/api/v1/collectors/requests/2026-12-04',
      headers: { authorization: `Bearer ${collectorX.token}` },
      payload: { requestedAmountPaise: 15000, preferredTime: 'MORNING' },
    });

    setTime('2026-12-03T14:30:00.000Z');
    await createDrawEngineService(dbCtx, clock).executeDailyDraw('2026-12-04');

    // Lender B also has a frozen ₹100 availability on 2026-12-04
    const nowIso = '2026-12-03T11:30:00.000Z';
    const { dailyParticipation } = await import('../src/database/schema.js');
    const partBId = crypto.randomUUID();
    const availBId = crypto.randomUUID();
    await dbCtx.db.insert(dailyParticipation).values({
      id: partBId,
      userId: lenderB.userId,
      participationDate: '2026-12-04',
      role: 'LENDER',
      status: 'LOCKED',
      createdAt: nowIso,
      updatedAt: nowIso,
    });
    await dbCtx.db.insert(lenderAvailability).values({
      id: availBId,
      userId: lenderB.userId,
      participationDate: '2026-12-04',
      participationId: partBId,
      declaredAmountPaise: 10000,
      remainingAmountPaise: 10000,
      status: 'FROZEN',
      createdAt: nowIso,
      updatedAt: nowIso,
    });

    // X accepts ₹100 from Lender A (leaving ₹50 unfulfilled need and ₹100 on Lender A)
    setTime('2026-12-04T02:00:00.000Z');
    const invs = await app.inject({
      method: 'GET',
      url: '/api/v1/invitations',
      headers: { authorization: `Bearer ${collectorX.token}` },
    });
    const invId = invs.json().data.invitations[0].id as string;
    await app.inject({
      method: 'POST',
      url: `/api/v1/invitations/${invId}/accept`,
      headers: { authorization: `Bearer ${collectorX.token}` },
      payload: { acceptedAmountPaise: 10000 },
    });

    const availA = (
      await dbCtx.db
        .select()
        .from(lenderAvailability)
        .where(eq(lenderAvailability.userId, lenderA.userId))
    )[0]!;

    // Advance past Morning release window (09:30 IST = 04:00 UTC)
    setTime('2026-12-04T04:00:00.000Z');

    // Lender B claim MUST be rejected (COLLECTOR_ALREADY_LOCKED)
    const claimB = await app.inject({
      method: 'POST',
      url: `/api/v1/allocations/partial/${availBId}/claim`,
      headers: { authorization: `Bearer ${collectorX.token}` },
    });
    expect(claimB.statusCode).toBe(409);
    expect(claimB.json().error.code).toBe('COLLECTOR_ALREADY_LOCKED');

    // Same Lender A partial claim of remaining ₹50 MUST succeed!
    const claimA = await app.inject({
      method: 'POST',
      url: `/api/v1/allocations/partial/${availA.id}/claim`,
      headers: { authorization: `Bearer ${collectorX.token}` },
      payload: { claimAmountPaise: 5000 },
    });
    expect(claimA.statusCode).toBe(200);
    expect(claimA.json().data.claimedAmountPaise).toBe(5000);
  });

  it('Scenario 8 — guarantees strictly 1 winner under simultaneous concurrent claims for ₹70', async () => {
    const { app, dbCtx, clock, setTime, createUser } = await setupEnv(
      '2026-12-03T04:30:00.000Z',
    );
    const lender = await createUser('LA');
    const c1 = await createUser('C1');
    const c2 = await createUser('C2');
    const c3 = await createUser('C3');

    await app.inject({
      method: 'PUT',
      url: '/api/v1/availability/2026-12-04',
      headers: { authorization: `Bearer ${lender.token}` },
      payload: { amountPaise: 7000 },
    });
    for (const c of [c1, c2, c3]) {
      await app.inject({
        method: 'PUT',
        url: '/api/v1/collectors/requests/2026-12-04',
        headers: { authorization: `Bearer ${c.token}` },
        payload: { requestedAmountPaise: 7000, preferredTime: 'AFTERNOON' },
      });
    }

    // Freeze availability at Thu 17:00 IST (without running draw, leaving ₹70 in FROZEN pool)
    setTime('2026-12-03T11:30:00.000Z');
    await createSchedulerService(dbCtx, clock).ensureDailyJobsScheduled('2026-12-04');
    // Freeze directly via availability service
    const { createAvailabilityService } = await import(
      '../src/modules/availability/availability.service.js'
    );
    await createAvailabilityService(dbCtx, clock).freezeForDate('2026-12-04');

    const avail = (
      await dbCtx.db
        .select()
        .from(lenderAvailability)
        .where(eq(lenderAvailability.userId, lender.userId))
    )[0]!;

    // Fire 3 simultaneous claims at Fri 14:00 IST
    setTime('2026-12-04T08:30:00.000Z');
    const responses = await Promise.all([
      app.inject({
        method: 'POST',
        url: `/api/v1/allocations/partial/${avail.id}/claim`,
        headers: { authorization: `Bearer ${c1.token}` },
      }),
      app.inject({
        method: 'POST',
        url: `/api/v1/allocations/partial/${avail.id}/claim`,
        headers: { authorization: `Bearer ${c2.token}` },
      }),
      app.inject({
        method: 'POST',
        url: `/api/v1/allocations/partial/${avail.id}/claim`,
        headers: { authorization: `Bearer ${c3.token}` },
      }),
    ]);

    const successes = responses.filter((r) => r.statusCode === 200);
    const failures = responses.filter((r) => r.statusCode === 409);
    expect(successes).toHaveLength(1);
    expect(failures).toHaveLength(2);

    const updatedAvail = (
      await dbCtx.db
        .select()
        .from(lenderAvailability)
        .where(eq(lenderAvailability.id, avail.id))
    )[0]!;
    expect(updatedAvail.remainingAmountPaise).toBe(0);

    const events = await dbCtx.db
      .select()
      .from(allocationEvents)
      .where(eq(allocationEvents.eventType, 'PARTIAL_CLAIMED'));
    expect(events).toHaveLength(1);
  });

  it('supports ad-hoc contributions, dispute resolution, and durable missed-job scheduler recovery', async () => {
    // Thu Dec 3, 2026 10:00 IST
    const { app, dbCtx, clock, setTime, adminToken, createUser } = await setupEnv(
      '2026-12-03T04:30:00.000Z',
    );
    const lender = await createUser('LA');
    const collector = await createUser('CA');

    await app.inject({
      method: 'PUT',
      url: '/api/v1/collectors/requests/2026-12-04',
      headers: { authorization: `Bearer ${collector.token}` },
      payload: { requestedAmountPaise: 20000, preferredTime: 'EVENING' },
    });

    // Voluntary ad-hoc contribution
    const adHocRes = await app.inject({
      method: 'POST',
      url: '/api/v1/contributions/ad-hoc',
      headers: {
        authorization: `Bearer ${lender.token}`,
        'idempotency-key': 'adhoc-1',
      },
      payload: { contributionDate: '2026-12-04', amountPaise: 20000 },
    });
    expect(adHocRes.statusCode).toBe(201);
    const allocId = adHocRes.json().data.matchedAllocationId as string;
    const invId = adHocRes.json().data.matchedInvitationId as string;
    expect(allocId).toBeTruthy();

    // Collector accepts, then raises dispute
    await app.inject({
      method: 'POST',
      url: `/api/v1/invitations/${invId}/accept`,
      headers: { authorization: `Bearer ${collector.token}` },
    });
    const dispRes = await app.inject({
      method: 'POST',
      url: '/api/v1/disputes',
      headers: { authorization: `Bearer ${collector.token}` },
      payload: {
        allocationId: allocId,
        disputeType: 'NOT_RECEIVED',
        description: 'Did not receive coupon code',
      },
    });
    expect(dispRes.statusCode).toBe(201);
    const disputeId = dispRes.json().data.id as string;

    // Admin resolves dispute
    const resolveRes = await app.inject({
      method: 'POST',
      url: `/api/v1/admin/disputes/${disputeId}/resolve`,
      headers: { authorization: `Bearer ${adminToken}` },
      payload: {
        outcome: 'RESOLVED_CANCELLED',
        resolutionNotes: 'Lender confirmed coupon expired',
      },
    });
    expect(resolveRes.statusCode).toBe(200);
    expect(resolveRes.json().data.allocationStatus).toBe('CANCELLED');

    // Durable scheduler missed-job recovery: advance clock to Thu 20:05 IST -> both FREEZE and DAILY_DRAW run!
    setTime('2026-12-03T14:35:00.000Z');
    const scheduler = createSchedulerService(dbCtx, clock);
    const tick = await scheduler.runTick();
    expect(tick.processed).toBeGreaterThanOrEqual(2);

    const drawJobs = await dbCtx.db
      .select()
      .from(backgroundJobs)
      .where(
        and(
          eq(backgroundJobs.jobType, 'DAILY_DRAW'),
          eq(backgroundJobs.runForDate, '2026-12-04'),
        ),
      );
    expect(drawJobs[0]?.status).toBe('COMPLETED');
  });
});
