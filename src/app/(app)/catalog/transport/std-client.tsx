"use client";

import { Fragment, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { ChevronDown, ChevronRight, Search } from "lucide-react";
import { toast } from "sonner";
import { saveTransportStd, type StdInput } from "@/app/actions/transport";
import { selectAllProps } from "@/lib/num-text";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useRun } from "@/components/use-run";
import { REGIONS, REGION_LABEL, type Region } from "@/lib/domain/catalog";
import { foldText } from "@/lib/domain/catalog-grid";
import type { TransportRoute } from "@/lib/domain/transport";
import { cn } from "@/lib/utils";
import { OtherTabs, type TabNames } from "../rate-tables";
import { RouteDialog, type Opt, type SegmentOpt } from "./transport-client";

export interface StdVehicle { id: string; name: string; seats: number; main: boolean }
export interface StdRouteRow {
  id: string;
  name: string;
  region: string;
  km: number | null;
  maxSeats: number | null;
  /** Tuyến giá trọn */
  fixed: boolean;
  /** Hiện sẵn ở bảng tính giá (đúng thứ tự) */
  sort: number | null;
  /** vehicleTypeId → giá định mức */
  prices: Record<string, number>;
  /** Loại xe chưa có định mức: đang lấy giá nhà xe */
  fallback: Record<string, number>;
  /** vehicleTypeId → đơn giá/km riêng của tuyến */
  own: Record<string, number>;
  route: TransportRoute;
  tolls: Record<string, number>;
}

const fmt = (n?: number | null) => (n === undefined || n === null ? "" : n.toLocaleString("vi-VN"));

/** Ô số lưu khi Enter / rời ô; xoá trống = bỏ giá trị */
function Cell({ value, label, onSave, disabled, className }: { value?: number | null; label: string; onSave: (v: number | null) => void; disabled?: boolean; className?: string }) {
  const [text, setText] = useState<string | null>(null);
  const commit = () => {
    if (text !== null) {
      const v = text.trim() ? Number(text.replace(/[^\d]/g, "")) : null;
      if (v !== (value ?? null) && (v === null || v > 0)) onSave(v);
    }
    setText(null);
  };
  return (
    <input inputMode="numeric" aria-label={label} disabled={disabled} value={text ?? fmt(value)} placeholder="—" {...selectAllProps} onChange={(e) => setText(e.target.value)} onBlur={commit}
      onKeyDown={(e) => { if (e.key === "Enter") e.currentTarget.blur(); if (e.key === "Escape") setText(null); }}
      className={cn("h-8 w-24 rounded-md border bg-card px-2 text-right tabular-nums disabled:opacity-60", className)} />
  );
}

export function StdRates({ vehicles, rates, routes, edit, cities, segments, others, initialQ }: {
  vehicles: StdVehicle[];
  /** region → vehicleTypeId → đ/km */
  rates: Record<string, Record<string, number>>;
  routes: StdRouteRow[];
  edit: boolean;
  cities: Opt[];
  segments: SegmentOpt[];
  others: TabNames[];
  initialQ?: string;
}) {
  const router = useRouter();
  const [pending, start] = useRun();
  const [q, setQ] = useState(initialQ ?? "");
  const [more, setMore] = useState(false);
  const [extra, setExtra] = useState(false);
  const [open, setOpen] = useState<string | null>(null);
  const cols = vehicles.filter((v) => v.main || extra);
  const save = (x: StdInput) => start(async () => {
    const r = await saveTransportStd(x);
    if (r.error) toast.error(r.error);
    else toast.success("Đã lưu");
    router.refresh();
  });
  const terms = foldText(q).split(/\s+/).filter(Boolean);
  const anySorted = routes.some((r) => r.sort !== null);
  const shown = useMemo(() => routes.filter((r) => (terms.length ? terms.every((t) => foldText(r.name).includes(t)) : more || !anySorted || r.sort !== null))
    .sort((a, b) => (a.sort ?? 1e9) - (b.sort ?? 1e9) || a.name.localeCompare(b.name, "vi")), [routes, q, more, anySorted]); // eslint-disable-line react-hooks/exhaustive-deps
  const hidden = routes.length - routes.filter((r) => r.sort !== null).length;
  const regions = REGIONS.filter((r) => ["NORTH", "CENTRAL", "SOUTH", "PHU_QUOC"].includes(r) || rates[r] || routes.some((x) => x.region === r));
  const n = cols.length + 3;
  /** Xe lớn rẻ hơn xe nhỏ cùng tuyến: thường là nhập nhầm, đoàn đông sẽ bị báo giá thấp hơn đoàn ít */
  const costOf = (r: StdRouteRow, v: StdVehicle) => r.prices[v.id] ?? r.fallback[v.id];
  const inverted = (r: StdRouteRow, v: StdVehicle) => { const c = costOf(r, v); return v.main && c !== undefined && vehicles.some((x) => x.main && x.seats < v.seats && (costOf(r, x) ?? 0) > c); };
  const th = "px-2 py-2 text-right text-xs font-medium text-muted-foreground whitespace-nowrap";
  return (
    <div className="space-y-4" aria-busy={pending}>
      <section className="rounded-xl border bg-card">
        <div className="flex flex-wrap items-center justify-between gap-2 px-4 pt-3 pb-2">
          <h2 className="font-semibold">Đơn giá mỗi km</h2>
          <button type="button" aria-pressed={extra} onClick={() => setExtra(!extra)} className={cn("rounded-full border px-3 py-1 text-xs font-medium", extra ? "border-primary bg-primary/10 text-primary" : "text-muted-foreground hover:bg-muted")}>Hiện limousine, 4 chỗ</button>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[40rem] text-sm">
            <thead><tr><th className={cn(th, "pl-4 text-left")}>Miền</th>{cols.map((v) => <th key={v.id} className={th}>{v.name}</th>)}</tr></thead>
            <tbody>
              {regions.map((r) => {
                const allFixed = !rates[r] && routes.some((x) => x.region === r) && routes.filter((x) => x.region === r).every((x) => x.fixed || x.km === null);
                return (
                  <tr key={r} className="border-t">
                    <td className="py-2 pl-4 font-medium whitespace-nowrap">{REGION_LABEL[r]}{allFixed && <span className="ml-2 text-xs font-normal text-muted-foreground">giá trọn</span>}</td>
                    {cols.map((v) => (
                      <td key={v.id} className="px-2 py-1.5 text-right">
                        {edit ? <Cell value={rates[r]?.[v.id]} disabled={pending} label={`Đơn giá/km ${REGION_LABEL[r]} ${v.name}`} onSave={(value) => save({ kind: "rate", region: r as Region, vehicleTypeId: v.id, value })} className="w-20" /> : <span className="tabular-nums">{fmt(rates[r]?.[v.id]) || "—"}</span>}
                      </td>
                    ))}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>

      <section className="rounded-xl border bg-card">
        <div className="flex flex-wrap items-center gap-2 px-4 pt-3 pb-2">
          <h2 className="mr-auto font-semibold">Tuyến ({routes.length})</h2>
          <div className="relative w-full sm:w-64">
            <Search className="absolute top-2 left-2.5 size-4 text-muted-foreground" />
            <Input aria-label="Tìm tuyến" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Tìm tuyến…" className="h-8 pl-8" />
          </div>
          {edit && <RouteDialog cities={cities} segments={segments} />}
        </div>
        {q && <div className="px-4 pb-2"><OtherTabs q={q} others={others} /></div>}
        <div className="overflow-x-auto">
          <table className="w-full min-w-[56rem] text-sm">
            <thead><tr><th className={cn(th, "pl-4 text-left")}>Tuyến</th><th className={th}>Km</th>{cols.map((v) => <th key={v.id} className={th}>{v.name}</th>)}<th className={cn(th, "pr-4")}>Tối đa</th></tr></thead>
            <tbody>
              {[...REGIONS, ""].map((reg) => {
                const rs = shown.filter((r) => r.region === reg);
                if (!rs.length) return null;
                return (
                  <Fragment key={reg || "_"}>
                    <tr className="border-t bg-muted/40"><td colSpan={n} className="px-4 py-1.5 text-xs font-semibold text-muted-foreground">{reg ? REGION_LABEL[reg as Region] : "Chưa ghi miền"}</td></tr>
                    {rs.map((r) => {
                      const on = open === r.id;
                      return (
                        <Fragment key={r.id}>
                          <tr className="border-t">
                            <td className="py-1.5 pr-2 pl-2">
                              <button type="button" aria-expanded={on} onClick={() => setOpen(on ? null : r.id)} className="flex items-start gap-1 text-left font-medium hover:underline">
                                {on ? <ChevronDown className="mt-0.5 size-4 shrink-0 text-muted-foreground" /> : <ChevronRight className="mt-0.5 size-4 shrink-0 text-muted-foreground" />}{r.name}
                              </button>
                            </td>
                            <td className="px-2 py-1.5 text-right">
                              {r.fixed ? <span className="rounded bg-primary/10 px-1.5 py-0.5 text-xs font-medium text-primary">giá trọn</span>
                                : edit ? <Cell value={r.km} disabled={pending} label={`Km ${r.name}`} onSave={(value) => save({ kind: "km", routeId: r.id, value })} className="w-20" /> : <span className="tabular-nums">{fmt(r.km) || "—"}</span>}
                            </td>
                            {cols.map((v) => {
                              const off = !!r.maxSeats && v.seats > r.maxSeats;
                              const price = r.prices[v.id];
                              const low = !off && inverted(r, v);
                              return (
                                <td key={v.id} className="px-2 py-1.5 text-right whitespace-nowrap tabular-nums">
                                  {off ? <span className="text-muted-foreground">–</span>
                                    : r.fixed && edit ? <Cell value={price} disabled={pending} label={`Giá ${r.name} ${v.name}`} onSave={(value) => save({ kind: "price", routeId: r.id, vehicleTypeId: v.id, value })} className={cn(low && "border-amber-500 bg-amber-50 dark:bg-amber-500/10")} />
                                    : price !== undefined ? <span title={r.own[v.id] ? `Đơn giá riêng ${fmt(r.own[v.id])}đ/km` : undefined} className={cn(r.own[v.id] && "font-medium text-primary")}>{fmt(price)}</span>
                                    : r.fallback[v.id] !== undefined ? <span className="text-muted-foreground" title="Chưa có định mức, đang lấy giá nhà xe">{fmt(r.fallback[v.id])}*</span> : <span className="text-muted-foreground">—</span>}
                                  {low && <span className="block text-[10px] font-medium text-amber-700 dark:text-amber-300">rẻ hơn xe nhỏ</span>}
                                </td>
                              );
                            })}
                            <td className="py-1.5 pr-4 text-right text-xs whitespace-nowrap text-muted-foreground">{r.maxSeats ? `${r.maxSeats} chỗ` : ""}</td>
                          </tr>
                          {on && (
                            <tr className="border-t bg-muted/20">
                              <td colSpan={n} className="px-4 py-3">
                                <div className="flex flex-wrap items-end gap-x-6 gap-y-3 text-sm">
                                  <label className="grid gap-1 text-xs text-muted-foreground">Số chỗ tối đa<Cell value={r.maxSeats} disabled={!edit || pending} label={`Số chỗ tối đa ${r.name}`} onSave={(value) => save({ kind: "maxSeats", routeId: r.id, value })} className="w-20 text-sm text-foreground" /></label>
                                  {!r.fixed && (
                                    <div className="grid gap-1 text-xs text-muted-foreground">Đơn giá/km riêng của tuyến, trống = theo miền
                                      <div className="flex flex-wrap gap-2">{cols.map((v) => <label key={v.id} className="flex items-center gap-1">{v.name}<Cell value={r.own[v.id]} disabled={!edit || pending} label={`Đơn giá riêng ${r.name} ${v.name}`} onSave={(value) => save({ kind: "perKm", routeId: r.id, vehicleTypeId: v.id, value })} className="w-20 text-sm text-foreground" /></label>)}</div>
                                    </div>
                                  )}
                                  {edit && <Button size="sm" variant="outline" disabled={pending} onClick={() => save({ kind: r.fixed ? "byKm" : "toFixed", routeId: r.id })}>{r.fixed ? "Đổi sang tính theo km" : "Đổi sang giá trọn"}</Button>}
                                  {edit && <span className="inline-flex items-center gap-1 text-xs text-muted-foreground">Tên, thành phố, cao tốc<RouteDialog r={r.route} cities={cities} segments={segments} tolls={r.tolls} /></span>}
                                </div>
                              </td>
                            </tr>
                          )}
                        </Fragment>
                      );
                    })}
                  </Fragment>
                );
              })}
              {shown.length === 0 && <tr><td colSpan={n} className="px-4 py-8 text-center text-muted-foreground">Không có tuyến phù hợp</td></tr>}
            </tbody>
          </table>
        </div>
        {!terms.length && anySorted && hidden > 0 && <div className="px-4 py-2"><button type="button" onClick={() => setMore(!more)} className="text-sm font-medium text-primary hover:underline">{more ? `Ẩn bớt ${hidden} tuyến ít dùng` : `Hiện thêm ${hidden} tuyến ít dùng`}</button></div>}
        {shown.some((r) => cols.some((v) => r.prices[v.id] === undefined && r.fallback[v.id] !== undefined)) && <p className="px-4 pb-3 text-xs text-muted-foreground">* Chưa có định mức, đang lấy giá nhà xe.</p>}
      </section>
    </div>
  );
}
