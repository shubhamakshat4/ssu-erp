import type { Prisma } from '@prisma/client';

import { handle, type Tx } from '@/lib/unit-of-work';

export async function findProfileByAffiliation(affiliationId: string, tx?: Tx) {
  return handle(tx).employeeProfile.findFirst({ where: { affiliationId, deletedAt: null } });
}

export async function findProfilesByAffiliations(affiliationIds: readonly string[], tx?: Tx) {
  if (affiliationIds.length === 0) return [];
  return handle(tx).employeeProfile.findMany({
    where: { affiliationId: { in: [...affiliationIds] }, deletedAt: null },
  });
}

export async function insertProfile(data: Prisma.EmployeeProfileUncheckedCreateInput, tx?: Tx) {
  return handle(tx).employeeProfile.create({ data });
}

export async function updateProfile(id: string, data: Prisma.EmployeeProfileUncheckedUpdateInput, tx?: Tx) {
  return handle(tx).employeeProfile.update({ where: { id }, data });
}

/** Existing employee numbers and official emails, for import validation. One query each. */
export async function loadImportUniqueness(tx?: Tx) {
  const db = handle(tx);
  const [affiliations, profiles] = await Promise.all([
    db.affiliation.findMany({
      where: { employeeNumber: { not: null }, deletedAt: null },
      select: { employeeNumber: true },
    }),
    db.employeeProfile.findMany({
      where: { officialEmail: { not: null }, deletedAt: null },
      select: { officialEmail: true },
    }),
  ]);

  return {
    employeeNumbers: new Set(
      affiliations.map((row) => row.employeeNumber).filter((value): value is string => value !== null),
    ),
    officialEmails: new Set(
      profiles
        .map((row) => row.officialEmail?.toLowerCase())
        .filter((value): value is string => value !== undefined),
    ),
  };
}

/** Profiles whose probation review falls due in a window. Drives `affiliation.probationCheck`. */
export async function findProbationsDue(from: Date, to: Date, tx?: Tx) {
  return handle(tx).employeeProfile.findMany({
    where: { deletedAt: null, confirmationDate: null, probationEndDate: { gte: from, lte: to } },
    orderBy: { probationEndDate: 'asc' },
  });
}

// ---------------------------------------------------------------------------
// Correction requests
// ---------------------------------------------------------------------------

export async function insertCorrectionRequest(
  data: Prisma.ProfileCorrectionRequestUncheckedCreateInput,
  tx?: Tx,
) {
  return handle(tx).profileCorrectionRequest.create({ data });
}

export async function listCorrectionRequests(
  filters: { personId?: string; pendingOnly?: boolean } = {},
  tx?: Tx,
) {
  const where: Prisma.ProfileCorrectionRequestWhereInput = { deletedAt: null };
  if (filters.personId !== undefined) where.personId = filters.personId;
  if (filters.pendingOnly === true) where.status = 'PENDING';

  return handle(tx).profileCorrectionRequest.findMany({ where, orderBy: { createdAt: 'desc' } });
}

export async function resolveCorrectionRequest(
  id: string,
  status: 'ACCEPTED' | 'REJECTED',
  note: string | null,
  resolvedBy: string | null,
  tx?: Tx,
) {
  return handle(tx).profileCorrectionRequest.update({
    where: { id },
    data: { status, resolutionNote: note, resolvedAt: new Date(), resolvedBy },
  });
}
