/** Shared page furniture: a titled card, and a collapsible form region. */

export function Section({
  title,
  description,
  children,
}: {
  title: string;
  description?: string;
  children: React.ReactNode;
}) {
  return (
    <section className="border-border rounded-lg border p-6">
      <h2 className="text-lg font-semibold tracking-tight">{title}</h2>
      {description !== undefined && <p className="text-muted-foreground mt-1 text-sm">{description}</p>}
      <div className="mt-4">{children}</div>
    </section>
  );
}

export function Disclosure({ summary, children }: { summary: string; children: React.ReactNode }) {
  return (
    <details className="border-border rounded-md border">
      <summary className="hover:bg-muted/40 cursor-pointer px-4 py-2.5 text-sm font-medium">{summary}</summary>
      <div className="border-border border-t px-4 py-4">{children}</div>
    </details>
  );
}
