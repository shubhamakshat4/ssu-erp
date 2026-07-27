import Link from 'next/link';

import { ActionForm } from '@/components/action-form';
import { Field, Select, TextInput } from '@/components/field';
import { isErr } from '@/lib/result';
import { getCurrentActor } from '@/lib/session';
import { getCombinationMatrix, getLeaveTypes } from '@/modules/business/leave/api';
import { PERMISSIONS } from '@/modules/platform/access/api';

import { ErrorPanel } from '../../../error-panel';
import { Section } from '../../../section';
import { setCombinationAction } from '../actions';

export const dynamic = 'force-dynamic';

export default async function CombinationMatrixPage() {
  const actor = await getCurrentActor();
  if (isErr(actor)) return <ErrorPanel error={actor.error} />;

  const [matrix, types] = await Promise.all([
    getCombinationMatrix(actor.data),
    getLeaveTypes(actor.data, {}),
  ]);
  if (isErr(matrix)) return <ErrorPanel error={matrix.error} />;
  if (isErr(types)) return <ErrorPanel error={types.error} />;

  const canManage = actor.data.permissions.has(PERMISSIONS.LEAVE_TYPE_MANAGE);
  const cells = new Map(matrix.data.cells.map((cell) => [`${cell.aCode}|${cell.bCode}`, cell]));
  const prohibited = matrix.data.cells.filter((cell) => !cell.isAllowed && cell.aCode < cell.bCode);

  return (
    <div className="space-y-8">
      <div>
        <Link
          href="/leave/configuration"
          className="text-muted-foreground text-sm underline-offset-4 hover:underline"
        >
          ← Leave configuration
        </Link>
        <h1 className="mt-2 text-2xl font-semibold tracking-tight">Combination matrix</h1>
        <p className="text-muted-foreground mt-1 text-sm">
          Which leave types may abut or overlap. One rule per pair, shown in both cells — the grid is
          symmetric because there is one row behind each pair of squares, not two that could disagree.
        </p>
      </div>

      <div className="border-border overflow-x-auto rounded-lg border">
        <table className="text-sm">
          <thead>
            <tr>
              <th className="bg-muted/40 text-muted-foreground sticky left-0 px-3 py-2 text-left text-xs uppercase">
                Type
              </th>
              {matrix.data.codes.map((code) => (
                <th key={code} className="text-muted-foreground px-2 py-2 font-mono text-xs font-medium">
                  {code}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-border divide-y">
            {matrix.data.codes.map((rowCode) => (
              <tr key={rowCode}>
                <th className="bg-muted/20 sticky left-0 px-3 py-2 text-left font-mono text-xs font-medium">
                  {rowCode}
                </th>
                {matrix.data.codes.map((columnCode) => {
                  if (rowCode === columnCode) {
                    return (
                      <td key={columnCode} className="bg-muted/40 px-2 py-2 text-center text-xs">
                        —
                      </td>
                    );
                  }
                  const cell = cells.get(`${rowCode}|${columnCode}`);
                  const allowed = cell?.isAllowed ?? true;
                  return (
                    <td
                      key={columnCode}
                      title={cell?.note ?? (allowed ? 'Permitted (no rule recorded)' : 'Prohibited')}
                      className={`px-2 py-2 text-center text-xs ${
                        allowed
                          ? cell?.isDefault === true
                            ? 'text-muted-foreground'
                            : 'text-green-700'
                          : 'bg-destructive/10 text-destructive font-semibold'
                      }`}
                    >
                      {allowed ? '✓' : '✗'}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <p className="text-muted-foreground text-xs">
        A grey tick is the default — no rule recorded, so the pair is permitted. A green tick is a rule that
        says so explicitly.
      </p>

      <Section title="Prohibited pairs" description="The rules that stop an application, stated once each.">
        {prohibited.length === 0 ? (
          <p className="text-muted-foreground text-sm">No pair is prohibited.</p>
        ) : (
          <ul className="space-y-2 text-sm">
            {prohibited.map((cell) => (
              <li key={`${cell.aCode}-${cell.bCode}`}>
                <span className="font-mono text-xs">
                  {cell.aCode} + {cell.bCode}
                </span>
                {cell.note !== null && <span className="text-muted-foreground"> — {cell.note}</span>}
              </li>
            ))}
          </ul>
        )}
      </Section>

      {canManage && (
        <Section
          title="Change a pair"
          description="Setting a pair either way round changes the same rule; the opposite cell moves with it."
        >
          <ActionForm action={setCombinationAction} submitLabel="Save rule">
            <div className="grid gap-4 md:grid-cols-2">
              <Field label="Leave type" htmlFor="aCode">
                <Select id="aCode" name="aCode" required>
                  {types.data.map((type) => (
                    <option key={type.id} value={type.code}>
                      {type.code} — {type.name}
                    </option>
                  ))}
                </Select>
              </Field>
              <Field label="Combined with" htmlFor="bCode">
                <Select id="bCode" name="bCode" required>
                  {types.data.map((type) => (
                    <option key={type.id} value={type.code}>
                      {type.code} — {type.name}
                    </option>
                  ))}
                </Select>
              </Field>
              <Field label="May they be combined?" htmlFor="isAllowed">
                <Select id="isAllowed" name="isAllowed" defaultValue="false">
                  <option value="true">Yes</option>
                  <option value="false">No</option>
                </Select>
              </Field>
              <Field label="Note" htmlFor="note" hint="The clause or condition behind the rule.">
                <TextInput id="note" name="note" placeholder="Permitted with a medical certificate" />
              </Field>
            </div>
          </ActionForm>
        </Section>
      )}
    </div>
  );
}
