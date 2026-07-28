/**
 * The record of a job having run.
 *
 * Jobs themselves belong to the modules whose data they touch; this is the
 * shared bookkeeping. Every run gets a row before it starts and the same row
 * updated when it finishes, so a job that dies mid-way leaves a RUNNING record
 * rather than no record at all — which is the difference between "it crashed"
 * and "nobody ever ran it".
 *
 * CLAUDE.md §7: every job is idempotent, uses one transaction per employee
 * rather than per run, and writes a run log with counts and failures. This
 * enforces the last of those; the jobs themselves have to honour the first two.
 */
import { logger } from '@/lib/logger';
import { ERROR_CODES, err, isErr, ok, type Result } from '@/lib/result';
import { PERMISSIONS, requirePermission, type Actor } from '@/modules/platform/access/api';
import {
  findJobRun,
  insertJobRun,
  listJobRuns,
  updateJobRun,
} from '@/modules/platform/masterdata/infrastructure/job-run.repository';

export const JOB_RUN_STATUSES = ['RUNNING', 'SUCCEEDED', 'FAILED', 'PARTIAL'] as const;
export type JobRunStatus = (typeof JOB_RUN_STATUSES)[number];

export interface JobLogEntry {
  readonly level: 'info' | 'warn' | 'error';
  readonly message: string;
  readonly subjectId?: string;
}

export interface JobRunView {
  readonly id: string;
  readonly jobCode: string;
  readonly startedAt: Date;
  readonly completedAt: Date | null;
  readonly status: JobRunStatus;
  readonly recordsProcessed: number;
  readonly recordsFailed: number;
  readonly recordsSkipped: number;
  readonly parameters: Record<string, unknown> | null;
  readonly log: readonly JobLogEntry[];
  readonly triggeredBy: string | null;
}

/**
 * The handle a running job writes through.
 *
 * Counters rather than a returned tally, because a job that throws half way
 * still has to leave behind what it managed — the counts are the answer to
 * "how far did it get".
 */
export class JobRunRecorder {
  private processed = 0;
  private failed = 0;
  private skipped = 0;
  private readonly entries: JobLogEntry[] = [];

  constructor(
    readonly id: string,
    readonly jobCode: string,
  ) {}

  /** One subject handled successfully. */
  succeed(message?: string, subjectId?: string): void {
    this.processed += 1;
    if (message !== undefined) this.entries.push({ level: 'info', message, ...(subjectId === undefined ? {} : { subjectId }) });
  }

  /** One subject correctly left alone — the evidence a re-run changed nothing. */
  skip(message: string, subjectId?: string): void {
    this.skipped += 1;
    this.entries.push({ level: 'info', message, ...(subjectId === undefined ? {} : { subjectId }) });
  }

  /** One subject that failed. The run continues; the others are not its fault. */
  fail(message: string, subjectId?: string): void {
    this.failed += 1;
    this.entries.push({ level: 'error', message, ...(subjectId === undefined ? {} : { subjectId }) });
  }

  note(message: string): void {
    this.entries.push({ level: 'info', message });
  }

  warn(message: string): void {
    this.entries.push({ level: 'warn', message });
  }

  get counts(): { processed: number; failed: number; skipped: number } {
    return { processed: this.processed, failed: this.failed, skipped: this.skipped };
  }

  get log(): readonly JobLogEntry[] {
    return this.entries;
  }
}

/**
 * Runs a job and records it, whatever happens.
 *
 * The job's own failure is not this function's failure: a run that processed
 * ninety employees and failed on ten is PARTIAL and returns its counts, because
 * telling the operator "the job failed" would hide the ninety. Only a throw
 * that escapes the job entirely is FAILED.
 */
export async function runJob<T>(
  actor: Actor,
  jobCode: string,
  parameters: Record<string, unknown>,
  work: (recorder: JobRunRecorder) => Promise<T>,
): Promise<Result<{ readonly run: JobRunView; readonly result: T | null }>> {
  const allowed = requirePermission(actor, PERMISSIONS.JOB_RUN);
  if (isErr(allowed)) return allowed;

  const row = await insertJobRun({
    jobCode,
    parameters: parameters as never,
    triggeredBy: actor.userAccountId,
  });
  const recorder = new JobRunRecorder(row.id, jobCode);

  let result: T | null = null;
  let threw: unknown = null;

  try {
    result = await work(recorder);
  } catch (error) {
    threw = error;
    recorder.fail(error instanceof Error ? error.message : 'The job stopped with an unexpected error.');
    logger.error('job failed', { jobCode, runId: row.id, reason: String(error) });
  }

  const counts = recorder.counts;
  const status: JobRunStatus =
    threw !== null ? 'FAILED' : counts.failed > 0 ? 'PARTIAL' : 'SUCCEEDED';

  const completed = await updateJobRun(row.id, {
    completedAt: new Date(),
    status: status as never,
    recordsProcessed: counts.processed,
    recordsFailed: counts.failed,
    recordsSkipped: counts.skipped,
    log: recorder.log as never,
  });

  return ok({ run: toView(completed), result });
}

function toView(row: Awaited<ReturnType<typeof insertJobRun>>): JobRunView {
  return {
    id: row.id,
    jobCode: row.jobCode,
    startedAt: row.startedAt,
    completedAt: row.completedAt,
    status: row.status as JobRunStatus,
    recordsProcessed: row.recordsProcessed,
    recordsFailed: row.recordsFailed,
    recordsSkipped: row.recordsSkipped,
    parameters: (row.parameters as Record<string, unknown> | null) ?? null,
    log: (row.log as JobLogEntry[] | null) ?? [],
    triggeredBy: row.triggeredBy,
  };
}

export async function getJobRuns(
  actor: Actor,
  options: { jobCode?: string; limit?: number } = {},
): Promise<Result<readonly JobRunView[]>> {
  const allowed = requirePermission(actor, PERMISSIONS.JOB_READ);
  if (isErr(allowed)) return allowed;

  const rows = await listJobRuns(options.jobCode, options.limit ?? 25);
  return ok(rows.map(toView));
}

export async function getJobRun(actor: Actor, id: string): Promise<Result<JobRunView>> {
  const allowed = requirePermission(actor, PERMISSIONS.JOB_READ);
  if (isErr(allowed)) return allowed;

  const row = await findJobRun(id);
  return row === null ? err(ERROR_CODES.NOT_FOUND, 'No such job run.') : ok(toView(row));
}
