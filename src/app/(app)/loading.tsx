/**
 * What a screen looks like while its data is on its way.
 *
 * Every screen here is server-rendered against a database that scales to zero,
 * so the first request after a quiet spell genuinely waits. Without this the
 * browser shows the *previous* page until the new one is ready, which during a
 * demo reads as a click that did nothing — and the natural response to that is
 * to click again.
 *
 * Deliberately a skeleton rather than a spinner: it holds the shape of what is
 * coming, so the page does not jump when it arrives.
 */
export default function Loading() {
  return (
    <div className="animate-pulse space-y-8" aria-busy="true" aria-live="polite">
      <span className="sr-only">Loading</span>

      <div className="space-y-2">
        <div className="bg-muted h-7 w-64 rounded" />
        <div className="bg-muted h-4 w-96 max-w-full rounded" />
      </div>

      <div className="border-border space-y-3 rounded-lg border p-6">
        {[0, 1, 2, 3, 4].map((row) => (
          <div key={row} className="flex gap-4">
            <div className="bg-muted h-4 flex-1 rounded" />
            <div className="bg-muted h-4 w-24 rounded" />
            <div className="bg-muted h-4 w-16 rounded" />
          </div>
        ))}
      </div>
    </div>
  );
}
