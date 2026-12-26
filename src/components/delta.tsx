import { changePct } from "@/lib/domain/overview";

/** ▲ / ▼ % so với kỳ trước (`label` từ `prevPeriod`: "T11", "1–25/11") */
export function Delta({ cur, prev, label }: { cur: number; prev: number; label: string }) {
  const p = changePct(cur, prev);
  if (p === null) return cur ? <span>so {label}: 0</span> : null;
  if (Math.abs(p) < 0.5) return <span>= {label}</span>;
  return <span className={p > 0 ? "text-emerald-700" : "text-rose-700"}>{p > 0 ? "▲" : "▼"} {Math.abs(p).toFixed(0)}% so {label}</span>;
}
