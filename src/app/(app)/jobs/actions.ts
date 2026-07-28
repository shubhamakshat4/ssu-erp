'use server';

import { revalidatePath } from 'next/cache';

import type { FormState } from '@/components/action-form';
import { findJob } from '@/lib/jobs';
import { ERROR_CODES, isErr } from '@/lib/result';
import { getCurrentActor } from '@/lib/session';

/**
 * Runs one job from the admin screen.
 *
 * The primary route for the POC (CLAUDE.md §7): year-end has to be
 * demonstrable live, in front of people, rather than waiting for a schedule.
 *
 * Whatever the job did, it did — a run that failed on ten employees out of a
 * hundred is reported as what it was rather than as a failure, because telling
 * the operator "the job failed" would hide the ninety it managed.
 */
export async function runJobAction(_state: FormState, formData: FormData): Promise<FormState> {
  const actor = await getCurrentActor();
  if (isErr(actor)) return { status: 'error', error: actor.error };

  const code = String(formData.get('jobCode') ?? '');
  const job = findJob(code);
  if (job === undefined) {
    return {
      status: 'error',
      error: { code: ERROR_CODES.NOT_FOUND, message: `There is no job with the code ${code}.` },
    };
  }

  const parameters: Record<string, string> = {};
  for (const parameter of job.parameters) {
    parameters[parameter.name] = String(formData.get(parameter.name) ?? '');
  }

  const result = await job.run(actor.data, parameters);
  if (isErr(result)) return { status: 'error', error: result.error };

  const run = result.data.run;
  const counts = `${String(run.recordsProcessed)} processed, ${String(run.recordsSkipped)} skipped, ${String(run.recordsFailed)} failed`;

  revalidatePath('/jobs');

  if (run.status === 'FAILED') {
    return {
      status: 'error',
      error: {
        code: ERROR_CODES.INTERNAL_ERROR,
        message: `${job.name} stopped before finishing — ${counts}. The run log has the reason.`,
      },
    };
  }

  return {
    status: 'success',
    message:
      run.status === 'PARTIAL'
        ? `${job.name} finished with failures — ${counts}. The run log names each one.`
        : `${job.name} finished — ${counts}.`,
  };
}
