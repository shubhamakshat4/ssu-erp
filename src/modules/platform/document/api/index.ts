/**
 * platform/document — Upload, versioning, expiry, access control
 *
 * Public surface of this module. Other modules import from here and
 * nowhere else (CLAUDE.md §2.3). Contracts are additive: add exports,
 * never remove, rename or repurpose one.
 */
export {
  runDocumentExpiryCheck,
  type DocumentJobOutcome,
} from '@/modules/platform/document/application/document-jobs.service';

export {
  downloadDocument,
  getDocuments,
  getExpiringDocuments,
  uploadDocument,
  type DocumentView,
  type UploadDocumentInput,
} from '@/modules/platform/document/application/document.service';

export {
  ALLOWED_MIME_TYPES,
  DOCUMENT_CATEGORIES,
  MAX_FILE_BYTES,
  canViewDocument,
  daysUntilExpiry,
  expiryState,
  validateUpload,
  type DocumentCategory,
  type ExpiryState,
} from '@/modules/platform/document/domain/document';
