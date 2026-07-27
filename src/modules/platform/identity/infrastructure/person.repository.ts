import type { Prisma } from '@prisma/client';

import { DEFAULT_PAGE_SIZE } from '@/lib/result';
import { handle, type Tx } from '@/lib/unit-of-work';

export interface PersonSearchFilters {
  /** Matches name or university id, case-insensitively. */
  readonly query?: string;
  readonly status?: 'ACTIVE' | 'INACTIVE' | 'DECEASED';
  readonly page?: number;
  readonly pageSize?: number;
  /**
   * Org scoping, resolved by the affiliation module. Absent means unrestricted;
   * an empty array means nothing, and the two must not be confused.
   */
  readonly restrictToIds?: readonly string[];
}

function whereFrom(filters: PersonSearchFilters): Prisma.PersonWhereInput {
  const where: Prisma.PersonWhereInput = { deletedAt: null };

  if (filters.status !== undefined) where.status = filters.status;
  if (filters.restrictToIds !== undefined) where.id = { in: [...filters.restrictToIds] };

  const query = filters.query?.trim();
  if (query !== undefined && query.length > 0) {
    where.OR = [
      { firstName: { contains: query, mode: 'insensitive' } },
      { middleName: { contains: query, mode: 'insensitive' } },
      { lastName: { contains: query, mode: 'insensitive' } },
      { preferredName: { contains: query, mode: 'insensitive' } },
      { universityId: { contains: query, mode: 'insensitive' } },
    ];
  }

  return where;
}

export async function findPersonById(id: string, tx?: Tx) {
  return handle(tx).person.findFirst({ where: { id, deletedAt: null } });
}

export async function findPersonByUniversityId(universityId: string, tx?: Tx) {
  return handle(tx).person.findFirst({ where: { universityId, deletedAt: null } });
}

export async function searchPeople(filters: PersonSearchFilters, tx?: Tx) {
  const db = handle(tx);
  const page = Math.max(filters.page ?? 1, 1);
  const pageSize = filters.pageSize ?? DEFAULT_PAGE_SIZE;
  const where = whereFrom(filters);

  const [rows, total] = await Promise.all([
    db.person.findMany({
      where,
      orderBy: [{ lastName: 'asc' }, { firstName: 'asc' }],
      skip: (page - 1) * pageSize,
      take: pageSize,
    }),
    db.person.count({ where }),
  ]);

  return { rows, total, page, pageSize };
}

/** Resolves a set of person ids in one query, for list screens that join by id in memory. */
export async function findPeopleByIds(ids: readonly string[], tx?: Tx) {
  if (ids.length === 0) return [];
  return handle(tx).person.findMany({ where: { id: { in: [...ids] }, deletedAt: null } });
}

export async function insertPerson(data: Prisma.PersonUncheckedCreateInput, tx?: Tx) {
  return handle(tx).person.create({ data });
}

export async function updatePerson(id: string, data: Prisma.PersonUncheckedUpdateInput, tx?: Tx) {
  return handle(tx).person.update({ where: { id }, data });
}

export async function insertIdentifier(data: Prisma.PersonIdentifierUncheckedCreateInput, tx?: Tx) {
  return handle(tx).personIdentifier.create({ data });
}

export async function listIdentifiers(personId: string, tx?: Tx) {
  return handle(tx).personIdentifier.findMany({
    where: { personId, deletedAt: null },
    orderBy: { type: 'asc' },
  });
}

export async function insertAddress(data: Prisma.PersonAddressUncheckedCreateInput, tx?: Tx) {
  return handle(tx).personAddress.create({ data });
}

export async function listAddresses(personId: string, tx?: Tx) {
  return handle(tx).personAddress.findMany({
    where: { personId, deletedAt: null },
    orderBy: [{ type: 'asc' }, { effectiveFrom: 'desc' }],
  });
}

export async function closeAddressPeriod(id: string, effectiveTo: Date, tx?: Tx) {
  return handle(tx).personAddress.update({ where: { id }, data: { effectiveTo } });
}
