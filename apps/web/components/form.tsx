export function FieldError({ id, message }: { id: string; message?: string }) {
  if (!message) return null;
  return (
    <p id={id} role="alert" className="text-sm text-destructive">
      {message}
    </p>
  );
}

export function ChoiceGroup<T extends string>({
  name,
  legend,
  options,
  labels,
  defaultValue,
  hint,
  columns = 2,
}: {
  name: string;
  legend: string;
  options: readonly T[];
  labels: Record<T, string>;
  defaultValue?: T | null;
  hint?: string;
  columns?: 2 | 3;
}) {
  return (
    <fieldset className="space-y-2">
      <legend className="text-sm font-medium">{legend}</legend>
      {hint && <p className="text-sm text-muted-foreground">{hint}</p>}
      <div className={columns === 3 ? "grid gap-2 sm:grid-cols-3" : "grid gap-2 sm:grid-cols-2"}>
        {options.map((value) => (
          <label
            key={value}
            className="flex cursor-pointer items-center gap-2 rounded-lg border border-border px-3 py-2 text-sm has-[:checked]:border-primary has-[:checked]:bg-primary/5 has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring"
          >
            <input
              type="radio"
              name={name}
              value={value}
              defaultChecked={defaultValue === value}
              className="accent-[var(--primary)]"
            />
            {labels[value]}
          </label>
        ))}
      </div>
    </fieldset>
  );
}
