import Link from 'next/link';

import { ActionForm } from '@/components/action-form';
import { EnumSelect, Field, TextInput, humanise } from '@/components/field';
import { isErr } from '@/lib/result';
import { getCurrentActor } from '@/lib/session';
import { PERMISSIONS } from '@/modules/platform/access/api';
import { CADRES } from '@/modules/platform/affiliation/api';
import { getDesignations, getGrades } from '@/modules/platform/organisation/api';

import { ErrorPanel } from '../../error-panel';
import { Disclosure, Section } from '../../section';
import { createDesignationAction, setApprovingAuthorityAction } from '../actions';

export const dynamic = 'force-dynamic';

export default async function DesignationsPage() {
  const actor = await getCurrentActor();
  if (isErr(actor)) return <ErrorPanel error={actor.error} />;

  const [designations, grades] = await Promise.all([
    getDesignations(actor.data, true),
    getGrades(actor.data, true),
  ]);
  if (isErr(designations)) return <ErrorPanel error={designations.error} />;
  if (isErr(grades)) return <ErrorPanel error={grades.error} />;

  const byId = new Map(designations.data.map((row) => [row.id, row]));
  const gradeById = new Map(grades.data.map((row) => [row.id, row]));
  const canManage = actor.data.permissions.has(PERMISSIONS.DESIGNATION_MANAGE);

  const unmapped = designations.data.filter((row) => row.approvingAuthorityDesignationId === null);

  return (
    <div className="space-y-8">
      <div>
        <Link href="/organisation" className="text-muted-foreground text-sm underline-offset-4 hover:underline">
          ← Organisation
        </Link>
        <h1 className="mt-2 text-2xl font-semibold tracking-tight">Designations</h1>
        <p className="text-muted-foreground mt-1 text-sm">
          The approving-authority column encodes Leave Policy 3.3 and is the primary input to approval routing.
          It maps <em>posts</em> to posts, not people, so it survives every transfer and resignation.
        </p>
      </div>

      {unmapped.length > 0 && (
        <div className="rounded-lg border border-amber-500/40 bg-amber-50 px-6 py-4 text-sm text-amber-900">
          <p className="font-medium">
            {unmapped.length} {unmapped.length === 1 ? 'designation has' : 'designations have'} no explicit
            approving authority.
          </p>
          <p className="mt-1">
            That is expected and handled: they route to the head of the applicant’s org unit, and to the parent
            unit’s head if the applicant is that head (ASM-13). Mapping them explicitly here overrides the
            fallback.
          </p>
        </div>
      )}

      <Section title="Designation master">
        {designations.data.length === 0 ? (
          <p className="text-muted-foreground text-sm">
            None yet. Run <code>pnpm seed</code> to load the designations and the Policy 3.3 mapping.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-muted/40 text-muted-foreground text-left text-xs uppercase">
                <tr>
                  <th className="px-3 py-2 font-medium">Code</th>
                  <th className="px-3 py-2 font-medium">Designation</th>
                  <th className="px-3 py-2 font-medium">Cadre</th>
                  <th className="px-3 py-2 font-medium">Grade</th>
                  <th className="px-3 py-2 font-medium">Approving authority</th>
                  <th className="px-3 py-2 font-medium">Status</th>
                </tr>
              </thead>
              <tbody className="divide-border divide-y">
                {designations.data.map((designation) => {
                  const authority =
                    designation.approvingAuthorityDesignationId === null
                      ? null
                      : (byId.get(designation.approvingAuthorityDesignationId) ?? null);

                  return (
                    <tr key={designation.id} className={designation.status === 'INACTIVE' ? 'opacity-60' : ''}>
                      <td className="px-3 py-2 font-mono text-xs">{designation.code}</td>
                      <td className="px-3 py-2 font-medium">{designation.name}</td>
                      <td className="px-3 py-2">{humanise(designation.cadre)}</td>
                      <td className="text-muted-foreground px-3 py-2">
                        {designation.gradeId === null
                          ? '—'
                          : (gradeById.get(designation.gradeId)?.name ?? '—')}
                      </td>
                      <td className="px-3 py-2">
                        {authority === null ? (
                          <span className="text-muted-foreground italic">
                            org unit head (ASM-13 fallback)
                          </span>
                        ) : (
                          authority.name
                        )}
                      </td>
                      <td className="text-muted-foreground px-3 py-2">{humanise(designation.status)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Section>

      {canManage && (
        <Section title="Maintain designations">
          <div className="space-y-2">
            <Disclosure summary="Set the approving authority (Leave Policy 3.3)">
              <p className="text-muted-foreground mb-4 text-xs">
                A mapping that loops is refused: a leave request that routes in a circle never reaches a
                decision, and nobody notices until someone chases their own approval.
              </p>
              <ActionForm action={setApprovingAuthorityAction} submitLabel="Save mapping">
                <div className="grid gap-4 sm:grid-cols-2">
                  <Field label="Designation" htmlFor="designationId">
                    <select
                      id="designationId"
                      name="designationId"
                      required
                      className="border-input bg-background h-9 w-full rounded-md border px-3 text-sm"
                    >
                      {designations.data.map((row) => (
                        <option key={row.id} value={row.id}>
                          {row.name}
                        </option>
                      ))}
                    </select>
                  </Field>
                  <Field
                    label="Approved by"
                    htmlFor="approvingAuthorityDesignationId"
                    hint="Blank falls back to the org unit head (ASM-13)"
                  >
                    <select
                      id="approvingAuthorityDesignationId"
                      name="approvingAuthorityDesignationId"
                      defaultValue=""
                      className="border-input bg-background h-9 w-full rounded-md border px-3 text-sm"
                    >
                      <option value="">(org unit head — ASM-13 fallback)</option>
                      {designations.data.map((row) => (
                        <option key={row.id} value={row.id}>
                          {row.name}
                        </option>
                      ))}
                    </select>
                  </Field>
                </div>
              </ActionForm>
            </Disclosure>

            <Disclosure summary="Create a designation">
              <ActionForm action={createDesignationAction} submitLabel="Create designation">
                <div className="grid gap-4 sm:grid-cols-3">
                  <Field label="Code" htmlFor="designationCode">
                    <TextInput id="designationCode" name="code" required maxLength={30} className="font-mono" />
                  </Field>
                  <Field label="Name" htmlFor="designationName">
                    <TextInput id="designationName" name="name" required maxLength={160} />
                  </Field>
                  <Field label="Cadre" htmlFor="designationCadre" hint="Drives most leave rules">
                    <EnumSelect id="designationCadre" name="cadre" options={CADRES} defaultValue="TEACHING" />
                  </Field>
                  <Field label="Grade" htmlFor="designationGrade">
                    <select
                      id="designationGrade"
                      name="gradeId"
                      defaultValue=""
                      className="border-input bg-background h-9 w-full rounded-md border px-3 text-sm"
                    >
                      <option value="">Not set</option>
                      {grades.data.map((grade) => (
                        <option key={grade.id} value={grade.id}>
                          {grade.name}
                        </option>
                      ))}
                    </select>
                  </Field>
                  <Field label="Approved by" htmlFor="newAuthority">
                    <select
                      id="newAuthority"
                      name="approvingAuthorityDesignationId"
                      defaultValue=""
                      className="border-input bg-background h-9 w-full rounded-md border px-3 text-sm"
                    >
                      <option value="">(org unit head — ASM-13 fallback)</option>
                      {designations.data.map((row) => (
                        <option key={row.id} value={row.id}>
                          {row.name}
                        </option>
                      ))}
                    </select>
                  </Field>
                  <Field label="Sort order" htmlFor="sortOrder">
                    <TextInput id="sortOrder" name="sortOrder" type="number" min={0} defaultValue={0} />
                  </Field>
                  <Field label="Academic post?" htmlFor="isAcademic" className="sm:col-span-3">
                    <label className="flex items-center gap-2 text-sm">
                      <input id="isAcademic" name="isAcademic" type="checkbox" />
                      Counts as an academic post
                    </label>
                  </Field>
                </div>
              </ActionForm>
            </Disclosure>
          </div>
        </Section>
      )}
    </div>
  );
}
