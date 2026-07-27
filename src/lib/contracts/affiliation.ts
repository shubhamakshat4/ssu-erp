/**
 * Zod schemas for affiliation. Shared between form and server action.
 *
 * Organisation ids are optional UUIDs until Phase 2 builds the organisation
 * master; the forms accept them as free text and Phase 2 replaces the inputs
 * with pickers.
 */
import { z } from 'zod';

import { calendarDateSchema, uuidSchema } from '@/lib/contracts/common';

export const affiliationTypeSchema = z.enum(['EMPLOYMENT', 'CONTRACT', 'GUEST_ENGAGEMENT']);
export const employmentCategorySchema = z.enum([
  'REGULAR',
  'CONTRACT',
  'CONSULTANT',
  'GUEST_FACULTY',
  'VISITING_PROFESSOR',
  'PROFESSOR_OF_PRACTICE',
  'HONORARY',
  'COLLABORATOR',
]);
export const cadreSchema = z.enum(['TEACHING', 'NON_TEACHING']);
export const affiliationStatusSchema = z.enum(['ACTIVE', 'ON_NOTICE', 'SEPARATED', 'SUSPENDED']);
export const assignmentTypeSchema = z.enum(['PRIMARY', 'ADDITIONAL_CHARGE', 'DEPUTATION']);
export const assignmentChangeReasonSchema = z.enum([
  'JOINING',
  'TRANSFER',
  'PROMOTION',
  'REDESIGNATION',
  'DEPUTATION',
  'ADDITIONAL_CHARGE',
  'REORGANISATION',
]);
export const employmentStatusSchema = z.enum([
  'PROBATION',
  'CONFIRMED',
  'PROBATION_EXTENDED',
  'NOTICE_PERIOD',
  'SEPARATED',
  'SUSPENDED',
]);

/** An organisation reference: a UUID, or nothing until Phase 2 supplies pickers. */
const optionalOrgRef = uuidSchema
  .optional()
  .or(z.literal(''))
  .transform((value) => (value === undefined || value === '' ? null : value));

const optionalDate = calendarDateSchema.nullable().optional().default(null);

export const createAffiliationSchema = z
  .object({
    personId: uuidSchema,
    type: affiliationTypeSchema,
    employmentCategory: employmentCategorySchema,
    cadre: cadreSchema,
    startDate: calendarDateSchema,
    endDate: optionalDate,
    isPrimary: z.coerce.boolean().optional(),
    legalEntityId: optionalOrgRef,
    employeeNumber: z
      .string()
      .trim()
      .max(40)
      .optional()
      .transform((value) => (value === undefined || value.length === 0 ? null : value)),
    initialStatus: employmentStatusSchema.default('PROBATION'),
    orgUnitId: optionalOrgRef,
    designationId: optionalOrgRef,
    gradeId: optionalOrgRef,
    costCenterId: optionalOrgRef,
    locationId: optionalOrgRef,
    reportsToAffiliationId: optionalOrgRef,
  })
  .refine((value) => value.endDate === null || value.endDate.getTime() >= value.startDate.getTime(), {
    message: 'The end date cannot be before the start date',
    path: ['endDate'],
  });

export const addAssignmentSchema = z.object({
  affiliationId: uuidSchema,
  assignmentType: assignmentTypeSchema,
  changeReason: assignmentChangeReasonSchema,
  effectiveFrom: calendarDateSchema,
  effectiveTo: optionalDate,
  orgUnitId: optionalOrgRef,
  designationId: optionalOrgRef,
  gradeId: optionalOrgRef,
  costCenterId: optionalOrgRef,
  locationId: optionalOrgRef,
  reportsToAffiliationId: optionalOrgRef,
});

export const changeEmploymentStatusSchema = z.object({
  affiliationId: uuidSchema,
  status: employmentStatusSchema,
  effectiveFrom: calendarDateSchema,
  remarks: z
    .string()
    .trim()
    .max(500)
    .optional()
    .transform((value) => (value === undefined || value.length === 0 ? null : value)),
});

export const closeAffiliationSchema = z.object({
  affiliationId: uuidSchema,
  endDate: calendarDateSchema,
  reason: z
    .string()
    .trim()
    .max(500)
    .optional()
    .transform((value) => (value === undefined || value.length === 0 ? null : value)),
});

export const changeCategorySchema = z.object({
  affiliationId: uuidSchema,
  newCategory: employmentCategorySchema,
  effectiveFrom: calendarDateSchema,
  newType: affiliationTypeSchema.optional(),
  newCadre: cadreSchema.optional(),
  employeeNumber: z
    .string()
    .trim()
    .max(40)
    .optional()
    .transform((value) => (value === undefined || value.length === 0 ? null : value)),
  initialStatus: employmentStatusSchema.default('PROBATION'),
});
