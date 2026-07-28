import type { Prisma } from '@prisma/client';

import { handle, type Tx } from '@/lib/unit-of-work';

export async function insertJobRun(data: Prisma.JobRunUncheckedCreateInput, tx?: Tx) {
  return handle(tx).jobRun.create({ data });
}

export async function updateJobRun(id: string, data: Prisma.JobRunUncheckedUpdateInput, tx?: Tx) {
  return handle(tx).jobRun.update({ where: { id }, data });
}

export async function findJobRun(id: string, tx?: Tx) {
  return handle(tx).jobRun.findUnique({ where: { id } });
}

export async function listJobRuns(jobCode: string | undefined, limit: number, tx?: Tx) {
  return handle(tx).jobRun.findMany({
    where: jobCode === undefined ? {} : { jobCode },
    orderBy: { startedAt: 'desc' },
    take: limit,
  });
}
