"use client";

import { useEffect, useMemo, useState } from "react";
import { Maximize2, Minimize2, Plus, Settings2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { InfoTip } from "@/components/info-tip";
import { cn } from "@/lib/utils";
import { money } from "@/lib/format";
import { productInCity, type City } from "@/lib/domain/city";
import { dayDate, lineAmount, type QuoteDay, type QuoteLine } from "@/lib/domain/quote";
import { autoQty, defaultOption, lineName, type AutoCtx, type ProductGroup } from "@/lib/domain/quote-auto";
import {
  GRID_SECTIONS, SECTION_SHORT, cityNights, coverage, coverageGaps, gridRows, isNightly, lineDays, mealSet, rowCity, runs, setRowDays,
  type Cover, type CoverageSkip, type GridRow,
} from "@/lib/domain/tick-grid";
import type { Product, ProductCategory } from "@/lib/domain/catalog";

type Line = QuoteLine & { key: string };

/** Tình trạng điều hành của 1 dòng (booking): nhãn + màu */
export type OpsTag = { label: string; tone: "ok" | "wait" | "todo" | "change" };

const DOW = ["CN", "T2", "T3", "T4", "T5", "T6", "T7"];
const COVER_TITLE: Record<Cover, string> = { ok: "có dịch vụ", inc: "gồm trong gói / theo khách sạn", gap: "chương trình cần, chưa có dịch vụ — bấm để đánh dấu không cần", skip: "đã đánh dấu không cần", none: "" };
const TAG_CLS: Record<string, string> = { transport: "bg-sky-100 text-sky-900", hotel: "bg-emerald-100 text-emerald-900", guide: "bg-violet-100 text-violet-900", meal: "bg-amber-100 text-amber-900", ticket: "bg-cyan-100 text-cyan-900", misc: "bg-muted text-muted-foreground", flight: "bg-rose-100 text-rose-900", overseas: "bg-lime-100 text-lime-900" };
const TAG_SHORT: Record<string, string> = { transport: "Xe", hotel: "KS", guide: "HDV", meal: "Ăn", ticket: "Vé", misc: "Khác", flight: "Bay", overseas: "NN" };
const OPS_CLS: Record<OpsTag["tone"], string> = { ok: "bg-emerald-100 text-emerald-900", wait: "bg-primary/10 text-primary", todo: "bg-muted text-muted-foreground", change: "border border-amber-500 bg-amber-50 text-amber-900" };

const sectionOf = (c: ProductCategory) => GRID_SECTIONS.find((s) => s.cats.includes(c))?.key ?? "misc";

/**
 * Bảng tick dạng lưới (giai đoạn theo prototype Program Studio):
 * - Gom theo hạng mục: hàng = dịch vụ, cột = ngày. Khách sạn 1 dòng / thành phố nghỉ đêm (chọn khách sạn trong dòng).
 * - Gom theo ngày: mỗi ngày 1 khối, đủ các nhóm; ô thiếu có ô chọn gợi ý ngay trong ngày.
 * - Hàng nhóm có độ phủ từng ngày (suy từ nơi nghỉ + bữa); ô thiếu bấm "Không cần" (lưu quote.coverage_skips).
 * - Toàn màn hình: cài đặt giá + giá theo cỡ nhóm mở được ngay trong chế độ này.
 * Domain: src/lib/domain/tick-grid.ts.
 */
export function TickGrid({
  days, startDate, tripCities, cityName, lines, groups, productsById, ctx, editable, priceOf, makeKey,
  setLines, onAdd, onAddManual, onSwap, full, onFull, footer, settings, tiers, skips = [], onSkips, userName, opsTag, tourMode,
}: {
  days: QuoteDay[];
  startDate?: string;
  tripCities: City[];
  cityName: (id: string) => string | undefined;
  lines: Line[];
  groups: ProductGroup[];
  productsById: Map<string, Product>;
  ctx: AutoCtx;
  editable: boolean;
  priceOf: (p: Pick<Product, "id" | "unit">, dayNo: number | null | undefined) => number | undefined;
  makeKey: () => string;
  /** Sửa danh sách dòng (đánh dấu nháp đã đổi) */
  setLines: (fn: (ls: Line[]) => Line[]) => void;
  onAdd: (p: Product, dayNo: number | null) => void;
  onAddManual: (c: ProductCategory) => void;
  onSwap: (key: string, p: Product) => void;
  full: boolean;
  onFull: (v: boolean) => void;
  /** Thanh tổng dưới bảng (hiện khi toàn màn hình) */
  footer?: React.ReactNode;
  /** Khách & cài đặt giá — mở được ở chế độ toàn màn hình */
  settings?: React.ReactNode;
  /** Giá theo cỡ nhóm — mở từ thanh đáy ở chế độ toàn màn hình */
  tiers?: React.ReactNode;
  /** Ô thiếu đã đánh dấu không cần */
  skips?: CoverageSkip[];
  /** Có = cho đánh dấu / bỏ đánh dấu không cần */
  onSkips?: (s: CoverageSkip[]) => void;
  userName?: string;
  /** Booking: tình trạng điều hành của dòng */
  opsTag?: (l: Line) => OpsTag | undefined;
  /** Tour mẫu: không có ngày tháng, thiếu dịch vụ ảnh hưởng mọi báo giá chép từ tour */
  tourMode?: boolean;
}) {
  const n = days.length;
  const [all, setAll] = useState(false);
  const [mode, setMode] = useState<"cat" | "day">("cat");
  const [closed, setClosed] = useState<Set<string>>(new Set());
  const [q, setQ] = useState("");
  const [gapOpen, setGapOpen] = useState<string | null>(null);
  const [note, setNote] = useState("");
  const [setOpen, setSetOpen] = useState(true);
  const [tiersOpen, setTiersOpen] = useState(false);

  useEffect(() => {
    if (!full) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && !gapOpen && onFull(false);
    window.addEventListener("keydown", onKey);
    document.body.style.overflow = "hidden";
    return () => {
      window.removeEventListener("keydown", onKey);
      document.body.style.overflow = "";
    };
  }, [full, onFull, gapOpen]);

  const cov = useMemo(() => coverage(days, lines, skips), [days, lines, skips]);
  const gaps = useMemo(() => coverageGaps(cov), [cov]);
  const rows = useMemo(() => gridRows(lines, n), [lines, n]);
  const groupByProduct = useMemo(() => {
    const m = new Map<string, ProductGroup>();
    for (const g of groups) for (const o of g.options) m.set(o.product.id, g);
    return m;
  }, [groups]);
  const usedGroups = useMemo(() => new Set(lines.map((l) => (l.productId ? groupByProduct.get(l.productId)?.key : undefined)).filter(Boolean)), [lines, groupByProduct]);
  const cityOf = (id?: string) => (id ? tripCities.find((c) => c.id === id) : undefined);
  const dayCity = (d: number) => days.find((x) => x.dayNo === d)?.cityId;
  /** Thành phố có đêm nghỉ (theo thứ tự đêm đầu tiên) */
  const nightCities = useMemo(() => {
    const out: string[] = [];
    for (const d of days) if (d.cityId && d.dayNo < n && !out.includes(d.cityId)) out.push(d.cityId);
    return out;
  }, [days, n]);
  /** Khách sạn ở 1 thành phố (mọi lựa chọn hạng phòng) */
  const hotelsIn = (cityId: string) => {
    const c = cityOf(cityId);
    return groups.filter((g) => g.category === "HOTEL").flatMap((g) => g.options.filter((o) => productInCity(o.product, c)).map((o) => ({ g, o })));
  };
  const fold = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "").replace(/đ/g, "d").toLowerCase();
  const terms = fold(q).split(/\s+/).filter(Boolean);
  const inTrip = (g: ProductGroup) => tripCities.length === 0 || g.options.some((o) => tripCities.some((c) => productInCity(o.product, c)));

  const lineFor = (p: Product, dayNo: number | null, times?: number, sort = 0): Line => {
    const a = autoQty({ ...p, name: lineName(p) }, ctx);
    return {
      key: makeKey(), dayNo, sort, productId: p.id, category: p.category, name: lineName(p), unit: p.unit,
      unitCost: priceOf(p, dayNo) ?? 0, quantity: a.quantity, times: times ?? a.times ?? 1, km: p.km ?? null,
    };
  };
  /** Thêm khách sạn cho các đêm ở thành phố (đêm chưa có chỗ ngủ) */
  const addHotel = (p: Product, cityId: string) => {
    if (!editable) return;
    const taken = new Set(lines.filter(isNightly).flatMap((l) => lineDays(l, n)));
    const nights = cityNights(days, cityId).filter((d) => !taken.has(d));
    const use = nights.length ? nights : cityNights(days, cityId);
    if (!use.length) return onAdd(p, null);
    setLines((ls) => [...ls, ...runs(use).map(([a, b]) => lineFor(p, a, b - a + 1, ls.length))]);
  };

  /** Đặt lại ngày của 1 hàng */
  const setDays = (row: GridRow<Line>, ds: number[], whole: boolean) => {
    const base = row.lines[0];
    const p = base.productId ? productsById.get(base.productId) : undefined;
    const make = (dayNo: number | null, times?: number): Line => ({
      ...base, id: undefined, key: makeKey(), dayNo,
      times: isNightly(base) ? times ?? 1 : base.times,
      unitCost: (p ? priceOf(p, dayNo) : undefined) ?? base.unitCost,
    });
    const next = setRowDays(row, ds, whole, make);
    const old = new Set(row.lines.map((l) => l.key));
    setLines((ls) => {
      const at = ls.findIndex((l) => old.has(l.key));
      const rest = ls.filter((l) => !old.has(l.key));
      rest.splice(at < 0 ? rest.length : at, 0, ...next);
      return rest;
    });
  };
  const toggle = (row: GridRow<Line>, d: number | "whole") => {
    if (!editable) return;
    if (d === "whole") return setDays(row, [], !row.whole);
    const has = row.days.includes(d);
    const ds = has ? row.days.filter((x) => x !== d) : [...row.days, d];
    if (ds.length === 0 && !row.whole) return removeRow(row);
    setDays(row, ds, false);
  };
  const patchRow = (row: GridRow<Line>, patch: Partial<QuoteLine>) => {
    const keys = new Set(row.lines.map((l) => l.key));
    setLines((ls) => ls.map((l) => (keys.has(l.key) ? { ...l, ...patch } : l)));
  };
  const removeRow = (row: GridRow<Line>) => {
    const keys = new Set(row.lines.map((l) => l.key));
    setLines((ls) => ls.filter((l) => !keys.has(l.key)));
  };
  /** Dịch vụ chưa chọn: tick ô ngày / ô đầu dòng = thêm */
  const addGroup = (g: ProductGroup, d: number | null | "auto") => {
    if (!editable) return;
    const o = defaultOption(g, ctx.pax, ctx.vehicles);
    if (d !== "auto") return onAdd(o.product, d);
    const firstDay = days.find((x) => x.cityId && productInCity(o.product, cityOf(x.cityId)))?.dayNo;
    onAdd(o.product, firstDay ?? null);
  };
  const skipOf = (s: string, d: number) => skips.find((x) => x.s === s && x.d === d);
  const setSkip = (s: string, d: number, on: boolean, text?: string) => {
    if (!onSkips) return;
    const rest = skips.filter((x) => !(x.s === s && x.d === d));
    onSkips(on ? [...rest, { s, d, note: text?.trim() || undefined, by: userName }] : rest);
    setGapOpen(null);
    setNote("");
  };

  const cell = "w-8 min-w-8 p-0 text-center";
  const stick = "sticky z-10 bg-card";
  const totalCols = 3 + n + 1 + 3;

  /** Ô độ phủ ở hàng nhóm — ô thiếu / không cần bấm được */
  const covCell = (sec: string, c: Cover, i: number) => {
    const d = i + 1;
    const id = `${sec}:${d}`;
    const clickable = !!onSkips && editable && (c === "gap" || c === "skip") && i < n;
    const sk = skipOf(sec, d);
    return (
      <td key={i} className={cn(cell, "relative border-b bg-muted/40")} title={sk?.note ? `Không cần: ${sk.note}` : COVER_TITLE[c]}>
        {clickable ? (
          <button type="button" onClick={() => { setGapOpen(gapOpen === id ? null : id); setNote(sk?.note ?? ""); }} aria-label={`${c === "gap" ? "Thiếu" : "Không cần"} ${SECTION_SHORT[sec]} ngày ${d}`} className="mx-auto block p-1">
            <Dot c={c} />
          </button>
        ) : <Dot c={c} />}
        {gapOpen === id && (
          <div role="dialog" aria-label={`Ngày ${d}`} className="absolute left-1/2 top-full z-40 mt-1 w-64 -translate-x-1/2 rounded-lg border bg-popover p-3 text-left text-sm font-normal shadow-lg">
            <div className="font-medium">{c === "gap" ? `Thiếu ${SECTION_SHORT[sec]} · N${d}` : `Không cần ${SECTION_SHORT[sec]} · N${d}`}</div>
            {c === "gap" ? (
              <>
                <Input autoFocus value={note} onChange={(e) => setNote(e.target.value)} placeholder="Lý do (vd. khách tự túc)" className="mt-2 h-8" aria-label="Lý do không cần" onKeyDown={(e) => e.key === "Enter" && setSkip(sec, d, true, note)} />
                <div className="mt-2 flex gap-2">
                  <Button size="sm" onClick={() => setSkip(sec, d, true, note)}>Không cần</Button>
                  <Button size="sm" variant="ghost" onClick={() => setGapOpen(null)}>Đóng</Button>
                </div>
              </>
            ) : (
              <>
                <div className="mt-1 text-xs text-muted-foreground">{sk?.note || "không ghi lý do"}{sk?.by ? ` · ${sk.by}` : ""}</div>
                <div className="mt-2 flex gap-2">
                  <Button size="sm" variant="outline" onClick={() => setSkip(sec, d, false)}>Bỏ đánh dấu</Button>
                  <Button size="sm" variant="ghost" onClick={() => setGapOpen(null)}>Đóng</Button>
                </div>
              </>
            )}
          </div>
        )}
      </td>
    );
  };

  const head = (
    <thead className={cn(full && "sticky top-0 z-20")}>
      <tr className="text-xs text-muted-foreground">
        <th className={cn(stick, "left-0 w-8 border-b bg-card")} />
        <th className={cn(stick, "left-8 w-56 border-b bg-card py-2 pl-1 text-left font-medium")}>Dịch vụ</th>
        <th className="w-44 border-b bg-card text-left font-medium">Lựa chọn</th>
        {days.map((d) => {
          const date = !tourMode && startDate ? dayDate(startDate, d.dayNo) : undefined;
          return (
            <th key={d.dayNo} className={cn(cell, "border-b bg-card py-1 font-medium")} title={d.title}>
              <b className="block text-[13px] text-foreground">{tourMode ? `N${d.dayNo}` : d.dayNo}</b>
              {date && <span className="block text-[10px]">{date.slice(8, 10)}/{date.slice(5, 7)}</span>}
              {date && <span className="block text-[10px]">{DOW[new Date(`${date}T00:00:00`).getDay()]}</span>}
            </th>
          );
        })}
        <th className={cn(cell, "w-10 border-b bg-card font-medium")}>Cả<br />tour</th>
        <th className="w-16 border-b bg-card pr-1 text-right font-medium">SL</th>
        <th className="w-24 border-b bg-card pr-1 text-right font-medium">Đơn giá</th>
        <th className="w-28 border-b bg-card pr-3 text-right font-medium">Thành tiền</th>
      </tr>
    </thead>
  );

  const bands = (
    <>
      <Band label="Nghỉ đêm" stick={stick} cols={4}>
        {cityRuns(days).map((r) => (
          <td key={r.from} colSpan={r.len} className="border-b bg-muted/20 px-0.5 py-1 text-center">
            <span className={cn("block truncate rounded px-1 text-[11px] font-medium", r.cityId ? "bg-primary/10 text-primary" : "text-muted-foreground")} title={r.cityId ? cityName(r.cityId) : undefined}>
              {r.cityId ? (r.len >= 3 ? cityName(r.cityId) : abbr(cityName(r.cityId))) : "–"}
            </span>
          </td>
        ))}
      </Band>
      <Band label="Bữa trong chương trình" stick={stick} cols={4}>
        {days.map((d) => {
          const m = mealSet(d.meals);
          return (
            <td key={d.dayNo} className={cn(cell, "border-b bg-muted/20 py-1 text-[10px] font-semibold tracking-tight")}>
              {(["B", "L", "D"] as const).map((x) => <span key={x} className={m.has(x) ? "text-primary" : "text-muted-foreground/30"}>{x}</span>)}
            </td>
          );
        })}
      </Band>
    </>
  );

  const chosen = (r: GridRow<Line>, label?: string, swapOptions?: { p: Product; label: string }[]) => (
    <ChosenRow key={r.key} row={r} n={n} groupByProduct={groupByProduct} editable={editable} ctx={ctx} label={label} swapOptions={swapOptions}
      ops={opsTag?.(r.lines[0])}
      onToggle={(d) => toggle(r, d)} onPatch={(p) => patchRow(r, p)} onRemove={() => removeRow(r)}
      onSwap={(p) => r.lines.forEach((l) => onSwap(l.key, p))} cell={cell} stick={stick} />
  );

  const byCategory = (
    <table className="w-full min-w-[62rem] border-separate border-spacing-0 text-sm">
      {head}
      <tbody>
        {bands}
        {GRID_SECTIONS.map((sec) => {
          const secRows = rows.filter((r) => sec.cats.includes(r.lines[0].category));
          const isHotel = sec.key === "hotel";
          // Khách sạn: 1 dòng / thành phố nghỉ đêm
          const hotelRows = isHotel ? secRows.filter((r) => r.lines[0].category === "HOTEL") : [];
          const cityOfRow = (r: GridRow<Line>) => rowCity(r.days, dayCity);
          const slots = isHotel ? nightCities.map((c) => ({ c, rows: hotelRows.filter((r) => cityOfRow(r) === c) })) : [];
          const loose = isHotel ? secRows.filter((r) => !hotelRows.includes(r) || !nightCities.includes(cityOfRow(r) ?? "")) : secRows;
          const others = all && !isHotel
            ? groups.filter((g) => sec.cats.includes(g.category) && !usedGroups.has(g.key) && inTrip(g) && terms.every((t) => fold(`${g.name} ${g.options.map((o) => o.label).join(" ")}`).includes(t)))
            : [];
          const hasGap = cov[sec.key]?.some((c) => c === "gap");
          if (!all && secRows.length === 0 && !hasGap && !(isHotel && slots.length)) return null;
          if (terms.length && secRows.length === 0 && others.length === 0) return null;
          const total = secRows.reduce((t, r) => t + r.lines.reduce((s, l) => s + lineAmount(l), 0), 0);
          const isOpen = !closed.has(sec.key);
          const secGaps = gaps.filter((g) => g.section === sec.key);
          return (
            <SectionRows key={sec.key}>
              <tr>
                <td className={cn(stick, "left-0 border-b bg-muted/40 text-center")}>
                  <button type="button" aria-expanded={isOpen} aria-label={`${isOpen ? "Thu" : "Mở"} ${sec.title}`} onClick={() => setClosed((s) => { const x = new Set(s); if (x.has(sec.key)) x.delete(sec.key); else x.add(sec.key); return x; })} className="size-6 text-xs text-muted-foreground">
                    {isOpen ? "▾" : "▸"}
                  </button>
                </td>
                <td colSpan={2} className={cn(stick, "left-8 border-b bg-muted/40 py-2 pl-1 font-semibold")}>
                  {sec.title}
                  {secGaps.length > 0 && <span className="ml-2 rounded-full bg-amber-100 px-2 py-0.5 text-[11px] font-medium text-amber-900 dark:bg-amber-500/15 dark:text-amber-100">thiếu {secGaps.map((g) => `N${g.dayNo}`).join(", ")}</span>}
                </td>
                {(cov[sec.key] ?? []).map((c, i) => covCell(sec.key, c, i))}
                <td colSpan={2} className="border-b bg-muted/40" />
                <td className="border-b bg-muted/40 pr-3 text-right font-semibold tabular-nums">{total ? money(total) : ""}</td>
              </tr>
              {isOpen && slots.map(({ c, rows: rs }) => {
                const options = hotelsIn(c).map(({ g, o }) => ({ p: o.product, label: o.label ? `${g.name} · ${o.label}` : g.name }));
                const label = `Khách sạn · ${cityName(c) ?? ""}`;
                if (rs.length) return rs.map((r) => chosen(r, label, options));
                const need = cityNights(days, c);
                return (
                  <tr key={`slot-${c}`} className="bg-amber-50/40 dark:bg-amber-500/5">
                    <td className={cn(stick, "left-0 border-b bg-inherit")} />
                    <td className={cn(stick, "left-8 border-b bg-inherit py-1.5 pl-1 font-medium")}>{label}</td>
                    <td className="border-b py-1 pr-1">
                      <select aria-label={`Chọn khách sạn ở ${cityName(c)}`} value="" disabled={!editable || !options.length} onChange={(e) => { const o = options.find((x) => x.p.id === e.target.value); if (o) addHotel(o.p, c); }}
                        className="h-7 w-full rounded-md border border-dashed border-amber-500 bg-amber-50 px-1 text-xs font-medium text-amber-900 disabled:opacity-60 dark:bg-amber-500/10 dark:text-amber-100">
                        <option value="">{options.length ? `Chọn khách sạn (${options.length})…` : "Danh mục chưa có KS ở đây"}</option>
                        {options.map((o) => <option key={o.p.id} value={o.p.id}>{o.label}{(() => { const pr = priceOf(o.p, need[0] ?? null); return pr ? ` — ${money(pr)}` : ""; })()}</option>)}
                      </select>
                    </td>
                    {days.map((d) => (
                      <td key={d.dayNo} className={cn(cell, "border-b")}>
                        {need.includes(d.dayNo) && <span className="mx-auto block size-5 rounded border border-dashed border-amber-500 bg-amber-100/70 dark:bg-amber-500/20" title="Đêm cần khách sạn" />}
                      </td>
                    ))}
                    <td colSpan={4} className="border-b pr-3 text-right text-xs text-amber-800 dark:text-amber-200">{need.length} đêm chưa có</td>
                  </tr>
                );
              })}
              {isOpen && loose.map((r) => chosen(r))}
              {isOpen && others.map((g) => {
                const o = defaultOption(g, ctx.pax, ctx.vehicles);
                const c = priceOf(o.product, null);
                return (
                  <tr key={g.key} className="text-muted-foreground">
                    <td className={cn(stick, "left-0 border-b text-center")}><input type="checkbox" checked={false} disabled={!editable} onChange={() => addGroup(g, "auto")} aria-label={`Chọn ${g.name}`} className="size-4" /></td>
                    <td className={cn(stick, "left-8 border-b py-1.5 pl-1 text-foreground/80")}>{g.name}</td>
                    <td className="border-b text-xs">{o.label}{g.options.length > 1 && <span> · {g.options.length} lựa chọn</span>}</td>
                    {days.map((d) => (
                      <td key={d.dayNo} className={cn(cell, "border-b")}>
                        <button type="button" disabled={!editable} onClick={() => addGroup(g, d.dayNo)} aria-label={`Thêm ${g.name} ngày ${d.dayNo}`} className="mx-auto block size-5 rounded border border-dashed border-border hover:border-primary hover:bg-primary/10" />
                      </td>
                    ))}
                    <td className={cn(cell, "border-b")}>
                      <button type="button" disabled={!editable} onClick={() => addGroup(g, null)} aria-label={`Thêm ${g.name} cả tour`} className="mx-auto block size-5 rounded border border-dashed border-border hover:border-primary hover:bg-primary/10" />
                    </td>
                    <td className="border-b" />
                    <td className="border-b pr-1 text-right text-xs tabular-nums">{c === undefined ? "chưa có giá" : money(c)}</td>
                    <td className="border-b" />
                  </tr>
                );
              })}
              {isOpen && editable && (
                <tr>
                  <td className={cn(stick, "left-0 border-b")} />
                  <td colSpan={totalCols - 1} className="border-b py-1">
                    <span className="sticky left-10 inline-block">
                      <Button variant="ghost" size="sm" className="h-7" onClick={() => onAddManual(sec.add)}><Plus /> {sec.addLabel}</Button>
                    </span>
                  </td>
                </tr>
              )}
            </SectionRows>
          );
        })}
      </tbody>
    </table>
  );

  // ---------------- Gom theo ngày ----------------
  const byDay = (
    <table className="w-full min-w-[52rem] border-separate border-spacing-0 text-sm">
      <thead className={cn(full && "sticky top-0 z-20")}>
        <tr className="text-xs text-muted-foreground">
          <th className="w-8 border-b bg-card" />
          <th className="w-72 border-b bg-card py-2 pl-1 text-left font-medium">Dòng</th>
          <th className="min-w-56 border-b bg-card text-left font-medium">Dịch vụ cụ thể</th>
          <th className="w-36 border-b bg-card text-left font-medium">Dùng nhiều ngày</th>
          <th className="w-16 border-b bg-card pr-1 text-right font-medium">SL</th>
          <th className="w-24 border-b bg-card pr-1 text-right font-medium">Đơn giá</th>
          <th className="w-28 border-b bg-card pr-3 text-right font-medium">Thành tiền</th>
        </tr>
      </thead>
      <tbody>
        {days.map((day) => {
          const d = day.dayNo;
          const date = !tourMode && startDate ? dayDate(startDate, d) : undefined;
          const dayRows = rows.filter((r) => r.days.includes(d));
          const dayGaps = GRID_SECTIONS.filter((s) => cov[s.key]?.[d - 1] === "gap");
          const dayCost = dayRows.reduce((t, r) => t + r.lines.filter((l) => lineDays(l, n).includes(d)).reduce((s, l) => s + (isNightly(l) ? l.unitCost * l.quantity : lineAmount(l)), 0), 0);
          const isOpen = !closed.has(`d${d}`);
          const m = mealSet(day.meals);
          return (
            <SectionRows key={d}>
              <tr>
                <td className="border-b border-t-2 bg-primary/5 text-center">
                  <button type="button" aria-expanded={isOpen} aria-label={`${isOpen ? "Thu" : "Mở"} ngày ${d}`} onClick={() => setClosed((s) => { const x = new Set(s); if (x.has(`d${d}`)) x.delete(`d${d}`); else x.add(`d${d}`); return x; })} className="size-6 text-xs text-muted-foreground">{isOpen ? "▾" : "▸"}</button>
                </td>
                <td colSpan={5} className="border-b border-t-2 bg-primary/5 py-2 pl-1">
                  <span className="mr-2 rounded-md bg-primary px-2 py-0.5 text-xs font-bold text-primary-foreground">N{d}</span>
                  {date && <span className="mr-2 text-xs text-muted-foreground">{DOW[new Date(`${date}T00:00:00`).getDay()]} {date.slice(8, 10)}/{date.slice(5, 7)}</span>}
                  <b>{day.title || "—"}</b>
                  <span className="ml-2 text-[11px] font-semibold">{(["B", "L", "D"] as const).map((x) => <span key={x} className={m.has(x) ? "text-primary" : "text-muted-foreground/30"}>{x}</span>)}</span>
                  {day.cityId && <span className="ml-2 rounded bg-background px-1.5 text-xs text-muted-foreground">đêm {cityName(day.cityId)}</span>}
                  {dayGaps.length > 0
                    ? <span className="ml-2 rounded-full bg-amber-100 px-2 py-0.5 text-[11px] font-medium text-amber-900 dark:bg-amber-500/15 dark:text-amber-100">{dayGaps.length} thiếu</span>
                    : <span className="ml-2 rounded-full bg-emerald-100 px-2 py-0.5 text-[11px] font-medium text-emerald-900">đủ</span>}
                </td>
                <td className="border-b border-t-2 bg-primary/5 pr-3 text-right text-xs">vốn <b className="tabular-nums">{money(dayCost)}</b></td>
              </tr>
              {isOpen && GRID_SECTIONS.map((sec) => {
                const rs = dayRows.filter((r) => sec.cats.includes(r.lines[0].category));
                const c = cov[sec.key]?.[d - 1];
                const out: React.ReactNode[] = rs.map((r) => {
                  const l = r.lines.find((x) => lineDays(x, n).includes(d)) ?? r.lines[0];
                  const g = l.productId ? groupByProduct.get(l.productId) : undefined;
                  const others = r.days.filter((x) => x !== d);
                  const amt = isNightly(l) ? l.unitCost * l.quantity : lineAmount(l);
                  const ops = opsTag?.(l);
                  return (
                    <tr key={`${r.key}-${d}`}>
                      <td className="border-b text-center"><input type="checkbox" checked disabled={!editable} onChange={() => toggle(r, d)} aria-label={`Bỏ ${l.name} ngày ${d}`} className="size-4" /></td>
                      <td className="border-b py-1.5 pl-1"><Tag s={sec.key} />{sec.key === "hotel" && day.cityId ? `Khách sạn · ${cityName(day.cityId)}` : g?.name ?? l.name}</td>
                      <td className="border-b text-xs">
                        <span className="text-sm text-foreground">{sec.key === "hotel" ? l.name : g && g.options.length > 1 ? g.options.find((o) => o.product.id === l.productId)?.label || "" : ""}</span>
                        {ops && <span className={cn("ml-2 rounded-full px-2 py-0.5 text-[11px] font-medium", OPS_CLS[ops.tone])}>{ops.label}</span>}
                      </td>
                      <td className="border-b">{others.length > 0 && <span className="rounded bg-primary/10 px-1.5 py-0.5 text-[11px] text-primary">cùng dòng {others.map((x) => `N${x}`).join(" · ")}</span>}</td>
                      <td className="border-b pr-1 text-right tabular-nums">{l.quantity}</td>
                      <td className="border-b pr-1 text-right tabular-nums">{money(l.unitCost)}</td>
                      <td className="border-b pr-3 text-right font-medium tabular-nums">{money(amt)}</td>
                    </tr>
                  );
                });
                if (c === "gap") {
                  const cityId = day.cityId;
                  const options = sec.key === "hotel" && cityId
                    ? hotelsIn(cityId).map(({ g, o }) => ({ p: o.product, label: o.label ? `${g.name} · ${o.label}` : g.name }))
                    : groups.filter((g) => sec.cats.includes(g.category) && (!cityId || g.options.some((o) => productInCity(o.product, cityOf(cityId))))).map((g) => ({ p: defaultOption(g, ctx.pax, ctx.vehicles).product, label: g.name }));
                  out.push(
                    <tr key={`gap-${sec.key}-${d}`} className="bg-amber-50/60 dark:bg-amber-500/5">
                      <td className="border-b" />
                      <td className="border-b py-1.5 pl-1 font-medium text-amber-900 dark:text-amber-100"><Tag s={sec.key} />{sec.key === "hotel" ? `Khách sạn · ${cityName(cityId ?? "") ?? ""}` : `Thiếu ${SECTION_SHORT[sec.key]}`}</td>
                      <td className="border-b py-1 pr-2">
                        <select aria-label={`Chọn ${SECTION_SHORT[sec.key]} ngày ${d}`} value="" disabled={!editable || !options.length}
                          onChange={(e) => { const o = options.find((x) => x.p.id === e.target.value); if (!o) return; if (sec.key === "hotel" && cityId) addHotel(o.p, cityId); else onAdd(o.p, d); }}
                          className="h-7 w-full max-w-md rounded-md border border-dashed border-amber-500 bg-amber-50 px-1 text-xs font-medium text-amber-900 disabled:opacity-60 dark:bg-amber-500/10 dark:text-amber-100">
                          <option value="">{options.length ? `Chọn (${options.length})…` : "Danh mục chưa có"}</option>
                          {options.map((o) => <option key={o.p.id} value={o.p.id}>{o.label}</option>)}
                        </select>
                      </td>
                      <td className="border-b">{onSkips && editable && <Button size="sm" variant="outline" className="h-7" onClick={() => { setGapOpen(`${sec.key}:${d}`); setMode("cat"); }}>Không cần…</Button>}</td>
                      <td colSpan={3} className="border-b" />
                    </tr>,
                  );
                } else if ((c === "inc" || c === "skip") && rs.length === 0) {
                  const sk = skipOf(sec.key, d);
                  out.push(
                    <tr key={`inc-${sec.key}-${d}`} className="text-muted-foreground">
                      <td className="border-b" />
                      <td className="border-b py-1 pl-1"><Tag s={sec.key} />{SECTION_SHORT[sec.key][0].toUpperCase() + SECTION_SHORT[sec.key].slice(1)}</td>
                      <td colSpan={5} className="border-b text-xs">
                        {c === "inc" ? <><span className="mr-1 rounded bg-muted px-1.5 py-0.5 font-medium">gồm</span>{sec.key === "meal" && m.has("B") && !m.has("L") && !m.has("D") ? "bữa sáng theo khách sạn" : "trong tour ghép / du thuyền"}</>
                          : <><span className="mr-1 rounded border px-1.5 py-0.5 font-medium">không cần</span>{sk?.note}{sk?.by ? ` · ${sk.by}` : ""}</>}
                      </td>
                    </tr>,
                  );
                }
                return out;
              })}
            </SectionRows>
          );
        })}
        {rows.some((r) => r.whole) && (
          <SectionRows>
            <tr><td colSpan={7} className="border-b border-t-2 bg-muted/40 py-2 pl-3 font-semibold">Cả tour</td></tr>
            {rows.filter((r) => r.whole).map((r) => {
              const l = r.lines.find((x) => !x.dayNo) ?? r.lines[0];
              return (
                <tr key={`w-${r.key}`}>
                  <td className="border-b text-center"><input type="checkbox" checked disabled={!editable} onChange={() => toggle(r, "whole")} aria-label={`Bỏ ${l.name}`} className="size-4" /></td>
                  <td className="border-b py-1.5 pl-1"><Tag s={sectionOf(l.category)} />{l.name}</td>
                  <td colSpan={2} className="border-b" />
                  <td className="border-b pr-1 text-right tabular-nums">{l.quantity}</td>
                  <td className="border-b pr-1 text-right tabular-nums">{money(l.unitCost)}</td>
                  <td className="border-b pr-3 text-right font-medium tabular-nums">{money(lineAmount(l))}</td>
                </tr>
              );
            })}
          </SectionRows>
        )}
      </tbody>
    </table>
  );

  const table = <div className={cn("overflow-x-auto", full && "overflow-visible")}>{mode === "cat" ? byCategory : byDay}</div>;

  const seg = (label: string, items: readonly (readonly [string, string])[], value: string, set: (v: string) => void) => (
    <div role="group" aria-label={label} className="flex rounded-lg bg-muted p-0.5 text-xs">
      {items.map(([v, l]) => (
        <button key={v} type="button" aria-pressed={value === v} onClick={() => set(v)} className={cn("rounded-md px-2.5 py-1", value === v ? "bg-background font-medium shadow-sm" : "text-muted-foreground")}>{l}</button>
      ))}
    </div>
  );

  const toolbar = (
    <div className="flex flex-wrap items-center gap-2 border-b px-3 py-2">
      {full && <Button variant="outline" size="sm" onClick={() => onFull(false)}><Minimize2 /> Thu nhỏ <kbd className="ml-1 rounded border px-1 text-[10px]">Esc</kbd></Button>}
      <span className="text-sm font-semibold">Bảng tick dịch vụ</span>
      <InfoTip>Hàng = dịch vụ, cột = ngày: bấm ô ngày để thêm / bỏ ngày dùng dịch vụ (khách sạn liền đêm gộp 1 dòng; mỗi thành phố nghỉ đêm có 1 dòng khách sạn). Hàng tiêu đề mỗi nhóm: chấm xanh = có, xám = gồm trong gói / theo khách sạn, vàng = chương trình cần mà chưa có (đêm có nơi nghỉ, bữa trưa / tối) — bấm chấm vàng để đánh dấu không cần.</InfoTip>
      <span className="text-xs text-muted-foreground">{ctx.pax} khách · {n} ngày</span>
      {gaps.length > 0 && <span className="rounded-full bg-amber-100 px-2 py-0.5 text-xs font-medium text-amber-900 dark:bg-amber-500/15 dark:text-amber-100">{gaps.length} chỗ cần dịch vụ{tourMode ? " · báo giá chép từ tour cũng thiếu" : ""}</span>}
      {full && settings && <Button variant={setOpen ? "secondary" : "outline"} size="sm" onClick={() => setSetOpen(!setOpen)} aria-expanded={setOpen}><Settings2 /> Khách &amp; cài đặt giá</Button>}
      <div className="flex-1" />
      <Input aria-label="Tìm dịch vụ" value={q} onChange={(e) => { setQ(e.target.value); if (e.target.value) { setAll(true); setMode("cat"); } }} placeholder="Tìm dịch vụ (gõ không dấu được)" className="h-8 w-56" />
      {seg("Gom hàng theo", [["cat", "Hạng mục"], ["day", "Ngày"]], mode, (v) => setMode(v as "cat" | "day"))}
      {mode === "cat" && seg("Hiện", [["sel", "Đã chọn"], ["all", tripCities.length ? "Cả danh mục (theo điểm đến)" : "Cả danh mục"]], all ? "all" : "sel", (v) => setAll(v === "all"))}
      {!full && <Button variant="outline" size="sm" onClick={() => onFull(true)} title="Phóng khu vực tính giá ra toàn màn hình"><Maximize2 /> Toàn màn hình</Button>}
    </div>
  );

  if (full)
    return (
      <div className="fixed inset-0 z-50 flex flex-col bg-background" role="dialog" aria-label="Tính giá toàn màn hình">
        <div className="min-h-0 flex-1 overflow-auto">
          <div className="sticky top-0 z-30 bg-background">{toolbar}</div>
          {settings && setOpen && <div className="border-b bg-muted/20 px-3 py-3">{settings}</div>}
          {table}
        </div>
        {tiers && tiersOpen && <div className="max-h-[45vh] overflow-auto border-t bg-background px-3 py-3 shadow-[0_-8px_24px_rgba(0,0,0,0.08)]">{tiers}</div>}
        <div className="flex items-stretch border-t bg-primary text-primary-foreground">
          <div className="min-w-0 flex-1">{footer}</div>
          {tiers && <button type="button" onClick={() => setTiersOpen(!tiersOpen)} aria-expanded={tiersOpen} className="border-l border-white/20 px-4 text-sm font-medium hover:bg-white/10">Giá theo cỡ nhóm {tiersOpen ? "▾" : "▴"}</button>}
        </div>
      </div>
    );
  return <div className="rounded-xl border bg-card">{toolbar}{table}</div>;
}

function SectionRows({ children }: { children: React.ReactNode }) {
  return <>{children}</>;
}

function Tag({ s }: { s: string }) {
  return <span className={cn("mr-2 inline-block w-9 rounded text-center text-[10px] font-bold", TAG_CLS[s] ?? TAG_CLS.misc)}>{TAG_SHORT[s] ?? "Khác"}</span>;
}

function Band({ label, stick, cols, children }: { label: string; stick: string; cols: number; children: React.ReactNode }) {
  return (
    <tr>
      <td className={cn(stick, "left-0 border-b bg-muted/20")} />
      <td colSpan={2} className={cn(stick, "left-8 border-b bg-muted/20 py-1 pl-1 text-xs font-medium text-muted-foreground")}>{label}</td>
      {children}
      <td colSpan={cols} className="border-b bg-muted/20" />
    </tr>
  );
}

function Dot({ c }: { c: Cover }) {
  if (c === "none") return null;
  return (
    <span
      className={cn(
        "mx-auto block size-2.5 rounded-full",
        c === "ok" && "bg-emerald-500/70",
        c === "inc" && "bg-muted-foreground/30",
        c === "skip" && "border-2 border-muted-foreground/40 bg-transparent",
        c === "gap" && "size-3 border-2 border-dashed border-amber-500 bg-amber-100 dark:bg-amber-500/20",
      )}
    />
  );
}

function ChosenRow({
  row, n, groupByProduct, editable, ctx, label, swapOptions, ops, onToggle, onPatch, onRemove, onSwap, cell, stick,
}: {
  row: GridRow<Line>;
  n: number;
  groupByProduct: Map<string, ProductGroup>;
  editable: boolean;
  ctx: AutoCtx;
  /** Tên dòng kiểu sheet ("Khách sạn · Hà Nội") */
  label?: string;
  /** Danh sách đổi dịch vụ trong dòng (khách sạn cùng thành phố) */
  swapOptions?: { p: Product; label: string }[];
  ops?: OpsTag;
  onToggle: (d: number | "whole") => void;
  onPatch: (p: Partial<QuoteLine>) => void;
  onRemove: () => void;
  onSwap: (p: Product) => void;
  cell: string;
  stick: string;
}) {
  const l = row.lines[0];
  const g = l.productId ? groupByProduct.get(l.productId) : undefined;
  const amount = row.lines.reduce((t, x) => t + lineAmount(x), 0);
  const same = <K extends keyof QuoteLine>(k: K) => row.lines.every((x) => x[k] === l[k]);
  const auto = autoQty({ ...l, perPax: null }, ctx).quantity;
  const nightly = isNightly(l);
  const picker = swapOptions && swapOptions.length > 0 && l.productId ? (
    <select aria-label={`Đổi ${label ?? l.name}`} value={l.productId} disabled={!editable} onChange={(e) => { const o = swapOptions.find((x) => x.p.id === e.target.value); if (o) onSwap(o.p); }} className="h-7 w-full rounded-md border bg-transparent px-1 text-xs disabled:opacity-60">
      {!swapOptions.some((o) => o.p.id === l.productId) && <option value={l.productId}>{l.name}</option>}
      {swapOptions.map((o) => <option key={o.p.id} value={o.p.id}>{o.label}</option>)}
    </select>
  ) : g && g.options.length > 1 ? (
    <select aria-label={`Lựa chọn ${g.name}`} value={l.productId ?? ""} disabled={!editable} onChange={(e) => { const o = g.options.find((x) => x.product.id === e.target.value); if (o) onSwap(o.product); }} className="h-7 w-full rounded-md border bg-transparent px-1 text-xs disabled:opacity-60">
      {g.options.map((o) => <option key={o.product.id} value={o.product.id}>{o.label || "—"}</option>)}
    </select>
  ) : (
    <span className="text-xs text-muted-foreground">{g?.options[0]?.label || ""}</span>
  );
  return (
    <tr>
      <td className={cn(stick, "left-0 border-b text-center")}><input type="checkbox" checked disabled={!editable} onChange={onRemove} aria-label={`Bỏ ${l.name || "dòng"}`} className="size-4" /></td>
      <td className={cn(stick, "left-8 border-b py-1 pl-1")}>
        {label ? (
          <span className="block font-medium leading-tight">{label}</span>
        ) : l.productId || !editable ? (
          <span className="line-clamp-2 font-medium leading-tight" title={l.name}>{g?.name ?? l.name}</span>
        ) : (
          <Input aria-label="Tên dịch vụ" value={l.name} onChange={(e) => onPatch({ name: e.target.value })} placeholder={l.category === "HOTEL" ? "Khách sạn – hạng phòng" : "Tên dịch vụ"} className="h-7" />
        )}
        {ops && <span className={cn("mt-0.5 inline-block rounded-full px-2 py-0.5 text-[10px] font-medium", OPS_CLS[ops.tone])}>{ops.label}</span>}
      </td>
      <td className="border-b py-1 pr-1">{picker}</td>
      {Array.from({ length: n }, (_, i) => i + 1).map((d) => {
        const on = row.days.includes(d);
        const left = on && row.days.includes(d - 1);
        const right = on && row.days.includes(d + 1);
        return (
          <td key={d} className={cn(cell, "border-b py-1")}>
            <button
              type="button"
              disabled={!editable}
              aria-pressed={on}
              aria-label={`${l.name} ngày ${d}`}
              onClick={() => onToggle(d)}
              style={on ? { marginLeft: left ? 0 : 4, marginRight: right ? 0 : 4, width: `calc(100% - ${(left ? 0 : 4) + (right ? 0 : 4)}px)` } : undefined}
              className={cn(
                "block h-5",
                on ? "bg-primary hover:bg-primary/80" : "mx-auto w-5 rounded border border-border bg-background hover:border-primary",
                on && !left && "rounded-l-md",
                on && !right && "rounded-r-md",
              )}
            />
          </td>
        );
      })}
      <td className={cn(cell, "border-b")}>
        <button type="button" disabled={!editable} aria-pressed={row.whole} aria-label={`${l.name} cả tour`} onClick={() => onToggle("whole")}
          className={cn("mx-auto block h-5 w-5 rounded border", row.whole ? "border-primary bg-primary" : "border-border bg-background hover:border-primary")} />
      </td>
      <td className="border-b pr-1 text-right tabular-nums">
        {editable && same("quantity") ? (
          <input type="number" min={0} aria-label={`Số lượng ${l.name}`} value={l.quantity} onChange={(e) => onPatch({ quantity: Math.max(0, Number(e.target.value) || 0) })} className="h-7 w-14 rounded-md border bg-transparent px-1 text-right" />
        ) : (
          same("quantity") ? l.quantity : "…"
        )}
        <span className="block text-[10px] text-muted-foreground">{nightly ? `${row.days.length} đêm · ` : ""}{l.quantity === auto ? "tự" : "cố định"}</span>
      </td>
      <td className="border-b pr-1 text-right tabular-nums">
        {editable && same("unitCost") ? (
          <MoneyCell value={l.unitCost} onChange={(v) => onPatch({ unitCost: v })} label={`Giá vốn ${l.name}`} />
        ) : same("unitCost") ? money(l.unitCost) : <span className="text-xs text-muted-foreground">theo ngày</span>}
      </td>
      <td className="border-b pr-3 text-right font-medium tabular-nums">{money(amount)}</td>
    </tr>
  );
}

function MoneyCell({ value, onChange, label }: { value: number; onChange: (v: number) => void; label: string }) {
  const [text, setText] = useState<string | null>(null);
  return (
    <input
      inputMode="numeric"
      aria-label={label}
      value={text ?? (value ? value.toLocaleString("vi-VN") : "")}
      onFocus={() => setText(value ? String(value) : "")}
      onChange={(e) => { setText(e.target.value); onChange(Number(e.target.value.replace(/[^\d]/g, "")) || 0); }}
      onBlur={() => setText(null)}
      className={cn("h-7 w-24 rounded-md border bg-transparent px-1 text-right", !value && "border-amber-500")}
    />
  );
}

/** Gộp ngày liền nhau cùng nơi nghỉ (dải "Nghỉ đêm") */
function cityRuns(days: QuoteDay[]): { from: number; len: number; cityId?: string }[] {
  const out: { from: number; len: number; cityId?: string }[] = [];
  for (const d of days) {
    const last = out.at(-1);
    if (last && last.cityId === d.cityId && d.cityId) last.len++;
    else out.push({ from: d.dayNo, len: 1, cityId: d.cityId });
  }
  return out;
}

/** "Hà Nội" → "HN", "Huế" → "Huế" */
function abbr(name?: string): string {
  if (!name) return "";
  const w = name.split(/\s+/).filter(Boolean);
  return w.length > 1 ? w.map((x) => x[0]).join("").toUpperCase() : name.slice(0, 4);
}
