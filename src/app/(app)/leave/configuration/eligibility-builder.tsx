'use client';

import { useActionState, useState } from 'react';
import { useFormStatus } from 'react-dom';

import { IDLE, type FormState } from '@/components/action-form';
import { humanise } from '@/components/field';
import { Button } from '@/components/ui/button';

import { setEligibilityAction } from './actions';

export interface EligibilityDraft {
  cadres: string[];
  cadreEnforcement: 'STRICT' | 'PREFERRED';
  employmentCategories: string[];
  employmentStatuses: string[];
  minServiceMonths: number | null;
  gender: string | null;
  maxInCareer: number | null;
  maxEventsInCareer: number | null;
  maxPerEvent: number | null;
  requiresMinDaysWorked: number | null;
  note: string | null;
}

const EMPTY: EligibilityDraft = {
  cadres: [],
  cadreEnforcement: 'STRICT',
  employmentCategories: [],
  employmentStatuses: [],
  minServiceMonths: null,
  gender: null,
  maxInCareer: null,
  maxEventsInCareer: null,
  maxPerEvent: null,
  requiresMinDaysWorked: null,
  note: null,
};

function Submit() {
  const { pending } = useFormStatus();
  return (
    <Button type="submit" disabled={pending}>
      {pending ? 'Saving…' : 'Save eligibility'}
    </Button>
  );
}

function CheckboxGroup({
  legend,
  options,
  selected,
  onChange,
  hint,
}: {
  legend: string;
  options: readonly string[];
  selected: string[];
  onChange: (next: string[]) => void;
  hint: string;
}) {
  return (
    <fieldset className="space-y-1.5">
      <legend className="text-sm font-medium">{legend}</legend>
      <p className="text-muted-foreground text-xs">{hint}</p>
      <div className="flex flex-wrap gap-x-4 gap-y-1.5 pt-1">
        {options.map((option) => (
          <label key={option} className="flex items-center gap-1.5 text-sm">
            <input
              type="checkbox"
              checked={selected.includes(option)}
              onChange={(event) => {
                onChange(
                  event.target.checked
                    ? [...selected, option]
                    : selected.filter((value) => value !== option),
                );
              }}
            />
            {humanise(option)}
          </label>
        ))}
      </div>
    </fieldset>
  );
}

function NumberField({
  label,
  hint,
  value,
  onChange,
}: {
  label: string;
  hint: string;
  value: number | null;
  onChange: (next: number | null) => void;
}) {
  return (
    <label className="space-y-1.5">
      <span className="text-sm font-medium">{label}</span>
      <input
        type="number"
        min={0}
        step="0.5"
        value={value === null ? '' : String(value)}
        onChange={(event) => {
          onChange(event.target.value === '' ? null : Number(event.target.value));
        }}
        className="border-input bg-background h-9 w-full rounded-md border px-3 text-sm"
      />
      <span className="text-muted-foreground block text-xs">{hint}</span>
    </label>
  );
}

/**
 * The eligibility rule builder.
 *
 * A rule is a conjunction — cadre and category and status and service — and a
 * type is eligible if *any* of its rules admits the person. That is why special
 * casual leave needs two: consultants from engagement, contract staff only past
 * eleven months. One rule with both categories would give consultants the
 * eleven-month wait as well.
 *
 * The whole set posts as one field. Saving rules individually would let a
 * half-edited set admit people nobody intended, for however long the second
 * save took.
 */
export function EligibilityBuilder({
  leaveTypeId,
  initial,
  cadres,
  categories,
  statuses,
  genders,
}: {
  leaveTypeId: string;
  initial: readonly EligibilityDraft[];
  cadres: readonly string[];
  categories: readonly string[];
  statuses: readonly string[];
  genders: readonly string[];
}) {
  const [rules, setRules] = useState<EligibilityDraft[]>(
    initial.length === 0 ? [{ ...EMPTY }] : initial.map((rule) => ({ ...rule })),
  );
  const [state, dispatch] = useActionState<FormState, FormData>(setEligibilityAction, IDLE);

  const update = (index: number, patch: Partial<EligibilityDraft>): void => {
    setRules((current) => current.map((rule, i) => (i === index ? { ...rule, ...patch } : rule)));
  };

  return (
    <form action={dispatch} className="space-y-6">
      <input type="hidden" name="id" value={leaveTypeId} />
      <input type="hidden" name="rules" value={JSON.stringify(rules)} />

      {state.status === 'error' && (
        <div
          role="alert"
          className="border-destructive/40 bg-destructive/5 text-destructive rounded-md border px-4 py-3 text-sm"
        >
          {state.error.message}
        </div>
      )}
      {state.status === 'success' && (
        <div
          role="status"
          className="rounded-md border border-green-600/30 bg-green-50 px-4 py-3 text-sm text-green-900"
        >
          {state.message}
        </div>
      )}

      {rules.map((rule, index) => (
        <div key={index} className="border-border space-y-4 rounded-lg border p-4">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-semibold">Rule {index + 1}</h3>
            {rules.length > 1 && (
              <Button
                type="button"
                variant="ghost"
                onClick={() => {
                  setRules((current) => current.filter((_, i) => i !== index));
                }}
              >
                Remove
              </Button>
            )}
          </div>

          <CheckboxGroup
            legend="Cadres"
            hint="None ticked means any cadre."
            options={cadres}
            selected={rule.cadres}
            onChange={(cadresNext) => {
              update(index, { cadres: cadresNext });
            }}
          />

          <label className="block space-y-1.5">
            <span className="text-sm font-medium">Cadre enforcement</span>
            <select
              value={rule.cadreEnforcement}
              onChange={(event) => {
                update(index, { cadreEnforcement: event.target.value as 'STRICT' | 'PREFERRED' });
              }}
              className="border-input bg-background h-9 w-full rounded-md border px-3 text-sm"
            >
              <option value="STRICT">Strict — no other cadre may apply</option>
              <option value="PREFERRED">Preferred — another cadre may apply with a justification</option>
            </select>
          </label>

          <CheckboxGroup
            legend="Employment categories"
            hint="None ticked means any category."
            options={categories}
            selected={rule.employmentCategories}
            onChange={(next) => {
              update(index, { employmentCategories: next });
            }}
          />

          <CheckboxGroup
            legend="Employment statuses"
            hint="This is what shortens a probationer’s list."
            options={statuses}
            selected={rule.employmentStatuses}
            onChange={(next) => {
              update(index, { employmentStatuses: next });
            }}
          />

          <div className="grid gap-4 md:grid-cols-2">
            <label className="space-y-1.5">
              <span className="text-sm font-medium">Gender</span>
              <select
                value={rule.gender ?? ''}
                onChange={(event) => {
                  update(index, { gender: event.target.value === '' ? null : event.target.value });
                }}
                className="border-input bg-background h-9 w-full rounded-md border px-3 text-sm"
              >
                <option value="">Any</option>
                {genders.map((gender) => (
                  <option key={gender} value={gender}>
                    {humanise(gender)}
                  </option>
                ))}
              </select>
            </label>

            <NumberField
              label="Minimum service (months)"
              hint="Sabbatical needs eighty-four."
              value={rule.minServiceMonths}
              onChange={(next) => {
                update(index, { minServiceMonths: next });
              }}
            />
            <NumberField
              label="Maximum per occurrence (days)"
              hint="One year of sabbatical, fourteen of quarantine."
              value={rule.maxPerEvent}
              onChange={(next) => {
                update(index, { maxPerEvent: next });
              }}
            />
            <NumberField
              label="Career maximum (days)"
              hint="Three years of sabbatical across a career."
              value={rule.maxInCareer}
              onChange={(next) => {
                update(index, { maxInCareer: next });
              }}
            />
            <NumberField
              label="Career maximum (occurrences)"
              hint="Two children, not two days."
              value={rule.maxEventsInCareer}
              onChange={(next) => {
                update(index, { maxEventsInCareer: next });
              }}
            />
            <NumberField
              label="Days worked required in the last year"
              hint="Maternity leave needs a hundred and sixty."
              value={rule.requiresMinDaysWorked}
              onChange={(next) => {
                update(index, { requiresMinDaysWorked: next });
              }}
            />
          </div>

          <label className="block space-y-1.5">
            <span className="text-sm font-medium">Note</span>
            <input
              value={rule.note ?? ''}
              onChange={(event) => {
                update(index, { note: event.target.value === '' ? null : event.target.value });
              }}
              placeholder="Why this rule exists — the clause or assumption behind it"
              className="border-input bg-background h-9 w-full rounded-md border px-3 text-sm"
            />
          </label>
        </div>
      ))}

      <div className="flex gap-2">
        <Button
          type="button"
          variant="secondary"
          onClick={() => {
            setRules((current) => [...current, { ...EMPTY }]);
          }}
        >
          Add a rule
        </Button>
        <Submit />
      </div>
    </form>
  );
}
