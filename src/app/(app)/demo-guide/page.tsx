import Link from 'next/link';
import { notFound } from 'next/navigation';

import { getConfig } from '@/lib/config';
import { isErr } from '@/lib/result';
import { getCurrentActor } from '@/lib/session';
import { getUserAccounts } from '@/modules/platform/access/api';

import { ErrorPanel } from '../error-panel';
import { Section } from '../section';

export const dynamic = 'force-dynamic';

/**
 * The nine-step demo narrative, with a link into each screen.
 *
 * Development only. A page listing the demo logins and the password has no
 * business existing on a deployment that is not a demonstration, and the check
 * below is the guard rather than a note asking somebody to remember.
 *
 * The narrative is the one from the demo data specification §9, in order. It
 * exercises the identity model, the org structure, the calendar service,
 * designation routing, committee approvals, the rules engine, the ledger,
 * scheduled processing and the audit log — without once saying "architecture".
 */
const NARRATIVE: { step: number; title: string; detail: string; href: string; as: string }[] = [
  {
    step: 1,
    title: 'Apply for casual leave across a holiday',
    detail:
      'The panel updates as the dates change: total days, working days, the holiday excluded and named, and the balance after.',
    href: '/leave/apply',
    as: 'prof.confirmed@demo.ssu',
  },
  {
    step: 2,
    title: 'Apply for five consecutive days',
    detail:
      'The three-day rule triggers before submission. The split — 3 days casual, 2 days loss of pay — is on screen, not discovered afterwards.',
    href: '/leave/apply',
    as: 'prof.confirmed@demo.ssu',
  },
  {
    step: 3,
    title: 'Approve it as the Dean, with discretion',
    detail:
      'The request was routed by designation, not by reporting line. Exercising discretion converts the loss-of-pay days back, and records why.',
    href: '/approvals',
    as: 'dean.mgmt@demo.ssu',
  },
  {
    step: 4,
    title: 'Open the probationer’s leave list',
    detail:
      'Visibly shorter. Earned leave has been credited but is not available until confirmation (ASM-16), and the dropdown says so for each type it withholds.',
    href: '/leave/apply',
    as: 'staff.probation@demo.ssu',
  },
  {
    step: 5,
    title: 'Confirm the probationer as HR, then look again',
    detail: 'The same person, minutes apart: earned leave is now selectable.',
    href: '/employees',
    as: 'hrhead@demo.ssu',
  },
  {
    step: 6,
    title: 'Show a sabbatical routing through the High Power Committee',
    detail:
      'One workflow, two routes, decided by whether there is an external fellowship (ASM-15). The bond is recorded against the application.',
    href: '/approvals/simulator',
    as: 'registrar@demo.ssu',
  },
  {
    step: 7,
    title: 'Show the Dean the vacation quota warning',
    detail:
      'A fourth request from a department of six would drop teaching presence below half. A warning, not a block — the Dean decides.',
    href: '/approvals',
    as: 'dean.mgmt@demo.ssu',
  },
  {
    step: 8,
    title: 'Run year-end processing from the admin screen',
    detail:
      'Casual leave lapses, sick and earned carry forward within their caps, the withheld amounts are logged, and the new year opens. Live, in front of the audience.',
    href: '/jobs',
    as: 'hrhead@demo.ssu',
  },
  {
    step: 9,
    title: 'Trace one application end to end in the audit log',
    detail: 'Who applied, who approved, what changed, when. Nothing edited, nothing deleted.',
    href: '/audit',
    as: 'admin@demo.ssu',
  },
];

export default async function DemoGuidePage() {
  // Development only, checked rather than trusted.
  if (getConfig().APP_ENV === 'production') notFound();

  const actor = await getCurrentActor();
  if (isErr(actor)) return <ErrorPanel error={actor.error} />;

  const accounts = await getUserAccounts(actor.data);
  const demoAccounts = isErr(accounts)
    ? []
    : accounts.data.filter((account) => account.username.endsWith('@demo.ssu'));

  return (
    <div className="max-w-3xl space-y-8">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Demo guide</h1>
        <p className="text-muted-foreground mt-1 text-sm">
          Ten minutes, nine steps, in order. Development only — this page does not exist on a production
          deployment.
        </p>
      </div>

      {demoAccounts.length > 0 && (
        <Section
          title="The logins"
          description="One password for all of them: ssu-demo-2026. These are invented people; no real employee data is ever loaded into this system."
        >
          <ul className="grid gap-1.5 text-sm sm:grid-cols-2">
            {demoAccounts.map((account) => (
              <li key={account.id} className="font-mono text-xs">
                {account.username}
              </li>
            ))}
          </ul>
        </Section>
      )}

      <ol className="space-y-4">
        {NARRATIVE.map((step) => (
          <li key={step.step} className="border-border rounded-lg border p-6">
            <div className="flex items-start gap-4">
              <span className="bg-primary text-primary-foreground inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-sm font-medium">
                {step.step}
              </span>
              <div className="min-w-0 flex-1">
                <p className="font-medium">{step.title}</p>
                <p className="text-muted-foreground mt-1 text-sm">{step.detail}</p>
                <p className="mt-3 flex flex-wrap items-baseline gap-x-3 text-sm">
                  <Link href={step.href} className="underline underline-offset-4">
                    {step.href}
                  </Link>
                  <span className="text-muted-foreground font-mono text-xs">as {step.as}</span>
                </p>
              </div>
            </div>
          </li>
        ))}
      </ol>

      <p className="text-muted-foreground text-sm">
        The faculty and department names are placeholders (ASM-22). Replace them with the university’s real
        structure before demonstrating to leadership.
      </p>
    </div>
  );
}
