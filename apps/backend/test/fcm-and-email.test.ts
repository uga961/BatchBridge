import crypto from 'node:crypto';
import { eq } from 'drizzle-orm';
import { afterEach, describe, expect, it } from 'vitest';
import { loadEnv } from '../src/config/env.js';
import { createDatabase, type DbContext } from '../src/database/client.js';
import { runMigrations } from '../src/database/migrate.js';
import { notificationDevices, notifications, users } from '../src/database/schema.js';
import { ResendEmailProvider } from '../src/services/email.service.js';
import { createFcmDispatcher } from '../src/services/fcm.service.js';
import { createNotification } from '../src/services/notification.service.js';
import { createTempDb, type TempDbHandle } from './helpers/test-db.js';

describe('Phase 8 — Production Email & FCM HTTP v1 Push Dispatcher', () => {
  let ctx: DbContext | undefined;
  let tempDb: TempDbHandle | undefined;

  afterEach(() => {
    ctx?.client.close();
    ctx = undefined;
    tempDb?.cleanup();
    tempDb = undefined;
  });

  it('sends transactional email via ResendEmailProvider', async () => {
    const calls: Array<{ url: string; init: RequestInit }> = [];
    const mockFetch = (async (url: string | URL | Request, init?: RequestInit) => {
      calls.push({ url: String(url), init: init ?? {} });
      return new Response(JSON.stringify({ id: 'email_123' }), { status: 200 });
    }) as typeof fetch;

    const provider = new ResendEmailProvider(
      're_test_key',
      'noreply@batchbridge.app',
      mockFetch,
    );
    await provider.send({
      to: '8901@company.com',
      subject: 'Verify email',
      text: 'Token: abc',
    });

    expect(calls).toHaveLength(1);
    expect(calls[0]!.url).toBe('https://api.resend.com/emails');
    expect(String(calls[0]!.init.body)).toContain('noreply@batchbridge.app');
  });

  it('flushes FCM push notifications with non-sensitive payload and deactivates unregistered tokens', async () => {
    tempDb = createTempDb();
    ctx = await createDatabase(tempDb.url);
    await runMigrations(ctx);

    const userId = crypto.randomUUID();
    const now = new Date().toISOString();
    await ctx.db.insert(users).values({
      id: userId,
      employeeId: '8901',
      email: '8901@company.com',
      fullName: 'Aarav',
      passwordHash: 'hash',
      status: 'APPROVED',
      emailVerifiedAt: now,
      createdAt: now,
      updatedAt: now,
    });

    await ctx.db.insert(notificationDevices).values([
      {
        id: crypto.randomUUID(),
        userId,
        fcmToken: 'valid-device-token-123456',
        platform: 'ANDROID',
        isActive: true,
        lastSeenAt: now,
        createdAt: now,
        updatedAt: now,
      },
      {
        id: crypto.randomUUID(),
        userId,
        fcmToken: 'stale-device-token-123456',
        platform: 'ANDROID',
        isActive: true,
        lastSeenAt: now,
        createdAt: now,
        updatedAt: now,
      },
    ]);

    await createNotification(ctx.db, {
      userId,
      eventType: 'INVITATION_RECEIVED',
      title: 'New invitation',
      body: 'Open BatchBridge to review your weekday invitation.',
      deepLink: '/invitations/123',
      dedupeKey: 'fcm-test-1',
    });

    const { privateKey } = crypto.generateKeyPairSync('rsa', {
      modulusLength: 2048,
      privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
      publicKeyEncoding: { type: 'spki', format: 'pem' },
    });

    const fcmPayloads: Array<Record<string, unknown>> = [];
    const mockFetch = (async (url: string | URL | Request, init?: RequestInit) => {
      const urlStr = String(url);
      if (urlStr.includes('oauth2.googleapis.com')) {
        return new Response(
          JSON.stringify({ access_token: 'mock-oauth-token', expires_in: 3600 }),
          { status: 200 },
        );
      }
      const parsed = JSON.parse(String(init?.body)) as {
        message: { token: string; data: Record<string, unknown> };
      };
      fcmPayloads.push(parsed);
      if (parsed.message.token.startsWith('stale-')) {
        return new Response(
          JSON.stringify({ error: { status: 'UNREGISTERED' } }),
          { status: 404 },
        );
      }
      return new Response(JSON.stringify({ name: 'projects/bb/messages/1' }), {
        status: 200,
      });
    }) as typeof fetch;

    const env = loadEnv({
      NODE_ENV: 'test',
      FIREBASE_PROJECT_ID: 'batchbridge-prod',
      FIREBASE_SERVICE_ACCOUNT_JSON: JSON.stringify({
        project_id: 'batchbridge-prod',
        client_email: 'fcm@batchbridge-prod.iam.gserviceaccount.com',
        private_key: privateKey,
      }),
    });

    const dispatcher = createFcmDispatcher(ctx, env, mockFetch);
    const res = await dispatcher.flushPending(10);
    expect(res.sent).toBe(1);
    expect(res.failed).toBe(0);

    // Notification marked SENT and stale device deactivated
    const notif = (await ctx.db.select().from(notifications))[0]!;
    expect(notif.fcmStatus).toBe('SENT');

    const staleDev = (
      await ctx.db
        .select()
        .from(notificationDevices)
        .where(eq(notificationDevices.fcmToken, 'stale-device-token-123456'))
    )[0]!;
    expect(staleDev.isActive).toBe(false);
    expect(fcmPayloads).toHaveLength(2);
  });
});
