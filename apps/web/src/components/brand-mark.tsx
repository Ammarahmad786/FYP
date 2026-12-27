import { cn } from "@/lib/utils";

export function BrandMark({ className }: { className?: string }) {
  return (
    <div className={cn("flex items-center gap-2 font-semibold tracking-tight", className)}>
      <span className="grid size-7 place-items-center rounded-lg bg-foreground text-primary shadow-sm dark:bg-primary dark:text-primary-foreground">
        {/* Three timeline tracks, the middle one cut in two. */}
        <svg viewBox="0 0 16 16" className="size-4" fill="currentColor" aria-hidden>
          <rect x="1" y="2" width="10" height="3" rx="1.2" />
          <rect x="1" y="6.5" width="5" height="3" rx="1.2" />
          <rect x="8" y="6.5" width="7" height="3" rx="1.2" />
          <rect x="5" y="11" width="10" height="3" rx="1.2" />
        </svg>
      </span>
      <span>CreatorSync</span>
    </div>
  );
}
