import Link from 'next/link';

import { isErr } from '@/lib/result';
import { getCurrentActor } from '@/lib/session';
import { importTemplateCsv } from '@/modules/business/employee/api';

import { ErrorPanel } from '../../error-panel';

import { ImportPanel } from './import-panel';

export const dynamic = 'force-dynamic';

export default async function ImportPage() {
  const actor = await getCurrentActor();
  if (isErr(actor)) return <ErrorPanel error={actor.error} />;

  return (
    <div className="max-w-4xl space-y-8">
      <div>
        <Link href="/employees" className="text-muted-foreground text-sm underline-offset-4 hover:underline">
          ← Employees
        </Link>
        <h1 className="mt-2 text-2xl font-semibold tracking-tight">Bulk import</h1>
        <p className="text-muted-foreground mt-1 text-sm">
          Two phases. The whole file is validated first and every problem reported; nothing is written until
          there are none. A half-imported file is worse than one that refuses.
        </p>
      </div>

      <ImportPanel template={importTemplateCsv()} />
    </div>
  );
}
