import { ActionForm } from '@/components/action-form';
import { Field, Select, TextInput, humanise } from '@/components/field';
import { Button } from '@/components/ui/button';
import { formatDay } from '@/lib/approval-subjects';
import { isErr } from '@/lib/result';
import { getCurrentActor } from '@/lib/session';
import { PERMISSIONS } from '@/modules/platform/access/api';
import { searchAffiliations } from '@/modules/platform/affiliation/api';
import { DOCUMENT_CATEGORIES, getDocuments } from '@/modules/platform/document/api';
import { getPersonSummaries } from '@/modules/platform/identity/api';

import { ErrorPanel } from '../error-panel';
import { Section } from '../section';

import { uploadDocumentAction } from './actions';

export const dynamic = 'force-dynamic';

const EXPIRY_WORDING: Record<string, string> = {
  VALID: 'valid',
  EXPIRING_SOON: 'expiring soon',
  EXPIRED: 'expired',
  NOT_YET_VALID: 'not yet valid',
  NO_EXPIRY: '',
};

/**
 * The document library, per person.
 *
 * Everything that needs a document — a medical certificate beyond three days of
 * sick leave, a sabbatical bond, a contract with an expiry the job checks —
 * needs a *place to put it* first. Documents hang off a person here; a leave
 * application then refers to one by id.
 *
 * Re-uploading in the same category does not overwrite. It supersedes, and the
 * earlier version stays readable, because what was submitted at the time is the
 * thing an audit asks about.
 */
export default async function DocumentsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const params = await searchParams;
  const actor = await getCurrentActor();
  if (isErr(actor)) return <ErrorPanel error={actor.error} />;

  if (!actor.data.permissions.has(PERMISSIONS.DOCUMENT_READ)) {
    return <ErrorPanel error={{ code: 'PERMISSION_DENIED', message: 'You do not hold document access.' }} />;
  }

  const people = await searchAffiliations(actor.data, { status: 'ACTIVE', pageSize: 300 });
  const affiliations = isErr(people) ? [] : people.data.data;
  const summaries = await getPersonSummaries(
    actor.data,
    affiliations.map((row) => row.personId),
  );
  const nameByPerson = isErr(summaries)
    ? new Map<string, string>()
    : new Map(summaries.data.map((person) => [person.id, person.displayName]));

  // Defaults to the signed-in person, so an employee lands on their own shelf.
  const requested = typeof params.personId === 'string' && params.personId !== '' ? params.personId : null;
  const personId = requested ?? actor.data.personId;

  const documents =
    personId === null ? null : await getDocuments(actor.data, 'person', personId, { includeSuperseded: true });
  const rows = documents === null || isErr(documents) ? [] : documents.data;
  const canUpload = actor.data.permissions.has(PERMISSIONS.DOCUMENT_UPLOAD);

  return (
    <div className="max-w-3xl space-y-8">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Documents</h1>
        <p className="text-muted-foreground mt-1 text-sm">
          Certificates, contracts and bonds. A leave application refers to one of these by id.
        </p>
      </div>

      <form method="get" className="border-border flex flex-wrap items-end gap-4 rounded-lg border p-4">
        <label className="min-w-64 flex-1 space-y-1.5">
          <span className="text-sm font-medium">Whose documents</span>
          <select
            name="personId"
            defaultValue={personId ?? ''}
            className="border-input bg-background h-9 w-full rounded-md border px-3 text-sm"
          >
            <option value="">Choose a person</option>
            {affiliations.map((row) => (
              <option key={row.personId} value={row.personId}>
                {nameByPerson.get(row.personId) ?? row.employeeNumber ?? row.personId}
              </option>
            ))}
          </select>
        </label>
        <Button type="submit" variant="secondary">
          Show
        </Button>
      </form>

      <Section
        title="On file"
        description="Superseded versions are kept and stay readable. Nothing is ever overwritten."
      >
        {rows.length === 0 ? (
          <p className="text-muted-foreground text-sm">Nothing uploaded for this person yet.</p>
        ) : (
          <ul className="divide-border divide-y">
            {rows.map((document) => (
              <li key={document.id} className="py-3 text-sm">
                <div className="flex flex-wrap items-baseline gap-x-3">
                  <a
                    href={`/api/documents/${document.id}`}
                    className="font-medium underline-offset-4 hover:underline"
                  >
                    {document.fileName}
                  </a>
                  <span className="text-muted-foreground text-xs">{humanise(document.category)}</span>
                  <span className="text-muted-foreground text-xs">v{document.version}</span>
                  {document.status !== 'ACTIVE' && (
                    <span className="text-muted-foreground text-xs">{humanise(document.status)}</span>
                  )}
                  {document.isConfidential && <span className="text-xs text-amber-700">confidential</span>}
                  <span className="text-muted-foreground ml-auto text-xs">
                    {Math.max(1, Math.round(document.sizeBytes / 1024))} KB
                  </span>
                </div>
                <p className="text-muted-foreground mt-1 text-xs">
                  Uploaded {formatDay(document.uploadedAt)}
                  {document.expiresOn !== null && (
                    <>
                      {' '}
                      · expires {formatDay(document.expiresOn)}
                      {EXPIRY_WORDING[document.expiry] !== '' && ` (${EXPIRY_WORDING[document.expiry] ?? ''})`}
                    </>
                  )}
                </p>
                <p className="text-muted-foreground mt-0.5 font-mono text-xs">{document.id}</p>
              </li>
            ))}
          </ul>
        )}
      </Section>

      {canUpload && personId !== null && (
        <Section
          title="Upload"
          description="PDF, JPEG, PNG or plain text, up to 5 MB while files live in Postgres for the proof of concept."
        >
          <ActionForm action={uploadDocumentAction} submitLabel="Upload">
            <input type="hidden" name="ownerType" value="person" />
            <input type="hidden" name="ownerId" value={personId} />

            <Field label="File" htmlFor="document-file">
              <input
                id="document-file"
                name="file"
                type="file"
                required
                accept="application/pdf,image/jpeg,image/png,text/plain"
                className="border-input bg-background w-full rounded-md border px-3 py-1.5 text-sm"
              />
            </Field>

            <div className="grid gap-4 sm:grid-cols-2">
              <Field
                label="Category"
                htmlFor="document-category"
                hint="Uploading again in the same category creates the next version."
              >
                <Select id="document-category" name="category" defaultValue="MEDICAL_CERTIFICATE">
                  {DOCUMENT_CATEGORIES.map((category) => (
                    <option key={category} value={category}>
                      {humanise(category)}
                    </option>
                  ))}
                </Select>
              </Field>
              <Field label="Expires on" htmlFor="document-expires" hint="The expiry job notifies before this date.">
                <TextInput id="document-expires" name="expiresOn" type="date" />
              </Field>
            </div>

            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" name="isConfidential" />
              Confidential — visible only to roles explicitly allowed
            </label>
          </ActionForm>
        </Section>
      )}
    </div>
  );
}
