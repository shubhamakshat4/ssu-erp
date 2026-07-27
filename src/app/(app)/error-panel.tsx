import type { AppError } from '@/lib/result';

/** Renders a failed read. Never a stack trace, never a raw database message. */
export function ErrorPanel({ error }: { error: AppError }) {
  return (
    <div
      role="alert"
      className="border-destructive/40 bg-destructive/5 text-destructive rounded-lg border px-6 py-5 text-sm"
    >
      <p className="font-medium">{error.message}</p>
      {error.details !== undefined && error.details.length > 0 && (
        <ul className="mt-2 list-disc space-y-1 pl-5">
          {error.details.map((detail, index) => (
            <li key={index}>{detail.message}</li>
          ))}
        </ul>
      )}
      <p className="text-muted-foreground mt-3 font-mono text-xs">{error.code}</p>
    </div>
  );
}
