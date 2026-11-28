import type { Prisma } from '@prisma/client';

export async function lockEnrollmentProgress(tx: Prisma.TransactionClient, matriculaId: number) {
    // Materiais e avaliações usam a mesma trava antes de alterar o progresso.
    // Uma operação que também trava tentativa deve travá-la antes da matrícula.
    await tx.$queryRaw`SELECT "mac_id" FROM "mac_matricula" WHERE "mac_id" = ${matriculaId} FOR UPDATE`;
}
