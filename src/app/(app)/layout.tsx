import Link from 'next/link';

import { Button } from '@/components/ui/button';
import { getConfig } from '@/lib/config';
import { isErr } from '@/lib/result';
import { BOOTSTRAP_ACTOR_NAME, getCurrentActor } from '@/lib/session';
import { PERMISSIONS } from '@/modules/platform/access/api';

import { signOutAction } from '../(auth)/login/actions';

const NAV = [
  { href: '/dashboard', label: 'Dashboard', permission: PERMISSIONS.PERSON_READ },
  { href: '/people', label: 'People', permission: PERMISSIONS.PERSON_READ },
  { href: '/employees', label: 'Employees', permission: PERMISSIONS.EMPLOYEE_READ },
  { href: '/leave', label: 'Leave', permission: PERMISSIONS.LEAVE_APPLY },
  { href: '/leave/balance', label: 'My balance', permission: PERMISSIONS.LEAVE_BALANCE_READ },
  { href: '/approvals', label: 'Approvals', permission: PERMISSIONS.APPROVAL_READ },
  { href: '/leave/desk', label: 'Leave desk', permission: PERMISSIONS.LEAVE_READ_ALL },
  { href: '/leave/configuration', label: 'Leave rules', permission: PERMISSIONS.LEAVE_TYPE_READ },
  { href: '/reports', label: 'Reports', permission: PERMISSIONS.LEAVE_BALANCE_READ },
  { href: '/documents', label: 'Documents', permission: PERMISSIONS.DOCUMENT_READ },
  { href: '/organisation', label: 'Organisation', permission: PERMISSIONS.ORG_UNIT_READ },
  { href: '/calendar', label: 'Calendar', permission: PERMISSIONS.CALENDAR_READ },
  { href: '/inbox', label: 'Inbox', permission: PERMISSIONS.PERSON_READ },
  { href: '/jobs', label: 'Jobs', permission: PERMISSIONS.JOB_READ },
  { href: '/audit', label: 'Audit', permission: PERMISSIONS.AUDIT_READ },
  { href: '/demo-guide', label: 'Demo guide', permission: PERMISSIONS.PERSON_READ },
  { href: '/access', label: 'Access', permission: PERMISSIONS.ROLE_READ },
] as const;

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const environment = getConfig().APP_ENV;
  const actor = await getCurrentActor();

  // The navigation shows only what the signed-in user can reach. This is a
  // convenience, not the enforcement — every service checks the permission
  // again, because a hidden link is not a closed door.
  const visible = isErr(actor)
    ? []
    : NAV.filter((item) => actor.data.permissions.has(item.permission));

  const isBootstrap = !isErr(actor) && actor.data.displayName === BOOTSTRAP_ACTOR_NAME;

  return (
    <div className="min-h-screen">
      <header className="border-border border-b">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center gap-x-6 gap-y-2 px-6 py-4">
          <Link href="/" className="font-semibold tracking-tight">
            Sri Sri University <span className="text-muted-foreground font-normal">NextGen ERP</span>
          </Link>
          <nav className="flex gap-4 text-sm">
            {visible.map((item) => (
              <Link key={item.href} href={item.href} className="text-muted-foreground hover:text-foreground">
                {item.label}
              </Link>
            ))}
          </nav>

          <div className="ml-auto flex items-center gap-3">
            <span className="border-border text-muted-foreground rounded-full border px-3 py-1 text-xs">
              {environment}
            </span>
            {isErr(actor) ? (
              <Button asChild size="sm" variant="secondary">
                <Link href="/login">Sign in</Link>
              </Button>
            ) : (
              <>
                <span className="text-sm">{actor.data.displayName}</span>
                {isBootstrap ? (
                  <span className="rounded-full bg-amber-100 px-3 py-1 text-xs text-amber-900">
                    not signed in
                  </span>
                ) : (
                  <form action={signOutAction}>
                    <Button type="submit" size="sm" variant="ghost">
                      Sign out
                    </Button>
                  </form>
                )}
              </>
            )}
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-6xl px-6 py-10">{children}</main>

      <footer className="border-border text-muted-foreground border-t px-6 py-6 text-center text-xs">
        Proof of concept. Demo data only — never load real employee data into this system.
      </footer>
    </div>
  );
}
