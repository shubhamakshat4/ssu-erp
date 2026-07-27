import { decrypt, encrypt } from '@/lib/crypto';
import { maskValue } from '@/lib/masking';
import { ERROR_CODES, err, isErr, ok, paginated, type Paginated, type Result } from '@/lib/result';
import { withTransaction, type Tx } from '@/lib/unit-of-work';
import { PERMISSIONS, requirePermission, type Actor, type PermissionCode } from '@/modules/platform/access/api';
import { getPersonIdsInScope } from '@/modules/platform/affiliation/api';
import { diffFields, fieldsOnCreate, recordAudit, recordUnmask } from '@/modules/platform/audit/api';
import type {
  AddAddressInput,
  AddIdentifierInput,
  CreatePersonInput,
  PersonAddressView,
  PersonDetail,
  PersonIdentifierView,
  PersonSearchInput,
  PersonSummary,
  UpdatePersonInput,
} from '@/modules/platform/identity/api/identity.types';
import {
  IDENTIFIER_SENSITIVITY,
  displayNameOf,
  hintFor,
  legalNameOf,
  validateIdentifier,
  validatePerson,
} from '@/modules/platform/identity/domain/person';
import {
  closeAddressPeriod,
  findPeopleByIds,
  findPersonById,
  findPersonByUniversityId as findPersonByUniversityIdRow,
  insertAddress,
  insertIdentifier,
  insertPerson,
  listAddresses,
  listIdentifiers,
  searchPeople,
  updatePerson as updatePersonRow,
} from '@/modules/platform/identity/infrastructure/person.repository';
import { NUMBERING_SCHEMES, allocateNumber } from '@/modules/platform/masterdata/api';

const ENTITY_PERSON = 'person';
const ENTITY_IDENTIFIER = 'person_identifier';
const ENTITY_ADDRESS = 'person_address';

/** Fields never written into an audit row in the clear. */
const PERSON_SENSITIVE_AUDIT_FIELDS = ['dateOfBirth'];

type PersonRow = NonNullable<Awaited<ReturnType<typeof findPersonById>>>;

function toSummary(row: PersonRow): PersonSummary {
  return {
    id: row.id,
    universityId: row.universityId,
    displayName: displayNameOf(row),
    status: row.status,
    personalEmail: row.personalEmail,
    personalMobile: row.personalMobile,
  };
}

function toDetail(row: PersonRow, canUnmask: boolean): PersonDetail {
  const dateOfBirth = row.dateOfBirth === null ? null : row.dateOfBirth.toISOString().slice(0, 10);

  return {
    ...toSummary(row),
    title: row.title,
    firstName: row.firstName,
    middleName: row.middleName,
    lastName: row.lastName,
    preferredName: row.preferredName,
    legalName: legalNameOf(row),
    dateOfBirth: canUnmask ? dateOfBirth : maskValue('DATE_OF_BIRTH', dateOfBirth),
    gender: row.gender,
    bloodGroup: row.bloodGroup,
    nationality: row.nationality,
    photoDocumentId: row.photoDocumentId,
  };
}

/**
 * Whether the actor may see this particular person.
 *
 * Reading a record by id is how someone tries another department: pasting a URL
 * bypasses the list query and its scope filter entirely, so every read that
 * takes a person id comes through here.
 *
 * The two refusals are deliberately different codes. PERMISSION_DENIED means
 * "you cannot do this at all"; OUT_OF_SCOPE means "you can, but not to them".
 * Collapsing them would make a misconfigured role indistinguishable from a
 * correctly-refused request.
 */
async function assertPersonVisible(
  actor: Actor,
  personId: string,
  permission: PermissionCode,
): Promise<Result<void>> {
  if (!actor.permissions.has(permission)) {
    return err(ERROR_CODES.PERMISSION_DENIED, 'You do not have permission to do that.', [
      { message: `requires ${permission}` },
    ]);
  }

  // Everyone can always see their own record, whatever their scope.
  if (actor.personId !== null && actor.personId === personId) return ok(undefined);

  const inScope = await getPersonIdsInScope(actor);
  if (inScope === 'all' || inScope.includes(personId)) return ok(undefined);

  return err(ERROR_CODES.OUT_OF_SCOPE, 'That record is outside the part of the university you can see.');
}

// ---------------------------------------------------------------------------
// Reads
// ---------------------------------------------------------------------------

export async function getPerson(actor: Actor, id: string): Promise<Result<PersonDetail>> {
  const row = await findPersonById(id);
  if (row === null) return err(ERROR_CODES.NOT_FOUND, 'No such person.');

  const allowed = await assertPersonVisible(actor, row.id, PERMISSIONS.PERSON_READ);
  if (isErr(allowed)) return allowed;

  const canUnmask = actor.permissions.has(PERMISSIONS.PERSON_UNMASK);
  if (canUnmask && row.dateOfBirth !== null) {
    await recordUnmask(actor, ENTITY_PERSON, row.id, ['dateOfBirth']);
  }

  return ok(toDetail(row, canUnmask));
}

export async function findPersonByUniversityId(
  actor: Actor,
  universityId: string,
): Promise<Result<PersonSummary>> {
  const allowed = requirePermission(actor, PERMISSIONS.PERSON_READ);
  if (isErr(allowed)) return allowed;

  const row = await findPersonByUniversityIdRow(universityId);
  if (row === null) return err(ERROR_CODES.NOT_FOUND, `No person holds university id ${universityId}.`);
  return ok(toSummary(row));
}

export async function searchPersons(
  actor: Actor,
  input: PersonSearchInput,
): Promise<Result<Paginated<PersonSummary>>> {
  const allowed = requirePermission(actor, PERMISSIONS.PERSON_READ);
  if (isErr(allowed)) return allowed;

  // The scope is applied *in the query* (Phase 3 rule). Filtering fetched rows
  // would still leak the total, and one missed filter would leak the rows.
  const inScope = await getPersonIdsInScope(actor);
  const { rows, total, page, pageSize } = await searchPeople({
    ...input,
    ...(inScope === 'all' ? {} : { restrictToIds: inScope }),
  });
  return ok(paginated(rows.map(toSummary), { page, pageSize, total }));
}

/** Batch resolver for screens that hold a list of person ids from another module. */
export async function getPersonSummaries(
  actor: Actor,
  ids: readonly string[],
): Promise<Result<readonly PersonSummary[]>> {
  const allowed = requirePermission(actor, PERMISSIONS.PERSON_READ);
  if (isErr(allowed)) return allowed;

  const rows = await findPeopleByIds(ids);
  return ok(rows.map(toSummary));
}

export async function getIdentifiers(
  actor: Actor,
  personId: string,
): Promise<Result<readonly PersonIdentifierView[]>> {
  const allowed = await assertPersonVisible(actor, personId, PERMISSIONS.PERSON_IDENTIFIER_READ);
  if (isErr(allowed)) return allowed;

  const canUnmask = actor.permissions.has(PERMISSIONS.PERSON_IDENTIFIER_UNMASK);
  const rows = await listIdentifiers(personId);

  const views: PersonIdentifierView[] = [];
  const revealed: string[] = [];

  for (const row of rows) {
    let value: string;

    if (canUnmask) {
      const plain = decrypt(row.valueEncrypted);
      // A row that will not decrypt is a key or integrity problem. Say so
      // rather than silently showing a mask that looks like a permission issue.
      value = plain.ok ? plain.data : 'unreadable — encryption key mismatch';
      if (plain.ok) revealed.push(`${row.type.toLowerCase()}`);
    } else {
      const hint = row.valueHint ?? '';
      value = maskValue(IDENTIFIER_SENSITIVITY[row.type].kind, `••••••${hint}`) ?? '••••••••';
    }

    views.push({
      id: row.id,
      type: row.type,
      value,
      isMasked: !canUnmask,
      isVerified: row.isVerified,
      verifiedAt: row.verifiedAt,
    });
  }

  if (revealed.length > 0) {
    await recordUnmask(actor, ENTITY_IDENTIFIER, personId, revealed);
  }

  return ok(views);
}

export async function getAddresses(
  actor: Actor,
  personId: string,
): Promise<Result<readonly PersonAddressView[]>> {
  const allowed = await assertPersonVisible(actor, personId, PERMISSIONS.PERSON_READ);
  if (isErr(allowed)) return allowed;

  const rows = await listAddresses(personId);
  return ok(
    rows.map((row) => ({
      id: row.id,
      type: row.type,
      line1: row.line1,
      line2: row.line2,
      city: row.city,
      district: row.district,
      state: row.state,
      pincode: row.pincode,
      country: row.country,
      effectiveFrom: row.effectiveFrom,
      effectiveTo: row.effectiveTo,
    })),
  );
}

// ---------------------------------------------------------------------------
// Mutations
// ---------------------------------------------------------------------------

export async function createPerson(actor: Actor, input: CreatePersonInput): Promise<Result<PersonDetail>> {
  const allowed = requirePermission(actor, PERMISSIONS.PERSON_CREATE);
  if (isErr(allowed)) return allowed;

  const valid = validatePerson(input);
  if (isErr(valid)) return valid;

  return withTransaction(async (tx) => {
    const universityId = await resolveUniversityId(input.universityId, tx);
    if (isErr(universityId)) return universityId;

    const row = await insertPerson(
      {
        universityId: universityId.data,
        title: input.title ?? null,
        firstName: input.firstName.trim(),
        middleName: input.middleName ?? null,
        lastName: input.lastName.trim(),
        preferredName: input.preferredName ?? null,
        dateOfBirth: input.dateOfBirth ?? null,
        gender: input.gender ?? null,
        bloodGroup: input.bloodGroup ?? null,
        nationality: input.nationality ?? null,
        personalEmail: input.personalEmail ?? null,
        personalMobile: input.personalMobile ?? null,
        createdBy: actor.userAccountId,
        updatedBy: actor.userAccountId,
      },
      tx,
    );

    await recordAudit(
      actor,
      [
        {
          entityType: ENTITY_PERSON,
          entityId: row.id,
          action: 'CREATE',
          changedFields: fieldsOnCreate(row, { sensitiveFields: PERSON_SENSITIVE_AUDIT_FIELDS }),
        },
      ],
      tx,
    );

    return ok(toDetail(row, true));
  });
}

async function resolveUniversityId(supplied: string | null | undefined, tx: Tx): Promise<Result<string>> {
  // Supplied only when migrating an existing record (ASM-21). Otherwise the
  // numbering service issues it — never application code (CLAUDE.md §4).
  if (supplied != null && supplied.trim().length > 0) {
    const existing = await findPersonByUniversityIdRow(supplied.trim(), tx);
    if (existing !== null) {
      return err(ERROR_CODES.ALREADY_EXISTS, `University id ${supplied} is already in use.`);
    }
    return ok(supplied.trim());
  }
  return allocateNumber(NUMBERING_SCHEMES.PERSON_UNIVERSITY_ID, tx);
}

export async function updatePerson(
  actor: Actor,
  id: string,
  input: UpdatePersonInput,
): Promise<Result<PersonDetail>> {
  const allowed = requirePermission(actor, PERMISSIONS.PERSON_UPDATE);
  if (isErr(allowed)) return allowed;

  return withTransaction(async (tx) => {
    const before = await findPersonById(id, tx);
    if (before === null) return err(ERROR_CODES.NOT_FOUND, 'No such person.');

    const merged = { ...before, ...input };
    const valid = validatePerson(merged);
    if (isErr(valid)) return valid;

    const after = await updatePersonRow(id, { ...input, updatedBy: actor.userAccountId }, tx);

    const changed = diffFields(before, after, { sensitiveFields: PERSON_SENSITIVE_AUDIT_FIELDS });
    if (Object.keys(changed).length > 0) {
      await recordAudit(
        actor,
        [{ entityType: ENTITY_PERSON, entityId: id, action: 'UPDATE', changedFields: changed }],
        tx,
      );
    }

    return ok(toDetail(after, true));
  });
}

export async function addIdentifier(actor: Actor, input: AddIdentifierInput): Promise<Result<string>> {
  const allowed = requirePermission(actor, PERMISSIONS.PERSON_IDENTIFIER_MANAGE);
  if (isErr(allowed)) return allowed;

  const validated = validateIdentifier(input.type, input.value);
  if (isErr(validated)) return validated;

  // Encrypt before opening the transaction. CPU work inside one holds a
  // database connection for no reason, and on a remote instance that is the
  // difference between committing and timing out.
  const ciphertext = encrypt(validated.data);
  const hint = hintFor(input.type, validated.data);

  return withTransaction(async (tx) => {
    const person = await findPersonById(input.personId, tx);
    if (person === null) return err(ERROR_CODES.NOT_FOUND, 'No such person.');

    const row = await insertIdentifier(
      {
        personId: input.personId,
        type: input.type,
        valueEncrypted: ciphertext,
        valueHint: hint,
        createdBy: actor.userAccountId,
        updatedBy: actor.userAccountId,
      },
      tx,
    );

    await recordAudit(
      actor,
      [
        {
          entityType: ENTITY_IDENTIFIER,
          entityId: row.id,
          action: 'CREATE',
          // The value never enters the audit log; only the fact that one was added.
          changedFields: { type: { old: null, new: input.type }, value: { old: null, new: '[redacted]' } },
        },
      ],
      tx,
    );

    return ok(row.id);
  });
}

export async function addAddress(actor: Actor, input: AddAddressInput): Promise<Result<string>> {
  const allowed = requirePermission(actor, PERMISSIONS.PERSON_ADDRESS_MANAGE);
  if (isErr(allowed)) return allowed;

  return withTransaction(async (tx) => {
    const person = await findPersonById(input.personId, tx);
    if (person === null) return err(ERROR_CODES.NOT_FOUND, 'No such person.');

    // Effective dating: the previous address of this type is closed the day
    // before the new one begins. Its recorded values are never edited.
    const existing = await listAddresses(input.personId, tx);
    const open = existing.find((row) => row.type === input.type && row.effectiveTo === null);
    if (open !== undefined) {
      if (open.effectiveFrom.getTime() >= input.effectiveFrom.getTime()) {
        return err(
          ERROR_CODES.PERIOD_OVERLAP,
          'The new address must start after the current one began.',
          [{ field: 'effectiveFrom', message: `current ${input.type.toLowerCase()} address began ${open.effectiveFrom.toISOString().slice(0, 10)}` }],
        );
      }
      await closeAddressPeriod(open.id, new Date(input.effectiveFrom.getTime() - 86_400_000), tx);
    }

    const row = await insertAddress(
      {
        personId: input.personId,
        type: input.type,
        line1: input.line1,
        line2: input.line2 ?? null,
        city: input.city,
        district: input.district ?? null,
        state: input.state,
        pincode: input.pincode,
        country: input.country ?? 'India',
        effectiveFrom: input.effectiveFrom,
        createdBy: actor.userAccountId,
        updatedBy: actor.userAccountId,
      },
      tx,
    );

    await recordAudit(
      actor,
      [
        {
          entityType: ENTITY_ADDRESS,
          entityId: row.id,
          action: 'CREATE',
          changedFields: fieldsOnCreate(row),
        },
      ],
      tx,
    );

    return ok(row.id);
  });
}
