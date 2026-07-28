/**
 * document.expiryCheck — chases documents and contracts about to lapse.
 *
 * The job that stops a guest lecturer's contract expiring unnoticed. It reads
 * what platform/document already knows about expiry and turns it into
 * notifications; the *what counts as expiring* judgement stays in the domain,
 * where `daysUntilExpiry` and `expiryState` live.
 *
 * Idempotent by day: running it twice on the same day notifies nobody twice,
 * because the notification carries the document and the day it was sent for.
 */
import { toCalendarDay } from '@/lib/effective-dating';
import { isErr, ok, type Result } from '@/lib/result';
import { type Actor } from '@/modules/platform/access/api';
import { getExpiringDocuments } from '@/modules/platform/document/application/document.service';
import { runJob, type JobRunView } from '@/modules/platform/masterdata/api';
import { NOTIFICATION_TEMPLATES, dispatch } from '@/modules/platform/notification/api';

export interface DocumentJobOutcome {
  readonly run: JobRunView;
}

export async function runDocumentExpiryCheck(
  actor: Actor,
  options: { withinDays?: number; asOf?: Date } = {},
): Promise<Result<DocumentJobOutcome>> {
  const withinDays = options.withinDays ?? 30;
  const asOf = toCalendarDay(options.asOf ?? new Date());

  const result = await runJob(
    actor,
    'document.expiryCheck',
    { withinDays, asOf: asOf.toISOString().slice(0, 10) },
    async (recorder) => {
      const expiring = await getExpiringDocuments(actor, withinDays, asOf);
      if (isErr(expiring)) {
        recorder.fail(`Could not read expiring documents: ${expiring.error.message}`);
        return;
      }

      recorder.note(
        `${String(expiring.data.length)} documents expire within ${String(withinDays)} days of ${asOf.toISOString().slice(0, 10)}.`,
      );

      for (const document of expiring.data) {
        // Ownership is polymorphic: a document can hang off a person or off an
        // affiliation. Only the first has somebody to notify directly, and
        // resolving the second would mean this module reaching into
        // platform/affiliation for the sake of one message.
        if (document.ownerType.toLowerCase() !== 'person') {
          recorder.skip(
            `${document.fileName} belongs to a ${document.ownerType.toLowerCase()}, which has nobody to notify directly`,
            document.id,
          );
          continue;
        }

        const days = document.daysUntilExpiry;
        await dispatch({
          recipientPersonId: document.ownerId,
          templateCode: NOTIFICATION_TEMPLATES.DOCUMENT_EXPIRING,
          payload: {
            documentName: document.fileName,
            category: document.category,
            expiresOn: document.expiresOn?.toISOString().slice(0, 10) ?? null,
            daysRemaining: days,
          },
          entityType: 'document',
          entityId: document.id,
        });

        recorder.succeed(
          `notified about ${document.fileName}${days === null ? '' : `, ${String(days)} days left`}`,
          document.id,
        );
      }
    },
  );

  return isErr(result) ? result : ok({ run: result.data.run });
}
