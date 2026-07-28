'use client';

import { useActionState, useState } from 'react';

import { IDLE, type FormState } from '@/components/action-form';

import { previewLeaveAction, submitLeaveAction, type PreviewState } from '../actions';

import {
  AREA,
  CONTROL,
  DocumentField,
  DocumentPicker,
  EmergencyFields,
  HalfDayToggle,
  Labelled,
  RelieverFields,
  Submit,
  TypeAndDates,
  type Colleague,
  type EligibleType,
  type LibraryDocument,
} from './fields';
import { Panel } from './panel';

export type { Colleague, EligibleType, LibraryDocument };

function Outcome({ state }: { state: FormState }) {
  if (state.status === 'error') {
    return (
      <div
        role="alert"
        className="border-destructive/40 bg-destructive/5 text-destructive rounded-md border px-4 py-3 text-sm"
      >
        <p className="font-medium">{state.error.message}</p>
        {state.error.details !== undefined && (
          <ul className="mt-2 list-disc space-y-1 pl-5">
            {state.error.details.map((detail, index) => (
              <li key={index}>
                {detail.message}
                {detail.clause !== undefined && (
                  <span className="text-muted-foreground"> ({detail.clause})</span>
                )}
              </li>
            ))}
          </ul>
        )}
      </div>
    );
  }

  if (state.status === 'success') {
    return (
      <div
        role="status"
        className="rounded-md border border-green-600/30 bg-green-50 px-4 py-3 text-sm text-green-900"
      >
        {state.message}
      </div>
    );
  }

  return null;
}

/**
 * Apply for leave, with the panel that updates as the dates change.
 *
 * Two forms over one set of fields. The first previews — it writes nothing, so
 * an applicant can move the dates as often as they like — and the second
 * submits, and stays disabled until the preview comes back clear. That ordering
 * is the PRD's requirement: the overflow plan and the excluded holidays are on
 * the screen before the submit button, not after.
 *
 * Split across three files rather than one. The single-file version was large
 * enough that the build's parser ran out of zone memory outright, which is a
 * blunt reminder that a component doing this much should be several.
 */
export function ApplyForm({
  affiliationId,
  types,
  colleagues,
  documents,
  today,
}: {
  affiliationId: string;
  types: readonly EligibleType[];
  colleagues: readonly Colleague[];
  documents: readonly LibraryDocument[];
  today: string;
}) {
  const [code, setCode] = useState(types[0]?.code ?? '');
  const [fromDate, setFromDate] = useState(today);
  const [toDate, setToDate] = useState(today);
  const [isHalfDay, setIsHalfDay] = useState(false);
  const [isEmergency, setIsEmergency] = useState(false);

  const [preview, runPreview] = useActionState<PreviewState, FormData>(previewLeaveAction, {
    status: 'idle',
  });
  const [submitState, submit] = useActionState<FormState, FormData>(submitLeaveAction, IDLE);

  const type = types.find((candidate) => candidate.code === code);
  const ready = preview.status === 'ready' && preview.preview.ok;
  const wantsDocument =
    type !== undefined && (type.requiresDocument || type.documentRequiredAfterDays !== null);
  const wantsJustification = preview.status === 'ready' && preview.preview.requiresJustification;
  const wantsBond = type?.requiresBond === true;

  const hidden = (
    <>
      <input type="hidden" name="affiliationId" value={affiliationId} />
      <input type="hidden" name="leaveTypeCode" value={code} />
      <input type="hidden" name="fromDate" value={fromDate} />
      <input type="hidden" name="toDate" value={toDate} />
      {isHalfDay && <input type="hidden" name="isHalfDay" value="on" />}
      {isEmergency && <input type="hidden" name="isEmergency" value="on" />}
    </>
  );

  return (
    <div className="grid gap-8 lg:grid-cols-[minmax(0,1fr)_360px]">
      <form action={submit} className="space-y-6">
        {hidden}

        <div className="border-border space-y-4 rounded-lg border p-6">
          <h2 className="text-lg font-semibold tracking-tight">The leave</h2>

          <TypeAndDates
            types={types}
            code={code}
            onCode={setCode}
            fromDate={fromDate}
            onFrom={(next) => {
              setFromDate(next);
              if (next > toDate) setToDate(next);
            }}
            toDate={toDate}
            onTo={setToDate}
          />

          {type?.allowsHalfDay === true && fromDate === toDate && (
            <HalfDayToggle checked={isHalfDay} onChange={setIsHalfDay} />
          )}

          <Labelled label="Reason">
            <textarea name="reason" rows={3} className={AREA} />
          </Labelled>

          <Labelled label="Contact while away">
            <input name="contactDuringLeave" placeholder="A number that will reach you" className={CONTROL} />
          </Labelled>
        </div>

        <div className="border-border space-y-4 rounded-lg border p-6">
          <h2 className="text-lg font-semibold tracking-tight">What this type asks for</h2>

          {type?.requiresReliever === true && <RelieverFields colleagues={colleagues} />}
          {wantsDocument && type !== undefined && <DocumentField type={type} documents={documents} />}

          {wantsBond && (
            <DocumentPicker
              name="bondDocumentId"
              label="Bond document"
              hint="The service obligation this leave is granted against."
              documents={documents}
            />
          )}

          {wantsJustification && (
            <Labelled label="Justification">
              <textarea
                name="justification"
                rows={2}
                placeholder="This type is intended for the other cadre. Say why you need it."
                className={AREA}
              />
            </Labelled>
          )}

          <EmergencyFields checked={isEmergency} onChange={setIsEmergency} />

          {wantsBond && (
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" name="externalAssignment" />
              I hold an external fellowship or assignment (this changes the approval route)
            </label>
          )}
        </div>

        <Outcome state={submitState} />

        <Submit label="Submit for approval" disabled={!ready} />
        {!ready && (
          <p className="text-muted-foreground text-xs">
            Check the dates first — the panel has to come back clear before this can be submitted.
          </p>
        )}
      </form>

      <div className="space-y-4">
        <form action={runPreview} className="border-border rounded-lg border p-4">
          {hidden}
          <Submit label="Check these dates" />
        </form>

        {preview.status === 'error' && (
          <div
            role="alert"
            className="border-destructive/40 bg-destructive/5 text-destructive rounded-lg border px-4 py-3 text-sm"
          >
            {preview.message}
          </div>
        )}

        {preview.status === 'ready' && <Panel preview={preview.preview} />}
      </div>
    </div>
  );
}
