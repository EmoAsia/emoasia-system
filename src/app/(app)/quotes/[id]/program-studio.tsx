"use client";

import { useEffect } from "react";
import { Maximize2, Minimize2, Plus } from "lucide-react";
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
 * Itinerary dạng 3 cột (mockup Program Studio): trái = các ngày (✓ / ngắn / trống) + Phần chung, giữa = soạn ngày đang
 * chọn (hoặc Phần chung), phải = phần chung khách đọc + giá gửi khách + dịch vụ của ngày. Toàn màn hình: Esc thu nhỏ,
 * Alt + ↑ / ↓ chuyển ngày.
 */
export function ProgramStudio({
  days, startDate, lines, cov, selected, onSelect, renderDay, common, side, dayActions, onAddDay, cityName, full, onFull, tourMode,
}: {
  days: QuoteDay[];
  startDate?: string;
  lines: Pick<QuoteLine, "dayNo" | "category" | "unit" | "times" | "name" | "quantity">[];
  /** Độ phủ theo nhóm (coverage() của tick-grid) */
  cov: Record<string, Cover[]>;
  selected: StudioSel;
  onSelect: (s: StudioSel) => void;
  /** Trình soạn 1 ngày (cột giữa) */
  renderDay: (d: QuoteDay) => React.ReactNode;
  /** Phần chung (mở đầu, ảnh bìa, bao gồm, chính sách…) — cột giữa khi chọn "Phần chung" */
  common: React.ReactNode;
  /** Cột phải: tóm tắt phần chung + giá gửi khách */
  side?: React.ReactNode;
  /** Nút của ngày đang soạn (chèn từ tour, chèn / xoá ngày) */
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

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (full && e.key === "Escape") onFull(false);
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
  const done = days.filter((d) => dayFlag(d) === "ok").length;
  const dateOf = (dn: number) => (!tourMode && startDate ? dayDate(startDate, dn) : undefined);

  const nav = (
    <nav aria-label="Các ngày" className={cn("min-w-0 border-b md:border-r md:border-b-0", full ? "overflow-auto" : "md:max-h-[75vh] md:overflow-auto")}>
      <div className="flex items-center justify-between px-3 pt-3 pb-1">
        <span className="text-[11px] font-semibold tracking-wider text-muted-foreground uppercase">{n} ngày</span>
        {onAddDay && <Button variant="ghost" size="sm" className="h-7" onClick={onAddDay}><Plus /> Ngày</Button>}
      </div>
      <ol className="flex gap-1 overflow-x-auto px-2 pb-2 md:block md:space-y-0.5 md:overflow-visible">
        {days.map((d) => {
          const f = dayFlag(d);
          const g = gapsOf(d.dayNo).length;
          const date = dateOf(d.dayNo);
          const on = d.dayNo === sel;
          return (
            <li key={d.dayNo} className="shrink-0">
              <button type="button" onClick={() => onSelect(d.dayNo)} aria-current={on ? "step" : undefined}
                className={cn("flex w-full items-start gap-2 rounded-lg px-2 py-1.5 text-left max-md:w-44", on ? "bg-primary text-primary-foreground" : "hover:bg-muted")}>
                <b className={cn("mt-0.5 grid size-6 shrink-0 place-items-center rounded-md text-xs", on ? "bg-white/20" : "bg-muted")}>{d.dayNo}</b>
                <span className="min-w-0 flex-1">
                  <span className={cn("block truncate text-sm font-medium", !d.title && "italic opacity-70")}>{d.title || "Chưa có tiêu đề"}</span>
                  <span className={cn("block truncate text-[11px]", on ? "opacity-80" : "text-muted-foreground")}>
                    {[date ? `${date.slice(8, 10)}/${date.slice(5, 7)}` : null, d.dayNo < n ? `đêm ${d.cityId ? cityName(d.cityId) ?? "—" : "—"}` : "về"].filter(Boolean).join(" · ")}
                  </span>
                </span>
                <span className="flex shrink-0 flex-col items-end gap-0.5">
                  {f === "ok" ? <span className={cn("text-xs font-bold", on ? "" : "text-emerald-600")}>✓</span>
                    : <span className={cn("rounded px-1 text-[10px] font-medium", f === "empty" ? "bg-red-100 text-red-800" : "bg-amber-100 text-amber-900")}>{f === "empty" ? "trống" : "ngắn"}</span>}
                  {g > 0 && <span className="rounded bg-amber-100 px-1 text-[10px] font-medium text-amber-900" title="Chỗ chương trình cần mà chưa có dịch vụ">{g} thiếu DV</span>}
                </span>
              </button>
            </li>
          );
        })}
        <li className="shrink-0 md:mt-2 md:border-t md:pt-2">
          <button type="button" onClick={() => onSelect("common")} aria-current={sel === "common" ? "step" : undefined}
            className={cn("flex w-full items-start gap-2 rounded-lg px-2 py-1.5 text-left max-md:w-44", sel === "common" ? "bg-primary text-primary-foreground" : "hover:bg-muted")}>
            <b className={cn("mt-0.5 grid size-6 shrink-0 place-items-center rounded-md text-xs", sel === "common" ? "bg-white/20" : "bg-muted")}>·</b>
            <span className="min-w-0 flex-1">
              <span className="block text-sm font-medium">Phần chung</span>
              <span className={cn("block truncate text-[11px]", sel === "common" ? "opacity-80" : "text-muted-foreground")}>mở đầu · bao gồm · chính sách</span>
            </span>
          </button>
        </li>
      </ol>
    </nav>
  );

  const date = day ? dateOf(day.dayNo) : undefined;
  const center = (
    <section aria-label={day ? `Ngày ${day.dayNo}` : "Phần chung"} className={cn("min-w-0 space-y-4 p-4 sm:p-5", full && "overflow-auto")}>
      {day ? (
        <>
          <div className="flex flex-wrap items-center gap-2">
            <span className="rounded-md bg-primary px-2 py-0.5 text-sm font-bold text-primary-foreground">N{day.dayNo}</span>
            <span className="text-sm font-medium">{date ? `${DOW_FULL[new Date(`${date}T00:00:00`).getDay()]} ${date.slice(8, 10)}/${date.slice(5, 7)}/${date.slice(0, 4)}` : `Ngày ${day.dayNo}`}</span>
            <span className="inline-flex items-center gap-0.5 text-sm text-muted-foreground">
              {day.dayNo > 1 && <Button variant="ghost" size="sm" className="h-7 px-2" onClick={() => onSelect(day.dayNo - 1)} aria-label="Ngày trước">‹ N{day.dayNo - 1}</Button>}
              <Button variant="ghost" size="sm" className="h-7 px-2" onClick={() => onSelect(day.dayNo >= n ? "common" : day.dayNo + 1)} aria-label="Ngày sau">{day.dayNo >= n ? "Phần chung" : `N${day.dayNo + 1}`} ›</Button>
            </span>
            <span className="flex-1" />
            {dayActions?.(day)}
          </div>
          {renderDay(day)}
        </>
      ) : common}
    </section>
  );

  const dl = day ? linesOf(day.dayNo) : [];
  const dg = day ? gapsOf(day.dayNo) : [];
  const right = (
    <aside aria-label="Phần chung và dịch vụ" className={cn("space-y-4 border-t p-4 text-sm xl:border-t-0 xl:border-l md:col-span-2 xl:col-span-1", full && "overflow-auto")}>
      {day && (
        <div>
          <p className="text-[11px] font-semibold tracking-wider text-muted-foreground uppercase">Dịch vụ ngày {day.dayNo} · {dl.length}</p>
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
          {dg.length > 0 && (
            <p className="mt-2 rounded-md border border-dashed border-amber-500 bg-amber-50 p-2 text-amber-900 dark:bg-amber-500/10 dark:text-amber-100">
              Chưa có dịch vụ: {dg.map((s) => SECTION_SHORT[s.key]).join(", ")}
            </p>
          )}
        </div>
      )}
      {side}
    </aside>
  );

  const head = (
    <div className="flex flex-wrap items-center gap-2 border-b px-3 py-2">
      {full && <Button variant="outline" size="sm" onClick={() => onFull(false)}><Minimize2 /> Thu nhỏ <kbd className="ml-1 rounded border px-1 text-[10px]">Esc</kbd></Button>}
      <span className="text-sm font-semibold">Chương trình</span>
      <span className="text-xs text-muted-foreground">{done}/{n} ngày xong</span>
      <InfoTip>Trái: các ngày (✓ đủ, “ngắn” = mô tả dưới {SHORT_DESC} ký tự, “trống” = chưa có tiêu đề / mô tả, “thiếu DV” = chương trình cần mà chưa có dịch vụ ở Tính giá) và Phần chung. Giữa: soạn ngày đang chọn — bữa ăn đồng bộ với Tính giá. Phải: phần chung khách đọc + giá gửi khách. Alt + ↑ / ↓ để chuyển ngày.</InfoTip>
      <span className="flex-1" />
      {!full && <Button variant="outline" size="sm" onClick={() => onFull(true)}><Maximize2 /> Toàn màn hình</Button>}
    </div>
  );

  const body = (
    <div className={cn("grid grid-cols-[minmax(0,1fr)] md:grid-cols-[15rem_minmax(0,1fr)] xl:grid-cols-[15rem_minmax(0,1fr)_18rem]", full && "min-h-0 flex-1")}>
      {nav}{center}{right}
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
