/**
 * Zod schemas for approval. Shared between form and server action.
 *
 * The workflow designer is the awkward one: a workflow is a variable number of
 * steps, and an HTML form posts flat strings. The steps arrive as one JSON
 * field assembled by the client component, and are parsed here — so the server
 * still validates the shape rather than trusting what the browser sent.
 */
import { z } from 'zod';

import { calendarDateSchema, uuidSchema } from '@/lib/contracts/common';

const optionalRef = z
  .union([uuidSchema, z.literal('')])
  .optional()
  .transform((value) => (value === undefined || value === '' ? null : value));

const optionalDate = z
  .union([calendarDateSchema, z.literal('')])
  .optional()
  .transform((value) => (value === undefined || value === '' ? null : value));

const optionalText = (max = 500) =>
  z
    .string()
    .trim()
    .max(max)
    .optional()
    .transform((value) => (value === undefined || value.length === 0 ? null : value));

export const approvalActionSchema = z.enum(['APPROVE', 'REJECT', 'RETURN', 'ABSTAIN']);
export const quorumTypeSchema = z.enum(['ANY', 'MAJORITY', 'ALL', 'CHAIR_ONLY']);
export const committeeRoleSchema = z.enum(['CHAIR', 'MEMBER', 'SECRETARY']);
export const approverResolutionSchema = z.enum([
  'DESIGNATION_AUTHORITY',
  'SPECIFIC_DESIGNATION',
  'ORG_UNIT_HEAD',
  'ROLE',
  'COMMITTEE',
  'REPORTING_MANAGER',
]);

/**
 * One decision.
 *
 * `comments` is optional here and mandatory for a return — the engine enforces
 * that, because a rule the UI alone applies is a rule an API call skips.
 */
export const decideSchema = z.object({
  requestId: uuidSchema,
  action: approvalActionSchema,
  comments: optionalText(),
});

export const delegateSchema = z
  .object({
    toAffiliationId: uuidSchema,
    workflowId: optionalRef,
    validFrom: calendarDateSchema,
    validTo: optionalDate,
    reason: optionalText(300),
  })
  .refine((value) => value.validTo === null || value.validTo.getTime() >= value.validFrom.getTime(), {
    message: 'a delegation cannot end before it begins',
    path: ['validTo'],
  });

export const revokeDelegationSchema = z.object({ delegationId: uuidSchema });

export const createCommitteeSchema = z.object({
  code: z
    .string()
    .trim()
    .min(2)
    .max(32)
    .transform((value) => value.toUpperCase()),
  name: z.string().trim().min(2).max(120),
  quorumType: quorumTypeSchema,
});

export const addCommitteeMemberSchema = z.object({
  committeeId: uuidSchema,
  affiliationId: uuidSchema,
  roleInCommittee: committeeRoleSchema,
  validFrom: calendarDateSchema,
  validTo: optionalDate,
});

export const simulateRouteSchema = z.object({
  workflowCode: z.string().trim().min(1).max(64),
  applicantAffiliationId: uuidSchema,
  asOf: optionalDate,
  /** Context the conditions read — the sabbatical route turns on this (ASM-15). */
  externalAssignment: z
    .union([z.literal('on'), z.literal('')])
    .optional()
    .transform((value) => value === 'on'),
});

const workflowStepSchema = z.object({
  sequence: z.number().int().min(1).max(20),
  name: z.string().trim().min(1).max(120),
  approverResolution: approverResolutionSchema,
  approverReferenceId: z
    .string()
    .trim()
    .max(64)
    .nullable()
    .optional()
    .transform((value) => (value === undefined || value === '' ? null : value)),
  isParallel: z.boolean().optional().default(false),
  allowsDelegation: z.boolean().optional().default(true),
  slaHours: z.number().int().min(1).max(8760).nullable().optional().default(null),
  onReject: z.enum(['TERMINATE', 'RETURN_TO_STEP']).optional().default('TERMINATE'),
  returnToSequence: z.number().int().min(1).max(20).nullable().optional().default(null),
  conditionExpression: z
    .object({
      field: z.string().trim().min(1).max(64),
      op: z.string().trim().min(1).max(16),
      value: z.unknown(),
    })
    .nullable()
    .optional()
    .default(null),
});

export const createWorkflowSchema = z.object({
  code: z
    .string()
    .trim()
    .min(2)
    .max(64)
    .transform((value) => value.toUpperCase()),
  name: z.string().trim().min(2).max(160),
  module: z.string().trim().min(2).max(64),
  entityType: z.string().trim().min(2).max(64),
  activate: z
    .union([z.literal('on'), z.literal('')])
    .optional()
    .transform((value) => value === 'on'),
  steps: z
    .string()
    .transform((value, context) => {
      try {
        return JSON.parse(value) as unknown;
      } catch {
        context.addIssue({ code: 'custom', message: 'the steps could not be read' });
        return z.NEVER;
      }
    })
    .pipe(z.array(workflowStepSchema).min(1, 'a workflow needs at least one step')),
});

export type DecideInput = z.output<typeof decideSchema>;
export type CreateWorkflowFormInput = z.output<typeof createWorkflowSchema>;
