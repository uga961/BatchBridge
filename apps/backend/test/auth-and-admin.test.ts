import { afterEach, describe, expect, it } from 'vitest';
import { loadEnv } from '../src/config/env.js';
import { buildApp, type BuiltApp } from '../src/server.js';
import { ConsoleEmailProvider } from '../src/services/email.service.js';
import { createTempDb, type TempDbHandle } from './helpers/test-db.js';

function extractLastToken(emailProvider: ConsoleEmailProvider): string {
  const last = emailProvider.sentEmails[emailProvider.sentEmails.length - 1];
  if (!last) throw new Error('No email sent');
  const parts = last.text.split(': ');
  return parts[parts.length - 1]!.trim();
}

describe('Phase 2 — Auth, Refresh Rotation, RBAC & Admin Approval', () => {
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

  async function setupApp() {
    tempDb = createTempDb();
    const emailProvider = new ConsoleEmailProvider(true);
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
      autoMigrate: true,
      autoSeed: true,
    });
    return { app: built.app, emailProvider };
  }

  it('registers, verifies email, enforces PENDING guard, prevents self-approval, and completes admin approval', async () => {
    const { app, emailProvider } = await setupApp();

    // 1. Register user 8901
    const regRes = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/register',
      payload: {
        fullName: 'Aarav Sharma',
        email: 'aarav@company.com',
        employeeId: '8901',
        password: 'StrongPassword123!',
        confirmPassword: 'StrongPassword123!',
      },
    });
    expect(regRes.statusCode).toBe(201);
    const regData = regRes.json().data;
    expect(regData.status).toBe('PENDING');
    expect(regData.emailVerified).toBe(false);

    // Duplicate employeeId rejected
    const dupEmp = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/register',
      payload: {
        fullName: 'Clone',
        email: 'clone@company.com',
        employeeId: '8901',
        password: 'StrongPassword123!',
        confirmPassword: 'StrongPassword123!',
      },
    });
    expect(dupEmp.statusCode).toBe(409);
    expect(dupEmp.json().error.code).toBe('DUPLICATE_EMPLOYEE_ID');

    // 2. Verify email using captured token
    const verifyToken = extractLastToken(emailProvider);
    const verifyRes = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/verify-email',
      payload: { token: verifyToken },
    });
    expect(verifyRes.statusCode).toBe(200);
    expect(verifyRes.json().data.emailVerified).toBe(true);

    // 3. Login as 8901 (still PENDING)
    const loginRes = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/login',
      payload: { identifier: '8901', password: 'StrongPassword123!' },
    });
    expect(loginRes.statusCode).toBe(200);
    const userToken = loginRes.json().data.accessToken;

    // Cannot participate or view approved directory while PENDING
    const dirBlocked = await app.inject({
      method: 'GET',
      url: '/api/v1/users/approved',
      headers: { authorization: `Bearer ${userToken}` },
    });
    expect(dirBlocked.statusCode).toBe(403);
    expect(dirBlocked.json().error.code).toBe('ACCOUNT_NOT_APPROVED');

    // Cannot access admin endpoints
    const adminBlocked = await app.inject({
      method: 'GET',
      url: '/api/v1/admin/users',
      headers: { authorization: `Bearer ${userToken}` },
    });
    expect(adminBlocked.statusCode).toBe(403);

    // 4. Login as Super Admin
    const adminLogin = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/login',
      payload: {
        identifier: 'ADMIN001',
        password: 'SuperSecretAdminPassword123!',
      },
    });
    expect(adminLogin.statusCode).toBe(200);
    const adminToken = adminLogin.json().data.accessToken;
    const adminId = adminLogin.json().data.user.id;

    // Self-approval attempt rejected
    const selfApprove = await app.inject({
      method: 'POST',
      url: `/api/v1/admin/users/${adminId}/approve`,
      headers: { authorization: `Bearer ${adminToken}` },
    });
    expect(selfApprove.statusCode).toBe(403);
    expect(selfApprove.json().error.code).toBe('SELF_APPROVAL_FORBIDDEN');

    // Approve user 8901
    const approveRes = await app.inject({
      method: 'POST',
      url: `/api/v1/admin/users/${regData.userId}/approve`,
      headers: { authorization: `Bearer ${adminToken}` },
      payload: { notes: 'Verified batchmate' },
    });
    expect(approveRes.statusCode).toBe(200);
    expect(approveRes.json().data.status).toBe('APPROVED');

    // Now 8901 can access approved participant routes
    const dirAllowed = await app.inject({
      method: 'GET',
      url: '/api/v1/users/approved',
      headers: { authorization: `Bearer ${userToken}` },
    });
    expect(dirAllowed.statusCode).toBe(200);
  });

  it('rotates refresh tokens and revokes entire family on token reuse', async () => {
    const { app } = await setupApp();

    const loginRes = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/login',
      payload: {
        identifier: 'ADMIN001',
        password: 'SuperSecretAdminPassword123!',
      },
    });
    const rt1 = loginRes.json().data.refreshToken;

    // Valid rotation rt1 -> rt2
    const refresh1 = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/refresh',
      payload: { refreshToken: rt1 },
    });
    expect(refresh1.statusCode).toBe(200);
    const rt2 = refresh1.json().data.refreshToken;
    expect(rt2).not.toBe(rt1);

    // Replay old rt1 -> must detect reuse and revoke family
    const replay = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/refresh',
      payload: { refreshToken: rt1 },
    });
    expect(replay.statusCode).toBe(401);
    expect(replay.json().error.code).toBe('TOKEN_REUSE_DETECTED');

    // Now even rt2 must be revoked because family was compromised
    const rt2Attempt = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/refresh',
      payload: { refreshToken: rt2 },
    });
    expect(rt2Attempt.statusCode).toBe(401);
  });

  it('supports password reset and invalidates existing sessions', async () => {
    const { app, emailProvider } = await setupApp();

    const loginBefore = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/login',
      payload: {
        identifier: 'ADMIN001',
        password: 'SuperSecretAdminPassword123!',
      },
    });
    const oldRefresh = loginBefore.json().data.refreshToken;

    const forgotRes = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/forgot-password',
      payload: { email: 'admin@batchbridge.test' },
    });
    expect(forgotRes.statusCode).toBe(200);

    const resetToken = extractLastToken(emailProvider);
    const resetRes = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/reset-password',
      payload: {
        token: resetToken,
        newPassword: 'BrandNewPassword456!',
        confirmPassword: 'BrandNewPassword456!',
      },
    });
    expect(resetRes.statusCode).toBe(200);

    // Old refresh token invalidated
    const staleRefresh = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/refresh',
      payload: { refreshToken: oldRefresh },
    });
    expect(staleRefresh.statusCode).toBe(401);

    // Login with new password succeeds
    const loginAfter = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/login',
      payload: {
        identifier: 'ADMIN001',
        password: 'BrandNewPassword456!',
      },
    });
    expect(loginAfter.statusCode).toBe(200);
  });
});
