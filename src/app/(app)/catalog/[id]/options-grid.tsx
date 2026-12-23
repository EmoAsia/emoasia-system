"use client";

import { useMemo, useRef, useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { CalendarPlus, Plus } from "lucide-react";
import { toast } from "sonner";
import { addRooms, markOptionReviewed, setGridPrices } from "@/app/actions/catalog-grid";
import { Field, NativeSelect } from "@/components/form-field";
import { ToneBadge } from "@/components/status-badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { DAY_TYPES, DAY_TYPE_LABEL, PAX_TYPES, PAX_TYPE_LABEL, SEASONS, SEASON_LABEL, type DayType, type PaxType, type Season } from "@/lib/domain/catalog";
import { compareSlots, parseMoney, parsePasted, slotKey, type PriceSlot } from "@/lib/domain/catalog-grid";
import { cn } from "@/lib/utils";

export interface GridOption {
  id: string;
  label: string;
  code?: string;
  active: boolean;
  needsReview?: boolean;
}

type Slot = PriceSlot & { key: string };

const fmt = (n: number | undefined, currency: "VND" | "USD") =>
  n === undefined ? "" : currency === "USD" ? n.toLocaleString("en-US", { maximumFractionDigits: 2 }) : n.toLocaleString("vi-VN", { maximumFractionDigits: 0 });
const dm = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}`;
const SEASON_DOT: Record<Season, string> = { NORMAL: "bg-sky-400/70", PEAK: "bg-amber-500", TET: "bg-rose-500" };

/**
 * Hồ sơ NCC khách sạn / tàu: lưới hạng phòng × khung giá — sửa trong ô (Enter / rời ô để lưu, xoá trắng = bỏ giá),
 * dán khối giá, hoặc dán cả tên hạng phòng + giá để thêm nhiều hạng một lần.
 */
export function OptionsGrid({
  supplierId, category, noun, options, slots, cells, years, year, canEdit, canReview, allowUsd,
}: {
  supplierId: string;
  category: "HOTEL" | "CRUISE";
  /** "hạng phòng" / "loại cabin" */
  noun: string;
  options: GridOption[];
  slots: Slot[];
  /** productId → khoá khung → giá */
  cells: Record<string, Record<string, number>>;
  years: number[];
  year: number;
  canEdit: boolean;
  canReview: boolean;
  allowUsd: boolean;
}) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [extra, setExtra] = useState<Slot[]>([]);
  const cols = useMemo(() => {
    const m = new Map(slots.map((s) => [s.key, s]));
    for (const s of extra) if (!m.has(s.key)) m.set(s.key, s);
    return [...m.values()].sort(compareSlots);
  }, [slots, extra]);
  const tableRef = useRef<HTMLTableElement>(null);

  const save = (entries: { productId: string; slot: PriceSlot; cost: number | null }[], after?: () => void) => {
    if (!entries.length) return;
    start(async () => {
      const r = await setGridPrices(entries.map((e) => ({ ...e, slot: stripKey(e.slot) })));
      if (r.error) { toast.error(r.error); after?.(); return; }
      if (r.changed) toast.success(r.changed === 1 ? "Đã lưu giá" : `Đã lưu ${r.changed} ô`);
      router.refresh();
    });
  };

  const onPaste = (e: React.ClipboardEvent<HTMLInputElement>, row: number, col: number) => {
    const text = e.clipboardData.getData("text/plain");
    if (!text.includes("\t") && !text.includes("\n")) return;
    e.preventDefault();
    const grid = parsePasted(text);
    const entries: { productId: string; slot: PriceSlot; cost: number | null }[] = [];
    let bad = 0;
    grid.forEach((r, i) => r.forEach((raw, j) => {
      const o = options[row + i];
      const s = cols[col + j];
      if (!o || !s) return;
      const v = parseMoney(raw, s.currency);
      if (v === undefined) { bad++; return; }
      if (v === null && cells[o.id]?.[s.key] === undefined) return;
      if (v !== null && cells[o.id]?.[s.key] === v) return;
      entries.push({ productId: o.id, slot: s, cost: v });
    }));
    if (bad) toast.warning(`${bad} ô không phải số — bỏ qua`);
    save(entries);
  };

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2 px-6">
        <div className="flex flex-wrap gap-1" role="group" aria-label="Năm">
          {[...new Set([...years, year])].sort().map((y) => (
            <Link
              key={y}
              href={`?tab=services&year=${y}`}
              scroll={false}
              aria-current={y === year ? "page" : undefined}
              className={cn("inline-flex h-7 items-center rounded-full border px-3 text-xs", y === year ? "border-primary bg-primary text-primary-foreground" : "text-muted-foreground hover:bg-muted")}
            >
              {y}
            </Link>
          ))}
        </div>
        {canEdit && <span className="ml-auto"><SlotDialog year={year} allowUsd={allowUsd} onAdd={(s) => setExtra((x) => [...x, s])} /></span>}
      </div>
      <div className="overflow-x-auto">
        <table ref={tableRef} className="w-full min-w-max border-collapse text-sm">
          <thead>
            <tr className="border-y bg-muted/40 text-xs text-muted-foreground">
              <th className="sticky left-0 z-10 bg-muted/60 py-2 pr-3 pl-6 text-left font-medium">{noun[0].toUpperCase() + noun.slice(1)}</th>
              {cols.map((s) => (
                <th key={s.key} className="px-2 py-2 text-right font-medium whitespace-nowrap">
                  <div className="inline-flex items-center gap-1"><span className={cn("size-2 rounded-sm", SEASON_DOT[s.season])} />{SEASON_LABEL[s.season]}</div>
                  <div className="font-normal">{dm(s.validFrom)}–{dm(s.validTo)}{s.validTo.slice(0, 4) !== String(year) || s.validFrom.slice(0, 4) !== String(year) ? ` (${s.validFrom.slice(2, 4)}–${s.validTo.slice(2, 4)})` : ""}</div>
                  <div className="font-normal">
                    {[s.dayType !== "ALL" && DAY_TYPE_LABEL[s.dayType], s.paxType !== "ALL" && PAX_TYPE_LABEL[s.paxType], (s.minPax !== undefined || s.maxPax !== undefined) && `${s.minPax ?? 1}–${s.maxPax ?? "∞"} khách`, s.currency === "USD" && "USD"].filter(Boolean).join(" · ")}
                  </div>
                </th>
              ))}
              {cols.length === 0 && <th className="px-3 py-2 text-left font-normal">Chưa có giá năm {year}{canEdit ? " — bấm “Khung giá” để thêm cột" : ""}</th>}
            </tr>
          </thead>
          <tbody>
            {options.map((o, i) => (
              <tr key={o.id} className={cn("border-b", !o.active && "text-muted-foreground")}>
                <th scope="row" className={cn("sticky left-0 z-10 py-1.5 pr-3 pl-6 text-left font-normal", "bg-card")}>
                  <div className="flex items-center gap-2">
                    <Link href={`/catalog/${o.id}`} className="font-medium hover:underline">{o.label}</Link>
                    {!o.active && <ToneBadge t="gray">Ngưng</ToneBadge>}
                    {o.needsReview && (canReview
                      ? <button type="button" disabled={pending} onClick={() => start(async () => { const r = await markOptionReviewed(o.id); if (r.error) toast.error(r.error); else { toast.success("Đã rà"); router.refresh(); } })} title="Bấm khi đã kiểm tra tên + giá" className="rounded-full"><ToneBadge t="amber">Cần rà ✓</ToneBadge></button>
                      : <ToneBadge t="amber">Cần rà</ToneBadge>)}
                  </div>
                </th>
                {cols.map((s, j) => {
                  const v = cells[o.id]?.[s.key];
                  return (
                    <td key={s.key} className="px-2 py-1 text-right">
                      {canEdit ? (
                        <CellInput
                          key={`${o.id}|${s.key}|${v ?? ""}`}
                          value={v}
                          currency={s.currency}
                          label={`Giá ${o.label} ${SEASON_LABEL[s.season]} ${dm(s.validFrom)}–${dm(s.validTo)}`}
                          disabled={pending}
                          onCommit={(cost) => save([{ productId: o.id, slot: s, cost }])}
                          onPaste={(e) => onPaste(e, i, j)}
                        />
                      ) : (
                        <span className="tabular-nums">{v === undefined ? <span className="text-muted-foreground">—</span> : fmt(v, s.currency)}</span>
                      )}
                    </td>
                  );
                })}
                {cols.length === 0 && <td />}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {canEdit && <AddRooms supplierId={supplierId} category={category} noun={noun} year={year} cols={cols} onDone={() => { setExtra([]); router.refresh(); }} />}
    </div>
  );
}

const stripKey = (s: PriceSlot & { key?: string }): PriceSlot => {
  const { key: _k, ...rest } = s;
  void _k;
  return rest;
};

function CellInput({ value, currency, label, disabled, onCommit, onPaste }: {
  value?: number;
  currency: "VND" | "USD";
  label: string;
  disabled?: boolean;
  onCommit: (cost: number | null) => void;
  onPaste: (e: React.ClipboardEvent<HTMLInputElement>) => void;
}) {
  const [v, setV] = useState(fmt(value, currency));
  const commit = () => {
    const n = parseMoney(v, currency);
    if (n === undefined) { toast.error("Giá không hợp lệ"); setV(fmt(value, currency)); return; }
    if ((n === null && value === undefined) || n === value) { setV(fmt(value, currency)); return; }
    onCommit(n);
  };
  return (
    <Input
      aria-label={label}
      inputMode="decimal"
      value={v}
      disabled={disabled}
      placeholder="—"
      onChange={(e) => setV(e.target.value)}
      onBlur={commit}
      onPaste={onPaste}
      onKeyDown={(e) => {
        if (e.key === "Enter") { e.preventDefault(); e.currentTarget.blur(); }
        if (e.key === "Escape") setV(fmt(value, currency));
      }}
      className={cn("ml-auto h-8 w-28 text-right tabular-nums", value === undefined && "border-dashed")}
    />
  );
}

/** Thêm 1 hạng phòng, hoặc dán nhiều dòng từ Excel: tên hạng phòng + giá theo đúng thứ tự cột đang hiện */
function AddRooms({ supplierId, category, noun, year, cols, onDone }: { supplierId: string; category: "HOTEL" | "CRUISE"; noun: string; year: number; cols: Slot[]; onDone: () => void }) {
  const [text, setText] = useState("");
  const [pending, start] = useTransition();
  const slots: PriceSlot[] = cols.length ? cols.map(stripKey) : [{ season: "NORMAL", validFrom: `${year}-01-01`, validTo: `${year}-12-31`, dayType: "ALL", paxType: "ALL", currency: "VND" }];
  const rows = parsePasted(text).map((r) => ({ label: r[0]?.trim() ?? "", costs: slots.map((s, i) => parseMoney(r[i + 1] ?? "", s.currency)) })).filter((r) => r.label);
  const bad = rows.reduce((t, r) => t + r.costs.filter((c) => c === undefined).length, 0);
  const add = () => start(async () => {
    const r = await addRooms({ supplierId, category, slots, rows: rows.map((x) => ({ label: x.label, costs: x.costs.map((c) => c ?? null) })) });
    if (r.error) { toast.error(r.error); return; }
    toast.success(`Thêm ${r.added} ${noun}${r.updated ? `, cập nhật ${r.updated}` : ""}`);
    setText("");
    onDone();
  });
  return (
    <form className="grid gap-2 px-6 pb-4" onSubmit={(e) => { e.preventDefault(); if (rows.length) add(); }}>
      <label htmlFor="add-rooms" className="text-sm text-muted-foreground">Thêm {noun}: gõ tên, hoặc dán từ Excel ({noun}, {slots.map((s) => `${SEASON_LABEL[s.season].toLowerCase()}${s.dayType !== "ALL" ? ` ${DAY_TYPE_LABEL[s.dayType].toLowerCase()}` : ""}`).join(", ")})</label>
      <textarea id="add-rooms" value={text} onChange={(e) => setText(e.target.value)} disabled={pending} rows={Math.min(8, Math.max(2, text.split("\n").length))} placeholder={"Deluxe\t1.350.000"} className="w-full rounded-md border bg-card p-2 font-mono text-sm" />
      <div className="flex flex-wrap items-center gap-3">
        <Button type="submit" size="sm" disabled={pending || !rows.length}><Plus /> {rows.length > 1 ? `Thêm ${rows.length} dòng` : `Thêm ${noun}`}</Button>
        {bad > 0 && <span className="text-xs text-amber-700 dark:text-amber-300">{bad} ô không phải số, sẽ bỏ qua</span>}
      </div>
    </form>
  );
}

function SlotDialog({ year, allowUsd, onAdd }: { year: number; allowUsd: boolean; onAdd: (s: Slot) => void }) {
  const [open, setOpen] = useState(false);
  const [season, setSeason] = useState<Season>("NORMAL");
  const [from, setFrom] = useState(`${year}-01-01`);
  const [to, setTo] = useState(`${year}-12-31`);
  const [dayType, setDayType] = useState<DayType>("ALL");
  const [paxType, setPaxType] = useState<PaxType>("ALL");
  const [currency, setCurrency] = useState<"VND" | "USD">("VND");
  const ok = /^\d{4}-\d{2}-\d{2}$/.test(from) && /^\d{4}-\d{2}-\d{2}$/.test(to) && to >= from;
  return (
    <Dialog open={open} onOpenChange={(o) => { setOpen(o); if (o) { setFrom(`${year}-01-01`); setTo(`${year}-12-31`); } }}>
      <DialogTrigger asChild><Button size="sm" variant="outline"><CalendarPlus /> Khung giá</Button></DialogTrigger>
      <DialogContent className="sm:max-w-md">
        <DialogHeader><DialogTitle>Thêm khung giá (cột)</DialogTitle></DialogHeader>
        <form
          className="grid gap-3 sm:grid-cols-2"
          onSubmit={(e) => {
            e.preventDefault();
            if (!ok) return;
            const s: PriceSlot = { season, validFrom: from, validTo: to, dayType, paxType, currency };
            onAdd({ ...s, key: slotKey(s) });
            setOpen(false);
          }}
        >
          <Field label="Mùa" htmlFor="slot-season">
            <NativeSelect id="slot-season" value={season} onChange={(e) => setSeason(e.target.value as Season)}>
              {SEASONS.map((x) => <option key={x} value={x}>{SEASON_LABEL[x]}</option>)}
            </NativeSelect>
          </Field>
          <Field label="Áp dụng" htmlFor="slot-day">
            <NativeSelect id="slot-day" value={dayType} onChange={(e) => setDayType(e.target.value as DayType)}>
              {DAY_TYPES.map((x) => <option key={x} value={x}>{DAY_TYPE_LABEL[x]}</option>)}
            </NativeSelect>
          </Field>
          <Field label="Từ ngày" htmlFor="slot-from"><Input id="slot-from" type="date" value={from} onChange={(e) => setFrom(e.target.value)} /></Field>
          <Field label="Đến ngày" htmlFor="slot-to" error={from && to && to < from ? "Phải sau Từ ngày" : undefined}><Input id="slot-to" type="date" value={to} onChange={(e) => setTo(e.target.value)} /></Field>
          <Field label="Loại khách" htmlFor="slot-pax">
            <NativeSelect id="slot-pax" value={paxType} onChange={(e) => setPaxType(e.target.value as PaxType)}>
              {PAX_TYPES.map((x) => <option key={x} value={x}>{PAX_TYPE_LABEL[x]}</option>)}
            </NativeSelect>
          </Field>
          {allowUsd && (
            <Field label="Tiền tệ" htmlFor="slot-cur">
              <NativeSelect id="slot-cur" value={currency} onChange={(e) => setCurrency(e.target.value as "VND" | "USD")}>
                <option value="VND">VND</option>
                <option value="USD">USD</option>
              </NativeSelect>
            </Field>
          )}
          <div className="flex justify-end sm:col-span-2"><Button type="submit" size="sm" disabled={!ok}>Thêm cột</Button></div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
