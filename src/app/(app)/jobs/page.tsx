import { ActionForm } from '@/components/action-form';
import { Field, TextInput, humanise } from '@/components/field';
import { getConfig } from '@/lib/config';
import { JOBS } from '@/lib/jobs';
import { isErr } from '@/lib/result';
import { getCurrentActor } from '@/lib/session';
import { PERMISSIONS } from '@/modules/platform/access/api';
import { getJobRuns } from '@/modules/platform/masterdata/api';

import { ErrorPanel } from '../error-panel';
import { Disclosure, Section } from '../section';

import { resetDemoAction, runJobAction } from './actions';

export const dynamic = 'force-dynamic';

const stamp = (value: Date | null): string =>
  value === null ? '—' : value.toISOString().slice(0, 16).replace('T', ' ');

const STATUS_TONE: Record<string, string> = {
  SUCCEEDED: 'border-green-600/30 bg-green-50 text-green-900',
  PARTIAL: 'border-amber-500/40 bg-amber-50 text-amber-900',
  FAILED: 'border-destructive/40 bg-destructive/5 text-destructive',
  RUNNING: 'border-border bg-muted text-muted-foreground',
};

/**
 * The admin job runner.
 *
 * CLAUDE.md §7 makes this the primary route for the POC rather than a
 * convenience: year-end has to be demonstrable live, so it is a button with the
 * parameters beside it and the run history underneath.
 *
 * Every job here is safely re-runnable. That is worth saying on the screen,
 * because the natural fear when looking at a button labelled "credit everyone's
 * annual leave" is that pressing it twice does it twice.
 */
export default async function JobsPage() {
  const actor = await getCurrentActor();
  if (isErr(actor)) return <ErrorPanel error={actor.error} />;

  if (!actor.data.permissions.has(PERMISSIONS.JOB_READ)) {
    return (
      <ErrorPanel
        error={{ code: 'PERMISSION_DENIED', message: 'The job runner is for system administrators.' }}
      />
    );
  }

  const canRun = actor.data.permissions.has(PERMISSIONS.JOB_RUN);
  const runs = await getJobRuns(actor.data, { limit: 40 });
  const history = isErr(runs) ? [] : runs.data;

  return (
    <div className="space-y-8">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Jobs</h1>
        <p className="text-muted-foreground mt-1 text-sm">
          Every job here is idempotent and safely re-runnable. Running one twice does not do it twice — it
          says in the log what it left alone, and the counts underneath show it.
        </p>
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        {JOBS.map((job) => {
          const last = history.find((run) => run.jobCode === job.code);
          return (
            <div key={job.code} className="border-border space-y-4 rounded-lg border p-6">
              <div>
                <h2 className="text-lg font-semibold tracking-tight">{job.name}</h2>
                <p className="text-muted-foreground font-mono text-xs">{job.code}</p>
              </div>
              <p className="text-muted-foreground text-sm">{job.description}</p>

              {last !== undefined && (
                <p className="text-muted-foreground text-xs">
                  Last run {stamp(last.startedAt)} — {last.recordsProcessed} processed,{' '}
                  {last.recordsSkipped} skipped, {last.recordsFailed} failed.
                </p>
              )}

              {canRun ? (
                <ActionForm action={runJobAction} submitLabel={`Run ${job.name.toLowerCase()}`}>
                  <input type="hidden" name="jobCode" value={job.code} />
                  <div className="grid gap-4 sm:grid-cols-2">
                    {job.parameters.map((parameter) => (
                      <Field
                        key={parameter.name}
                        label={parameter.label}
                        htmlFor={`${job.code}-${parameter.name}`}
                        hint={parameter.hint}
                      >
                        <TextInput
                          id={`${job.code}-${parameter.name}`}
                          name={parameter.name}
                          type={parameter.name === 'asOf' ? 'date' : 'number'}
                          defaultValue={parameter.defaultValue()}
                        />
                      </Field>
                    ))}
                  </div>
                </ActionForm>
              ) : (
                <p className="text-muted-foreground text-xs">
                  You may read the run history but not start a job.
                </p>
              )}
            </div>
          );
        })}
      </div>

      <Section
        title="Run history"
        description="Counts, parameters and the log each run wrote. A job that dies leaves a RUNNING row rather than no row — which is the difference between it having crashed and nobody having run it."
      >
        {history.length === 0 ? (
          <p className="text-muted-foreground text-sm">No job has been run yet.</p>
        ) : (
          <div className="space-y-3">
            {history.map((run) => (
              <div key={run.id} className="border-border rounded-md border p-4">
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <div>
                    <span className="font-mono text-xs">{run.jobCode}</span>
                    <span className="text-muted-foreground ml-2 text-xs">{stamp(run.startedAt)}</span>
                  </div>
                  <span className={`rounded-full border px-2 py-0.5 text-xs ${STATUS_TONE[run.status] ?? ''}`}>
                    {humanise(run.status)}
                  </span>
                </div>

                <p className="text-muted-foreground mt-2 text-xs">
                  {run.recordsProcessed} processed · {run.recordsSkipped} skipped · {run.recordsFailed}{' '}
                  failed
                  {run.parameters !== null && (
                    <>
                      {' '}
                      ·{' '}
                      {Object.entries(run.parameters)
                        .map(([key, value]) => `${key}=${String(value)}`)
                        .join(', ')}
                    </>
                  )}
                </p>

                {run.log.length > 0 && (
                  <div className="mt-3">
                    <Disclosure summary={`Run log (${String(run.log.length)} entries)`}>
                      <ul className="space-y-1 text-xs">
                        {run.log.slice(0, 200).map((entry, index) => (
                          <li
                            key={index}
                            className={entry.level === 'error' ? 'text-destructive' : 'text-muted-foreground'}
                          >
                            {entry.message}
                          </li>
                        ))}
                      </ul>
                      {run.log.length > 200 && (
                        <p className="text-muted-foreground mt-2 text-xs">
                          {run.log.length - 200} further entries not shown.
                        </p>
                      )}
                    </Disclosure>
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
      </Section>

      {getConfig().APP_ENV !== 'production' && canRun && (
        <Section
          title="Reset the demo between audiences"
          description="Removes the leave applications and ledger entries created since the seed, and rebuilds the balances from what remains. The seeded people, structure and configuration are untouched — this undoes the demonstration, not the database."
        >
          <Disclosure summary="Reset demo activity">
            <ActionForm action={resetDemoAction} submitLabel="Reset the demo">
              <Field
                label="Type RESET THE DEMO to confirm"
                htmlFor="reset-confirm"
                hint="This deletes. The words are here so a click cannot do it by itself."
              >
                <TextInput id="reset-confirm" name="confirm" required placeholder="RESET THE DEMO" autoComplete="off" />
              </Field>
            </ActionForm>
          </Disclosure>
        </Section>
      )}
    </div>
  );
}
