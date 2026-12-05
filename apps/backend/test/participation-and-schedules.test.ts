import { afterEach, describe, expect, it } from 'vitest';
import { loadEnv } from '../src/config/env.js';
import { createAvailabilityService } from '../src/modules/availability/availability.service.js';
import { buildApp, type BuiltApp } from '../src/server.js';
import { ConsoleEmailProvider } from '../src/services/email.service.js';
import { createTempDb, type TempDbHandle } from './helpers/test-db.js';

function extractLastToken(ep: ConsoleEmailProvider): string {
  const last = ep.sentEmails[ep.sentEmails.length - 1]!;
  return last.text.split(': ').pop()!.trim();
}

describe('Phase 3 — Participation, Weekdays-Only, Lender Calendar Schedules, Freeze & Collector Requests', () => {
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

  async function setupUsers(fixedNowIso: string) {
    tempDb = createTempDb();
    const emailProvider = new ConsoleEmailProvider(true);
    let currentNow = new Date(fixedNowIso);
    const clock = { now: () => currentNow };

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

    async function createApprovedUser(empId: string, fullName: string) {
      const reg = await app.inject({
        method: 'POST',
        url: '/api/v1/auth/register',
        payload: {
          fullName,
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
      return { userId, token: login.json().data.accessToken as string };
    }

    const u8901 = await createApprovedUser('8901', 'User One');
    const u8902 = await createApprovedUser('8902', 'User Two');

    return {
      app,
      dbCtx: built.dbCtx,
      clock,
      setTime: (iso: string) => {
        currentNow = new Date(iso);
      },
      u8901,
      u8902,
    };
  }

  it('enforces weekdays-only and Scenario 2 (1 role per user per day, different roles across days)', async () => {
    // Thursday Dec 3, 2026 12:00 IST (06:30 UTC) — well before Fri/Mon cutoffs
    const { app, u8901 } = await setupUsers('2026-12-03T06:30:00.000Z');

    // Weekend rejected (Sat Dec 5, 2026)
    const satRes = await app.inject({
      method: 'PUT',
      url: '/api/v1/participation/2026-12-05/role',
      headers: { authorization: `Bearer ${u8901.token}` },
      payload: { role: 'LENDER' },
    });
    expect(satRes.statusCode).toBe(400);
    expect(satRes.json().error.code).toBe('NON_OPERATING_DAY');

    // Monday Dec 7 as LENDER -> valid
    const monRes = await app.inject({
      method: 'PUT',
      url: '/api/v1/participation/2026-12-07/role',
      headers: { authorization: `Bearer ${u8901.token}` },
      payload: { role: 'LENDER' },
    });
    expect(monRes.statusCode).toBe(200);

    // Same Monday Dec 7 attempting COLLECTOR -> rejected
    const monConflict = await app.inject({
      method: 'PUT',
      url: '/api/v1/participation/2026-12-07/role',
      headers: { authorization: `Bearer ${u8901.token}` },
      payload: { role: 'COLLECTOR' },
    });
    expect(monConflict.statusCode).toBe(409);
    expect(monConflict.json().error.code).toBe('ROLE_CONFLICT_SAME_DAY');

    // Tuesday Dec 8 as COLLECTOR -> valid!
    const tueRes = await app.inject({
      method: 'PUT',
      url: '/api/v1/participation/2026-12-08/role',
      headers: { authorization: `Bearer ${u8901.token}` },
      payload: { role: 'COLLECTOR' },
    });
    expect(tueRes.statusCode).toBe(200);
  });

  it('supports lender calendar date-range schedule across weekdays only and cancels future unfrozen days', async () => {
    // Thursday Dec 3, 2026 10:00 IST
    const { app, dbCtx, clock, setTime, u8901 } = await setupUsers(
      '2026-12-03T04:30:00.000Z',
    );

    // Schedule from Fri Dec 4 to Wed Dec 9 (skips Sat Dec 5 & Sun Dec 6)
    const schedRes = await app.inject({
      method: 'POST',
      url: '/api/v1/lenders/schedules',
      headers: { authorization: `Bearer ${u8901.token}` },
      payload: {
        startDate: '2026-12-04',
        endDate: '2026-12-09',
        amountPaise: 20000,
      },
    });
    expect(schedRes.statusCode).toBe(201);
    const schedData = schedRes.json().data;
    expect(schedData.reservedDates).toEqual([
      '2026-12-04',
      '2026-12-07',
      '2026-12-08',
      '2026-12-09',
    ]);

    // Freeze Friday Dec 4 at Thu 17:00 IST
    setTime('2026-12-03T11:30:00.000Z');
    const availSvc = createAvailabilityService(dbCtx, clock);
    await availSvc.freezeForDate('2026-12-04');

    // Cancel schedule -> Dec 4 stays FROZEN, Dec 7/8/9 get WITHDRAWN
    const cancelRes = await app.inject({
      method: 'DELETE',
      url: `/api/v1/lenders/schedules/${schedData.scheduleId}`,
      headers: { authorization: `Bearer ${u8901.token}` },
    });
    expect(cancelRes.statusCode).toBe(200);
    expect(cancelRes.json().data.withdrawnDates).toEqual([
      '2026-12-07',
      '2026-12-08',
      '2026-12-09',
    ]);

    const friAvail = await app.inject({
      method: 'GET',
      url: '/api/v1/availability/2026-12-04',
      headers: { authorization: `Bearer ${u8901.token}` },
    });
    expect(friAvail.json().data.availability.status).toBe('FROZEN');
  });

  it('locks edits after 17:00 IST, preserves historical priority snapshots, and lets collectors withdraw requests', async () => {
    // Thu Dec 3, 2026 16:00 IST (10:30 UTC)
    const { app, dbCtx, clock, setTime, u8901, u8902 } = await setupUsers(
      '2026-12-03T10:30:00.000Z',
    );

    // 8901 sets priority list [8902]
    const prioRes = await app.inject({
      method: 'PUT',
      url: '/api/v1/lenders/priorities',
      headers: { authorization: `Bearer ${u8901.token}` },
      payload: {
        priorities: [{ targetCollectorUserId: u8902.userId, rankOrder: 1 }],
      },
    });
    expect(prioRes.statusCode).toBe(200);

    // 8901 declares ₹200 for Fri Dec 4
    const availRes = await app.inject({
      method: 'PUT',
      url: '/api/v1/availability/2026-12-04',
      headers: { authorization: `Bearer ${u8901.token}` },
      payload: { amountPaise: 20000 },
    });
    expect(availRes.statusCode).toBe(200);

    // 8902 submits collector request ₹130 for Afternoon, then withdraws/rejects it
    const reqRes = await app.inject({
      method: 'PUT',
      url: '/api/v1/collectors/requests/2026-12-04',
      headers: { authorization: `Bearer ${u8902.token}` },
      payload: {
        requestedAmountPaise: 13000,
        preferredTime: 'AFTERNOON',
        notes: 'Need lunch allowance',
      },
    });
    expect(reqRes.statusCode).toBe(200);

    const withdrawReq = await app.inject({
      method: 'DELETE',
      url: '/api/v1/collectors/requests/2026-12-04',
      headers: { authorization: `Bearer ${u8902.token}` },
    });
    expect(withdrawReq.statusCode).toBe(200);
    expect(withdrawReq.json().data.withdrawn).toBe(true);

    // Advance clock to Thu 17:00 IST (11:30 UTC) -> Freeze & Cutoff!
    setTime('2026-12-03T11:30:00.000Z');
    const availSvc = createAvailabilityService(dbCtx, clock);
    const freezeResult = await availSvc.freezeForDate('2026-12-04');
    expect(freezeResult.frozenCount).toBe(1);

    // Post-17:00 edit blocked
    const lateEdit = await app.inject({
      method: 'PUT',
      url: '/api/v1/availability/2026-12-04',
      headers: { authorization: `Bearer ${u8901.token}` },
      payload: { amountPaise: 15000 },
    });
    expect(lateEdit.statusCode).toBe(409);
    expect(lateEdit.json().error.code).toBe('PAST_DEADLINE');

    // Lender clears priorities for future draws -> Fri Dec 4 snapshot remains intact!
    await app.inject({
      method: 'PUT',
      url: '/api/v1/lenders/priorities',
      headers: { authorization: `Bearer ${u8901.token}` },
      payload: { priorities: [] },
    });
    const frozenAvail = await app.inject({
      method: 'GET',
      url: '/api/v1/availability/2026-12-04',
      headers: { authorization: `Bearer ${u8901.token}` },
    });
    const snapshot = JSON.parse(
      frozenAvail.json().data.availability.prioritySnapshotJson,
    );
    expect(snapshot).toHaveLength(1);
    expect(snapshot[0].employeeId).toBe('8902');
  });
});
