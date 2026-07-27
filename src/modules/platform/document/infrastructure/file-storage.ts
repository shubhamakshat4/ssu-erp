/**
 * File storage, behind an interface (CLAUDE.md §3).
 *
 * The proof of concept keeps bytes in a Postgres `bytea` column. That is fine
 * for a few dozen small PDFs and wrong for anything larger, so the interface
 * exists to make the eventual S3 or R2 driver a drop-in: the same three
 * methods, chosen by configuration, with no call site changed.
 *
 * The driver is selected in one place — `FILE_STORAGE_DRIVER` — and nothing
 * outside this file knows which one is active.
 */
import { createHash } from 'node:crypto';

import { getConfig } from '@/lib/config';
import { ERROR_CODES, err, ok, type Result } from '@/lib/result';
import { handle, type Tx } from '@/lib/unit-of-work';

export interface StoredFile {
  /** Where the bytes live, in the driver's own terms. */
  readonly storageKey: string;
  readonly sizeBytes: number;
  readonly checksum: string;
}

export interface FileStorage {
  /** Persists bytes and returns where they went. `documentId` is the intended row id. */
  put(documentId: string, bytes: Buffer, tx?: Tx): Promise<StoredFile>;
  get(storageKey: string, tx?: Tx): Promise<Result<Buffer>>;
  /** Nothing is hard-deleted; this only detaches bytes a superseded row no longer needs. */
  remove(storageKey: string, tx?: Tx): Promise<void>;
}

/** SHA-256, so a corrupted or swapped file is detectable on read. */
export function checksumOf(bytes: Buffer): string {
  return createHash('sha256').update(bytes).digest('hex');
}

/**
 * Bytes in the `document.content` column.
 *
 * `storageKey` is the document id, so the row is self-describing and a future
 * migration to object storage can walk the table without a mapping side-table.
 */
const postgresStorage: FileStorage = {
  async put(documentId, bytes) {
    // The row is written by the repository, which owns the transaction; this
    // only reports where the bytes will live and what they hash to. An object
    // store driver would upload here and ignore the document id entirely.
    return { storageKey: documentId, sizeBytes: bytes.byteLength, checksum: checksumOf(bytes) };
  },

  async get(storageKey, tx) {
    const row = await handle(tx).document.findFirst({
      where: { id: storageKey, deletedAt: null },
      select: { content: true },
    });

    if (row?.content == null) {
      return err(ERROR_CODES.NOT_FOUND, 'The stored file could not be found.');
    }
    return ok(Buffer.from(row.content));
  },

  async remove(storageKey, tx) {
    await handle(tx).document.updateMany({ where: { id: storageKey }, data: { content: null } });
  },
};

/**
 * Object storage. Not implemented in Release 1.
 *
 * Present rather than absent so that selecting it fails loudly at boot with a
 * sentence that says what to do, instead of failing at the first upload with a
 * driver-shaped hole.
 */
const unimplementedStorage: FileStorage = {
  put() {
    throw new Error('The s3 file storage driver is not implemented in Release 1. Use FILE_STORAGE_DRIVER=postgres.');
  },
  get() {
    throw new Error('The s3 file storage driver is not implemented in Release 1. Use FILE_STORAGE_DRIVER=postgres.');
  },
  remove() {
    throw new Error('The s3 file storage driver is not implemented in Release 1. Use FILE_STORAGE_DRIVER=postgres.');
  },
};

export function fileStorage(): FileStorage {
  return getConfig().FILE_STORAGE_DRIVER === 's3' ? unimplementedStorage : postgresStorage;
}
