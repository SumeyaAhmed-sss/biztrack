import { cn } from "cn";

/** BizTrack mark: a ledger column with a rising entry. */
export function LogoMark({ className }: { className?: string }) {
  return (
    <span
      aria-hidden
      className={cn(
        "flex size-8 shrink-0 items-center justify-center rounded-lg bg-primary text-primary-foreground",
        className,
      )}
    >
      <svg viewBox="0 0 20 20" fill="none" className="size-[62%]">
        <path d="M4 4.5v11h12" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
        <path
          d="M7.5 12l2.75-3 2.25 1.75L16 6.5"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
    </span>
  );
}

export function Wordmark({ className }: { className?: string }) {
  return (
    <span className={cn("flex items-center gap-2.5 font-semibold tracking-tight", className)}>
      <LogoMark />
      BizTrack
    </span>
  );
}
