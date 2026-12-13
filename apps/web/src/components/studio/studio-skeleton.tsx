export function StudioSkeleton() {
  return (
    <div className="flex h-svh flex-col bg-background" aria-busy aria-label="Loading studio">
      <div className="h-12 shrink-0 border-b" />
      <div className="flex min-h-0 flex-1">
        <div className="w-[24%] border-r" />
        <div className="flex flex-1 flex-col">
          <div className="grid flex-[2] place-items-center bg-[radial-gradient(circle_at_center,#1a1a22,#0b0b0f)]">
            <div className="aspect-[9/16] h-3/4 animate-pulse rounded-md bg-muted/40" />
          </div>
          <div className="flex-1 border-t" />
        </div>
        <div className="w-[28%] space-y-2 border-l p-3">
          {Array.from({ length: 8 }, (_, i) => (
            <div key={i} className="h-3 animate-pulse rounded bg-muted/60" style={{ width: `${60 + ((i * 37) % 40)}%` }} />
          ))}
        </div>
      </div>
    </div>
  );
}
