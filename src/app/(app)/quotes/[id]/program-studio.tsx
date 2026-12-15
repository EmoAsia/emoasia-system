"use client";

import { useEffect, useState } from "react";
import { Minimize2, Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { InfoTip } from "@/components/info-tip";
import { cn } from "@/lib/utils";
import { dayDate, type QuoteDay, type QuoteLine } from "@/lib/domain/quote";
import { GRID_SECTIONS, SECTION_SHORT, isNightly, lineDays, type Cover } from "@/lib/domain/tick-grid";

const DOW_FULL = ["Chủ nhật", "Thứ Hai", "Thứ Ba", "Thứ Tư", "Thứ Năm", "Thứ Sáu", "Thứ Bảy"];
/** Mô tả ngắn hơn mức này = "ngắn" (nhắc soạn thêm) */
export const SHORT_DESC = 120;

export type StudioSel = number | "common";

/** Trạng thái soạn của 1 ngày */
export const dayFlag = (d: Pick<QuoteDay, "title" | "descriptionEn">) =>
  !d.title && !d.descriptionEn ? "empty" : (d.descriptionEn ?? "").trim().length < SHORT_DESC ? "short" : "ok";

/**
 * Tab Chương trình (mockup Program Studio): trái = các ngày (✓ / ngắn / trống) + Phần chung; giữa = soạn ngày đang chọn
 * và thẻ Phần chung bên dưới (chọn "Phần chung" thì soạn phần chung); phải = thanh hẹp "DV" (dịch vụ của ngày) /
 * "gợi ý" (chỗ chương trình cần mà chưa có dịch vụ). Toàn màn hình: Esc thu nhỏ, Alt + ↑ / ↓ chuyển ngày.
 */
export function ProgramStudio({
  days, startDate, lines, cov, selected, onSelect, renderDay, common, commonSummary, dayActions, onAddDay, cityName, full, onFull, tourMode,
}: {
  days: QuoteDay[];
  startDate?: string;
  lines: Pick<QuoteLine, "dayNo" | "category" | "unit" | "times" | "name" | "quantity">[];
  /** Độ phủ theo nhóm (coverage() của tick-grid) */
  cov: Record<string, Cover[]>;
  selected: StudioSel;
  onSelect: (s: StudioSel) => void;
  /** Trình soạn 1 ngày */
  renderDay: (d: QuoteDay) => React.ReactNode;
  /** Soạn phần chung (khi chọn "Phần chung") */
  common: React.ReactNode;
  /** Thẻ tóm tắt phần chung + giá gửi khách (dưới trình soạn ngày) */
  commonSummary?: React.ReactNode;
  /** Nút của ngày đang soạn (chèn từ tour, menu ⋯) */
  dayActions?: (d: QuoteDay) => React.ReactNode;
  onAddDay?: () => void;
  cityName: (id: string) => string | undefined;
  full: boolean;
  onFull: (v: boolean) => void;
  tourMode?: boolean;
}) {
  const n = days.length;
  const sel: StudioSel = selected === "common" ? "common" : Math.min(Math.max(1, selected), n);
  const day = sel === "common" ? undefined : days.find((d) => d.dayNo === sel);
  const [rail, setRail] = useState<"dv" | "gap" | null>(null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (full && e.key === "Escape") onFull(false);
      const t = e.target as HTMLElement | null;
      const typing = t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.tagName === "SELECT" || t.isContentEditable);
      if (!typing && !e.metaKey && !e.ctrlKey && !e.altKey && (e.key === "f" || e.key === "F")) onFull(!full);
      // Alt + ↑ / ↓: chuyển ngày
      if (e.altKey && (e.key === "ArrowDown" || e.key === "ArrowUp")) {
        e.preventDefault();
        const cur = sel === "common" ? n + 1 : sel;
        const next = cur + (e.key === "ArrowDown" ? 1 : -1);
        onSelect(next > n ? "common" : Math.max(1, next));
      }
    };
    window.addEventListener("keydown", onKey);
    if (full) document.body.style.overflow = "hidden";
    return () => {
      window.removeEventListener("keydown", onKey);
      document.body.style.overflow = "";
    };
  }, [full, onFull, onSelect, sel, n]);

  const gapsOf = (dn: number) => GRID_SECTIONS.filter((s) => cov[s.key]?.[dn - 1] === "gap");
  const linesOf = (dn: number) => lines.filter((l) => lineDays(l, n).includes(dn));
  const dateOf = (dn: number) => (!tourMode && startDate ? dayDate(startDate, dn) : undefined);
  const card = "rounded-xl border bg-card";

  const nav = (
    <nav aria-label="Các ngày" className={cn(card, "min-w-0 self-start", full ? "max-h-full overflow-auto" : "md:sticky md:top-20 md:max-h-[calc(100vh-6rem)] md:overflow-auto")}>
      <div className="flex items-center justify-between px-4 pt-3 pb-1">
        <span className="text-[11px] font-semibold tracking-wider text-muted-foreground uppercase">{n} ngày</span>
        {onAddDay && <Button variant="outline" size="sm" className="h-7" onClick={onAddDay}><Plus /> Ngày</Button>}
      </div>
      <ol className="flex gap-1 overflow-x-auto px-2 pb-2 md:block md:space-y-0.5 md:overflow-visible">
        {days.map((d) => {
          const f = dayFlag(d);
          const date = dateOf(d.dayNo);
          const on = d.dayNo === sel;
          return (
            <li key={d.dayNo} className="shrink-0">
              <button type="button" onClick={() => onSelect(d.dayNo)} aria-current={on ? "step" : undefined}
                className={cn("flex w-full items-center gap-2.5 rounded-lg border-l-[3px] px-2 py-1.5 text-left max-md:w-48", on ? "border-l-primary bg-primary/10" : "border-l-transparent hover:bg-muted")}>
                <b className="w-6 shrink-0 text-center text-sm tabular-nums text-muted-foreground">{d.dayNo}</b>
                <span className="min-w-0 flex-1">
                  <span className={cn("block truncate text-sm font-semibold", !d.title && "font-normal text-muted-foreground italic")}>{d.title || "Chưa có tiêu đề"}</span>
                  <span className="block truncate text-[11px] text-muted-foreground">
                    {[date ? `${date.slice(8, 10)}/${date.slice(5, 7)}` : `N${d.dayNo}`, d.dayNo < n ? `đêm ${d.cityId ? cityName(d.cityId) ?? "—" : "—"}` : "về"].join(" · ")}
                  </span>
                </span>
                {f === "ok" ? <span className="shrink-0 text-sm text-emerald-600">✓</span>
                  : <span className={cn("shrink-0 rounded px-1.5 text-[10px] font-semibold", f === "empty" ? "bg-amber-100 text-amber-900" : "bg-amber-50 text-amber-800")}>{f === "empty" ? "trống" : "ngắn"}</span>}
              </button>
            </li>
          );
        })}
        <li className="shrink-0 md:mt-2 md:border-t md:pt-2">
          <button type="button" onClick={() => onSelect("common")} aria-current={sel === "common" ? "step" : undefined}
            className={cn("flex w-full items-center gap-2.5 rounded-lg border-l-[3px] px-2 py-1.5 text-left max-md:w-48", sel === "common" ? "border-l-primary bg-primary/10" : "border-l-transparent hover:bg-muted")}>
            <b className="w-6 shrink-0 text-center text-sm text-muted-foreground">·</b>
            <span className="min-w-0 flex-1">
              <span className="block text-sm font-semibold">Phần chung</span>
              <span className="block truncate text-[11px] text-muted-foreground">mở đầu · bao gồm · chính sách</span>
            </span>
          </button>
        </li>
      </ol>
    </nav>
  );

  const date = day ? dateOf(day.dayNo) : undefined;
  const editor = day ? (
    <section aria-label={`Ngày ${day.dayNo}`} className={cn(card, "min-w-0 space-y-4 p-4 sm:p-5")}>
      <div className="flex flex-wrap items-center gap-2">
        <span className="rounded-md bg-primary px-2 py-0.5 text-base font-bold text-primary-foreground">N{day.dayNo}</span>
        <span className="text-sm text-muted-foreground">{date ? `${DOW_FULL[new Date(`${date}T00:00:00`).getDay()]} ${date.slice(8, 10)}/${date.slice(5, 7)}/${date.slice(0, 4)}` : `Ngày ${day.dayNo}`}</span>
        <span className="flex-1" />
        {day.dayNo > 1 && <Button variant="outline" size="sm" className="h-8" onClick={() => onSelect(day.dayNo - 1)} aria-label="Ngày trước">‹ N{day.dayNo - 1}</Button>}
        <Button variant="outline" size="sm" className="h-8" onClick={() => onSelect(day.dayNo >= n ? "common" : day.dayNo + 1)} aria-label="Ngày sau">{day.dayNo >= n ? "Phần chung" : `N${day.dayNo + 1}`} ›</Button>
        {dayActions?.(day)}
      </div>
      {renderDay(day)}
    </section>
  ) : (
    <section aria-label="Phần chung" className="min-w-0">{common}</section>
  );

  const dl = day ? linesOf(day.dayNo) : [];
  const dg = day ? gapsOf(day.dayNo) : [];
  const railBtn = (k: "dv" | "gap", num: number, label: string, warn?: boolean) => (
    <button type="button" aria-expanded={rail === k} onClick={() => setRail(rail === k ? null : k)}
      className={cn("grid w-full place-items-center rounded-xl border px-1 py-2 text-center", warn ? "border-amber-400 bg-amber-50 text-amber-900" : "bg-card", rail === k && "ring-2 ring-primary/40")}>
      <b className="text-base leading-none tabular-nums">{num}</b>
      <span className="mt-1 text-[11px] leading-tight">{label}</span>
    </button>
  );
  const railEl = day && (
    <aside aria-label="Dịch vụ của ngày" className="relative flex gap-2 xl:sticky xl:top-20 xl:flex-col xl:self-start">
      {railBtn("dv", dl.length, "DV")}
      {railBtn("gap", dg.length, "gợi ý", dg.length > 0)}
      {rail && (
        <div className="absolute top-full right-0 z-30 mt-2 w-72 rounded-lg border bg-popover p-3 text-sm shadow-lg xl:top-0 xl:right-full xl:mt-0 xl:mr-2">
          {rail === "dv" ? (
            <>
              <p className="text-[11px] font-semibold tracking-wider text-muted-foreground uppercase">Dịch vụ ngày {day.dayNo}</p>
              {dl.length === 0 ? <p className="mt-1 text-muted-foreground">Chưa có dịch vụ — chọn ở Tính giá</p> : (
                <ul className="mt-1 space-y-1">
                  {dl.map((l, i) => (
                    <li key={i} className="flex gap-2">
                      <span className="min-w-0 flex-1 truncate" title={l.name}>{l.name}</span>
                      {isNightly(l) && (l.times ?? 1) > 1 && <span className="shrink-0 text-xs text-muted-foreground">{l.times} đêm</span>}
                    </li>
                  ))}
                </ul>
              )}
            </>
          ) : (
            <>
              <p className="text-[11px] font-semibold tracking-wider text-muted-foreground uppercase">Chương trình cần, chưa có dịch vụ</p>
              <p className="mt-1">{dg.length ? dg.map((s) => SECTION_SHORT[s.key]).join(", ") : "Ngày này đủ dịch vụ"}</p>
            </>
          )}
        </div>
      )}
    </aside>
  );

  const body = (
    <div className={cn("grid grid-cols-[minmax(0,1fr)] gap-4 md:grid-cols-[18rem_minmax(0,1fr)]", day && "xl:grid-cols-[18rem_minmax(0,1fr)_4rem]", full && "min-h-0 flex-1 overflow-auto p-4")}>
      {nav}
      <div className="min-w-0 space-y-4">
        {editor}
        {day && commonSummary}
      </div>
      {railEl}
    </div>
  );

  if (full)
    return (
      <div className="fixed inset-0 z-50 flex flex-col bg-muted/40" role="dialog" aria-label="Soạn chương trình toàn màn hình">
        <div className="flex flex-wrap items-center gap-2 border-b bg-background px-4 py-2">
          <Button variant="outline" size="sm" onClick={() => onFull(false)}><Minimize2 /> Thu nhỏ <kbd className="ml-1 rounded border px-1 text-[10px]">Esc</kbd></Button>
          <span className="text-sm font-semibold">Chương trình</span>
          <InfoTip>Alt + ↑ / ↓ để chuyển ngày. Bữa ăn đồng bộ với Tính giá.</InfoTip>
        </div>
        {body}
      </div>
    );
  return <div id="quote-days" className="scroll-mt-36">{body}</div>;
}
