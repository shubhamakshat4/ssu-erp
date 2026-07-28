/**
 * Documents and the notification inbox.
 *
 * Both exist so the screens that display them do not look broken during a
 * demo. An inbox with nothing in it and a document library with nothing on the
 * shelf read as features that do not work, whatever the audience is told.
 *
 * Documents are small text files rather than PDFs. The proof of concept keeps
 * bytes in Postgres, and half a megabyte of placeholder PDFs would be half a
 * megabyte of nothing — the expiry dates are the part that does the work.
 */
import { isErr } from '../../../src/lib/result';
import type { Actor } from '../../../src/modules/platform/access/api';
import { uploadDocument } from '../../../src/modules/platform/document/api';
import { NOTIFICATION_TEMPLATES, dispatch } from '../../../src/modules/platform/notification/api';

import type { DemoPerson } from './people';
import { inBatches, addDays, type Random } from './random';

const CATEGORIES: { category: string; fileName: string; body: string; expires: boolean }[] = [
  {
    category: 'DEGREE_CERTIFICATE',
    fileName: 'degree-certificate.txt',
    body: 'Placeholder for a scanned degree certificate.',
    expires: false,
  },
  {
    category: 'EXPERIENCE_CERTIFICATE',
    fileName: 'experience-certificate.txt',
    body: 'Placeholder for a previous employer’s experience certificate.',
    expires: false,
  },
  {
    category: 'APPOINTMENT_LETTER',
    fileName: 'appointment-letter.txt',
    body: 'Placeholder for the appointment letter issued on joining.',
    expires: false,
  },
  {
    category: 'MEDICAL_CERTIFICATE',
    fileName: 'medical-certificate.txt',
    body: 'Placeholder for a medical certificate supporting sick leave beyond three days.',
    expires: false,
  },
  {
    category: 'CONTRACT',
    fileName: 'engagement-contract.txt',
    body: 'Placeholder for a fixed-term engagement contract.',
    expires: true,
  },
  {
    category: 'FITNESS_CERTIFICATE',
    fileName: 'fitness-certificate.txt',
    body: 'Placeholder for a fitness certificate requiring periodic renewal.',
    expires: true,
  },
];

export async function seedDocuments(
  actor: Actor,
  people: readonly DemoPerson[],
  random: Random,
  today: Date,
  target: number,
): Promise<number> {
  const holders = random.sample(people, target);

  const uploaded = await inBatches(holders, 6, async (person, index) => {
    const template = CATEGORIES[index % CATEGORIES.length];
    if (template === undefined) return 0;

    // A handful expiring inside the month, so the expiry job and the HR
    // dashboard's "upcoming expiries" both have something real to report.
    const expiresOn = template.expires
      ? index % 4 === 0
        ? addDays(today, random.int(3, 28))
        : addDays(today, random.int(120, 700))
      : null;

    const result = await uploadDocument(actor, {
      ownerType: 'person',
      ownerId: person.personId,
      category: template.category,
      fileName: template.fileName,
      mimeType: 'text/plain',
      bytes: Buffer.from(`${template.body}\n\n${person.displayName}`, 'utf8'),
      expiresOn,
    });
    return isErr(result) ? 0 : 1;
  });

  return uploaded.reduce<number>((sum, count) => sum + count, 0);
}

/**
 * A populated inbox, mixed read and unread.
 *
 * Dispatch is deliberately incapable of failing (it must never roll back the
 * transaction that triggered it), so nothing here checks a result — a template
 * that went missing shows up as an empty inbox, not as a broken seed.
 */
export async function seedNotifications(
  people: readonly DemoPerson[],
  random: Random,
  target: number,
): Promise<number> {
  const templates = [
    { code: NOTIFICATION_TEMPLATES.LEAVE_APPROVED, payload: { leaveType: 'Casual Leave', days: '2' } },
    { code: NOTIFICATION_TEMPLATES.LEAVE_SUBMITTED, payload: { leaveType: 'Earned Leave', days: '5' } },
    { code: NOTIFICATION_TEMPLATES.APPROVAL_PENDING, payload: { applicant: 'a colleague', leaveType: 'Casual Leave' } },
    { code: NOTIFICATION_TEMPLATES.DOCUMENT_EXPIRING, payload: { document: 'Fitness certificate', days: '10' } },
    { code: NOTIFICATION_TEMPLATES.BALANCE_ADJUSTED, payload: { leaveType: 'Casual Leave', days: '1.5' } },
    { code: NOTIFICATION_TEMPLATES.PROBATION_REVIEW_DUE, payload: { employee: 'a team member', days: '14' } },
  ];

  const recipients = random.sample(people, Math.min(target, people.length));
  let sent = 0;

  await inBatches(recipients, 6, async (person, index) => {
    const template = templates[index % templates.length];
    if (template === undefined) return;

    await dispatch({
      recipientPersonId: person.personId,
      templateCode: template.code,
      payload: { name: person.displayName, ...template.payload },
    });
    sent += 1;
  });

  return sent;
}
