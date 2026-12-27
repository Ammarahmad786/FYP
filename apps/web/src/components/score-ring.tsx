/** A 0–100 clip score as a ring. */
export function ScoreRing({ score }: { score: number }) {
  const color = score >= 85 ? "#4ade80" : score >= 75 ? "#facc15" : "#a1a1aa";
  const c = 2 * Math.PI * 16;
  return (
    <div className="relative size-11 shrink-0">
      <svg viewBox="0 0 40 40" className="size-full -rotate-90">
        <circle cx="20" cy="20" r="16" fill="none" stroke="currentColor" strokeWidth="4" className="text-muted" />
        <circle cx="20" cy="20" r="16" fill="none" stroke={color} strokeWidth="4" strokeLinecap="round" strokeDasharray={`${(score / 100) * c} ${c}`} />
      </svg>
      <span className="absolute inset-0 grid place-items-center text-xs font-semibold tabular-nums">{score}</span>
    </div>
  );
}
