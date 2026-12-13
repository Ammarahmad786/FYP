import { cn } from "@/lib/utils";

export function BrandMark({ className }: { className?: string }) {
  return (
    <div className={cn("flex items-center gap-2 font-semibold tracking-tight", className)}>
      <span className="grid size-7 place-items-center rounded-lg bg-gradient-to-br from-violet-500 to-pink-500 text-[13px] font-black text-white shadow-sm">
        C
      </span>
      <span>CreatorSync</span>
    </div>
  );
}
