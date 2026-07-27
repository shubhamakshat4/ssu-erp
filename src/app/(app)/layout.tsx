import Link from 'next/link';

import { getConfig } from '@/lib/config';

const NAV = [
  { href: '/people', label: 'People' },
  { href: '/', label: 'Build progress' },
];

export default function AppLayout({ children }: { children: React.ReactNode }) {
  // Phase 3 replaces this banner with a signed-in user. Until then it should be
  // impossible to mistake this for an authenticated deployment.
  const environment = getConfig().APP_ENV;

  return (
    <div className="min-h-screen">
      <header className="border-border border-b">
        <div className="mx-auto flex max-w-6xl items-center gap-6 px-6 py-4">
          <Link href="/" className="font-semibold tracking-tight">
            Sri Sri University <span className="text-muted-foreground font-normal">NextGen ERP</span>
          </Link>
          <nav className="flex gap-4 text-sm">
            {NAV.map((item) => (
              <Link key={item.href} href={item.href} className="text-muted-foreground hover:text-foreground">
                {item.label}
              </Link>
            ))}
          </nav>
          <span className="border-border text-muted-foreground ml-auto rounded-full border px-3 py-1 text-xs">
            {environment} · not signed in
          </span>
        </div>
      </header>

      <main className="mx-auto max-w-6xl px-6 py-10">{children}</main>

      <footer className="border-border text-muted-foreground border-t px-6 py-6 text-center text-xs">
        Proof of concept. Demo data only — never load real employee data into this system.
      </footer>
    </div>
  );
}
