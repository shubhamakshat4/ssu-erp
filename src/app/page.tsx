const PHASES = [
  { id: 0, name: 'Project setup', group: 'Platform' },
  { id: 1, name: 'Identity and affiliation', group: 'Platform' },
  { id: 2, name: 'Organisation', group: 'Platform' },
  { id: 3, name: 'Access control and authentication', group: 'Platform' },
  { id: 4, name: 'Calendar', group: 'Platform' },
  { id: 5, name: 'Documents, notifications, audit', group: 'Platform' },
  { id: 6, name: 'Approval engine', group: 'Platform' },
  { id: 7, name: 'Employee master', group: 'Platform' },
  { id: 8, name: 'Leave configuration', group: 'Leave' },
  { id: 9, name: 'Leave rules engine', group: 'Leave' },
  { id: 10, name: 'Leave application and approval', group: 'Leave' },
  { id: 11, name: 'Balance, ledger and jobs', group: 'Leave' },
  { id: 12, name: 'Reports and dashboards', group: 'Demo' },
  { id: 13, name: 'Demo data', group: 'Demo' },
  { id: 14, name: 'Demo readiness', group: 'Demo' },
] as const;

const COMPLETED_THROUGH = 14;

export default function Home() {
  return (
    <main className="mx-auto max-w-3xl px-6 py-16">
      <p className="text-muted-foreground text-sm font-medium tracking-wide uppercase">Sri Sri University</p>
      <h1 className="mt-2 text-3xl font-semibold tracking-tight">NextGen ERP</h1>
      <p className="text-muted-foreground mt-3">
        Release 1 — Foundation and Leave Management. Proof of concept; demo data only.
      </p>

      <h2 className="text-muted-foreground mt-12 text-sm font-medium tracking-wide uppercase">
        Build progress
      </h2>
      <ol className="divide-border border-border mt-4 divide-y border-y">
        {PHASES.map((phase) => {
          const done = phase.id <= COMPLETED_THROUGH;
          return (
            <li key={phase.id} className="flex items-center gap-4 py-3">
              <span
                className={`inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-xs font-medium ${
                  done ? 'bg-primary text-primary-foreground' : 'bg-muted text-muted-foreground'
                }`}
              >
                {phase.id}
              </span>
              <span className={done ? '' : 'text-muted-foreground'}>{phase.name}</span>
              <span className="text-muted-foreground ml-auto text-xs tracking-wide uppercase">
                {phase.group}
              </span>
            </li>
          );
        })}
      </ol>
    </main>
  );
}
