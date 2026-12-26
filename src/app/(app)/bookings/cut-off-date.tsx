import { diffDays, fmtDate } from "@/lib/domain/dates";
import { cn } from "@/lib/utils";

/** Cut-off của tour chưa hoàn tất: đỏ khi đã qua, cam khi còn ≤ 7 ngày */
export function CutOffDate({ date, today }: { date: string; today: string }) {
  const left = diffDays(today, date);
  return (
    <span className={cn("whitespace-nowrap tabular-nums", left < 0 ? "font-medium text-rose-700" : left <= 7 && "font-medium text-amber-700")} title={left < 0 ? `Quá cut-off ${-left} ngày` : `Còn ${left} ngày`}>
      {fmtDate(date)}
    </span>
  );
}
