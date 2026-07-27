/**
 * Zod schemas for organisation. Shared between form and server action.
 */
import { z } from 'zod';

// `cadreSchema` lives with the affiliation contracts; a designation carries the
// same vocabulary, so it is imported rather than declared twice.
import { cadreSchema } from '@/lib/contracts/affiliation';
import { calendarDateSchema, uuidSchema } from '@/lib/contracts/common';

export const orgUnitTypeSchema = z.enum([
  'UNIVERSITY',
  'CAMPUS',
  'SCHOOL',
  'DEPARTMENT',
  'SUB_DEPARTMENT',
  'SECTION',
]);
export const locationTypeSchema = z.enum(['CAMPUS', 'BUILDING', 'FLOOR', 'OFFICE']);
export const masterStatusSchema = z.enum(['ACTIVE', 'INACTIVE']);

/** A picker value: a UUID, or nothing. An unselected `<select>` posts ''. */
const optionalRef = z
  .union([uuidSchema, z.literal('')])
  .optional()
  .transform((value) => (value === undefined || value === '' ? null : value));

const optionalText = (max = 160) =>
  z
    .string()
    .trim()
    .max(max)
    .optional()
    .transform((value) => (value === undefined || value.length === 0 ? null : value));

/** Codes are user-facing: uppercase, no spaces, stable across renames. */
export const codeSchema = z
  .string()
  .trim()
  .transform((value) => value.toUpperCase())
  .pipe(
    z
      .string()
      .regex(
        /^[A-Z0-9][A-Z0-9_-]{1,29}$/,
        'Use 2 to 30 characters: letters, digits, hyphen or underscore',
      ),
  );

export const createOrgUnitSchema = z.object({
  legalEntityId: uuidSchema,
  parentId: optionalRef,
  code: codeSchema,
  name: z.string().trim().min(1, 'A name is required').max(160),
  shortName: optionalText(60),
  type: orgUnitTypeSchema,
  costCenterId: optionalRef,
  headAffiliationId: optionalRef,
  effectiveFrom: calendarDateSchema.optional(),
});

export const renameOrgUnitSchema = z.object({
  orgUnitId: uuidSchema,
  name: z.string().trim().min(1, 'A name is required').max(160),
  shortName: optionalText(60),
  effectiveFrom: calendarDateSchema,
});

export const reparentOrgUnitSchema = z.object({
  orgUnitId: uuidSchema,
  newParentId: optionalRef,
  effectiveFrom: calendarDateSchema,
});

export const setUnitHeadSchema = z.object({
  orgUnitId: uuidSchema,
  headAffiliationId: optionalRef,
  effectiveFrom: calendarDateSchema,
});

export const setOrgUnitStatusSchema = z.object({
  orgUnitId: uuidSchema,
  status: masterStatusSchema,
});

export const createDesignationSchema = z.object({
  code: codeSchema,
  name: z.string().trim().min(1, 'A name is required').max(160),
  cadre: cadreSchema,
  isAcademic: z
    .union([z.literal('on'), z.literal('true'), z.literal('')])
    .optional()
    .transform((value) => value === 'on' || value === 'true'),
  gradeId: optionalRef,
  approvingAuthorityDesignationId: optionalRef,
  sortOrder: z.coerce.number().int().min(0).max(9999).default(0),
});

export const updateDesignationSchema = z.object({
  designationId: uuidSchema,
  approvingAuthorityDesignationId: optionalRef,
});

export const createGradeSchema = z.object({
  code: codeSchema,
  name: z.string().trim().min(1, 'A name is required').max(160),
  level: z.coerce.number().int().min(1).max(999),
  payScaleReference: optionalText(120),
});

export const createCostCenterSchema = z.object({
  legalEntityId: uuidSchema,
  code: codeSchema,
  name: z.string().trim().min(1, 'A name is required').max(160),
});

const optionalNumber = (min: number, max: number) =>
  z
    .union([z.coerce.number().min(min).max(max), z.literal('')])
    .optional()
    .transform((value) => (value === undefined || value === '' ? null : Number(value)));

export const createLocationSchema = z.object({
  code: codeSchema,
  name: z.string().trim().min(1, 'A name is required').max(160),
  type: locationTypeSchema,
  parentId: optionalRef,
  address: optionalText(400),
  latitude: optionalNumber(-90, 90),
  longitude: optionalNumber(-180, 180),
  geofenceRadiusM: optionalNumber(0, 100_000),
});
