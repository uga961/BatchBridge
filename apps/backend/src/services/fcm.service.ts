import { and, eq, gt, isNull, or } from 'drizzle-orm';
import { importPKCS8, SignJWT } from 'jose';
import type { AppEnv } from '../config/env.js';
import type { DbContext } from '../database/client.js';
import { notificationDevices, notifications } from '../database/schema.js';

export interface FirebaseServiceAccount {
  project_id: string;
  client_email: string;
  private_key: string;
}

export interface FcmDispatcher {
  flushPending(limit?: number): Promise<{ sent: number; failed: number; skipped: number }>;
}

export function createFcmDispatcher(
  dbCtx: DbContext,
  env: AppEnv,
  fetchImpl: typeof fetch = fetch,
): FcmDispatcher {
  let serviceAccount: FirebaseServiceAccount | null = null;
  if (env.FIREBASE_SERVICE_ACCOUNT_JSON && env.FIREBASE_SERVICE_ACCOUNT_JSON.trim().length > 0) {
    try {
      serviceAccount = JSON.parse(
        env.FIREBASE_SERVICE_ACCOUNT_JSON,
      ) as FirebaseServiceAccount;
    } catch {
      serviceAccount = null;
    }
  }

  let cachedAccessToken: { token: string; expiresAtMs: number } | null = null;

  async function getOAuthAccessToken(): Promise<string> {
    if (!serviceAccount) {
      throw new Error('Firebase service account is not configured');
    }
    const nowMs = Date.now();
    if (cachedAccessToken && cachedAccessToken.expiresAtMs - 60_000 > nowMs) {
      return cachedAccessToken.token;
    }

    const key = await importPKCS8(serviceAccount.private_key, 'RS256');
    const assertion = await new SignJWT({
      scope: 'https://www.googleapis.com/auth/firebase.messaging',
    })
      .setProtectedHeader({ alg: 'RS256', typ: 'JWT' })
      .setIssuer(serviceAccount.client_email)
      .setSubject(serviceAccount.client_email)
      .setAudience('https://oauth2.googleapis.com/token')
      .setIssuedAt()
      .setExpirationTime('1h')
      .sign(key);

    const tokenRes = await fetchImpl('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
        assertion,
      }),
    });

    if (!tokenRes.ok) {
      throw new Error(`FCM OAuth token exchange failed (${tokenRes.status})`);
    }
    const tokenJson = (await tokenRes.json()) as {
      access_token: string;
      expires_in?: number;
    };
    cachedAccessToken = {
      token: tokenJson.access_token,
      expiresAtMs: nowMs + (tokenJson.expires_in ?? 3600) * 1000,
    };
    return cachedAccessToken.token;
  }

  async function flushPending(limit = 50) {
    const nowIso = new Date().toISOString();
    const pending = await dbCtx.db
      .select()
      .from(notifications)
      .where(
        and(
          eq(notifications.fcmStatus, 'PENDING'),
          or(isNull(notifications.expiresAt), gt(notifications.expiresAt, nowIso)),
        ),
      )
      .limit(limit);

    let sent = 0;
    let failed = 0;
    let skipped = 0;

    if (!serviceAccount) {
      for (const n of pending) {
        await dbCtx.db
          .update(notifications)
          .set({ fcmStatus: 'SKIPPED' })
          .where(eq(notifications.id, n.id));
        skipped += 1;
      }
      return { sent, failed, skipped };
    }

    const projectId = env.FIREBASE_PROJECT_ID || serviceAccount.project_id;
    const accessToken = await getOAuthAccessToken();

    for (const n of pending) {
      const devices = await dbCtx.db
        .select()
        .from(notificationDevices)
        .where(
          and(
            eq(notificationDevices.userId, n.userId),
            eq(notificationDevices.isActive, true),
          ),
        );

      if (devices.length === 0) {
        await dbCtx.db
          .update(notifications)
          .set({ fcmStatus: 'SKIPPED' })
          .where(eq(notifications.id, n.id));
        skipped += 1;
        continue;
      }

      let deliveredAny = false;
      for (const dev of devices) {
        // Non-sensitive public push payload: no PII, no amounts, only generic title + deep link
        const fcmRes = await fetchImpl(
          `https://fcm.googleapis.com/v1/projects/${projectId}/messages:send`,
          {
            method: 'POST',
            headers: {
              authorization: `Bearer ${accessToken}`,
              'content-type': 'application/json',
            },
            body: JSON.stringify({
              message: {
                token: dev.fcmToken,
                notification: {
                  title: n.title,
                  body: n.body,
                },
                data: {
                  notificationId: n.id,
                  eventType: n.eventType,
                  deepLink: n.deepLink,
                },
                android: {
                  priority: 'high',
                },
              },
            }),
          },
        );

        if (fcmRes.ok) {
          deliveredAny = true;
        } else {
          const errText = await fcmRes.text().catch(() => '');
          if (errText.includes('UNREGISTERED') || fcmRes.status === 404) {
            await dbCtx.db
              .update(notificationDevices)
              .set({ isActive: false, updatedAt: nowIso })
              .where(eq(notificationDevices.id, dev.id));
          }
        }
      }

      if (deliveredAny) {
        await dbCtx.db
          .update(notifications)
          .set({ fcmStatus: 'SENT', fcmSentAt: nowIso })
          .where(eq(notifications.id, n.id));
        sent += 1;
      } else {
        await dbCtx.db
          .update(notifications)
          .set({ fcmStatus: 'FAILED' })
          .where(eq(notifications.id, n.id));
        failed += 1;
      }
    }

    return { sent, failed, skipped };
  }

  return { flushPending };
}
