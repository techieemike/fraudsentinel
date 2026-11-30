import { ForbiddenException, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';

// Review updates and escalation writes must acquire this lock before changing state.
export async function lockTransactionReview(
  tx: Prisma.TransactionClient,
  id: string,
  orgId: string,
): Promise<void> {
  const rows = await tx.$queryRaw<{ id: string }[]>`
    SELECT "id" FROM "Transaction"
    WHERE "id" = ${id} AND "orgId" = ${orgId}
    FOR UPDATE
  `;

  if (rows.length === 0) {
    throw new NotFoundException('Transaction not found.');
  }
}


/**
 * Must be called inside the same database transaction,
 * after acquiring lockTransactionReview().
 */
export function assertTransactionOwnership(
  acquiredById: string | null,
  actorId: string,
): void {
  if (acquiredById && acquiredById !== actorId) {
    throw new ForbiddenException(
      'This transaction is acquired by another administrator.',
    );
  }
}