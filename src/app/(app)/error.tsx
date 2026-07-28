'use client';

import { useEffect } from 'react';

import { Button } from '@/components/ui/button';
import { logger } from '@/lib/logger';

/**
 * The last line of defence against a stack trace on a projector.
 *
 * Every use case returns a `Result` and every screen renders `ErrorPanel` for a
 * failure it expected — so anything reaching here is something nobody
 * anticipated. The audience should still see a sentence rather than a React
 * error overlay, and whoever is running the demo should be able to carry on.
 *
 * The digest is shown deliberately: it is the one string that ties what the
 * audience saw to what the server logged, and hiding it helps nobody.
 */
export default function AppError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  useEffect(() => {
    logger.error('a screen failed', { message: error.message, digest: error.digest });
  }, [error]);

  return (
    <div className="mx-auto max-w-lg py-16 text-center">
      <h1 className="text-xl font-semibold tracking-tight">Something went wrong on this screen.</h1>
      <p className="text-muted-foreground mt-2 text-sm">
        Nothing was saved. Try again, and if it keeps happening the reference below will tell whoever looks into
        it exactly which request failed.
      </p>

      {error.digest !== undefined && (
        <p className="text-muted-foreground mt-4 font-mono text-xs">reference {error.digest}</p>
      )}

      <div className="mt-6 flex justify-center gap-3">
        <Button onClick={reset}>Try again</Button>
        <Button asChild variant="secondary">
          <a href="/dashboard">Back to the dashboard</a>
        </Button>
      </div>
    </div>
  );
}
