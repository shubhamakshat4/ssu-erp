'use client';

import { useActionState, useState } from 'react';
import { useFormStatus } from 'react-dom';

import { IDLE, type FormAction } from '@/components/action-form';
import { humanise } from '@/components/field';
import { Button } from '@/components/ui/button';

export interface Choice {
  readonly id: string;
  readonly label: string;
}

export interface WorkflowSeed {
  readonly code: string;
  readonly name: string;
  readonly module: string;
  readonly entityType: string;
  readonly steps: readonly StepDraft[];
}

interface StepDraft {
  sequence: number;
  name: string;
  approverResolution: string;
  approverReferenceId: string | null;
  isParallel: boolean;
  allowsDelegation: boolean;
  slaHours: number | null;
  onReject: 'TERMINATE' | 'RETURN_TO_STEP';
  returnToSequence: number | null;
  conditionExpression: { field: string; op: string; value: unknown } | null;
}

const RESOLUTIONS = [
  'DESIGNATION_AUTHORITY',
  'SPECIFIC_DESIGNATION',
  'ORG_UNIT_HEAD',
  'ROLE',
  'COMMITTEE',
  'REPORTING_MANAGER',
] as const;

const RESOLUTION_HINT: Record<string, string> = {
  DESIGNATION_AUTHORITY: 'Follows the applicant’s designation to its approving authority — Leave Policy §3.3.',
  SPECIFIC_DESIGNATION: 'Always the holder of one named designation, nearest in the hierarchy.',
  ORG_UNIT_HEAD: 'The head of the applicant’s own unit.',
  ROLE: 'Anybody holding a role, such as HR Manager.',
  COMMITTEE: 'Every member of a committee, completing on its quorum rule.',
  REPORTING_MANAGER: 'Whoever the assignment says they report to.',
};

function emptyStep(sequence: number): StepDraft {
  return {
    sequence,
    name: '',
    approverResolution: 'DESIGNATION_AUTHORITY',
    approverReferenceId: null,
    isParallel: false,
    allowsDelegation: true,
    slaHours: 48,
    onReject: 'TERMINATE',
    returnToSequence: null,
    conditionExpression: null,
  };
}

function SubmitButton() {
  const { pending } = useFormStatus();
  return (
    <Button type="submit" disabled={pending}>
      {pending ? 'Saving…' : 'Save as a new version'}
    </Button>
  );
}

/**
 * The workflow designer.
 *
 * A workflow is a variable number of steps and an HTML form posts flat strings,
 * so the steps travel as one JSON field assembled here and re-validated on the
 * server. Saving never edits: it writes the next version and retires the old
 * one, because requests already in flight must keep the route they were
 * submitted under.
 */
export function WorkflowDesigner({
  action,
  designations,
  committees,
  roles,
  seeds,
}: {
  action: FormAction;
  designations: readonly Choice[];
  committees: readonly Choice[];
  roles: readonly string[];
  seeds: readonly WorkflowSeed[];
}) {
  const [state, dispatch] = useActionState(action, IDLE);
  const [steps, setSteps] = useState<StepDraft[]>([emptyStep(1)]);
  const [meta, setMeta] = useState({ code: '', name: '', module: 'leave', entityType: 'leave_application' });

  const update = (index: number, patch: Partial<StepDraft>): void => {
    setSteps((current) => current.map((step, position) => (position === index ? { ...step, ...patch } : step)));
  };

  const loadSeed = (code: string): void => {
    const seed = seeds.find((candidate) => candidate.code === code);
    if (seed === undefined) return;
    setMeta({ code: seed.code, name: seed.name, module: seed.module, entityType: seed.entityType });
    setSteps(seed.steps.map((step, index) => ({ ...step, sequence: index + 1 })));
  };

  const referenceChoices = (resolution: string): readonly Choice[] | null => {
    if (resolution === 'SPECIFIC_DESIGNATION') return designations;
    if (resolution === 'COMMITTEE') return committees;
    if (resolution === 'ROLE') return roles.map((role) => ({ id: role, label: humanise(role) }));
    return null;
  };

  return (
    <form action={dispatch} className="space-y-6">
      {state.status === 'error' && (
        <div
          role="alert"
          className="border-destructive/40 bg-destructive/5 text-destructive rounded-md border px-4 py-3 text-sm"
        >
          <p className="font-medium">{state.error.message}</p>
          {state.error.details !== undefined && state.error.details.length > 0 && (
            <ul className="mt-2 list-disc space-y-1 pl-5">
              {state.error.details.map((detail, index) => (
                <li key={index}>
                  {detail.field !== undefined && <span className="font-medium">{detail.field}: </span>}
                  {detail.message}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      {state.status === 'success' && (
        <div role="status" className="rounded-md border border-green-600/30 bg-green-50 px-4 py-3 text-sm text-green-900">
          {state.message}
        </div>
      )}

      {seeds.length > 0 && (
        <label className="space-y-1.5">
          <span className="text-sm font-medium">Start from an existing workflow</span>
          <select
            defaultValue=""
            onChange={(event) => {
              loadSeed(event.target.value);
            }}
            className="border-input bg-background h-9 w-full rounded-md border px-3 text-sm"
          >
            <option value="">Start from nothing</option>
            {seeds.map((seed) => (
              <option key={seed.code} value={seed.code}>
                {seed.name} ({seed.code})
              </option>
            ))}
          </select>
          <span className="text-muted-foreground block text-xs">
            Loading one copies its steps here to be edited and saved as the next version.
          </span>
        </label>
      )}

      <div className="grid gap-4 sm:grid-cols-2">
        <label className="space-y-1.5">
          <span className="text-sm font-medium">Code</span>
          <input
            name="code"
            required
            value={meta.code}
            onChange={(event) => {
              setMeta({ ...meta, code: event.target.value });
            }}
            placeholder="LEAVE_STANDARD"
            className="border-input bg-background h-9 w-full rounded-md border px-3 text-sm"
          />
          <span className="text-muted-foreground block text-xs">
            Reusing a code creates the next version of that workflow.
          </span>
        </label>
        <label className="space-y-1.5">
          <span className="text-sm font-medium">Name</span>
          <input
            name="name"
            required
            value={meta.name}
            onChange={(event) => {
              setMeta({ ...meta, name: event.target.value });
            }}
            className="border-input bg-background h-9 w-full rounded-md border px-3 text-sm"
          />
        </label>
        <label className="space-y-1.5">
          <span className="text-sm font-medium">Module</span>
          <input
            name="module"
            required
            value={meta.module}
            onChange={(event) => {
              setMeta({ ...meta, module: event.target.value });
            }}
            className="border-input bg-background h-9 w-full rounded-md border px-3 text-sm"
          />
        </label>
        <label className="space-y-1.5">
          <span className="text-sm font-medium">Entity type</span>
          <input
            name="entityType"
            required
            value={meta.entityType}
            onChange={(event) => {
              setMeta({ ...meta, entityType: event.target.value });
            }}
            className="border-input bg-background h-9 w-full rounded-md border px-3 text-sm"
          />
        </label>
      </div>

      <div className="space-y-4">
        {steps.map((step, index) => {
          const choices = referenceChoices(step.approverResolution);
          return (
            <fieldset key={index} className="border-border rounded-lg border p-4">
              <legend className="px-1 text-sm font-medium">Step {index + 1}</legend>

              <div className="grid gap-4 sm:grid-cols-2">
                <label className="space-y-1.5">
                  <span className="text-sm font-medium">Name</span>
                  <input
                    value={step.name}
                    required
                    onChange={(event) => {
                      update(index, { name: event.target.value });
                    }}
                    placeholder="Approving authority"
                    className="border-input bg-background h-9 w-full rounded-md border px-3 text-sm"
                  />
                </label>

                <label className="space-y-1.5">
                  <span className="text-sm font-medium">Approver</span>
                  <select
                    value={step.approverResolution}
                    onChange={(event) => {
                      update(index, { approverResolution: event.target.value, approverReferenceId: null });
                    }}
                    className="border-input bg-background h-9 w-full rounded-md border px-3 text-sm"
                  >
                    {RESOLUTIONS.map((resolution) => (
                      <option key={resolution} value={resolution}>
                        {humanise(resolution)}
                      </option>
                    ))}
                  </select>
                  <span className="text-muted-foreground block text-xs">
                    {RESOLUTION_HINT[step.approverResolution]}
                  </span>
                </label>

                {choices !== null && (
                  <label className="space-y-1.5">
                    <span className="text-sm font-medium">Which one</span>
                    <select
                      value={step.approverReferenceId ?? ''}
                      required
                      onChange={(event) => {
                        update(index, { approverReferenceId: event.target.value === '' ? null : event.target.value });
                      }}
                      className="border-input bg-background h-9 w-full rounded-md border px-3 text-sm"
                    >
                      <option value="">Choose</option>
                      {choices.map((choice) => (
                        <option key={choice.id} value={choice.id}>
                          {choice.label}
                        </option>
                      ))}
                    </select>
                  </label>
                )}

                <label className="space-y-1.5">
                  <span className="text-sm font-medium">Service level (hours)</span>
                  <input
                    type="number"
                    min={1}
                    value={step.slaHours ?? ''}
                    onChange={(event) => {
                      update(index, { slaHours: event.target.value === '' ? null : Number(event.target.value) });
                    }}
                    className="border-input bg-background h-9 w-full rounded-md border px-3 text-sm"
                  />
                  <span className="text-muted-foreground block text-xs">
                    What the SLA reminder job nags about. Blank means no reminder.
                  </span>
                </label>
              </div>

              <div className="mt-4 flex flex-wrap gap-6 text-sm">
                <label className="flex items-center gap-2">
                  <input
                    type="checkbox"
                    checked={step.isParallel}
                    onChange={(event) => {
                      update(index, { isParallel: event.target.checked });
                    }}
                  />
                  Parallel with the other steps at this position
                </label>
                <label className="flex items-center gap-2">
                  <input
                    type="checkbox"
                    checked={step.allowsDelegation}
                    onChange={(event) => {
                      update(index, { allowsDelegation: event.target.checked });
                    }}
                  />
                  May be delegated
                </label>
              </div>

              <details className="mt-4">
                <summary className="cursor-pointer text-sm font-medium">Only run this step when…</summary>
                <div className="mt-3 grid gap-4 sm:grid-cols-3">
                  <input
                    placeholder="field (e.g. externalAssignment)"
                    value={step.conditionExpression?.field ?? ''}
                    onChange={(event) => {
                      const field = event.target.value;
                      update(index, {
                        conditionExpression:
                          field === ''
                            ? null
                            : {
                                field,
                                op: step.conditionExpression?.op ?? 'eq',
                                value: step.conditionExpression?.value ?? true,
                              },
                      });
                    }}
                    className="border-input bg-background h-9 w-full rounded-md border px-3 text-sm"
                  />
                  <select
                    value={step.conditionExpression?.op ?? 'eq'}
                    disabled={step.conditionExpression === null}
                    onChange={(event) => {
                      if (step.conditionExpression === null) return;
                      update(index, {
                        conditionExpression: { ...step.conditionExpression, op: event.target.value },
                      });
                    }}
                    className="border-input bg-background h-9 w-full rounded-md border px-3 text-sm"
                  >
                    {['eq', 'ne', 'gt', 'gte', 'lt', 'lte', 'in', 'exists'].map((op) => (
                      <option key={op} value={op}>
                        {op}
                      </option>
                    ))}
                  </select>
                  <input
                    placeholder="value (true, false, 5)"
                    disabled={step.conditionExpression === null}
                    value={String(step.conditionExpression?.value ?? '')}
                    onChange={(event) => {
                      if (step.conditionExpression === null) return;
                      const raw = event.target.value;
                      const value = raw === 'true' ? true : raw === 'false' ? false : Number.isNaN(Number(raw)) || raw === '' ? raw : Number(raw);
                      update(index, { conditionExpression: { ...step.conditionExpression, value } });
                    }}
                    className="border-input bg-background h-9 w-full rounded-md border px-3 text-sm"
                  />
                </div>
                <p className="text-muted-foreground mt-2 text-xs">
                  A skipped step is recorded as skipped, with the condition that skipped it. This is how one
                  sabbatical workflow routes two ways (ASM-15).
                </p>
              </details>

              {steps.length > 1 && (
                <button
                  type="button"
                  onClick={() => {
                    setSteps((current) => current.filter((_, position) => position !== index));
                  }}
                  className="text-destructive mt-4 text-xs underline-offset-4 hover:underline"
                >
                  Remove this step
                </button>
              )}
            </fieldset>
          );
        })}
      </div>

      <Button
        type="button"
        variant="secondary"
        onClick={() => {
          setSteps((current) => [...current, emptyStep(current.length + 1)]);
        }}
      >
        Add a step
      </Button>

      <input
        type="hidden"
        name="steps"
        value={JSON.stringify(steps.map((step, index) => ({ ...step, sequence: index + 1 })))}
      />

      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" name="activate" />
        Activate it, retiring the current version of this code
      </label>

      <SubmitButton />
    </form>
  );
}
