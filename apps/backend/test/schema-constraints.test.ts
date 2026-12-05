import crypto from 'node:crypto';
import { afterEach, describe, expect, it } from 'vitest';
import { createDatabase, withImmediateTransaction, type DbContext } from '../src/database/client.js';
import { runMigrations } from '../src/database/migrate.js';
import {
  allocations,
  dailyCollectorLenderLocks,
  dailyParticipation,
  lenderAvailability,
  transferConfirmations,
  users,
} from '../src/database/schema.js';

async function insertUser(ctx: DbContext, empId: string) {
  const id = crypto.randomUUID();
  const now = new Date().toISOString();
  await ctx.db.insert(users).values({
    id,
    employeeId: empId,
    email: `${empId.toLowerCase()}@example.com`,
    fullName: `User ${empId}`,
    passwordHash: 'argon2id-placeholder',
    status: 'APPROVED',
    emailVerifiedAt: now,
    createdAt: now,
    updatedAt: now,
  });
  return id;
}

describe('Database Constraints & Concurrency Primitives', () => {
  let ctx: DbContext | undefined;

  afterEach(() => {
    ctx?.client.close();
    ctx = undefined;
  });

  it('enforces one role per user per day via UNIQUE(user_id, participation_date)', async () => {
    ctx = await createDatabase(':memory:');
    await runMigrations(ctx);
    const u1 = await insertUser(ctx, '8901');
    const now = new Date().toISOString();

    await ctx.db.insert(dailyParticipation).values({
      id: crypto.randomUUID(),
      userId: u1,
      participationDate: '2026-12-07',
      role: 'LENDER',
      status: 'ACTIVE',
      createdAt: now,
      updatedAt: now,
    });

    await expect(
      ctx.db.insert(dailyParticipation).values({
        id: crypto.randomUUID(),
        userId: u1,
        participationDate: '2026-12-07',
        role: 'COLLECTOR',
        status: 'ACTIVE',
        createdAt: now,
        updatedAt: now,
      }),
    ).rejects.toThrow();
  });

  it('enforces one lender per collector per day while allowing same-lender partial allocations', async () => {
    ctx = await createDatabase(':memory:');
    await runMigrations(ctx);
    const lenderA = await insertUser(ctx, '8901');
    const lenderB = await insertUser(ctx, '8902');
    const collectorX = await insertUser(ctx, '8903');
    const now = new Date().toISOString();

    // Lock collectorX to lenderA on 2026-12-07
    await ctx.db.insert(dailyCollectorLenderLocks).values({
      collectorUserId: collectorX,
      allocationDate: '2026-12-07',
      lenderUserId: lenderA,
      activeAllocationCount: 1,
      createdAt: now,
      updatedAt: now,
    });

    // Lender B attempting to lock collectorX on the same day must fail
    await expect(
      ctx.db.insert(dailyCollectorLenderLocks).values({
        collectorUserId: collectorX,
        allocationDate: '2026-12-07',
        lenderUserId: lenderB,
        activeAllocationCount: 1,
        createdAt: now,
        updatedAt: now,
      }),
    ).rejects.toThrow();

    // Multiple partial allocations from lenderA to collectorX are allowed
    const alloc1 = crypto.randomUUID();
    const alloc2 = crypto.randomUUID();
    await ctx.db.insert(allocations).values([
      {
        id: alloc1,
        allocationDate: '2026-12-07',
        sourceType: 'REGULAR',
        lenderUserId: lenderA,
        collectorUserId: collectorX,
        offeredAmountPaise: 10000,
        acceptedAmountPaise: 10000,
        status: 'COMPLETED',
        preferredTime: 'MORNING',
        createdAt: now,
        updatedAt: now,
      },
      {
        id: alloc2,
        allocationDate: '2026-12-07',
        sourceType: 'PARTIAL_RELEASE',
        lenderUserId: lenderA,
        collectorUserId: collectorX,
        offeredAmountPaise: 5000,
        acceptedAmountPaise: 5000,
        status: 'ACCEPTED',
        preferredTime: 'AFTERNOON',
        createdAt: now,
        updatedAt: now,
      },
    ]);
    expect(alloc1).not.toBe(alloc2);
  });

  it('prevents negative lender balance via CHECK constraint and BEGIN IMMEDIATE', async () => {
    ctx = await createDatabase(':memory:');
    await runMigrations(ctx);
    const lender = await insertUser(ctx, '8901');
    const now = new Date().toISOString();
    const partId = crypto.randomUUID();
    const availId = crypto.randomUUID();

    await ctx.db.insert(dailyParticipation).values({
      id: partId,
      userId: lender,
      participationDate: '2026-12-07',
      role: 'LENDER',
      status: 'LOCKED',
      createdAt: now,
      updatedAt: now,
    });

    await ctx.db.insert(lenderAvailability).values({
      id: availId,
      userId: lender,
      participationDate: '2026-12-07',
      participationId: partId,
      declaredAmountPaise: 20000,
      remainingAmountPaise: 7000,
      status: 'PARTIALLY_ALLOCATED',
      createdAt: now,
      updatedAt: now,
    });

    await expect(
      withImmediateTransaction(ctx, async (tx) => {
        await tx
          .update(lenderAvailability)
          .set({ remainingAmountPaise: -100 })
          .where(undefined as never);
      }),
    ).rejects.toThrow();
  });

  it('prevents same user from confirming both lender and collector transfer sides', async () => {
    ctx = await createDatabase(':memory:');
    await runMigrations(ctx);
    const lender = await insertUser(ctx, '8901');
    const collector = await insertUser(ctx, '8902');
    const now = new Date().toISOString();
    const allocId = crypto.randomUUID();

    await ctx.db.insert(allocations).values({
      id: allocId,
      allocationDate: '2026-12-07',
      sourceType: 'REGULAR',
      lenderUserId: lender,
      collectorUserId: collector,
      offeredAmountPaise: 20000,
      acceptedAmountPaise: 20000,
      status: 'TRANSFER_PENDING',
      preferredTime: 'AFTERNOON',
      createdAt: now,
      updatedAt: now,
    });

    await ctx.db.insert(transferConfirmations).values({
      id: crypto.randomUUID(),
      allocationId: allocId,
      confirmingUserId: lender,
      partyRole: 'LENDER',
      confirmedAmountPaise: 20000,
      confirmedAt: now,
      createdAt: now,
    });

    // Same user trying to confirm COLLECTOR side fails UNIQUE(allocation_id, confirming_user_id)
    await expect(
      ctx.db.insert(transferConfirmations).values({
        id: crypto.randomUUID(),
        allocationId: allocId,
        confirmingUserId: lender,
        partyRole: 'COLLECTOR',
        confirmedAmountPaise: 20000,
        confirmedAt: now,
        createdAt: now,
      }),
    ).rejects.toThrow();
  });
});
