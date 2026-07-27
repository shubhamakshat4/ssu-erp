'use server';

import { revalidatePath } from 'next/cache';

import { isErr } from '@/lib/result';
import { getCurrentActor } from '@/lib/session';
import { markAllNotificationsRead, markNotificationRead } from '@/modules/platform/notification/api';

export async function markReadAction(formData: FormData): Promise<void> {
  const actor = await getCurrentActor();
  if (isErr(actor)) return;

  const notificationId = String(formData.get('notificationId') ?? '');
  if (notificationId === '') return;

  // The repository scopes the update to the recipient, so guessing an id does
  // not let anyone mark somebody else's notification read.
  await markNotificationRead(actor.data, notificationId);
  revalidatePath('/inbox');
}

export async function markAllReadAction(): Promise<void> {
  const actor = await getCurrentActor();
  if (isErr(actor)) return;

  await markAllNotificationsRead(actor.data);
  revalidatePath('/inbox');
}
