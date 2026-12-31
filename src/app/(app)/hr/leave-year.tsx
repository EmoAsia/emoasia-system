import Link from "next/link";
import { Section } from "@/components/lean";
import { fmtDate, fmtMonth } from "@/lib/domain/dates";
import { expiryOf, leaveStartOf, ruleAt, type WorkCalendar } from "@/lib/hr/calendar";
import { leaveYear, type LeaveBook } from "@/lib/hr/leave";
import { cn } from "@/lib/utils";
import { dayNum } from "./ui";

/** Bảng phép theo tháng: cộng, nghỉ, hết hạn, còn lại — mỗi dòng cộng ra đúng số dòng dưới */
export function LeaveYear({ cal, book, year, today, href }: { cal: WorkCalendar; book: LeaveBook; year: number; today: string; href: (year: number) => string }) {
  const { opening, months } = leaveYear(cal, book, year);
  const month = today.slice(0, 7), rule = ruleAt(cal.settings, `${year}-12`), thisYear = Number(today.slice(0, 4)), startYear = Number(leaveStartOf(cal.settings).slice(0, 4));
  const adjusted = months.some((m) => m.adjust), expired = months.some((m) => m.expired);
  const years = [thisYear - 1, thisYear, thisYear + 1].filter((y) => y >= startYear);
  const n = (v: number, sign = "") => (v ? `${sign}${dayNum(v)}` : "");
  const official = book.employee.probationEnd && book.employee.probationEnd >= `${year}-01-01` && !rule.probationLeave;
  return (
    <Section
      box={months.length === 0}
      title={`Phép năm ${year}`}
      info={<>Mỗi tháng cộng {dayNum(rule.leavePerMonth)} ngày{official ? `, từ khi hết thử việc ${fmtDate(book.employee.probationEnd)}` : ""}{rule.seniorityYears ? `; đủ mỗi ${rule.seniorityYears} năm làm việc thêm 1 ngày / năm` : ""}. Chỉ dùng được phép đã cộng. Phép chưa dùng tự chuyển sang năm sau, dùng tới hết {fmtDate(expiryOf(cal.settings, year + 1))}. Tháng sau là dự kiến theo đơn đã duyệt.</>}
      action={years.length > 1 && years.map((y) => <Link key={y} href={href(y)} scroll={false} className={cn("px-1 text-sm", y === year ? "font-semibold" : "text-muted-foreground hover:underline")}>{y}</Link>)}
    >
      {months.length === 0 ? <p className="text-sm text-muted-foreground">Phép tính trong app từ {fmtMonth(leaveStartOf(cal.settings))}.</p> : (
        <div className="overflow-x-auto rounded-xl border bg-card">
          <table className="w-full text-sm tabular-nums">
            <thead className="bg-muted/50 text-xs text-muted-foreground">
              <tr>
                {["Tháng", "Cộng", adjusted && "Điều chỉnh", "Nghỉ", expired && "Hết hạn", "Còn"].filter(Boolean).map((h, i) => <th key={h as string} className={cn("px-3 py-2 font-medium", i ? "text-right" : "text-left")}>{h}</th>)}
              </tr>
            </thead>
            <tbody>
              {opening !== 0 && (
                <tr className="border-t">
                  <td className="px-3 py-1.5" colSpan={2 + Number(adjusted) + 1 + Number(expired)}>Chuyển từ {year - 1}, dùng tới {fmtDate(expiryOf(cal.settings, year))}</td>
                  <td className="px-3 py-1.5 text-right font-medium">{dayNum(opening)}</td>
                </tr>
              )}
              {months.map((m) => (
                <tr key={m.month} className={cn("border-t", m.month > month && "text-muted-foreground", m.month === month && "bg-muted/40 font-medium")}>
                  <td className="px-3 py-1.5">{fmtMonth(m.month)}</td>
                  <td className="px-3 py-1.5 text-right">{n(m.earned, "+")}</td>
                  {adjusted && <td className="px-3 py-1.5 text-right">{n(m.adjust, m.adjust > 0 ? "+" : "")}</td>}
                  <td className="px-3 py-1.5 text-right">{n(m.used, "−")}</td>
                  {expired && <td className="px-3 py-1.5 text-right text-amber-700">{n(m.expired, "−")}</td>}
                  <td className={cn("px-3 py-1.5 text-right", m.left < 0 && "text-rose-700")}>{dayNum(m.left)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Section>
  );
}
