/**
 * Zod schemas for identity. Shared between the React Hook Form on the client
 * and the server action that receives it, so a rule cannot be enforced in one
 * place and forgotten in the other (CLAUDE.md §3).
 *
 * These validate *shape*. Business rules live in `domain/` and the server
 * remains authoritative for both.
 */
import { z } from 'zod';

import { calendarDateSchema, uuidSchema } from '@/lib/contracts/common';

export const personStatusSchema = z.enum(['ACTIVE', 'INACTIVE', 'DECEASED']);
export const genderSchema = z.enum(['MALE', 'FEMALE', 'OTHER', 'UNDISCLOSED']);
export const bloodGroupSchema = z.enum([
  'A_POSITIVE',
  'A_NEGATIVE',
  'B_POSITIVE',
  'B_NEGATIVE',
  'AB_POSITIVE',
  'AB_NEGATIVE',
  'O_POSITIVE',
  'O_NEGATIVE',
]);
export const identifierTypeSchema = z.enum(['AADHAAR', 'PAN', 'PASSPORT', 'PF', 'ESI', 'UAN']);
export const addressTypeSchema = z.enum(['PERMANENT', 'CURRENT']);

/** Treats an empty form field as absent rather than as an empty string. */
const optionalText = (max = 120) =>
  z
    .string()
    .trim()
    .max(max)
    .optional()
    .transform((value) => (value === undefined || value.length === 0 ? null : value));

export const createPersonSchema = z.object({
  title: optionalText(16),
  firstName: z.string().trim().min(1, 'First name is required').max(80),
  middleName: optionalText(80),
  lastName: z.string().trim().min(1, 'Last name is required').max(80),
  preferredName: optionalText(80),
  dateOfBirth: calendarDateSchema.nullable().optional().default(null),
  gender: genderSchema.nullable().optional().default(null),
  bloodGroup: bloodGroupSchema.nullable().optional().default(null),
  nationality: optionalText(60),
  personalEmail: z
    .string()
    .trim()
    .email('Enter a valid email address')
    .optional()
    .or(z.literal(''))
    .transform((value) => (value === undefined || value === '' ? null : value)),
  personalMobile: optionalText(20),
  /// Supplied only when migrating an existing record (ASM-21).
  universityId: optionalText(40),
});

export type CreatePersonForm = z.input<typeof createPersonSchema>;

export const updatePersonSchema = createPersonSchema
  .omit({ universityId: true })
  .partial()
  .extend({ status: personStatusSchema.optional() });

export const addIdentifierSchema = z.object({
  personId: uuidSchema,
  type: identifierTypeSchema,
  value: z.string().trim().min(1, 'A value is required').max(64),
});

export const addAddressSchema = z.object({
  personId: uuidSchema,
  type: addressTypeSchema,
  line1: z.string().trim().min(1, 'Address line 1 is required').max(160),
  line2: optionalText(160),
  city: z.string().trim().min(1, 'City is required').max(80),
  district: optionalText(80),
  state: z.string().trim().min(1, 'State is required').max(80),
  pincode: z.string().trim().regex(/^\d{6}$/, 'An Indian pincode is six digits'),
  country: z.string().trim().max(60).default('India'),
  effectiveFrom: calendarDateSchema,
});

export const personSearchSchema = z.object({
  query: z.string().trim().max(120).optional(),
  status: personStatusSchema.optional(),
  page: z.coerce.number().int().min(1).default(1),
});
