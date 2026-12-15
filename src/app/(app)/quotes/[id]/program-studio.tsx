"use client";

import { useEffect } from "react";
import { Maximize2, Minimize2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { InfoTip } from "@/components/info-tip";
import { cn } from "@/lib/utils";
import { dayDate, type QuoteDay, type QuoteLine } from "@/lib/domain/quote";
import { GRID_SECTIONS, SECTION_SHORT, isNightly, lineDays, type Cover } from "@/lib/domain/tick-grid";

const DOW = ["CN", "T2", "T3", "T4", "T5", "T6", "T7"];
/** Mô tả ngắn hơn mức này = "ngắn" (nhắc soạn thêm) */
const SHORT_DESC = 120;

/**
 * Itinerary dạng 3 cột: trái = danh sách ngày (cờ trống / ngắn), giữa = soạn 1 ngày, phải = dịch vụ của ngày + chỗ
 * chương trình cần mà chưa có dịch vụ (từ Bảng tick). Nút Toàn màn hình phóng ra cả cửa sổ (Esc để thu nhỏ).
 */
export function ProgramStudio({
  days, startDate, lines, cov, selected, onSelect, renderDay, dayActions, cityName, full, onFull, tourMode,
}: {
  days: QuoteDay[];
  startDate?: string;
  lines: Pick<QuoteLine, "dayNo" | "category" | "unit" | "times" | "name" | "quantity">[];
  /** Độ phủ theo nhóm (coverage() của tick-grid) */
  cov: Record<string, Cover[]>;
  selected: number;
  onSelect: (dayNo: number) => void;
  renderDay: (d: QuoteDay) => React.ReactNode;
  /** Nút của ngày đang soạn (chèn / xoá ngày, chèn từ tour) */
  dayActions?: (d: QuoteDay) => React.ReactNode;
  cityName: (id: string) => string | undefined;
  full: boolean;
  onFull: (v: boolean) => void;
  tourMode?: boolean;
}) {
  const n = days.length;
  const day = days.find((d) => d.dayNo === selected) ?? days[0];

  useEffect(() => {
    if (!full) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onFull(false);
      // Alt + ↑ / ↓: chuyển ngày
      if (e.altKey && (e.key === "ArrowDown" || e.key === "ArrowUp")) onSelect(Math.min(n, Math.max(1, selected + (e.key === "ArrowDown" ? 1 : -1))));
    };
    window.addEventListener("keydown", onKey);
    document.body.style.overflow = "hidden";
    return () => {
      window.removeEventListener("keydown", onKey);
      document.body.style.overflow = "";
    };
  }, [full, onFull, onSelect, selected, n]);

  const flag = (d: QuoteDay) => (!d.title && !d.descriptionEn ? "empty" : (d.descriptionEn ?? "").trim().length < SHORT_DESC ? "short" : "ok");
  const counts = { empty: days.filter((d) => flag(d) === "empty").length, short: days.filter((d) => flag(d) === "short").length };
  const gapsOf = (dn: number) => GRID_SECTIONS.filter((s) => cov[s.key]?.[dn - 1] === "gap");
  const linesOf = (dn: number) => lines.filter((l) => lineDays(l, n).includes(dn));

  if (!day) return null;
  const date = !tourMode && startDate ? dayDate(startDate, day.dayNo) : undefined;
  const dl = linesOf(day.dayNo);
  const dg = gapsOf(day.dayNo);

  const body = (
    <div className={cn("grid grid-cols-[minmax(0,1fr)] gap-0 md:grid-cols-[13rem_minmax(0,1fr)] xl:grid-cols-[13rem_minmax(0,1fr)_17rem]", full && "min-h-0 flex-1")}>
      {/* Danh sách ngày */}
      <nav aria-label="Các ngày" className={cn("min-w-0 border-b md:border-r md:border-b-0", full ? "overflow-auto" : "md:max-h-[70vh] md:overflow-auto")}>
        <ol className="flex gap-1 overflow-x-auto p-2 md:block md:space-y-0.5 md:overflow-visible">
          {days.map((d) => {
            const f = flag(d);
            const g = gapsOf(d.dayNo).length;
            return (
              <li key={d.dayNo} className="shrink-0">
                <button type="button" onClick={() => onSelect(d.dayNo)} aria-current={d.dayNo === day.dayNo ? "step" : undefined}
                  className={cn("flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm", d.dayNo === day.dayNo ? "bg-primary text-primary-foreground" : "hover:bg-muted")}>
                  <b className="w-6 shrink-0 text-xs">N{d.dayNo}</b>
                  <span className={cn("min-w-0 flex-1 truncate max-md:max-w-28", !d.title && "italic opacity-70")}>{d.title || "Chưa có tiêu đề"}</span>
                  {f !== "ok" && <span className={cn("size-2 shrink-0 rounded-full", f === "empty" ? "bg-destructive" : "bg-amber-500")} title={f === "empty" ? "Trống" : "Mô tả ngắn"} />}
                  {g > 0 && <span className="shrink-0 rounded bg-amber-100 px-1 text-[10px] font-medium text-amber-900" title="Thiếu dịch vụ">{g}</span>}
                </button>
              </li>
            );
          })}
        </ol>
      </nav>

      {/* Soạn 1 ngày */}
      <section aria-label={`Ngày ${day.dayNo}`} className={cn("min-w-0 space-y-3 p-4", full && "overflow-auto")}>
        <div className="flex flex-wrap items-center gap-2">
          <span className="rounded-md bg-primary px-2 py-0.5 text-sm font-bold text-primary-foreground">Ngày {day.dayNo}</span>
          {date && <span className="text-sm text-muted-foreground">{DOW[new Date(`${date}T00:00:00`).getDay()]} {date.slice(8, 10)}/{date.slice(5, 7)}</span>}
          {day.cityId && day.dayNo < n && <span className="rounded bg-muted px-1.5 text-xs text-muted-foreground">đêm {cityName(day.cityId)}</span>}
          <span className="flex-1" />
          {dayActions?.(day)}
          <Button variant="ghost" size="sm" disabled={day.dayNo <= 1} onClick={() => onSelect(day.dayNo - 1)} aria-label="Ngày trước">‹</Button>
          <Button variant="ghost" size="sm" disabled={day.dayNo >= n} onClick={() => onSelect(day.dayNo + 1)} aria-label="Ngày sau">›</Button>
        </div>
        <div className="grid gap-2">{renderDay(day)}</div>
      </section>

      {/* Dịch vụ của ngày */}
      <aside aria-label="Dịch vụ của ngày" className={cn("space-y-3 border-t p-4 text-sm xl:border-t-0 xl:border-l md:col-span-2 xl:col-span-1", full && "overflow-auto")}>
        <div>
          <p className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">Dịch vụ ngày {day.dayNo}</p>
          {dl.length === 0 ? <p className="mt-1 text-muted-foreground">Chưa có dịch vụ</p> : (
            <ul className="mt-1 space-y-1">
              {dl.map((l, i) => (
                <li key={i} className="flex gap-2">
                  <span className="min-w-0 flex-1 truncate" title={l.name}>{l.name}</span>
                  {isNightly(l) && (l.times ?? 1) > 1 && <span className="shrink-0 text-xs text-muted-foreground">{l.times} đêm</span>}
                </li>
              ))}
            </ul>
          )}
        </div>
        {dg.length > 0 && (
          <div className="rounded-md border border-dashed border-amber-500 bg-amber-50 p-2 text-amber-900 dark:bg-amber-500/10 dark:text-amber-100">
            <p className="text-xs font-semibold">Chương trình cần, chưa có dịch vụ</p>
            <p className="mt-0.5">{dg.map((s) => SECTION_SHORT[s.key]).join(", ")}</p>
          </div>
        )}
      </aside>
    </div>
  );

  const head = (
    <div className="flex flex-wrap items-center gap-2 border-b px-3 py-2">
      {full && <Button variant="outline" size="sm" onClick={() => onFull(false)}><Minimize2 /> Thu nhỏ <kbd className="ml-1 rounded border px-1 text-[10px]">Esc</kbd></Button>}
      <span className="text-sm font-semibold">Chương trình theo ngày</span>
      <InfoTip>Trái: các ngày (chấm đỏ = trống, vàng = mô tả còn ngắn, số vàng = chỗ chương trình cần mà chưa có dịch vụ). Giữa: soạn ngày đang chọn. Phải: dịch vụ của ngày — chọn dịch vụ ở tab Pricing. Toàn màn hình: Alt + ↑ / ↓ để chuyển ngày.</InfoTip>
      <span className="text-xs text-muted-foreground">{n} ngày{counts.empty ? ` · ${counts.empty} trống` : ""}{counts.short ? ` · ${counts.short} mô tả ngắn` : ""}</span>
      <span className="flex-1" />
      {!full && <Button variant="outline" size="sm" onClick={() => onFull(true)}><Maximize2 /> Toàn màn hình</Button>}
    </div>
  );

  if (full)
    return (
      <div className="fixed inset-0 z-50 flex flex-col bg-background" role="dialog" aria-label="Soạn chương trình toàn màn hình">
        {head}
        {body}
      </div>
    );
  return <div id="quote-days" className="scroll-mt-36 rounded-xl border bg-card">{head}{body}</div>;
}
