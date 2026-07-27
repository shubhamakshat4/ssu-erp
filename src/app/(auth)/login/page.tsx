import { redirect } from 'next/navigation';

import { auth } from '@/lib/auth';
import { getConfig } from '@/lib/config';
import { isErr } from '@/lib/result';
import { systemActor } from '@/lib/session';
import { getUserAccounts, hasAnyUserAccount } from '@/modules/platform/access/api';

import { LoginForm } from './login-form';

export const dynamic = 'force-dynamic';

export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const session = await auth();
  if (session?.user?.id !== undefined) redirect('/');

  const params = await searchParams;
  const config = getConfig();
  const failed = params.error !== undefined;

  // The demo account list is a development and demo affordance only. `config`
  // already refuses SHOW_DEMO_LOGINS on a production deployment, so this cannot
  // leak usernames from a real installation.
  let demoAccounts: { username: string; roles: string }[] = [];
  if (config.SHOW_DEMO_LOGINS) {
    const accounts = await getUserAccounts(systemActor());
    if (!isErr(accounts)) {
      demoAccounts = accounts.data
        .filter((account) => account.status === 'ACTIVE')
        .map((account) => ({
          username: account.username,
          roles: account.roles.map((role) => role.roleName).join(', ') || 'no roles',
        }));
    }
  }

  const noAccountsYet = !(await hasAnyUserAccount());

  return (
    <main className="mx-auto flex min-h-screen max-w-5xl flex-col justify-center px-6 py-16">
      <div className="grid gap-12 lg:grid-cols-2">
        <div className="max-w-sm">
          <p className="text-muted-foreground text-sm font-medium tracking-wide uppercase">Sri Sri University</p>
          <h1 className="mt-2 text-3xl font-semibold tracking-tight">NextGen ERP</h1>
          <p className="text-muted-foreground mt-3 text-sm">
            Release 1 — Foundation and Leave Management. Proof of concept; demo data only.
          </p>

          <div className="mt-8">
            <LoginForm failed={failed} />
          </div>

          {noAccountsYet && (
            <div className="border-border mt-6 rounded-md border border-dashed px-4 py-3 text-xs">
              <p className="font-medium">No user accounts exist yet.</p>
              <p className="text-muted-foreground mt-1">
                Until one does, the app is reachable without signing in so the first account can be created. Run{' '}
                <code>pnpm seed</code> and then Phase 13’s demo data.
              </p>
            </div>
          )}
        </div>

        {config.SHOW_DEMO_LOGINS && demoAccounts.length > 0 && (
          <div className="border-border rounded-lg border p-6">
            <h2 className="text-sm font-semibold">Demo accounts</h2>
            <p className="text-muted-foreground mt-1 text-xs">
              Development and demo only. Every one uses the same password:{' '}
              <code className="font-mono">{config.DEMO_ACCOUNT_PASSWORD}</code>
            </p>
            <ul className="divide-border mt-4 max-h-96 divide-y overflow-y-auto text-sm">
              {demoAccounts.map((account) => (
                <li key={account.username} className="py-2">
                  <p className="font-mono text-xs">{account.username}</p>
                  <p className="text-muted-foreground text-xs">{account.roles}</p>
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>
    </main>
  );
}
