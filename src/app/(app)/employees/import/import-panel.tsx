'use client';

import { useActionState } from 'react';
import { useFormStatus } from 'react-dom';

import { Button } from '@/components/ui/button';

import { commitImportAction, validateImportAction, type ImportState } from '../actions';

function Submit({ label }: { label: string }) {
  const { pending } = useFormStatus();
  return (
    <Button type="submit" disabled={pending}>
      {pending ? 'Working…' : label}
    </Button>
  );
}

/**
 * The two phases, kept visibly separate.
 *
 * Nothing is written until the whole file is clean. Showing the errors with
 * their Excel line numbers, and refusing the commit button until there are
 * none, is what stops a half-imported file that HR then reconciles by hand.
 */
export function ImportPanel({ template }: { template: string }) {
  const [state, validate] = useActionState<ImportState, FormData>(validateImportAction, { status: 'idle' });
  const [commitState, commit] = useActionState<ImportState, FormData>(commitImportAction, { status: 'idle' });

  const outcome = commitState.status === 'idle' ? state : commitState;

  return (
    <div className="space-y-6">
      <div className="border-border rounded-lg border p-6">
        <h2 className="text-lg font-semibold tracking-tight">1. Download the template</h2>
        <p className="text-muted-foreground mt-1 text-sm">
          Fill it in, then paste the contents below. Codes are the ones in the organisation master, not ids —
          a spreadsheet filled in by hand cannot carry UUIDs.
        </p>
        <a
          href={`data:text/csv;charset=utf-8,${encodeURIComponent(template)}`}
          download="employee-import-template.csv"
          className="mt-4 inline-block text-sm underline-offset-4 hover:underline"
        >
          employee-import-template.csv
        </a>
      </div>

      <form action={validate} className="border-border space-y-4 rounded-lg border p-6">
        <h2 className="text-lg font-semibold tracking-tight">2. Check the file</h2>
        <p className="text-muted-foreground text-sm">
          Nothing is written at this step. Every problem in the file is reported at once, with the line number
          as Excel shows it.
        </p>
        <label className="block space-y-1.5">
          <span className="text-sm font-medium">File contents</span>
          <textarea
            name="csv"
            rows={10}
            defaultValue={state.status === 'validated' ? state.csv : ''}
            placeholder="Paste the CSV here"
            className="border-input bg-background w-full rounded-md border px-3 py-2 font-mono text-xs"
          />
        </label>
        <Submit label="Check file" />
      </form>

      {outcome.status === 'error' && (
        <div
          role="alert"
          className="border-destructive/40 bg-destructive/5 text-destructive rounded-lg border px-6 py-4 text-sm"
        >
          {outcome.message}
        </div>
      )}

      {outcome.status === 'committed' && (
        <div
          role="status"
          className="rounded-lg border border-green-600/30 bg-green-50 px-6 py-4 text-sm text-green-900"
        >
          {outcome.created} {outcome.created === 1 ? 'employee' : 'employees'} created.
        </div>
      )}

      {state.status === 'validated' && commitState.status === 'idle' && (
        <div className="border-border rounded-lg border p-6">
          <h2 className="text-lg font-semibold tracking-tight">3. Result</h2>

          {state.preview.errors.length === 0 ? (
            <>
              <p className="mt-2 text-sm">
                {state.preview.rows.length} of {state.preview.totalRows} rows are ready. Nothing has been
                written yet.
              </p>
              <form action={commit} className="mt-4">
                <input type="hidden" name="csv" value={state.csv} />
                <Submit label={`Import ${state.preview.rows.length} employees`} />
              </form>
            </>
          ) : (
            <>
              <p className="text-destructive mt-2 text-sm font-medium">
                {state.preview.errors.length} of {state.preview.totalRows} rows need correcting. Nothing has
                been written.
              </p>
              <div className="mt-4 overflow-x-auto">
                <table className="w-full text-sm">
                  <thead className="bg-muted/40 text-muted-foreground text-left text-xs uppercase">
                    <tr>
                      <th className="px-3 py-2 font-medium">Line</th>
                      <th className="px-3 py-2 font-medium">Column</th>
                      <th className="px-3 py-2 font-medium">Problem</th>
                    </tr>
                  </thead>
                  <tbody className="divide-border divide-y">
                    {state.preview.errors.map((error, index) => (
                      <tr key={`${error.line}-${error.column}-${index}`}>
                        <td className="px-3 py-2 font-mono text-xs">{error.line}</td>
                        <td className="px-3 py-2 font-mono text-xs">{error.column ?? '—'}</td>
                        <td className="px-3 py-2">{error.message}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <p className="text-muted-foreground mt-3 text-xs">
                Correct these in the spreadsheet and check the file again.
              </p>
            </>
          )}
        </div>
      )}
    </div>
  );
}
