import crypto from 'node:crypto';
import type { Database } from '../database/client.js';
import { notifications } from '../database/schema.js';

export interface CreateNotificationInput {
  userId: string;
  eventType: string;
  title: string;
  body: string;
  deepLink: string;
  dedupeKey: string;
  payload?: Record<string, unknown>;
  expiresAt?: string | null;
}

/**
 * Persists an in-app notification idempotently via `dedupeKey`.
 * FCM push payloads stay non-sensitive (event type + deep link + notificationId).
 */
export async function createNotification(
  db: Database,
  input: CreateNotificationInput,
): Promise<void> {
  const now = new Date().toISOString();
  await db
    .insert(notifications)
    .values({
      id: crypto.randomUUID(),
      userId: input.userId,
      eventType: input.eventType,
      title: input.title,
      body: input.body,
      deepLink: input.deepLink,
      dedupeKey: input.dedupeKey,
      payloadJson: JSON.stringify(input.payload ?? {}),
      isRead: false,
      fcmStatus: 'PENDING',
      expiresAt: input.expiresAt ?? null,
      createdAt: now,
    })
    .onConflictDoNothing({ target: notifications.dedupeKey });
}
