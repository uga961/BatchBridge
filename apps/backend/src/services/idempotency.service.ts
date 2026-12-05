import crypto from 'node:crypto';
import { and, eq } from 'drizzle-orm';
import { ERROR_CODES } from '@batchbridge/shared';
import type { Database } from '../database/client.js';
import { idempotencyRecords } from '../database/schema.js';
import { AppError } from '../middleware/error-handler.js';

export function hashRequestPayload(payload: unknown): string {
  return crypto
    .createHash('sha256')
    .update(JSON.stringify(payload ?? null))
    .digest('hex');
}

export async function checkIdempotency(
  tx: Database,
  params: {
    key: string;
    operation: string;
    userId: string;
    requestPayload: unknown;
  },
): Promise<{ hit: true; statusCode: number; body: unknown } | { hit: false; requestHash: string }> {
  const requestHash = hashRequestPayload(params.requestPayload);
  const existing = await tx
    .select()
    .from(idempotencyRecords)
    .where(
      and(
        eq(idempotencyRecords.idempotencyKey, params.key),
        eq(idempotencyRecords.operation, params.operation),
        eq(idempotencyRecords.userId, params.userId),
      ),
    )
    .limit(1);

  const row = existing[0];
  if (!row) {
    return { hit: false, requestHash };
  }

  if (row.requestHash !== requestHash) {
    throw new AppError(
      409,
      ERROR_CODES.IDEMPOTENCY_CONFLICT,
      'Idempotency-Key reused with a different request payload',
    );
  }

  return {
    hit: true,
    statusCode: row.responseStatus,
    body: JSON.parse(row.responseBodyJson),
  };
}

export async function saveIdempotencyResult(
  tx: Database,
  params: {
    key: string;
    operation: string;
    userId: string;
    requestHash: string;
    statusCode: number;
    body: unknown;
    ttlHours?: number;
  },
): Promise<void> {
  const now = new Date();
  const expiresAt = new Date(
    now.getTime() + (params.ttlHours ?? 24) * 60 * 60 * 1000,
  ).toISOString();

  await tx
    .insert(idempotencyRecords)
    .values({
      id: crypto.randomUUID(),
      idempotencyKey: params.key,
      operation: params.operation,
      userId: params.userId,
      requestHash: params.requestHash,
      responseStatus: params.statusCode,
      responseBodyJson: JSON.stringify(params.body),
      expiresAt,
      createdAt: now.toISOString(),
    })
    .onConflictDoNothing();
}
