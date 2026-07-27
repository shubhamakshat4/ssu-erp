import { ERROR_CODES, err, isErr, ok, type Result } from '@/lib/result';
import { withTransaction } from '@/lib/unit-of-work';
import { PERMISSIONS, requirePermission, type Actor } from '@/modules/platform/access/api';
import { fieldsOnCreate, recordAudit, type AuditEntry } from '@/modules/platform/audit/api';
import {
  canViewDocument,
  daysUntilExpiry,
  expiryState,
  validateUpload,
  type ExpiryState,
} from '@/modules/platform/document/domain/document';
import {
  findActiveInCategory,
  findDocumentById,
  findExpiringDocuments,
  insertDocument,
  listDocumentsFor,
  markSuperseded,
} from '@/modules/platform/document/infrastructure/document.repository';
import { checksumOf, fileStorage } from '@/modules/platform/document/infrastructure/file-storage';

const ENTITY_DOCUMENT = 'document';

export interface DocumentView {
  readonly id: string;
  readonly ownerType: string;
  readonly ownerId: string;
  readonly category: string;
  readonly fileName: string;
  readonly mimeType: string;
  readonly sizeBytes: number;
  readonly checksum: string;
  readonly version: number;
  readonly supersedesDocumentId: string | null;
  readonly uploadedAt: Date;
  readonly uploadedBy: string | null;
  readonly validFrom: Date | null;
  readonly expiresOn: Date | null;
  readonly expiry: ExpiryState;
  readonly daysUntilExpiry: number | null;
  readonly isConfidential: boolean;
  readonly restrictedToRoleIds: readonly string[];
  readonly status: 'ACTIVE' | 'SUPERSEDED' | 'ARCHIVED';
}

type DocumentRow = Awaited<ReturnType<typeof listDocumentsFor>>[number];

function toView(row: DocumentRow, asOf: Date = new Date()): DocumentView {
  return {
    id: row.id,
    ownerType: row.ownerType,
    ownerId: row.ownerId,
    category: row.category,
    fileName: row.fileName,
    mimeType: row.mimeType,
    sizeBytes: row.sizeBytes,
    checksum: row.checksum,
    version: row.version,
    supersedesDocumentId: row.supersedesDocumentId,
    uploadedAt: row.uploadedAt,
    uploadedBy: row.uploadedBy,
    validFrom: row.validFrom,
    expiresOn: row.expiresOn,
    expiry: expiryState(row.expiresOn, 30, asOf),
    daysUntilExpiry: daysUntilExpiry(row.expiresOn, asOf),
    isConfidential: row.isConfidential,
    restrictedToRoleIds: row.restrictedToRoleIds,
    status: row.status,
  };
}

/** The viewer's identity, as the access rules need it. */
function viewerFor(actor: Actor) {
  return {
    roleIds: actor.roleIds,
    personId: actor.personId,
    canReadAll: actor.permissions.has(PERMISSIONS.DOCUMENT_READ),
  };
}

// ---------------------------------------------------------------------------

export interface UploadDocumentInput {
  readonly ownerType: string;
  readonly ownerId: string;
  readonly category: string;
  readonly fileName: string;
  readonly mimeType: string;
  readonly bytes: Buffer;
  readonly validFrom?: Date | null;
  readonly expiresOn?: Date | null;
  readonly isConfidential?: boolean;
  readonly restrictedToRoleIds?: readonly string[];
}

/**
 * Uploads a document, superseding any current one in the same category.
 *
 * Re-uploading does not overwrite: version 1 stays readable, version 2 points
 * back at it. An old medical certificate is evidence of what was submitted at
 * the time, and an audit trail that loses it is not one.
 */
export async function uploadDocument(
  actor: Actor,
  input: UploadDocumentInput,
): Promise<Result<DocumentView>> {
  const allowed = requirePermission(actor, PERMISSIONS.DOCUMENT_UPLOAD);
  if (isErr(allowed)) return allowed;

  const valid = validateUpload({
    fileName: input.fileName,
    mimeType: input.mimeType,
    sizeBytes: input.bytes.byteLength,
    validFrom: input.validFrom ?? null,
    expiresOn: input.expiresOn ?? null,
  });
  if (isErr(valid)) return valid;

  // Hashing happens before the transaction opens; CPU work inside one holds a
  // database connection for no reason.
  const checksum = checksumOf(input.bytes);

  return withTransaction(async (tx) => {
    const current = await findActiveInCategory(input.ownerType, input.ownerId, input.category, tx);
    const entries: AuditEntry[] = [];

    if (current !== null) {
      await markSuperseded(current.id, actor.userAccountId, tx);
      entries.push({
        entityType: ENTITY_DOCUMENT,
        entityId: current.id,
        action: 'UPDATE',
        changedFields: { status: { old: 'ACTIVE', new: 'SUPERSEDED' } },
      });
    }

    const row = await insertDocument(
      {
        ownerType: input.ownerType,
        ownerId: input.ownerId,
        category: input.category,
        fileName: input.fileName.trim(),
        storageKey: '',
        // Prisma types bytea as Uint8Array<ArrayBuffer>; a Node Buffer is one,
        // but its backing store is typed loosely enough to need saying so.
        content: new Uint8Array(input.bytes),
        mimeType: input.mimeType,
        sizeBytes: input.bytes.byteLength,
        checksum,
        version: (current?.version ?? 0) + 1,
        supersedesDocumentId: current?.id ?? null,
        uploadedBy: actor.userAccountId,
        validFrom: input.validFrom ?? null,
        expiresOn: input.expiresOn ?? null,
        isConfidential: input.isConfidential ?? false,
        restrictedToRoleIds: [...(input.restrictedToRoleIds ?? [])],
        createdBy: actor.userAccountId,
        updatedBy: actor.userAccountId,
      },
      tx,
    );

    // The storage key is only knowable once the row has an id, for the Postgres
    // driver. An object store would have uploaded first and supplied it.
    const stored = await fileStorage().put(row.id, input.bytes, tx);
    await tx.document.update({ where: { id: row.id }, data: { storageKey: stored.storageKey } });

    entries.push({
      entityType: ENTITY_DOCUMENT,
      entityId: row.id,
      action: 'CREATE',
      // The bytes never enter the audit log; the checksum identifies them.
      changedFields: fieldsOnCreate(row, { ignoreFields: ['content'] }),
    });

    await recordAudit(actor, entries, tx);
    return ok(toView({ ...row, storageKey: stored.storageKey }));
  });
}

export async function getDocuments(
  actor: Actor,
  ownerType: string,
  ownerId: string,
  options: { category?: string; includeSuperseded?: boolean } = {},
): Promise<Result<readonly DocumentView[]>> {
  const rows = await listDocumentsFor(ownerType, ownerId, options);
  const viewer = viewerFor(actor);

  // Filtered by the access rule, not by permission alone: a confidential
  // document is invisible to a role not listed even when that role can
  // otherwise read documents.
  const visible = rows.filter((row) =>
    canViewDocument(
      {
        isConfidential: row.isConfidential,
        restrictedToRoleIds: row.restrictedToRoleIds,
        ownerType: row.ownerType,
        ownerId: row.ownerId,
      },
      viewer,
    ),
  );

  return ok(visible.map((row) => toView(row)));
}

/**
 * Fetches a document's bytes.
 *
 * Downloading is audited as an EXPORT: taking a copy of a medical certificate
 * out of the system is exactly the sort of act the audit log exists to record.
 */
export async function downloadDocument(
  actor: Actor,
  documentId: string,
): Promise<Result<{ view: DocumentView; bytes: Buffer }>> {
  const row = await findDocumentById(documentId);
  if (row === null) return err(ERROR_CODES.NOT_FOUND, 'No such document.');

  const permitted = canViewDocument(
    {
      isConfidential: row.isConfidential,
      restrictedToRoleIds: row.restrictedToRoleIds,
      ownerType: row.ownerType,
      ownerId: row.ownerId,
    },
    viewerFor(actor),
  );
  if (!permitted) {
    return err(ERROR_CODES.PERMISSION_DENIED, 'You do not have access to that document.');
  }

  const bytes = await fileStorage().get(row.storageKey);
  if (isErr(bytes)) return bytes;

  if (checksumOf(bytes.data) !== row.checksum) {
    return err(
      ERROR_CODES.INTERNAL_ERROR,
      'That file does not match its recorded checksum and may have been corrupted.',
    );
  }

  await recordAudit(actor, [
    {
      entityType: ENTITY_DOCUMENT,
      entityId: row.id,
      action: 'EXPORT',
      changedFields: { fileName: { old: null, new: row.fileName } },
    },
  ]);

  return ok({ view: toView(row), bytes: bytes.data });
}

/** Documents expiring within `withinDays`. Drives `document.expiryCheck`. */
export async function getExpiringDocuments(
  actor: Actor,
  withinDays = 30,
  asOf: Date = new Date(),
): Promise<Result<readonly DocumentView[]>> {
  const allowed = requirePermission(actor, PERMISSIONS.DOCUMENT_READ);
  if (isErr(allowed)) return allowed;

  const to = new Date(asOf.getTime() + withinDays * 86_400_000);
  const rows = await findExpiringDocuments(asOf, to);
  return ok(rows.map((row) => toView(row, asOf)));
}
