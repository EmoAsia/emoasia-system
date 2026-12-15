"use client";

import { useEffect, useMemo, useState } from "react";
import { Maximize2, Minimize2, Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { InfoTip } from "@/components/info-tip";
import { cn } from "@/lib/utils";
import { money } from "@/lib/format";
import { productInCity, type City } from "@/lib/domain/city";
import { dayDate, lineAmount, type QuoteDay, type QuoteLine } from "@/lib/domain/quote";
import { autoQty, defaultOption, lineName, type AutoCtx, type ProductGroup } from "@/lib/domain/quote-auto";
import { GRID_SECTIONS, coverage, coverageGaps, gridRows, isNightly, mealSet, runs, setRowDays, type Cover, type GridRow } from "@/lib/domain/tick-grid";
import type { Product, ProductCategory } from "@/lib/domain/catalog";

type Line = QuoteLine & { key: string };

const DOW = ["CN", "T2", "T3", "T4", "T5", "T6", "T7"];
const COVER_TITLE: Record<Cover, string> = { ok: "có dịch vụ", inc: "gồm trong gói / theo khách sạn", gap: "chương trình cần, chưa có dịch vụ", none: "" };

/**
 * Bảng tick dạng lưới: hàng = dịch vụ (gom theo nhóm), cột = ngày. Dịch vụ dùng nhiều ngày = 1 hàng, ngày liền nhau
 * nối thành thanh. Hàng tiêu đề mỗi nhóm có độ phủ từng ngày suy ra từ chương trình (đêm ở đâu, bữa nào).
 * Xem domain: src/lib/domain/tick-grid.ts. Nút Toàn màn hình phóng khu vực tính giá ra cả cửa sổ (Esc để thu nhỏ).
 */
export function TickGrid({
  days, startDate, tripCities, cityName, lines, groups, productsById, ctx, editable, priceOf, makeKey,
  setLines, onAdd, onAddManual, onSwap, full, onFull, footer,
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
}) {
  const n = days.length;
  const [all, setAll] = useState(false);
  const [closed, setClosed] = useState<Set<string>>(new Set());
  const [q, setQ] = useState("");

  useEffect(() => {
    if (!full) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onFull(false);
    window.addEventListener("keydown", onKey);
    document.body.style.overflow = "hidden";
    return () => {
      window.removeEventListener("keydown", onKey);
      document.body.style.overflow = "";
    };
  }, [full, onFull]);

  const cov = useMemo(() => coverage(days, lines), [days, lines]);
  const gaps = useMemo(() => coverageGaps(cov), [cov]);
  const rows = useMemo(() => gridRows(lines, n), [lines, n]);
  const groupByProduct = useMemo(() => {
    const m = new Map<string, ProductGroup>();
    for (const g of groups) for (const o of g.options) m.set(o.product.id, g);
    return m;
  }, [groups]);
  const usedGroups = useMemo(() => new Set(lines.map((l) => (l.productId ? groupByProduct.get(l.productId)?.key : undefined)).filter(Boolean)), [lines, groupByProduct]);
  const fold = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "").replace(/đ/g, "d").toLowerCase();
  const terms = fold(q).split(/\s+/).filter(Boolean);
  const inTrip = (g: ProductGroup) => tripCities.length === 0 || g.options.some((o) => tripCities.some((c) => productInCity(o.product, c)));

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
    if (ds.length === 0 && !row.whole) return setLines((ls) => ls.filter((l) => !row.lines.some((r) => r.key === l.key)));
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
  /** Dịch vụ chưa chọn: tick ô ngày / ô chọn = thêm. Khách sạn mặc định các đêm ở thành phố của khách sạn. */
  const addGroup = (g: ProductGroup, d: number | null | "auto") => {
    if (!editable) return;
    const o = defaultOption(g, ctx.pax, ctx.vehicles);
    if (d !== "auto") return onAdd(o.product, d);
    const match = days.filter((x) => x.dayNo < n && x.cityId && productInCity(o.product, tripCities.find((c) => c.id === x.cityId))).map((x) => x.dayNo);
    if (isNightly({ category: o.product.category, unit: o.product.unit }) && match.length) {
      for (const [a, b] of runs(match)) {
        const a0 = autoQty({ ...o.product, name: lineName(o.product) }, ctx);
        setLines((ls) => [...ls, {
          key: makeKey(), dayNo: a, sort: ls.length, productId: o.product.id, category: o.product.category, name: lineName(o.product), unit: o.product.unit,
          unitCost: priceOf(o.product, a) ?? 0, quantity: a0.quantity, times: b - a + 1, km: o.product.km ?? null,
        }]);
      }
      return;
    }
    onAdd(o.product, null);
  };

  const cell = "w-8 min-w-8 p-0 text-center";
  const stick = "sticky z-10 bg-card";
  const totalCols = 3 + n + 1 + 3;

  const table = (
    <div className={cn("overflow-x-auto", full && "overflow-visible")}>
      <table className="w-full min-w-[60rem] border-separate border-spacing-0 text-sm">
        <thead className={cn(full && "sticky top-0 z-20")}>
          <tr className="text-xs text-muted-foreground">
            <th className={cn(stick, "left-0 w-8 border-b bg-card")} />
            <th className={cn(stick, "left-8 w-56 border-b bg-card py-2 pl-1 text-left font-medium")}>Dịch vụ</th>
            <th className="w-40 border-b bg-card text-left font-medium">Lựa chọn</th>
            {days.map((d) => {
              const date = startDate ? dayDate(startDate, d.dayNo) : undefined;
              return (
                <th key={d.dayNo} className={cn(cell, "border-b bg-card py-1 font-medium")} title={d.title}>
                  <b className="block text-[13px] text-foreground">{d.dayNo}</b>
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
        <tbody>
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
          {GRID_SECTIONS.map((sec) => {
            const secRows = rows.filter((r) => sec.cats.includes(r.lines[0].category));
            const others = all
              ? groups.filter((g) => sec.cats.includes(g.category) && !usedGroups.has(g.key) && inTrip(g) && terms.every((t) => fold(`${g.name} ${g.options.map((o) => o.label).join(" ")}`).includes(t)))
              : [];
            if (!all && secRows.length === 0 && !cov[sec.key]?.some((c) => c === "gap")) return null;
            if (terms.length && secRows.length === 0 && others.length === 0) return null;
            const total = secRows.reduce((t, r) => t + r.lines.reduce((s, l) => s + lineAmount(l), 0), 0);
            const isOpen = !closed.has(sec.key);
            const secGaps = gaps.filter((g) => g.section === sec.key);
            return (
              <SectionRows key={sec.key}>
                <tr className="bg-muted/40">
                  <td className={cn(stick, "left-0 border-b bg-muted/40 text-center")}>
                    <button type="button" aria-expanded={isOpen} aria-label={`${isOpen ? "Thu" : "Mở"} ${sec.title}`} onClick={() => setClosed((s) => { const x = new Set(s); if (x.has(sec.key)) x.delete(sec.key); else x.add(sec.key); return x; })} className="size-6 text-xs text-muted-foreground">
                      {isOpen ? "▾" : "▸"}
                    </button>
                  </td>
                  <td colSpan={2} className={cn(stick, "left-8 border-b bg-muted/40 py-2 pl-1 font-semibold")}>
                    {sec.title}
                    {secGaps.length > 0 && <span className="ml-2 rounded-full bg-amber-100 px-2 py-0.5 text-[11px] font-medium text-amber-900 dark:bg-amber-500/15 dark:text-amber-100">thiếu {secGaps.map((g) => `N${g.dayNo}`).join(", ")}</span>}
                  </td>
                  {(cov[sec.key] ?? []).map((c, i) => (
                    <td key={i} className={cn(cell, "border-b bg-muted/40")} title={COVER_TITLE[c]}><Dot c={c} /></td>
                  ))}
                  <td colSpan={2} className="border-b bg-muted/40" />
                  <td className="border-b bg-muted/40 pr-3 text-right font-semibold tabular-nums">{total ? money(total) : ""}</td>
                </tr>
                {isOpen && secRows.map((r) => (
                  <ChosenRow key={r.key} row={r} n={n} groupByProduct={groupByProduct} editable={editable} ctx={ctx}
                    onToggle={(d) => toggle(r, d)} onPatch={(p) => patchRow(r, p)} onRemove={() => removeRow(r)}
                    onSwap={(p) => r.lines.forEach((l) => onSwap(l.key, p))} cell={cell} stick={stick} />
                ))}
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
    </div>
  );

  const toolbar = (
    <div className="flex flex-wrap items-center gap-2 border-b px-3 py-2">
      {full && <Button variant="outline" size="sm" onClick={() => onFull(false)}><Minimize2 /> Thu nhỏ <kbd className="ml-1 rounded border px-1 text-[10px]">Esc</kbd></Button>}
      <span className="text-sm font-semibold">Bảng tick dịch vụ</span>
      <InfoTip>Hàng = dịch vụ, cột = ngày: bấm ô ngày để thêm / bỏ ngày dùng dịch vụ (khách sạn liền đêm gộp 1 dòng). Hàng tiêu đề mỗi nhóm: chấm xanh = có, xám = gồm trong gói / theo khách sạn, vàng = chương trình cần mà chưa có (đêm có nơi nghỉ, bữa trưa / tối).</InfoTip>
      <span className="text-xs text-muted-foreground">{ctx.pax} khách · {n} ngày</span>
      {gaps.length > 0 && <span className="rounded-full bg-amber-100 px-2 py-0.5 text-xs font-medium text-amber-900 dark:bg-amber-500/15 dark:text-amber-100">{gaps.length} chỗ cần dịch vụ</span>}
      <div className="flex-1" />
      <Input aria-label="Tìm dịch vụ" value={q} onChange={(e) => { setQ(e.target.value); if (e.target.value) setAll(true); }} placeholder="Tìm dịch vụ (gõ không dấu được)" className="h-8 w-56" />
      <div role="group" aria-label="Hiện" className="flex rounded-lg bg-muted p-0.5 text-xs">
        {([[false, "Đã chọn"], [true, tripCities.length ? "Cả danh mục (theo điểm đến)" : "Cả danh mục"]] as const).map(([v, label]) => (
          <button key={String(v)} type="button" aria-pressed={all === v} onClick={() => setAll(v)} className={cn("rounded-md px-2.5 py-1", all === v ? "bg-background font-medium shadow-sm" : "text-muted-foreground")}>{label}</button>
        ))}
      </div>
      {!full && <Button variant="outline" size="sm" onClick={() => onFull(true)} title="Phóng khu vực tính giá ra toàn màn hình"><Maximize2 /> Toàn màn hình</Button>}
    </div>
  );

  if (full)
    return (
      <div className="fixed inset-0 z-50 flex flex-col bg-background" role="dialog" aria-label="Bảng tick toàn màn hình">
        <div className="min-h-0 flex-1 overflow-auto">
          <div className="sticky top-0 z-30 bg-background">{toolbar}</div>
          {table}
        </div>
        {footer && <div className="border-t bg-background">{footer}</div>}
      </div>
    );
  return <div className="rounded-xl border bg-card">{toolbar}{table}</div>;
}

function SectionRows({ children }: { children: React.ReactNode }) {
  return <>{children}</>;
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
        c === "gap" && "size-3 border-2 border-dashed border-amber-500 bg-amber-100 dark:bg-amber-500/20",
      )}
    />
  );
}

function ChosenRow({
  row, n, groupByProduct, editable, ctx, onToggle, onPatch, onRemove, onSwap, cell, stick,
}: {
  row: GridRow<Line>;
  n: number;
  groupByProduct: Map<string, ProductGroup>;
  editable: boolean;
  ctx: AutoCtx;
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
  return (
    <tr>
      <td className={cn(stick, "left-0 border-b text-center")}><input type="checkbox" checked disabled={!editable} onChange={onRemove} aria-label={`Bỏ ${l.name || "dòng"}`} className="size-4" /></td>
      <td className={cn(stick, "left-8 border-b py-1 pl-1")}>
        {l.productId || !editable ? (
          <span className="line-clamp-2 font-medium leading-tight" title={l.name}>{g?.name ?? l.name}</span>
        ) : (
          <Input aria-label="Tên dịch vụ" value={l.name} onChange={(e) => onPatch({ name: e.target.value })} placeholder={l.category === "HOTEL" ? "Khách sạn – hạng phòng" : "Tên dịch vụ"} className="h-7" />
        )}
      </td>
      <td className="border-b py-1 pr-1">
        {g && g.options.length > 1 ? (
          <select aria-label={`Lựa chọn ${g.name}`} value={l.productId ?? ""} disabled={!editable} onChange={(e) => { const o = g.options.find((x) => x.product.id === e.target.value); if (o) onSwap(o.product); }} className="h-7 w-full rounded-md border bg-transparent px-1 text-xs disabled:opacity-60">
            {g.options.map((o) => <option key={o.product.id} value={o.product.id}>{o.label || "—"}</option>)}
          </select>
        ) : (
          <span className="text-xs text-muted-foreground">{g?.options[0]?.label || ""}</span>
        )}
      </td>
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
