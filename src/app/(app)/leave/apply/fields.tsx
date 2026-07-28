'use client';

import { useFormStatus } from 'react-dom';

import { Button } from '@/components/ui/button';

export interface EligibleType {
  readonly code: string;
  readonly name: string;
  readonly allowsHalfDay: boolean;
  readonly requiresDocument: boolean;
  readonly documentRequiredAfterDays: number | null;
  readonly requiresReliever: boolean;
  readonly requiresBond: boolean;
  readonly allowsBackdated: boolean;
  readonly minAdvanceNoticeDays: number | null;
  readonly countsInterveningHolidays: boolean;
  readonly requiresJustification: boolean;
}

export interface Colleague {
  readonly affiliationId: string;
  readonly name: string;
}

/** A document already on file, offered to the applicant by name. */
export interface LibraryDocument {
  readonly id: string;
  readonly label: string;
}

const CONTROL = 'border-input bg-background h-9 w-full rounded-md border px-3 text-sm';
const AREA = 'border-input bg-background w-full rounded-md border px-3 py-2 text-sm';

export function Submit({ label, disabled }: { label: string; disabled?: boolean }) {
  const { pending } = useFormStatus();
  return (
    <Button type="submit" disabled={pending || disabled === true}>
      {pending ? 'Working…' : label}
    </Button>
  );
}

export function Labelled({
  label,
  hint,
  children,
}: {
  label: string;
  hint?: string;
  children: React.ReactNode;
}) {
  return (
    <label className="block space-y-1.5">
      <span className="text-sm font-medium">{label}</span>
      {children}
      {hint !== undefined && <span className="text-muted-foreground block text-xs">{hint}</span>}
    </label>
  );
}

export function TypeAndDates({
  types,
  code,
  onCode,
  fromDate,
  onFrom,
  toDate,
  onTo,
}: {
  types: readonly EligibleType[];
  code: string;
  onCode: (next: string) => void;
  fromDate: string;
  onFrom: (next: string) => void;
  toDate: string;
  onTo: (next: string) => void;
}) {
  const type = types.find((candidate) => candidate.code === code);
  const notice = type?.minAdvanceNoticeDays ?? 0;

  return (
    <>
      <Labelled label="Type" hint={`Only the types you are eligible for today. ${String(types.length)} of them.`}>
        <select
          value={code}
          onChange={(event) => {
            onCode(event.target.value);
          }}
          className={CONTROL}
        >
          {types.map((candidate) => (
            <option key={candidate.code} value={candidate.code}>
              {candidate.name}
            </option>
          ))}
        </select>
      </Labelled>

      {type !== undefined && (
        <p className="text-muted-foreground text-xs">
          {type.countsInterveningHolidays
            ? 'Holidays and weekly offs inside the range are counted for this type.'
            : 'Holidays and weekly offs inside the range are not counted for this type.'}
          {notice > 0 && ` Needs ${String(notice)} days' notice.`}
        </p>
      )}

      <div className="grid gap-4 sm:grid-cols-2">
        <Labelled label="From">
          <input
            type="date"
            value={fromDate}
            onChange={(event) => {
              onFrom(event.target.value);
            }}
            className={CONTROL}
          />
        </Labelled>
        <Labelled label="To">
          <input
            type="date"
            value={toDate}
            min={fromDate}
            onChange={(event) => {
              onTo(event.target.value);
            }}
            className={CONTROL}
          />
        </Labelled>
      </div>
    </>
  );
}

export function HalfDayToggle({
  checked,
  onChange,
}: {
  checked: boolean;
  onChange: (next: boolean) => void;
}) {
  return (
    <div className="space-y-2">
      <label className="flex items-center gap-2 text-sm">
        <input
          type="checkbox"
          checked={checked}
          onChange={(event) => {
            onChange(event.target.checked);
          }}
        />
        Half day
      </label>
      {checked && (
        <Labelled label="Session">
          <select name="halfDaySession" defaultValue="FIRST" className={CONTROL}>
            <option value="FIRST">First half</option>
            <option value="SECOND">Second half</option>
          </select>
        </Labelled>
      )}
    </div>
  );
}

export function RelieverFields({ colleagues }: { colleagues: readonly Colleague[] }) {
  return (
    <>
      <Labelled
        label="Reliever"
        hint="They must be serving, not you, and not themselves away on those dates."
      >
        <select name="relieverAffiliationId" className={CONTROL}>
          <option value="">Choose a colleague</option>
          {colleagues.map((colleague) => (
            <option key={colleague.affiliationId} value={colleague.affiliationId}>
              {colleague.name}
            </option>
          ))}
        </select>
      </Labelled>
      <Labelled label="Handover notes">
        <textarea name="handoverNotes" rows={2} className={AREA} />
      </Labelled>
    </>
  );
}

/**
 * Picks a document already on file, rather than asking for its id.
 *
 * The applicant uploads on the documents screen and chooses here. Typing a UUID
 * was never a real answer: nobody knows one, and an applicant who cannot attach
 * a medical certificate cannot file the sick leave that requires it.
 */
export function DocumentPicker({
  name,
  label,
  hint,
  documents,
}: {
  name: 'documentId' | 'bondDocumentId';
  label: string;
  hint: string;
  documents: readonly LibraryDocument[];
}) {
  return (
    <Labelled
      label={label}
      hint={documents.length === 0 ? 'Nothing on file yet — upload it on the documents screen first.' : hint}
    >
      <select name={name} defaultValue="" className={CONTROL} disabled={documents.length === 0}>
        <option value="">None</option>
        {documents.map((document) => (
          <option key={document.id} value={document.id}>
            {document.label}
          </option>
        ))}
      </select>
    </Labelled>
  );
}

export function DocumentField({
  type,
  documents,
}: {
  type: EligibleType;
  documents: readonly LibraryDocument[];
}) {
  const hint = type.requiresDocument
    ? 'Required for this type.'
    : `Required beyond ${String(type.documentRequiredAfterDays ?? 0)} days.`;

  return (
    <DocumentPicker name="documentId" label="Supporting document" hint={hint} documents={documents} />
  );
}

export function EmergencyFields({
  checked,
  onChange,
}: {
  checked: boolean;
  onChange: (next: boolean) => void;
}) {
  return (
    <>
      <label className="flex items-center gap-2 text-sm">
        <input
          type="checkbox"
          checked={checked}
          onChange={(event) => {
            onChange(event.target.checked);
          }}
        />
        This is an emergency and could not wait for the usual notice
      </label>
      {checked && (
        <Labelled label="What happened">
          <textarea name="emergencyReason" rows={2} className={AREA} />
        </Labelled>
      )}
    </>
  );
}

export { AREA, CONTROL };
