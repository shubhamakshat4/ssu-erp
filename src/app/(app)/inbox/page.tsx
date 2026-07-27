import { humanise } from '@/components/field';
import { Button } from '@/components/ui/button';
import { isErr } from '@/lib/result';
import { getCurrentActor } from '@/lib/session';
import { PERMISSIONS } from '@/modules/platform/access/api';
import { getMyNotifications, getSentMail } from '@/modules/platform/notification/api';

import { ErrorPanel } from '../error-panel';
import { Section } from '../section';

import { markAllReadAction, markReadAction } from './actions';

export const dynamic = 'force-dynamic';

export default async function InboxPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const params = await searchParams;
  const actor = await getCurrentActor();
  if (isErr(actor)) return <ErrorPanel error={actor.error} />;

  const showSent = params.view === 'sent';
  const canSeeAll = actor.data.permissions.has(PERMISSIONS.NOTIFICATION_READ_ALL);

  const [mine, sent] = await Promise.all([
    getMyNotifications(actor.data, {}),
    showSent && canSeeAll ? getSentMail(actor.data, {}) : null,
  ]);

  if (isErr(mine)) return <ErrorPanel error={mine.error} />;

  return (
    <div className="space-y-8">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">{showSent ? 'Sent mail' : 'Inbox'}</h1>
          <p className="text-muted-foreground mt-1 text-sm">
            {showSent
              ? 'What the system would have emailed. There is no real email in the proof of concept, so this is the record of every message produced.'
              : 'Notifications addressed to you.'}
          </p>
        </div>
        {canSeeAll && (
          <Button asChild variant="secondary">
            <a href={showSent ? '/inbox' : '/inbox?view=sent'}>{showSent ? 'My inbox' : 'Sent mail viewer'}</a>
          </Button>
        )}
      </div>

      {showSent && sent !== null && !isErr(sent) ? (
        <Section title="Every notification produced">
          {sent.data.data.length === 0 ? (
            <p className="text-muted-foreground text-sm">Nothing has been sent yet.</p>
          ) : (
            <ul className="divide-border divide-y">
              {sent.data.data.map((notification) => (
                <li key={notification.id} className="py-3">
                  <div className="flex flex-wrap items-baseline gap-2">
                    <span className="font-medium">{notification.subject}</span>
                    <span className="text-muted-foreground font-mono text-xs">{notification.templateCode}</span>
                    <span className="text-muted-foreground ml-auto text-xs">
                      {notification.queuedAt.toISOString().slice(0, 16).replace('T', ' ')}
                    </span>
                  </div>
                  <p className="text-muted-foreground mt-1 text-sm whitespace-pre-wrap">{notification.body}</p>
                  <p className="text-muted-foreground mt-1 text-xs">
                    to {notification.recipientPersonId.slice(0, 8)}… · {humanise(notification.status)}
                  </p>
                </li>
              ))}
            </ul>
          )}
          <p className="text-muted-foreground mt-3 text-xs">{sent.data.meta.total} messages.</p>
        </Section>
      ) : (
        <Section title="Your notifications">
          {mine.data.data.length === 0 ? (
            <p className="text-muted-foreground text-sm">
              {actor.data.personId === null
                ? 'You are not signed in as a person, so there is no inbox to show.'
                : 'Nothing here yet.'}
            </p>
          ) : (
            <>
              <form action={markAllReadAction} className="mb-4">
                <Button type="submit" size="sm" variant="secondary">
                  Mark all read
                </Button>
              </form>

              <ul className="divide-border divide-y">
                {mine.data.data.map((notification) => (
                  <li key={notification.id} className={`py-3 ${notification.readAt === null ? '' : 'opacity-60'}`}>
                    <div className="flex flex-wrap items-baseline gap-2">
                      {notification.readAt === null && (
                        <span className="bg-primary inline-block h-2 w-2 rounded-full" aria-label="unread" />
                      )}
                      <span className="font-medium">{notification.subject}</span>
                      <span className="text-muted-foreground ml-auto text-xs">
                        {notification.queuedAt.toISOString().slice(0, 16).replace('T', ' ')}
                      </span>
                    </div>
                    <p className="text-muted-foreground mt-1 text-sm whitespace-pre-wrap">{notification.body}</p>
                    {notification.readAt === null && (
                      <form action={markReadAction} className="mt-2">
                        <input type="hidden" name="notificationId" value={notification.id} />
                        <button
                          type="submit"
                          className="text-xs underline-offset-2 hover:underline"
                        >
                          Mark read
                        </button>
                      </form>
                    )}
                  </li>
                ))}
              </ul>
            </>
          )}
        </Section>
      )}
    </div>
  );
}
