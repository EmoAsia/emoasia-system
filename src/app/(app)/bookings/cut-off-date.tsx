import { fmtDate } from "@/lib/domain/dates";
import { cn } from "@/lib/utils";

/** Hạn cut-off: đỏ khi đã qua mà chưa chốt, cam khi còn ≤ 7 ngày */
export function CutOffDate({ date, done, today }: { date: string; done: boolean; today: string }) {
  if (!date) return null;
  const left = Math.round((Date.parse(date) - Date.parse(today)) / 86_400_000);
  const tone = done ? "text-muted-foreground" : left < 0 ? "font-medium text-rose-700" : left <= 7 ? "font-medium text-amber-700" : "";
  return (
    <span className={cn("whitespace-nowrap tabular-nums", tone)} title={done ? "Đã chốt" : left < 0 ? `Quá cut-off ${-left} ngày` : `Còn ${left} ngày`}>
      {fmtDate(date)}
    </span>
  );
}
