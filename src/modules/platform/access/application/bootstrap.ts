import { countUserAccounts } from '@/modules/platform/access/infrastructure/access.repository';

/**
 * Whether any user account exists at all.
 *
 * Used by the session composition root to decide whether the pre-authentication
 * bootstrap actor is still legitimate. Once one account exists, it is not:
 * otherwise the sign-in screen would be decorative and every screen would stay
 * open to anyone who could reach the host.
 */
export async function hasAnyUserAccount(): Promise<boolean> {
  return (await countUserAccounts()) > 0;
}
