import crypto from 'node:crypto';
import { eq } from 'drizzle-orm';
import { afterEach, describe, expect, it } from 'vitest';
import {
  computeDynamicCooldown,
  evaluateCollectorCooldownAndFairness,
} from '../src/algorithms/fairness.js';
import { loadEnv } from '../src/config/env.js';
import {
  allocations,
  collectionRequests,
  dailyParticipation,
  drawResults,
  invitations,
  lenderAvailability,
  notifications,
} from '../src/database/schema.js';
import { createDrawEngineService } from '../src/modules/draws/draw-engine.service.js';
import { createInvitationsService } from '../src/modules/invitations/invitations.service.js';
import { buildApp, type BuiltApp } from '../src/server.js';
import { ConsoleEmailProvider } from '../src/services/email.service.js';
import { createTempDb, type TempDbHandle } from './helpers/test-db.js';

function extractLastToken(ep: ConsoleEmailProvider): string {
  return ep.sentEmails[ep.sentEmails.length - 1]!.text.split(': ').pop()!.trim();
}

describe('Phase 4 — Fairness, Dynamic Cooldown, Daily Draw, Expiry & Reassignment', () => {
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

  it('Scenario 4 — computes dynamic cooldown and updates when participation changes', () => {
    const initial = computeDynamicCooldown(23, 3);
    expect(initial.rotationCycle).toBe(8);
    expect(initial.cooldownDays).toBe(7);

    const updated = computeDynamicCooldown(30, 5);
    expect(updated.rotationCycle).toBe(6);
    expect(updated.cooldownDays).toBe(5);

    const scored = evaluateCollectorCooldownAndFairness(
      {
        userId: 'u1',
        employeeId: '8901',
        completedCollectionsCount: 1,
        lastCompletedAllocationDate: '2026-12-01',
        unfulfilledParticipationsCount: 0,
      },
      '2026-12-07',
      7,
    );
    expect(scored.daysSinceLastCompleted).toBe(6);
    expect(scored.isInCooldown).toBe(true);
    expect(scored.cooldownUntilDate).toBe('2026-12-09');
  });

  it('Scenario 1 — 3 lenders & 23 collectors draw is idempotent with distinct collector assignments', async () => {
    // Thu Dec 3, 2026 15:00 IST -> draw for Fri Dec 4, 2026
    const { app, dbCtx, clock, setTime, createUser } = await setupEnv(
      '2026-12-03T09:30:00.000Z',
    );

    const lenders = [];
    for (let i = 1; i <= 3; i++) {
      const u = await createUser(`L00${i}`);
      await app.inject({
        method: 'PUT',
        url: '/api/v1/availability/2026-12-04',
        headers: { authorization: `Bearer ${u.token}` },
        payload: { amountPaise: 20000 },
      });
      lenders.push(u);
    }

    const collectors = [];
    for (let i = 1; i <= 23; i++) {
      const u = await createUser(`C${String(i).padStart(3, '0')}`);
      await app.inject({
        method: 'PUT',
        url: '/api/v1/collectors/requests/2026-12-04',
        headers: { authorization: `Bearer ${u.token}` },
        payload: { requestedAmountPaise: 20000, preferredTime: 'AFTERNOON' },
      });
      collectors.push(u);
    }

    // Advance to Thu 20:00 IST -> Execute draw
    setTime('2026-12-03T14:30:00.000Z');
    const drawSvc = createDrawEngineService(dbCtx, clock);
    const run1 = await drawSvc.executeDailyDraw('2026-12-04');
    expect(run1.alreadyExecuted).toBe(false);
    expect(run1.drawSession.status).toBe('COMPLETED');
    expect(run1.drawSession.totalLenders).toBe(3);
    expect(run1.drawSession.assignedCount).toBe(3);

    // Idempotent second run does not duplicate
    const run2 = await drawSvc.executeDailyDraw('2026-12-04');
    expect(run2.alreadyExecuted).toBe(true);

    const results = await dbCtx.db
      .select()
      .from(drawResults)
      .where(eq(drawResults.drawSessionId, run1.drawSession.id));
    expect(results).toHaveLength(3);
    const assignedIds = new Set(results.map((r) => r.collectorUserId));
    expect(assignedIds.size).toBe(3);
  });

  it('Scenario 3 — evaluates lender priority [8901, 8902, 8905] in order with fallback', async () => {
    const { app, dbCtx, clock, setTime, createUser } = await setupEnv(
      '2026-12-03T09:30:00.000Z',
    );

    const lenderA = await createUser('LA');
    const u8901 = await createUser('8901');
    const u8902 = await createUser('8902');
    const u8905 = await createUser('8905');
    const fallbackUser = await createUser('9001');

    await app.inject({
      method: 'PUT',
      url: '/api/v1/lenders/priorities',
      headers: { authorization: `Bearer ${lenderA.token}` },
      payload: {
        priorities: [
          { targetCollectorUserId: u8901.userId, rankOrder: 1 },
          { targetCollectorUserId: u8902.userId, rankOrder: 2 },
          { targetCollectorUserId: u8905.userId, rankOrder: 3 },
        ],
      },
    });
    await app.inject({
      method: 'PUT',
      url: '/api/v1/availability/2026-12-04',
      headers: { authorization: `Bearer ${lenderA.token}` },
      payload: { amountPaise: 20000 },
    });

    // 8901 is NOT participating as collector; 8902 and 8905 and 9001 ARE -> must pick 8902!
    for (const c of [u8902, u8905, fallbackUser]) {
      await app.inject({
        method: 'PUT',
        url: '/api/v1/collectors/requests/2026-12-04',
        headers: { authorization: `Bearer ${c.token}` },
        payload: { requestedAmountPaise: 20000, preferredTime: 'MORNING' },
      });
    }

    setTime('2026-12-03T14:30:00.000Z');
    const drawSvc = createDrawEngineService(dbCtx, clock);
    const draw = await drawSvc.executeDailyDraw('2026-12-04');
    const rows = await dbCtx.db
      .select()
      .from(drawResults)
      .where(eq(drawResults.drawSessionId, draw.drawSession.id));

    expect(rows[0]!.collectorUserId).toBe(u8902.userId);
    expect(rows[0]!.selectionSource).toBe('PRIORITY');
    expect(rows[0]!.priorityRankUsed).toBe(2);
  });

  it('Scenario 7 + Collector Rejection — expires unaccepted invitation at 08:00 IST, reassigns, and handles collector decline', async () => {
    const { app, dbCtx, clock, setTime, createUser } = await setupEnv(
      '2026-12-03T09:30:00.000Z',
    );

    const lender = await createUser('LA');
    const c1 = await createUser('8901');
    const c2 = await createUser('8902');
    const c3 = await createUser('8903');

    await app.inject({
      method: 'PUT',
      url: '/api/v1/lenders/priorities',
      headers: { authorization: `Bearer ${lender.token}` },
      payload: {
        priorities: [
          { targetCollectorUserId: c1.userId, rankOrder: 1 },
          { targetCollectorUserId: c2.userId, rankOrder: 2 },
          { targetCollectorUserId: c3.userId, rankOrder: 3 },
        ],
      },
    });
    await app.inject({
      method: 'PUT',
      url: '/api/v1/availability/2026-12-04',
      headers: { authorization: `Bearer ${lender.token}` },
      payload: { amountPaise: 20000 },
    });
    for (const c of [c1, c2, c3]) {
      await app.inject({
        method: 'PUT',
        url: '/api/v1/collectors/requests/2026-12-04',
        headers: { authorization: `Bearer ${c.token}` },
        payload: { requestedAmountPaise: 20000, preferredTime: 'AFTERNOON' },
      });
    }

    // Draw picks c1 (rank 1)
    setTime('2026-12-03T14:30:00.000Z');
    const drawSvc = createDrawEngineService(dbCtx, clock);
    await drawSvc.executeDailyDraw('2026-12-04');

    // Advance to Fri Dec 4, 2026 08:00 IST (02:30 UTC) -> c1 did not accept -> EXPIRE & REASSIGN to c2
    setTime('2026-12-04T02:30:00.000Z');
    const invSvc = createInvitationsService(dbCtx, clock);
    const expRes = await invSvc.expireAndReassignForDate('2026-12-04');
    expect(expRes.expiredCount).toBe(1);
    expect(expRes.reassignedCount).toBe(1);

    // c2 receives invitation and decides to REJECT/DECLINE it via API -> immediately reassigns to c3!
    const c2Invites = await app.inject({
      method: 'GET',
      url: '/api/v1/invitations',
      headers: { authorization: `Bearer ${c2.token}` },
    });
    const c2Invite = c2Invites.json().data.invitations[0];
    expect(c2Invite.status).toBe('PENDING');

    const declineRes = await app.inject({
      method: 'POST',
      url: `/api/v1/invitations/${c2Invite.id}/decline`,
      headers: { authorization: `Bearer ${c2.token}` },
      payload: { reason: 'Not needed today' },
    });
    expect(declineRes.statusCode).toBe(200);
    expect(declineRes.json().data.reassignment.reassigned).toBe(true);

    // Historical invitations for c1 (EXPIRED) and c2 (DECLINED) preserved, c3 has PENDING
    const allInvs = await dbCtx.db.select().from(invitations);
    expect(allInvs).toHaveLength(3);
    expect(allInvs.find((i) => i.collectorUserId === c1.userId)!.status).toBe('EXPIRED');
    expect(allInvs.find((i) => i.collectorUserId === c2.userId)!.status).toBe('DECLINED');
    expect(allInvs.find((i) => i.collectorUserId === c3.userId)!.status).toBe('PENDING');
  });

  it('Scenario 10 — preserves lender funds and alerts admins when all collectors are in cooldown', async () => {
    const { app, dbCtx, clock, setTime, createUser } = await setupEnv(
      '2026-12-03T09:30:00.000Z',
    );
    const lender = await createUser('LA');
    const c1 = await createUser('8901');
    const c2 = await createUser('8902');

    // Give c1 and c2 completed collections on 2026-12-02 (so on 2026-12-04 with 2 collectors / 1 slot -> cooldown=1 -> 2 days since <= 1? Wait: 3 collectors / 1 slot -> cooldown=2 -> 2 <= 2 in cooldown!)
    const c3 = await createUser('8903');
    const nowIso = '2026-12-02T10:00:00.000Z';
    for (const c of [c1, c2, c3]) {
      await dbCtx.db.insert(allocations).values({
        id: crypto.randomUUID(),
        allocationDate: '2026-12-02',
        sourceType: 'REGULAR',
        lenderUserId: lender.userId,
        collectorUserId: c.userId,
        offeredAmountPaise: 20000,
        acceptedAmountPaise: 20000,
        status: 'COMPLETED',
        preferredTime: 'AFTERNOON',
        createdAt: nowIso,
        updatedAt: nowIso,
      });
    }

    await app.inject({
      method: 'PUT',
      url: '/api/v1/availability/2026-12-04',
      headers: { authorization: `Bearer ${lender.token}` },
      payload: { amountPaise: 20000 },
    });
    for (const c of [c1, c2, c3]) {
      await app.inject({
        method: 'PUT',
        url: '/api/v1/collectors/requests/2026-12-04',
        headers: { authorization: `Bearer ${c.token}` },
        payload: { requestedAmountPaise: 20000, preferredTime: 'AFTERNOON' },
      });
    }

    setTime('2026-12-03T14:30:00.000Z');
    const drawSvc = createDrawEngineService(dbCtx, clock);
    const draw = await drawSvc.executeDailyDraw('2026-12-04');

    expect(draw.drawSession.status).toBe('COMPLETED_WITH_WARNINGS');
    expect(draw.drawSession.assignedCount).toBe(0);
    expect(draw.drawSession.unallocatedLenderPaise).toBe(20000);

    // Lender availability preserved untouched
    const avail = (
      await dbCtx.db
        .select()
        .from(lenderAvailability)
        .where(eq(lenderAvailability.userId, lender.userId))
    )[0]!;
    expect(avail.remainingAmountPaise).toBe(20000);

    // Admin alerted
    const adminAlerts = await dbCtx.db
      .select()
      .from(notifications)
      .where(eq(notifications.eventType, 'ADMIN_UNASSIGNED_SLOTS'));
    expect(adminAlerts.length).toBeGreaterThanOrEqual(1);
  });
});
