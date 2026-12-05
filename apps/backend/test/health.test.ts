import { afterEach, describe, expect, it } from 'vitest';
import { loadEnv } from '../src/config/env.js';
import { buildApp, type BuiltApp } from '../src/server.js';

describe('Health & Public Settings API', () => {
  let built: BuiltApp | undefined;

  afterEach(async () => {
    if (built) {
      await built.app.close();
      built = undefined;
    }
  });

  it('serves /api/v1/health/live and /api/v1/health/ready with IST clock', async () => {
    const env = loadEnv({
      NODE_ENV: 'test',
      TURSO_DATABASE_URL: ':memory:',
      SCHEDULER_ENABLED: 'false',
    });
    built = await buildApp({ env, autoMigrate: true, autoSeed: true });

    const liveRes = await built.app.inject({
      method: 'GET',
      url: '/api/v1/health/live',
    });
    expect(liveRes.statusCode).toBe(200);
    const liveBody = liveRes.json();
    expect(liveBody.success).toBe(true);
    expect(liveBody.data.status).toBe('ok');
    expect(liveBody.requestId).toBeTruthy();

    const readyRes = await built.app.inject({
      method: 'GET',
      url: '/api/v1/health/ready',
    });
    expect(readyRes.statusCode).toBe(200);
    const readyBody = readyRes.json();
    expect(readyBody.data.status).toBe('ready');
    expect(readyBody.data.database).toBe('connected');
    expect(readyBody.data.timezone).toBe('Asia/Kolkata');
    expect(readyBody.data.istDate).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });

  it('serves seeded /api/v1/settings/public with weekday & paise defaults', async () => {
    const env = loadEnv({
      NODE_ENV: 'test',
      TURSO_DATABASE_URL: ':memory:',
      SCHEDULER_ENABLED: 'false',
    });
    built = await buildApp({ env, autoMigrate: true, autoSeed: true });

    const res = await built.app.inject({
      method: 'GET',
      url: '/api/v1/settings/public',
    });
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.data.maxDailyAllowancePaise).toBe(20000);
    expect(body.data.currency).toBe('INR');
    expect(body.data.operatingWeekdays).toEqual([1, 2, 3, 4, 5]);
    expect(body.data.availabilityFreezeTimeIst).toBe('17:00');
    expect(body.data.dailyDrawTimeIst).toBe('20:00');
    expect(body.data.invitationExpiryTimeIst).toBe('08:00');
  });
});
