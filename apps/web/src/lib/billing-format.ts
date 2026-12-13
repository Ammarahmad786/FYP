export function minutes(seconds: number): string {
  const m = seconds / 60;
  return m >= 10 || Number.isInteger(m) ? `${Math.round(m)}` : m.toFixed(1);
}

export function shortDate(iso: string | null): string {
  return iso ? new Date(iso).toLocaleDateString("en", { month: "short", day: "numeric" }) : "";
}
