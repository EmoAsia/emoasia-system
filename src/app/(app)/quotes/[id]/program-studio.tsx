"use client";

import { useEffect, useRef, useState } from "react";
import { GripVertical, Minimize2, Plus, Send } from "lucide-react";
import { Button } from "@/components/ui/button";
import { InfoTip } from "@/components/info-tip";
import { cn } from "@/lib/utils";
import { dayDate, type QuoteDay, type QuoteLine } from "@/lib/domain/quote";
import type { ProductCategory } from "@/lib/domain/catalog";
import type { DayChange } from "@/lib/domain/program-diff";
import { GRID_SECTIONS, SECTION_SHORT, isNightly, lineDays, type Cover } from "@/lib/domain/tick-grid";

const DOW_FULL = ["Chủ nhật", "Thứ Hai", "Thứ Ba", "Thứ Tư", "Thứ Năm", "Thứ Sáu", "Thứ Bảy"];
/** Mô tả ngắn hơn mức này = "ngắn" (nhắc soạn thêm) */
export const SHORT_DESC = 120;

export type StudioSel = number | "common";

/** Nhãn ngắn theo nhóm dịch vụ (cột dịch vụ của ngày) */
const CAT_TAG: Partial<Record<ProductCategory, [string, string]>> = {
  TRANSPORT: ["Xe", "bg-sky-100 text-sky-900"], JOIN_TOUR: ["Tour", "bg-amber-100 text-amber-900"], CRUISE: ["Tàu", "bg-amber-100 text-amber-900"],
  HOTEL: ["KS", "bg-emerald-100 text-emerald-900"], GUIDE: ["HDV", "bg-violet-100 text-violet-900"], MEAL: ["Ăn", "bg-orange-100 text-orange-900"],
  TICKET: ["Vé", "bg-cyan-100 text-cyan-900"], FLIGHT: ["Bay", "bg-rose-100 text-rose-900"], OVERSEAS_TOUR: ["NN", "bg-lime-100 text-lime-900"],
};
/** Từ khoá tiếng Anh để đối chiếu nội dung ngày ↔ dịch vụ */
const CAT_WORDS: Partial<Record<ProductCategory, [string, RegExp]>> = {
  TRANSPORT: ["xe", /transfer|drive|driver|car|van|bus|limousine|pick ?up|road/i],
  JOIN_TOUR: ["tour ghép", /tour|excursion|day trip/i],
  CRUISE: ["du thuyền", /cruise|boat|junk|bay/i],
  HOTEL: ["khách sạn", /hotel|check[- ]?in|resort|overnight|homestay|stay/i],
  GUIDE: ["guide", /guide/i],
  MEAL: ["bữa ăn", /lunch|dinner|breakfast|meal|brunch|restaurant/i],
  TICKET: ["vé", /ticket|entrance|visit|show|museum|temple/i],
  FLIGHT: ["bay", /flight|fly|airport/i],
};

/** Trạng thái soạn của 1 ngày */
export const dayFlag = (d: Pick<QuoteDay, "title" | "descriptionEn">) =>
  !d.title && !d.descriptionEn ? "empty" : (d.descriptionEn ?? "").trim().length < SHORT_DESC ? "short" : "ok";

/**
 * Tab Chương trình (mockup Program Studio): trái = các ngày (✓ / ngắn / trống) + Phần chung; giữa = soạn ngày đang chọn
 * và thẻ Phần chung bên dưới (chọn "Phần chung" thì soạn phần chung); phải = thanh hẹp "DV" (dịch vụ của ngày) /
 * "gợi ý" (chỗ chương trình cần mà chưa có dịch vụ). Kéo thả ngày ở cột trái để đổi thứ tự (điện thoại: menu ⋯ của ngày). Toàn màn hình: Esc thu nhỏ, Alt + ↑ / ↓ chuyển ngày.
 */
export function ProgramStudio({
  days, startDate, lines, cov, selected, onSelect, renderDay, common, commonSummary, dayActions, onAddDay, onMoveDay, cityName, full, onFull, tourMode,
  title, pricingTab, onPricing, onEditPricing, onSend, sendLabel, changes, commonChanged, changeBanner, baseLabel, compareHref, onPushOps, serviceTag, opsHref, headerExtra, extraSide, renderDayCompact, noServices,
}: {
  days: QuoteDay[];
  startDate?: string;
  lines: QuoteLine[];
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
  /** Nút "+ Ngày": thêm ngày ngay sau ngày `after` */
  onAddDay?: (after: number) => void;
  /** Kéo thả ngày ở cột trái: chuyển ngày `from` tới vị trí `to` */
  onMoveDay?: (from: number, to: number) => void;
  cityName: (id: string) => string | undefined;
  full: boolean;
  onFull: (v: boolean) => void;
  tourMode?: boolean;
  /** Toàn màn hình: tên khách · RV */
  title?: string;
  /** Toàn màn hình: nhãn tab Tính giá ("USD 359 · 2 thiếu") + chuyển sang Tính giá */
  pricingTab?: string;
  onPricing?: () => void;
  /** "Sửa ở Tính giá" ở cột dịch vụ của ngày */
  onEditPricing?: () => void;
  onSend?: () => void;
  sendLabel?: string;
  /** Booking: thay đổi so với bản khách đã xác nhận / đã gửi */
  changes?: DayChange[];
  commonChanged?: boolean;
  /** Dải "Ngày này đã đổi sau khi khách xác nhận" (editor dựng, có nút thay tên) */
  changeBanner?: (d: QuoteDay) => React.ReactNode;
  /** "RV2 · khách xác nhận 03/12" */
  baseLabel?: string;
  compareHref?: string;
  onPushOps?: () => void;
  /** Booking: tình trạng điều hành của dòng */
  serviceTag?: (l: QuoteLine) => { label: string; tone: string } | undefined;
  opsHref?: string;
  /** Nút thêm ở thanh trên (toàn màn hình) — tour mẫu: Dùng cho request… */
  headerExtra?: React.ReactNode;
  /** Thẻ thêm ở cột phải (toàn màn hình) — tour mẫu: Đang dùng tour này */
  extraSide?: React.ReactNode;
  /** Chế độ "Cả chương trình": ô soạn gọn của 1 ngày (các ngày xếp dọc, sửa tại chỗ) */
  renderDayCompact?: (d: QuoteDay) => React.ReactNode;
  /** Bản giá tay: không có dịch vụ danh mục → không có cột DV / gợi ý theo dịch vụ */
  noServices?: boolean;
}) {
  const n = days.length;
  const sel: StudioSel = selected === "common" ? "common" : Math.min(Math.max(1, selected), n);
  const day = sel === "common" ? undefined : days.find((d) => d.dayNo === sel);
  const [rail, setRail] = useState<"dv" | "gap" | null>(null);
  /** Từng ngày / Cả chương trình (nhớ trên trình duyệt) */
  const [allMode, setAllModeState] = useState(false);
  useEffect(() => { if (localStorage.getItem("programAll") === "1") setAllModeState(true); }, []);
  const setAllMode = (v: boolean) => { setAllModeState(v); localStorage.setItem("programAll", v ? "1" : "0"); };
  const all = allMode && !!renderDayCompact;
  /** Ngày vừa soạn — "Về ngày …" từ Phần chung */
  const lastDay = useRef(1);
  useEffect(() => { if (sel !== "common") lastDay.current = sel; }, [sel]);
  /** Kéo thả ngày: `drag` = ngày đang kéo, `drop` = vị trí sẽ thả */
  const [drag, setDrag] = useState<number | null>(null);
  const [drop, setDrop] = useState<number | null>(null);
  const endDrag = () => { setDrag(null); setDrop(null); };
  /** Bấm ngày ở cột trái: chế độ Cả chương trình thì cuộn tới ngày đó */
  const pick = (s: StudioSel) => {
    onSelect(s);
    if (all) requestAnimationFrame(() => document.getElementById(s === "common" ? "studio-common" : `studio-day-${s}`)?.scrollIntoView({ behavior: "smooth", block: "start" }));
  };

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

  const gapsOf = (dn: number) => noServices ? [] : GRID_SECTIONS.filter((s) => cov[s.key]?.[dn - 1] === "gap");
  const linesOf = (dn: number) => lines.filter((l) => lineDays(l, n).includes(dn));
  const dateOf = (dn: number) => (!tourMode && startDate ? dayDate(startDate, dn) : undefined);
  const card = "rounded-xl border bg-card";
  const todo = days.filter((d) => dayFlag(d) !== "ok").length + days.reduce((t, d) => t + gapsOf(d.dayNo).length, 0);
  const done = days.filter((d) => dayFlag(d) === "ok").length;

  // Thêm ngày ngay dưới ngày đang chọn; đang ở Phần chung thì thêm vào cuối
  const addAfter = sel === "common" ? n : sel;
  const nav = (
    <nav aria-label="Các ngày" className={cn(card, "min-w-0 self-start", full ? "max-h-full overflow-auto" : "md:sticky md:top-44 md:max-h-[calc(100vh-12rem)] md:overflow-auto")}>
      <div className="flex items-center justify-between px-4 pt-3 pb-1">
        <span className="text-[11px] font-semibold tracking-wider text-muted-foreground uppercase">{n} ngày{changes?.length ? ` · ${changes.length} đổi` : ""}</span>
        {onAddDay && <Button variant="outline" size="sm" className="h-7" title={addAfter < n ? `Thêm ngày sau ngày ${addAfter}` : "Thêm ngày vào cuối"} onClick={() => onAddDay(addAfter)}><Plus /> Ngày</Button>}
      </div>
      <ol className="flex gap-1 overflow-x-auto px-2 pb-2 md:block md:space-y-0.5 md:overflow-visible">
        {days.map((d) => {
          const f = dayFlag(d);
          const date = dateOf(d.dayNo);
          const on = d.dayNo === sel;
          return (
            <li key={d.dayNo}
              draggable={!!onMoveDay && n > 1}
              onDragStart={onMoveDay ? (e) => { e.dataTransfer.effectAllowed = "move"; e.dataTransfer.setData("text/plain", String(d.dayNo)); setDrag(d.dayNo); } : undefined}
              onDragEnd={endDrag}
              onDragOver={drag === null ? undefined : (e) => {
                e.preventDefault();
                const box = e.currentTarget.getBoundingClientRect();
                const gap = e.clientY < box.top + box.height / 2 ? d.dayNo : d.dayNo + 1; // thả trước ngày `gap`
                setDrop(gap > drag ? gap - 1 : gap);
              }}
              onDrop={drag === null ? undefined : (e) => { e.preventDefault(); if (drop !== null && drop !== drag) onMoveDay?.(drag, drop); endDrag(); }}
              className="group relative flex shrink-0 items-center">
              {drag !== null && drop === d.dayNo && drop !== drag && <span data-drop aria-hidden className={cn("pointer-events-none absolute inset-x-1 z-10 h-1 rounded-full bg-gold", drop < drag ? "-top-1" : "-bottom-1")} />}
              {onMoveDay && n > 1 && <span title="Kéo để đổi thứ tự ngày" className="hidden shrink-0 cursor-grab text-muted-foreground/60 group-hover:text-foreground active:cursor-grabbing md:block"><GripVertical className="size-4" aria-hidden /></span>}
              <button type="button" onClick={() => pick(d.dayNo)} aria-current={on ? "step" : undefined}
                className={cn("flex w-full min-w-0 items-center gap-2 rounded-lg border-l-[3px] px-2 py-1.5 text-left max-md:w-48", on ? "border-l-primary bg-primary/10" : "border-l-transparent hover:bg-muted", drag === d.dayNo && "opacity-40")}>
                <b className="w-6 shrink-0 text-center text-sm tabular-nums text-muted-foreground">{d.dayNo}</b>
                <span className="min-w-0 flex-1">
                  <span className={cn("block truncate text-sm font-semibold", !d.title && "font-normal text-muted-foreground italic")}>{d.title || "Chưa có tiêu đề"}</span>
                  <span className="block truncate text-[11px] text-muted-foreground">
                    {[date ? `${date.slice(8, 10)}/${date.slice(5, 7)}` : `D${d.dayNo}`, (d.destCityIds ?? []).map((c) => cityName(c)).filter(Boolean).join(", ") || null, d.dayNo < n ? `đêm ${d.cityId ? cityName(d.cityId) ?? "—" : "—"}` : "về"].filter(Boolean).join(" · ")}
                  </span>
                </span>
                {(() => {
                  const c = changes?.find((x) => x.dayNo === d.dayNo);
                  if (!c) return null;
                  return <span className={cn("shrink-0 rounded px-1.5 text-[10px] font-semibold", c.kind === "new" ? "bg-sky-100 text-sky-900" : c.kind === "changed" ? "border border-amber-500 bg-amber-50 text-amber-900" : "border border-rose-400 bg-rose-50 text-rose-800")}>
                    {c.kind === "new" ? "mới" : c.kind === "changed" ? "đổi" : `bỏ ${c.removed.length}`}
                  </span>;
                })()}
                {changes?.some((x) => x.dayNo === d.dayNo) ? null : f === "ok" ? <span className="shrink-0 text-sm text-emerald-700">✓</span>
                  : <span className={cn("shrink-0 rounded px-1.5 text-[10px] font-semibold", f === "empty" ? "bg-amber-100 text-amber-900" : "bg-amber-50 text-amber-800")}>{f === "empty" ? "trống" : "ngắn"}</span>}
              </button>
            </li>
          );
        })}
        <li className="shrink-0 md:mt-2 md:border-t md:pt-2">
          <button type="button" onClick={() => pick("common")} aria-current={sel === "common" ? "step" : undefined}
            className={cn("flex w-full items-center gap-2.5 rounded-lg border-l-[3px] px-2 py-1.5 text-left max-md:w-48", sel === "common" ? "border-l-primary bg-primary/10" : "border-l-transparent hover:bg-muted")}>
            <b className="w-6 shrink-0 text-center text-sm text-muted-foreground">·</b>
            <span className="min-w-0 flex-1">
              <span className="block text-sm font-semibold">Phần chung</span>
              <span className="block truncate text-[11px] text-muted-foreground">mở đầu · bao gồm · chính sách</span>
            </span>
            {commonChanged && <span className="shrink-0 rounded border border-amber-500 bg-amber-50 px-1.5 text-[10px] font-semibold text-amber-900">đổi</span>}
          </button>
        </li>
      </ol>
    </nav>
  );

  const date = day ? dateOf(day.dayNo) : undefined;
  const editor = day ? (
    <section aria-label={`Ngày ${day.dayNo}`} className={cn(card, "min-w-0 space-y-4 p-4 sm:p-5")}>
      <div className="flex flex-wrap items-center gap-2">
        <span className="rounded-md bg-primary px-2 py-0.5 text-base font-bold text-primary-foreground">Ngày {day.dayNo}</span>
        <span className="text-sm text-muted-foreground">{date ? `${DOW_FULL[new Date(`${date}T00:00:00`).getDay()]} ${date.slice(8, 10)}/${date.slice(5, 7)}/${date.slice(0, 4)}` : ""}</span>
        <span className="flex-1" />
        {day.dayNo > 1 && <Button variant="outline" size="sm" className="h-8" onClick={() => onSelect(day.dayNo - 1)} aria-label="Ngày trước">‹ Ngày {day.dayNo - 1}</Button>}
        <Button variant="outline" size="sm" className="h-8" onClick={() => onSelect(day.dayNo >= n ? "common" : day.dayNo + 1)} aria-label="Ngày sau">{day.dayNo >= n ? "Phần chung" : `Ngày ${day.dayNo + 1}`} ›</Button>
        {dayActions?.(day)}
      </div>
      {changeBanner?.(day)}
      {renderDay(day)}
    </section>
  ) : (
    <section aria-label="Phần chung" className="min-w-0 space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        {!all && <Button variant="outline" size="sm" className="h-8" onClick={() => onSelect(Math.min(lastDay.current, n))}>‹ Về các ngày</Button>}
        <h3 className="font-semibold">Phần chung của cả tour</h3>
      </div>
      {common}
    </section>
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
  const railEl = day && !noServices && (
    <aside aria-label="Dịch vụ của ngày" className="relative flex gap-2 xl:sticky xl:top-32 xl:flex-col xl:self-start">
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

  /** Toàn màn hình: cột phải rộng — dịch vụ của ngày (từ Tính giá), đối chiếu nội dung, gợi ý cho ngày còn trống */
  const nextTodo = days.find((d) => d.dayNo !== (day?.dayNo ?? -1) && dayFlag(d) !== "ok");
  const sideFull = day && (
    <aside aria-label="Dịch vụ và gợi ý" className="min-w-0 space-y-4 self-start">
      {!noServices && <div className={cn(card, "p-4 text-sm")}>
        <div className="flex items-baseline justify-between gap-2">
          <p className="text-[11px] font-semibold tracking-wider text-muted-foreground uppercase">Dịch vụ ngày {day.dayNo}</p>
          {opsHref ? <a href={opsHref} className="text-xs font-medium text-primary underline underline-offset-2">Điều hành</a>
            : onEditPricing && <button type="button" onClick={onEditPricing} className="text-xs font-medium text-primary underline underline-offset-2">Tính giá</button>}
        </div>
        {dl.length === 0 ? <p className="mt-2 text-muted-foreground">Chưa có dịch vụ</p> : (
          <ul className="mt-2 divide-y">
            {dl.map((l, i) => {
              const tag = CAT_TAG[l.category];
              return (
                <li key={i} className="flex items-start gap-2 py-1.5">
                  <span className={cn("mt-0.5 w-10 shrink-0 rounded text-center text-[10px] font-bold", tag?.[1] ?? "bg-muted text-muted-foreground")}>{tag?.[0] ?? "Khác"}</span>
                  <span className="min-w-0 flex-1">
                    <span className="block" title={l.name}>{l.name}</span>
                    {isNightly(l) && (l.times ?? 1) > 1 && <span className="block text-[11px] text-muted-foreground">{l.times} đêm</span>}
                  </span>
                  {(() => { const t = serviceTag?.(l); return t ? <span className={cn("shrink-0 rounded-full px-2 py-0.5 text-[10px] font-semibold", t.tone === "ok" ? "bg-emerald-100 text-emerald-900" : t.tone === "change" ? "border border-amber-500 bg-amber-50 text-amber-900" : t.tone === "wait" ? "bg-primary/10 text-primary" : "bg-muted text-muted-foreground")}>{t.label}</span> : null; })()}
                </li>
              );
            })}
          </ul>
        )}
        {dg.length > 0 && <p className="mt-2 rounded-md border border-dashed border-amber-500 bg-amber-50 p-2 text-amber-900 dark:bg-amber-500/10 dark:text-amber-100">Chưa có dịch vụ: {dg.map((s) => SECTION_SHORT[s.key]).join(", ")}</p>}
        {(() => {
          const text = day.descriptionEn ?? "";
          const cats = [...new Set(dl.map((l) => l.category))].filter((c) => CAT_WORDS[c]);
          if (!cats.length || !text.trim()) return null;
          const miss = cats.filter((c) => !CAT_WORDS[c]![1].test(text));
          return (
            <div className="mt-3 rounded-md border border-dashed p-2 text-xs">
              <p><b className="text-primary">Đối chiếu nội dung ↔ dịch vụ:</b>{" "}
                {cats.map((c) => <span key={c} className={cn("mr-1.5", miss.includes(c) ? "text-amber-700 dark:text-amber-300" : "text-muted-foreground")}>{miss.includes(c) ? "✗" : "✓"} {CAT_WORDS[c]![0]}</span>)}
              </p>
              <p className="mt-0.5 text-muted-foreground">{miss.length ? `Nội dung chưa nhắc: ${miss.map((c) => CAT_WORDS[c]![0]).join(", ")}` : "Nội dung có nhắc đủ các dịch vụ."}</p>
            </div>
          );
        })()}
      </div>}
      {changes && changes.length > 0 && (
        <div className={cn(card, "p-4 text-sm")}>
          <p className="flex items-center gap-1 text-[11px] font-semibold tracking-wider text-muted-foreground uppercase">{changes.length} ngày đổi
            <InfoTip>So với {baseLabel ?? "bản đã gửi khách"}. Gửi khách bản cập nhật → khách xem và xác nhận lại qua link. Điều hành chỉ nhận phần dịch vụ (Gửi điều hành).</InfoTip></p>
          <ul className="mt-2 space-y-1">
            {changes.map((c) => (
              <li key={c.dayNo} className="flex gap-1.5">
                <span className={cn("mt-0.5 shrink-0 rounded px-1.5 text-[10px] font-semibold", c.kind === "new" ? "bg-sky-100 text-sky-900" : c.kind === "changed" ? "border border-amber-500 bg-amber-50 text-amber-900" : "border border-rose-400 bg-rose-50 text-rose-800")}>{c.kind === "new" ? "mới" : c.kind === "changed" ? "đổi" : "bỏ"}</span>
                <button type="button" onClick={() => onSelect(c.dayNo)} className="min-w-0 text-left hover:underline">
                  Ngày {c.dayNo} · {c.hotel ? `${c.hotel.from} → ${c.hotel.to}` : c.kind === "new" ? `thêm ${c.added.join(", ") || "ngày mới"}` : c.kind === "removed" ? `bỏ ${c.removed.join(", ")}` : [c.fields.join(", "), c.added.length ? `thêm ${c.added.join(", ")}` : "", c.removed.length ? `bỏ ${c.removed.join(", ")}` : ""].filter(Boolean).join(" · ")}
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
      {extraSide}
      {nextTodo && (
        <div className={cn(card, "p-4 text-sm")}>
          <p className="text-[11px] font-semibold tracking-wider text-muted-foreground uppercase">Ngày {nextTodo.dayNo} · {dayFlag(nextTodo) === "empty" ? "đang trống" : "mô tả còn ngắn"}</p>
          <p className="mt-1">{nextTodo.title || "Chưa có tiêu đề"}</p>
          {linesOf(nextTodo.dayNo).length > 0 && <p className="mt-1 text-xs text-muted-foreground">Dịch vụ: {linesOf(nextTodo.dayNo).map((l) => l.name).join(", ")}</p>}
          <Button variant="outline" size="sm" className="mt-2 w-full" onClick={() => onSelect(nextTodo.dayNo)}>Mở ngày {nextTodo.dayNo}</Button>
        </div>
      )}
    </aside>
  );

  const modeSwitch = renderDayCompact && (
    <div role="group" aria-label="Cách xem chương trình" className="inline-flex rounded-lg bg-muted p-0.5 text-sm">
      {([[false, "Từng ngày"], [true, "Tất cả"]] as const).map(([v, l]) => (
        <button key={l} type="button" aria-pressed={all === v} onClick={() => setAllMode(v)} className={cn("rounded-md px-3 py-1", all === v ? "bg-card font-medium shadow-sm" : "text-muted-foreground hover:text-foreground")}>{l}</button>
      ))}
    </div>
  );
  const allDays = all && (
    <div className="space-y-3">
      {days.map((d) => {
        const dt = dateOf(d.dayNo);
        const c = changes?.find((x) => x.dayNo === d.dayNo);
        return (
          <section key={d.dayNo} id={`studio-day-${d.dayNo}`} aria-label={`Ngày ${d.dayNo}`} onFocusCapture={() => sel !== d.dayNo && onSelect(d.dayNo)}
            className={cn(card, "scroll-mt-40 space-y-3 p-4", sel === d.dayNo && "ring-1 ring-primary/40")}>
            <div className="flex flex-wrap items-center gap-2">
              <span className="rounded-md bg-primary px-2 py-0.5 text-sm font-bold text-primary-foreground">Ngày {d.dayNo}</span>
              <span className="text-sm text-muted-foreground">{dt ? `${DOW_FULL[new Date(`${dt}T00:00:00`).getDay()]} ${dt.slice(8, 10)}/${dt.slice(5, 7)}` : tourMode ? "không có ngày tháng" : ""}</span>
              {c && <span className={cn("rounded px-1.5 text-[10px] font-semibold", c.kind === "new" ? "bg-sky-100 text-sky-900" : c.kind === "changed" ? "border border-amber-500 bg-amber-50 text-amber-900" : "border border-rose-400 bg-rose-50 text-rose-800")}>{c.kind === "new" ? "mới" : c.kind === "changed" ? "đổi" : `bỏ ${c.removed.length}`}</span>}
              {gapsOf(d.dayNo).length > 0 && <span className="rounded bg-amber-100 px-1.5 text-[10px] font-medium text-amber-900">thiếu {gapsOf(d.dayNo).map((g) => SECTION_SHORT[g.key]).join(", ")}</span>}
              <span className="flex-1" />
              {!noServices && <span className="text-xs text-muted-foreground">{linesOf(d.dayNo).length} DV</span>}
              {dayActions?.(d)}
            </div>
            {renderDayCompact!(d)}
          </section>
        );
      })}
      {/* Bấm Phần chung: soạn ngay dưới các ngày, các ngày vẫn ở trên */}
      <div id="studio-common" className="scroll-mt-40">{sel === "common" ? editor : commonSummary}</div>
    </div>
  );

  const body = (
    <div className={cn("grid grid-cols-[minmax(0,1fr)] gap-4 md:grid-cols-[18rem_minmax(0,1fr)]", full ? "xl:grid-cols-[18rem_minmax(0,1fr)_20rem]" : all || noServices ? "" : "xl:grid-cols-[18rem_minmax(0,1fr)_4rem]", full && "min-h-0 flex-1 overflow-auto bg-muted/40 p-4")}>
      {nav}
      <div className="min-w-0 space-y-4">
        {modeSwitch}
        {all ? allDays : <>{editor}{day && commonSummary}</>}
      </div>
      {all ? (full ? sideFull : null) : full ? sideFull : railEl}
    </div>
  );

  if (full)
    return (
      <div className="fixed inset-0 z-50 flex flex-col bg-background" role="dialog" aria-label="Soạn chương trình toàn màn hình">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2 border-b bg-background px-4 py-2">
          <Button variant="outline" size="sm" onClick={() => onFull(false)}><Minimize2 /> Thu nhỏ <kbd className="ml-1 rounded border px-1 text-[10px]">Esc</kbd></Button>
          {title && <span className="font-semibold">{title}</span>}
          {baseLabel && <span className="rounded-full bg-primary/10 px-2.5 py-0.5 text-xs font-medium text-primary">{baseLabel}</span>}
          <div role="tablist" aria-label="Chương trình & Tính giá" className="flex rounded-lg bg-muted p-0.5 text-sm">
            <button type="button" role="tab" aria-selected className="rounded-md bg-card px-3 py-1 font-semibold shadow-sm">Chương trình <span className="text-xs font-normal text-muted-foreground">{done}/{n}</span></button>
            {onPricing && <button type="button" role="tab" aria-selected={false} onClick={onPricing} className="rounded-md px-3 py-1 text-muted-foreground hover:text-foreground">Tính giá {pricingTab && <span className="text-xs">· {pricingTab}</span>}</button>}
          </div>
          <InfoTip>Alt + ↑ / ↓ để chuyển ngày. Bữa ăn đồng bộ với Tính giá.</InfoTip>
          <span className="flex-1" />
          {todo > 0 && !changes && <span className="rounded-full bg-amber-100 px-3 py-1 text-sm font-medium text-amber-900" title="Ngày trống / mô tả ngắn + chỗ thiếu dịch vụ">Còn {todo} việc</span>}
          {compareHref && <a href={compareHref} className="text-sm font-medium text-primary underline underline-offset-2">So sánh</a>}
          {onSend && <Button size="sm" variant={onPushOps ? "outline" : "default"} onClick={onSend}><Send /> {sendLabel ?? "Gửi báo giá"}</Button>}
          {headerExtra}
          {onPushOps && <Button size="sm" onClick={onPushOps}>Gửi điều hành</Button>}
        </div>
        {body}
      </div>
    );
  return <div id="quote-days" className="scroll-mt-36">{body}</div>;
}
