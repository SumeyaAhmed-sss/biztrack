import { cn } from "cn";

/** Required answer to "what happened to the goods?" when a sale or loan is undone. */
export function GoodsChoice({
  value,
  onChange,
  options,
  error,
}: {
  value: boolean | undefined;
  onChange: (returnStock: boolean) => void;
  options: { returnStock: boolean; label: string; description: string; disabled?: boolean }[];
  error?: string | null;
}) {
  return (
    <fieldset className="grid gap-2">
      <legend className="mb-2 text-sm font-medium">What happened to the goods?</legend>
      {options.map((o) => (
        <label
          key={String(o.returnStock)}
          className={cn(
            "flex cursor-pointer items-start gap-3 rounded-md border p-3 text-sm transition-colors",
            value === o.returnStock && "border-primary bg-accent",
            o.disabled && "cursor-not-allowed opacity-60",
          )}
        >
          <input
            type="radio"
            name="goods"
            className="mt-0.5 size-4 accent-primary"
            checked={value === o.returnStock}
            disabled={o.disabled}
            onChange={() => onChange(o.returnStock)}
          />
          <span className="grid gap-0.5">
            <span className="font-medium">{o.label}</span>
            <span className="text-muted-foreground">{o.description}</span>
          </span>
        </label>
      ))}
      {error && <p className="text-sm text-destructive">{error}</p>}
    </fieldset>
  );
}
