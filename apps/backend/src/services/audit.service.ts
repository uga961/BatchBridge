import crypto from 'node:crypto';
import type { Database } from '../database/client.js';
import { auditLogs } from '../database/schema.js';

export interface AuditLogInput {
  actorUserId: string | null;
  actorRole: string;
  action: string;
  entityType: string;
  entityId: string;
  reason?: string | null;
  before?: unknown;
  after?: unknown;
  requestId?: string | null;
  ipAddress?: string | null;
}

export async function recordAuditLog(
  db: Database,
  input: AuditLogInput,
): Promise<void> {
  await db.insert(auditLogs).values({
    id: crypto.randomUUID(),
    actorUserId: input.actorUserId,
    actorRole: input.actorRole,
    action: input.action,
    entityType: input.entityType,
    entityId: input.entityId,
    reason: input.reason ?? null,
    beforeJson: input.before !== undefined ? JSON.stringify(input.before) : null,
    afterJson: input.after !== undefined ? JSON.stringify(input.after) : null,
    requestId: input.requestId ?? null,
    ipAddress: input.ipAddress ?? null,
    createdAt: new Date().toISOString(),
  });
}
