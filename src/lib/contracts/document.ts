/**
 * Zod schemas for documents. Shared between form and server action.
 *
 * The file itself is not described here: a `File` arrives on the FormData and
 * is validated by the document module's own `validateUpload`, which is where
 * the size limit and the accepted MIME types live. This covers everything
 * around it — who owns the document, what category it occupies, and when it
 * stops being valid.
 */
import { z } from 'zod';

import { calendarDateSchema, uuidSchema } from '@/lib/contracts/common';

export const documentCategorySchema = z.enum([
  'MEDICAL_CERTIFICATE',
  'FITNESS_CERTIFICATE',
  'BOND',
  'CONTRACT',
  'APPOINTMENT_LETTER',
  'DEGREE_CERTIFICATE',
  'EXPERIENCE_CERTIFICATE',
  'IDENTITY_PROOF',
  'PHOTOGRAPH',
  'OTHER',
]);

const optionalDate = z
  .union([calendarDateSchema, z.literal('')])
  .optional()
  .transform((value) => (value === undefined || value === '' ? null : value));

/**
 * `ownerType` is a free string on purpose.
 *
 * A document hangs off whatever the owning module calls its entity — a person,
 * an affiliation, a leave application. platform/document deliberately does not
 * know that list, so the schema does not enumerate it either.
 */
export const uploadDocumentSchema = z.object({
  ownerType: z.string().trim().min(2).max(64),
  ownerId: uuidSchema,
  category: documentCategorySchema,
  validFrom: optionalDate,
  expiresOn: optionalDate,
  isConfidential: z
    .union([z.literal('on'), z.literal('')])
    .optional()
    .transform((value) => value === 'on'),
});
