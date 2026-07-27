import { cn } from '@/lib/utils';

const CONTROL_CLASS =
  'border-input bg-background focus-visible:ring-ring/40 h-9 w-full rounded-md border px-3 py-1 text-sm shadow-xs transition outline-none focus-visible:ring-[3px] disabled:opacity-50';

export function Field({
  label,
  hint,
  htmlFor,
  children,
  className,
}: {
  label: string;
  hint?: string;
  htmlFor: string;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <div className={cn('space-y-1.5', className)}>
      <label htmlFor={htmlFor} className="text-sm font-medium">
        {label}
      </label>
      {children}
      {hint !== undefined && <p className="text-muted-foreground text-xs">{hint}</p>}
    </div>
  );
}

export function TextInput({ className, ...props }: React.ComponentProps<'input'>) {
  return <input {...props} className={cn(CONTROL_CLASS, className)} />;
}

export function Select({ className, children, ...props }: React.ComponentProps<'select'>) {
  return (
    <select {...props} className={cn(CONTROL_CLASS, className)}>
      {children}
    </select>
  );
}

export function TextArea({ className, ...props }: React.ComponentProps<'textarea'>) {
  return <textarea {...props} className={cn(CONTROL_CLASS, 'h-auto min-h-20 py-2', className)} />;
}

/** Turns SCREAMING_SNAKE_CASE into Sentence case for display. */
export function humanise(value: string): string {
  const lower = value.toLowerCase().replace(/_/g, ' ');
  return lower.charAt(0).toUpperCase() + lower.slice(1);
}

export function EnumSelect({
  options,
  ...props
}: React.ComponentProps<'select'> & { options: readonly string[] }) {
  return (
    <Select {...props}>
      {options.map((option) => (
        <option key={option} value={option}>
          {humanise(option)}
        </option>
      ))}
    </Select>
  );
}
