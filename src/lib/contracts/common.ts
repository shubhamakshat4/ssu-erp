/**
 * Primitives every module's contracts build on.
 *
 * Contracts live here rather than inside modules because both the server action
 * and the React Hook Form that feeds it validate against the same schema
 * (CLAUDE.md §3, §5).
 */
import { z } from 'zod';

import { DEFAULT_PAGE_SIZE, MAX_PAGE_SIZE } from '@/lib/result';

/** Primary keys are UUID everywhere. Never accept a sequential integer. */
export const uuidSchema = z.string().uuid();

/** A date-only value, `YYYY-MM-DD`, parsed as a calendar day at UTC midnight. */
export const calendarDateSchema = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'expected a date in YYYY-MM-DD form')
  .transform((value) => new Date(`${value}T00:00:00.000Z`))
  .refine((value) => !Number.isNaN(value.getTime()), 'not a real date');

/** Every historical read takes an as-of date, defaulting to today (CLAUDE.md §4). */
export const asOfSchema = calendarDateSchema.optional();

export const paginationSchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(MAX_PAGE_SIZE).default(DEFAULT_PAGE_SIZE),
});

export type PaginationInput = z.infer<typeof paginationSchema>;

/** A period with an inclusive start and an optional inclusive end. */
export const effectivePeriodSchema = z
  .object({
    effectiveFrom: calendarDateSchema,
    effectiveTo: calendarDateSchema.nullable().default(null),
  })
  .refine(
    (value) => value.effectiveTo === null || value.effectiveTo.getTime() >= value.effectiveFrom.getTime(),
    { message: 'a period cannot end before it begins', path: ['effectiveTo'] },
  );

/** Leave days are Decimal(4,1) — half days exist (CLAUDE.md §4). */
export const leaveDaysSchema = z
  .number()
  .min(0)
  .max(999.9)
  .refine((value) => Number.isInteger(value * 2), 'leave is recorded in half-day steps');
