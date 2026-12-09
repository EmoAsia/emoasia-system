"use client";

import { useMemo, useRef, useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { CalendarPlus, Plus } from "lucide-react";
import { toast } from "sonner";
import { addServiceOption, markOptionReviewed, setGridPrices } from "@/app/actions/catalog-grid";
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
 * Lưới lựa chọn × giá chuẩn (CATALOG.md §8b): sửa trong ô (Enter / rời ô để lưu, xoá trắng = bỏ giá),
 * dán khối từ Excel / Sheet, thêm lựa chọn (chép giá), thêm khung giá.
 */
export function OptionsGrid({
  currentId, options, slots, cells, years, year, canEdit, canReview, allowUsd, currentLabel,
}: {
  currentId: string;
  options: GridOption[];
  slots: Slot[];
  /** productId → khoá khung → giá */
  cells: Record<string, Record<string, number>>;
  years: number[];
  year: number;
  canEdit: boolean;
  canReview: boolean;
  allowUsd: boolean;
  currentLabel: string;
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
              href={`?year=${y}`}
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
              <th className="sticky left-0 z-10 bg-muted/60 py-2 pr-3 pl-6 text-left font-medium">Lựa chọn</th>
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
              <tr key={o.id} className={cn("border-b", o.id === currentId && "bg-primary/5", !o.active && "text-muted-foreground")}>
                <th scope="row" className={cn("sticky left-0 z-10 py-1.5 pr-3 pl-6 text-left font-normal", o.id === currentId ? "bg-[color-mix(in_oklab,var(--primary)_5%,var(--background))]" : "bg-background")}>
                  <div className="flex items-center gap-2">
                    {o.id === currentId ? <span className="font-medium">{o.label}</span> : <Link href={`/catalog/${o.id}?year=${year}`} className="hover:underline">{o.label}</Link>}
                    {!o.active && <ToneBadge t="gray">Ngưng</ToneBadge>}
                    {o.needsReview && (canReview
                      ? <button type="button" disabled={pending} onClick={() => start(async () => { const r = await markOptionReviewed(o.id); if (r.error) toast.error(r.error); else { toast.success("Đã rà"); router.refresh(); } })} title="Bấm khi đã kiểm tra tên + giá" className="rounded-full"><ToneBadge t="amber">Cần rà ✓</ToneBadge></button>
                      : <ToneBadge t="amber">Cần rà</ToneBadge>)}
                  </div>
                  {o.code && <div className="font-mono text-[11px] text-muted-foreground">{o.code}</div>}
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
      {canEdit && <AddOptionRow fromId={currentId} currentLabel={currentLabel} onDone={() => router.refresh()} />}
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

function AddOptionRow({ fromId, currentLabel, onDone }: { fromId: string; currentLabel: string; onDone: () => void }) {
  const [label, setLabel] = useState("");
  const [copy, setCopy] = useState(false);
  const [pending, start] = useTransition();
  const add = () => {
    if (!label.trim()) return;
    start(async () => {
      const r = await addServiceOption(fromId, label, copy);
      if (r.error) { toast.error(r.error); return; }
      toast.success(`Đã thêm “${label.trim()}”${copy ? " (chép giá)" : ""}`);
      setLabel("");
      setCopy(false);
      onDone();
    });
  };
  return (
    <form className="flex flex-wrap items-center gap-2 px-6" onSubmit={(e) => { e.preventDefault(); add(); }}>
      <Input aria-label="Tên lựa chọn mới" value={label} onChange={(e) => setLabel(e.target.value)} placeholder="Lựa chọn mới: Suite · 45 chỗ · Set menu C…" className="h-8 w-72" disabled={pending} />
      <label className="flex items-center gap-1.5 text-sm text-muted-foreground">
        <input type="checkbox" className="size-4" checked={copy} onChange={(e) => setCopy(e.target.checked)} />
        Chép giá từ {currentLabel}
      </label>
      <Button type="submit" size="sm" variant="outline" disabled={pending || !label.trim()}><Plus /> Thêm lựa chọn</Button>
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
