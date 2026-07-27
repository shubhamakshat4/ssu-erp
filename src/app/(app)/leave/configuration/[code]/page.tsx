import Link from 'next/link';
import { notFound } from 'next/navigation';

import { ActionForm } from '@/components/action-form';
import { EnumSelect, Field, Select, TextInput } from '@/components/field';
import { isErr } from '@/lib/result';
import { getCurrentActor } from '@/lib/session';
import {
  CREDIT_METHODS,
  ENTITLEMENT_SOURCES,
  LAPSE_RULES,
  LEAVE_TYPE_STATUSES,
  OVERFLOW_BEHAVIOURS,
  PRORATION_METHODS,
  getLeaveType,
  getLeaveTypes,
} from '@/modules/business/leave/api';
import { PERMISSIONS } from '@/modules/platform/access/api';
import {
  AFFILIATION_STATUSES,
  CADRES,
  EMPLOYMENT_CATEGORIES,
} from '@/modules/platform/affiliation/api';
import { GENDERS } from '@/modules/platform/identity/api';

import { ErrorPanel } from '../../../error-panel';
import { Section } from '../../../section';
import { updateLeaveTypeAction } from '../actions';
import { EligibilityBuilder } from '../eligibility-builder';

export const dynamic = 'force-dynamic';

function Check({
  name,
  label,
  hint,
  defaultChecked,
  disabled,
}: {
  name: string;
  label: string;
  hint: string;
  defaultChecked: boolean;
  disabled: boolean;
}) {
  return (
    <div className="flex items-start gap-2.5">
      <input
        id={name}
        type="checkbox"
        name={name}
        defaultChecked={defaultChecked}
        disabled={disabled}
        className="mt-1"
      />
      <div>
        <label htmlFor={name} className="block text-sm font-medium">
          {label}
        </label>
        <span className="text-muted-foreground block text-xs">{hint}</span>
      </div>
    </div>
  );
}

export default async function LeaveTypePage({ params }: { params: Promise<{ code: string }> }) {
  const { code } = await params;
  const actor = await getCurrentActor();
  if (isErr(actor)) return <ErrorPanel error={actor.error} />;

  const [type, all] = await Promise.all([
    getLeaveType(actor.data, code.toUpperCase()),
    getLeaveTypes(actor.data, { includeInactive: true }),
  ]);
  if (isErr(type)) {
    if (type.error.code === 'NOT_FOUND') notFound();
    return <ErrorPanel error={type.error} />;
  }
  if (isErr(all)) return <ErrorPanel error={all.error} />;

  const config = type.data;
  const readOnly = !actor.data.permissions.has(PERMISSIONS.LEAVE_TYPE_MANAGE);
  const num = (value: number | null): string => (value === null ? '' : String(value));

  return (
    <div className="max-w-4xl space-y-8">
      <div>
        <Link
          href="/leave/configuration"
          className="text-muted-foreground text-sm underline-offset-4 hover:underline"
        >
          ← Leave configuration
        </Link>
        <h1 className="mt-2 text-2xl font-semibold tracking-tight">
          {config.name} <span className="text-muted-foreground font-mono text-lg">{config.code}</span>
        </h1>
        <p className="text-muted-foreground mt-1 text-sm">
          {readOnly
            ? 'You may read the rules for this type but not change them.'
            : 'Every field here is a rule. Changing one takes effect on the next application validated.'}
        </p>
      </div>

      <Section title="The rules" description="The code cannot be changed: fallback chains and the seed refer to it.">
        <ActionForm action={updateLeaveTypeAction} submitLabel="Save rules">
          <input type="hidden" name="id" value={config.id} />

          <div className="grid gap-4 md:grid-cols-2">
            <Field label="Name" htmlFor="name">
              <TextInput id="name" name="name" defaultValue={config.name} disabled={readOnly} required />
            </Field>
            <Field label="Short name" htmlFor="shortName">
              <TextInput
                id="shortName"
                name="shortName"
                defaultValue={config.shortName}
                disabled={readOnly}
                required
              />
            </Field>
            <Field label="Sort order" htmlFor="sortOrder" hint="Where it appears in the applicant’s list.">
              <TextInput
                id="sortOrder"
                name="sortOrder"
                type="number"
                defaultValue={config.sortOrder}
                disabled={readOnly}
              />
            </Field>
            <Field label="Status" htmlFor="status">
              <EnumSelect
                id="status"
                name="status"
                options={LEAVE_TYPE_STATUSES}
                defaultValue={config.status}
                disabled={readOnly}
              />
            </Field>
            <Field
              label="Policy family"
              htmlFor="familyCode"
              hint="Groups sub-types the policy names as one — academic leave and on duty are both ODL."
            >
              <TextInput
                id="familyCode"
                name="familyCode"
                defaultValue={config.familyCode ?? ''}
                disabled={readOnly}
              />
            </Field>
          </div>

          <h3 className="border-border border-t pt-4 text-sm font-semibold">Entitlement</h3>
          <div className="grid gap-4 md:grid-cols-2">
            <Field label="Entitlement source" htmlFor="entitlementSource">
              <EnumSelect
                id="entitlementSource"
                name="entitlementSource"
                options={ENTITLEMENT_SOURCES}
                defaultValue={config.entitlementSource}
                disabled={readOnly}
              />
            </Field>
            <Field label="Credit method" htmlFor="creditMethod">
              <EnumSelect
                id="creditMethod"
                name="creditMethod"
                options={CREDIT_METHODS}
                defaultValue={config.creditMethod}
                disabled={readOnly}
              />
            </Field>
            <Field label="Days per year" htmlFor="entitlementDays" hint="Blank where the entitlement is accrued or set case by case.">
              <TextInput
                id="entitlementDays"
                name="entitlementDays"
                type="number"
                step="0.5"
                defaultValue={num(config.entitlementDays)}
                disabled={readOnly}
              />
            </Field>
            <Field
              label="Proration method"
              htmlFor="prorationMethod"
              hint="Joining on or before the 15th credits a full month, on or after the 16th a half (ASM-18)."
            >
              <EnumSelect
                id="prorationMethod"
                name="prorationMethod"
                options={PRORATION_METHODS}
                defaultValue={config.prorationMethod}
                disabled={readOnly}
              />
            </Field>
            <Field
              label="Accrual divisor — teaching"
              htmlFor="divisorTeaching"
              hint="Working days in the month divided by this."
            >
              <TextInput
                id="divisorTeaching"
                name="divisorTeaching"
                type="number"
                defaultValue={num(config.accrualDivisorByCadre?.TEACHING ?? null)}
                disabled={readOnly}
              />
            </Field>
            <Field label="Accrual divisor — non-teaching" htmlFor="divisorNonTeaching" hint="Likewise.">
              <TextInput
                id="divisorNonTeaching"
                name="divisorNonTeaching"
                type="number"
                defaultValue={num(config.accrualDivisorByCadre?.NON_TEACHING ?? null)}
                disabled={readOnly}
              />
            </Field>
          </div>
          <Check
            name="prorateOnJoining"
            label="Pro-rate on joining"
            hint="A mid-year joiner receives part of the year’s entitlement."
            defaultChecked={config.prorateOnJoining}
            disabled={readOnly}
          />

          <h3 className="border-border border-t pt-4 text-sm font-semibold">Counting days</h3>
          <Check
            name="countsInterveningHolidays"
            label="Count intervening holidays"
            hint="The single most consequential setting here: the same dates cost a different number of days depending on it."
            defaultChecked={config.countsInterveningHolidays}
            disabled={readOnly}
          />
          <Check
            name="allowsPrefixSuffixHolidays"
            label="May be prefixed or suffixed by a holiday"
            hint="Whether the leave may start or end adjacent to a holiday."
            defaultChecked={config.allowsPrefixSuffixHolidays}
            disabled={readOnly}
          />
          <Check
            name="allowsHalfDay"
            label="Half days permitted"
            hint="First or second session, deducting half a day (ASM-17)."
            defaultChecked={config.allowsHalfDay}
            disabled={readOnly}
          />

          <h3 className="border-border border-t pt-4 text-sm font-semibold">Limits and overflow</h3>
          <div className="grid gap-4 md:grid-cols-2">
            <Field
              label="Maximum consecutive days"
              htmlFor="maxConsecutiveDays"
              hint="Blank means no limit. Casual leave is three."
            >
              <TextInput
                id="maxConsecutiveDays"
                name="maxConsecutiveDays"
                type="number"
                defaultValue={num(config.maxConsecutiveDays)}
                disabled={readOnly}
              />
            </Field>
            <Field
              label="Beyond the limit"
              htmlFor="overflowBehaviour"
              hint="LWP charges the excess to the fallback chain; reject refuses the application outright."
            >
              <EnumSelect
                id="overflowBehaviour"
                name="overflowBehaviour"
                options={OVERFLOW_BEHAVIOURS}
                defaultValue={config.overflowBehaviour}
                disabled={readOnly}
              />
            </Field>
            <Field
              label="Falls back to"
              htmlFor="fallbackLeaveTypeCode"
              hint="Where unmet days go when the balance runs out. Blank ends the chain."
            >
              <Select
                id="fallbackLeaveTypeCode"
                name="fallbackLeaveTypeCode"
                defaultValue={config.fallbackLeaveTypeCode ?? ''}
                disabled={readOnly}
              >
                <option value="">Nothing — the chain ends here</option>
                {all.data
                  .filter((other) => other.code !== config.code)
                  .map((other) => (
                    <option key={other.id} value={other.code}>
                      {other.code} — {other.name}
                    </option>
                  ))}
              </Select>
            </Field>
            <Field
              label="Approval workflow"
              htmlFor="approvalWorkflowCode"
              hint="The workflow code in the approval engine."
            >
              <TextInput
                id="approvalWorkflowCode"
                name="approvalWorkflowCode"
                defaultValue={config.approvalWorkflowCode ?? ''}
                disabled={readOnly}
              />
            </Field>
          </div>
          <Check
            name="allowsAuthorityOverride"
            label="The approving authority may exercise discretion beyond the limit"
            hint="ASM-08 — a recorded act on the approval screen, not a silent default."
            defaultChecked={config.allowsAuthorityOverride}
            disabled={readOnly}
          />

          <h3 className="border-border border-t pt-4 text-sm font-semibold">Carry forward, lapse, encashment</h3>
          <div className="grid gap-4 md:grid-cols-2">
            <Field label="Maximum accumulation" htmlFor="maxAccumulation" hint="Sick leave caps at thirty, earned at a hundred and twenty.">
              <TextInput
                id="maxAccumulation"
                name="maxAccumulation"
                type="number"
                step="0.5"
                defaultValue={num(config.maxAccumulation)}
                disabled={readOnly}
              />
            </Field>
            <Field label="Lapses" htmlFor="lapseOn">
              <EnumSelect
                id="lapseOn"
                name="lapseOn"
                options={LAPSE_RULES}
                defaultValue={config.lapseOn}
                disabled={readOnly}
              />
            </Field>
            <Field label="Lapses after (days)" htmlFor="lapseAfterDays" hint="Comp off expires this long after it is earned.">
              <TextInput
                id="lapseAfterDays"
                name="lapseAfterDays"
                type="number"
                defaultValue={num(config.lapseAfterDays)}
                disabled={readOnly}
              />
            </Field>
            <Field label="Minimum service to encash (years)" htmlFor="encashmentMinServiceYears">
              <TextInput
                id="encashmentMinServiceYears"
                name="encashmentMinServiceYears"
                type="number"
                defaultValue={num(config.encashmentMinServiceYears)}
                disabled={readOnly}
              />
            </Field>
            <Field
              label="Only balance accrued from"
              htmlFor="encashableAccruedFrom"
              hint="ASM-04 — the 2025 clause governs which days are encashable, not when the clock starts."
            >
              <TextInput
                id="encashableAccruedFrom"
                name="encashableAccruedFrom"
                type="date"
                defaultValue={config.encashableAccruedFrom?.toISOString().slice(0, 10) ?? ''}
                disabled={readOnly}
              />
            </Field>
          </div>
          <Check
            name="carryForward"
            label="Carries forward to the next year"
            hint="Untaken days survive 31 December, up to the accumulation cap."
            defaultChecked={config.carryForward}
            disabled={readOnly}
          />
          <Check
            name="encashable"
            label="Encashable"
            hint="May be paid out on settlement."
            defaultChecked={config.encashable}
            disabled={readOnly}
          />

          <h3 className="border-border border-t pt-4 text-sm font-semibold">Applying</h3>
          <div className="grid gap-4 md:grid-cols-2">
            <Field label="Minimum notice (days)" htmlFor="minAdvanceNoticeDays" hint="Casual one day, earned seven.">
              <TextInput
                id="minAdvanceNoticeDays"
                name="minAdvanceNoticeDays"
                type="number"
                defaultValue={num(config.minAdvanceNoticeDays)}
                disabled={readOnly}
              />
            </Field>
            <Field
              label="Document required beyond (days)"
              htmlFor="documentRequiredAfterDays"
              hint="Sick leave beyond three days needs a certificate even though shorter spells do not."
            >
              <TextInput
                id="documentRequiredAfterDays"
                name="documentRequiredAfterDays"
                type="number"
                defaultValue={num(config.documentRequiredAfterDays)}
                disabled={readOnly}
              />
            </Field>
          </div>
          <Check
            name="isPaid"
            label="Paid"
            hint="Unpaid leave still consumes calendar days but not salary."
            defaultChecked={config.isPaid}
            disabled={readOnly}
          />
          <Check
            name="deductsFromBalance"
            label="Deducts from a balance"
            hint="Quarantine leave is granted over and above every other entitlement (ASM-06)."
            defaultChecked={config.deductsFromBalance}
            disabled={readOnly}
          />
          <Check
            name="requiresDocument"
            label="Always requires a document"
            hint="Separate from the threshold above."
            defaultChecked={config.requiresDocument}
            disabled={readOnly}
          />
          <Check
            name="requiresReliever"
            label="Requires a reliever"
            hint="Someone must cover the duties, with handover notes."
            defaultChecked={config.requiresReliever}
            disabled={readOnly}
          />
          <Check
            name="allowsBackdated"
            label="May be filed retrospectively"
            hint="Sick and quarantine leave, with a certificate."
            defaultChecked={config.allowsBackdated}
            disabled={readOnly}
          />
          <Check
            name="requiresBond"
            label="Requires a bond"
            hint="Sabbatical and study leave."
            defaultChecked={config.requiresBond}
            disabled={readOnly}
          />
        </ActionForm>
      </Section>

      <Section
        title="Who may take it"
        description="A person is eligible if any one rule admits them. Several rules let one type admit two groups on different terms."
      >
        {readOnly ? (
          <ul className="space-y-3 text-sm">
            {config.eligibility.map((rule) => (
              <li key={rule.id} className="border-border rounded-md border px-4 py-3">
                <p>
                  {rule.cadres.length === 0 ? 'Any cadre' : rule.cadres.join(', ')}
                  {rule.cadreEnforcement === 'PREFERRED' && ' (others with a justification)'} ·{' '}
                  {rule.employmentCategories.length === 0 ? 'any category' : rule.employmentCategories.join(', ')} ·{' '}
                  {rule.employmentStatuses.length === 0 ? 'any status' : rule.employmentStatuses.join(', ')}
                </p>
                {rule.note !== null && <p className="text-muted-foreground mt-1 text-xs">{rule.note}</p>}
              </li>
            ))}
          </ul>
        ) : (
          <EligibilityBuilder
            leaveTypeId={config.id}
            initial={config.eligibility.map((rule) => ({
              cadres: [...rule.cadres],
              cadreEnforcement: rule.cadreEnforcement,
              employmentCategories: [...rule.employmentCategories],
              employmentStatuses: [...rule.employmentStatuses],
              minServiceMonths: rule.minServiceMonths,
              gender: rule.gender,
              maxInCareer: rule.maxInCareer,
              maxEventsInCareer: rule.maxEventsInCareer,
              maxPerEvent: rule.maxPerEvent,
              requiresMinDaysWorked: rule.requiresMinDaysWorked,
              note: rule.note,
            }))}
            cadres={CADRES}
            categories={EMPLOYMENT_CATEGORIES}
            statuses={AFFILIATION_STATUSES}
            genders={GENDERS}
          />
        )}
      </Section>
    </div>
  );
}
