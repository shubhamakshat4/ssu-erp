import { humanise } from '@/components/field';
import { Button } from '@/components/ui/button';

export interface UnitOption {
  readonly id: string;
  readonly label: string;
}

/** Search params arrive as string | string[]; every report wants flat strings. */
export function text(
  params: Record<string, string | string[] | undefined>,
  key: string,
): string | undefined {
  const value = params[key];
  const flat = Array.isArray(value) ? value[0] : value;
  return flat === undefined || flat === '' ? undefined : flat;
}

/**
 * The filter bar every report shares.
 *
 * A GET form, so a filtered report is a link — which is how a Dean sends the
 * Registrar "the thing I am talking about" rather than a description of it.
 */
export function ReportFilters({
  units,
  selectedUnit,
  cadre,
  extra,
  action,
}: {
  units: readonly UnitOption[];
  selectedUnit?: string;
  cadre?: string;
  extra?: React.ReactNode;
  action: string;
}) {
  return (
    <form method="get" action={action} className="border-border grid gap-4 rounded-lg border p-4 md:grid-cols-4">
      <label className="space-y-1.5">
        <span className="text-sm font-medium">Department</span>
        <select
          name="orgUnitId"
          defaultValue={selectedUnit ?? ''}
          className="border-input bg-background h-9 w-full rounded-md border px-3 text-sm"
        >
          <option value="">Everywhere I can see</option>
          {units.map((unit) => (
            <option key={unit.id} value={unit.id}>
              {unit.label}
            </option>
          ))}
        </select>
      </label>

      <label className="space-y-1.5">
        <span className="text-sm font-medium">Cadre</span>
        <select
          name="cadre"
          defaultValue={cadre ?? ''}
          className="border-input bg-background h-9 w-full rounded-md border px-3 text-sm"
        >
          <option value="">Both</option>
          {['TEACHING', 'NON_TEACHING'].map((value) => (
            <option key={value} value={value}>
              {humanise(value)}
            </option>
          ))}
        </select>
      </label>

      {extra}

      <div className="flex items-end">
        <Button type="submit" variant="secondary">
          Apply
        </Button>
      </div>
    </form>
  );
}
