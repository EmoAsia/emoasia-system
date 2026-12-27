"use client";

import { confirmDialog } from "@/components/confirm-dialog";
import { useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { CalendarPlus, ChevronDown, Plus } from "lucide-react";
import { toast } from "sonner";
import { addRooms, editPriceColumn, setCabinUnit, setGridPrices } from "@/app/actions/catalog-grid";
import { Field, NativeSelect } from "@/components/form-field";
import { NumCell } from "@/components/num-cell";
import { ToneBadge } from "@/components/status-badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { YearPills } from "@/components/year-price";
import { useRun } from "@/components/use-run";
import { DAY_TYPES, DAY_TYPE_LABEL, PAX_TYPE_LABEL, paxTypeOptions, SEASONS, SEASON_LABEL, type DayType, type PaxType, type Season } from "@/lib/domain/catalog";
import { compareSlots, parsePasted, slotKey, type PriceSlot } from "@/lib/domain/catalog-grid";
import { cabinUnitLabel, cabinUnitOptions } from "@/lib/domain/cabin-price";
import { lowPrice } from "@/lib/domain/price-edit";
import { readNum, showNum } from "@/lib/num-text";
import { cn } from "@/lib/utils";

export interface GridOption {
  id: string;
  label: string;
  active: boolean;
  /** Tàu trọn chuyến: giá cho mấy khách (1 = giá / khách, 2 = cabin 2 khách…, 0 = chưa rõ). Không có = theo đêm */
  per?: number;
}

type Slot = PriceSlot & { key: string };

const dm = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}`;
const SEASON_DOT: Record<Season, string> = { NORMAL: "bg-sky-400/70", PEAK: "bg-amber-500", TET: "bg-rose-500" };

/**
 * Hồ sơ NCC khách sạn / tàu: lưới hạng phòng × khung giá — sửa trong ô (Enter / rời ô để lưu, xoá trắng = bỏ giá),
 * dán khối giá, hoặc dán cả tên hạng phòng + giá để thêm nhiều hạng một lần.
 */
export function OptionsGrid({
  supplierId, category, noun, options, slots, cells, dups, years, year, canEdit, allowUsd,
}: {
  supplierId: string;
  category: "HOTEL" | "CRUISE";
  /** "hạng phòng" / "loại cabin" */
  noun: string;
  options: GridOption[];
  slots: Slot[];
  /** productId → khoá khung → giá */
  cells: Record<string, Record<string, number>>;
  /** Ô trùng giá: giá thấp hơn đang nằm cùng khung (báo giá lấy giá cao hơn) */
  dups: Record<string, Record<string, number[]>>;
  years: number[];
  year: number;
  canEdit: boolean;
  allowUsd: boolean;
}) {
  const router = useRouter();
  const [pending, start] = useRun();
  const hasPer = options.some((o) => o.per !== undefined);
  const setPer = (o: GridOption, n: number) => start(async () => {
    const r = await setCabinUnit(o.id, n);
    if (r.error) return void toast.error(r.error);
    toast.success(`${o.label}: giá / ${cabinUnitLabel(n).toLowerCase()}`);
    router.refresh();
  });
  const [extra, setExtra] = useState<Slot[]>([]);
  const cols = useMemo(() => {
    const m = new Map(slots.map((s) => [s.key, s]));
    for (const s of extra) if (!m.has(s.key)) m.set(s.key, s);
    return [...m.values()].sort(compareSlots);
  }, [slots, extra]);
  // Hộp thoại khung giá: thêm cột, đổi mùa / ngày của cột, chép cột
  const [dialog, setDialog] = useState<{ kind: "add" | "move" | "copy"; from?: Slot } | null>(null);
  const rowsOf = (s: Slot) => options.filter((o) => cells[o.id]?.[s.key] !== undefined).length;
  const column = (s: Slot, op: Parameters<typeof editPriceColumn>[0]["op"], done: string) => start(async () => {
    const r = await editPriceColumn({ supplierId, category, from: stripKey(s), op });
    if (r.error) return void toast.error(r.error);
    setDialog(null);
    toast.success(done);
    router.refresh();
  });
  const submitSlot = (slot: PriceSlot, percent: number) => {
    const s = dialog?.from, key = slotKey(slot);
    // Cột vừa thêm chưa có giá nào thì mới chỉ nằm trên màn
    if (dialog?.kind === "move" && s && !rowsOf(s)) setExtra((x) => [...x.filter((y) => y.key !== s.key), { ...slot, key }]);
    else if (dialog?.kind === "move" && s) return column(s, { kind: "move", to: slot }, `Đã đổi khung giá của ${rowsOf(s)} ${noun}`);
    else if (dialog?.kind === "copy" && s) return column(s, { kind: "copy", to: slot, percent }, "Đã chép cột giá");
    else setExtra((x) => [...x, { ...slot, key }]);
    setDialog(null);
  };
  const dropColumn = async (s: Slot) => {
    const n = rowsOf(s);
    if (!n) return setExtra((x) => x.filter((y) => y.key !== s.key));
    if (await confirmDialog(`Xoá cột ${SEASON_LABEL[s.season]} ${dm(s.validFrom)}–${dm(s.validTo)}? Giá của ${n} ${noun} trong cột này sẽ bị bỏ.`, "Xoá cột")) column(s, { kind: "delete" }, "Đã xoá cột giá");
  };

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
      const v = readNum(raw, s.currency);
      if (v === undefined || (v !== null && lowPrice(v, s.currency))) { bad++; return; }
      if (v === null && cells[o.id]?.[s.key] === undefined) return;
      if (v !== null && cells[o.id]?.[s.key] === v) return;
      entries.push({ productId: o.id, slot: s, cost: v });
    }));
    if (bad) toast.warning(`${bad} ô không đọc được hoặc dưới 1.000đ, đã bỏ qua`);
    save(entries);
  };

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2 px-6">
        <YearPills years={years} year={year} query="tab=services" />
        {canEdit && <Button size="sm" variant="outline" className="ml-auto" onClick={() => setDialog({ kind: "add" })}><CalendarPlus /> Khung giá</Button>}
        {dialog && <SlotDialog key={`${dialog.kind}-${dialog.from?.key}`} kind={dialog.kind} from={dialog.from} year={year} allowUsd={allowUsd} pending={pending} onClose={() => setDialog(null)} onSubmit={submitSlot} />}
      </div>
      <div className="overflow-x-auto">
        <table className="w-full min-w-max border-collapse text-sm">
          <thead>
            <tr className="border-y bg-muted/40 text-xs text-muted-foreground">
              <th className="sticky left-0 z-10 bg-muted/60 py-2 pr-3 pl-6 text-left font-medium">{noun[0].toUpperCase() + noun.slice(1)}</th>
              {hasPer && <th className="px-2 py-2 text-left font-medium">Giá tính theo</th>}
              {cols.map((s) => {
                const head = (
                  <>
                    <span className="flex items-center justify-end gap-1"><span className={cn("size-2 rounded-sm", SEASON_DOT[s.season])} />{SEASON_LABEL[s.season]}{canEdit && <ChevronDown className="size-3" />}</span>
                    <span className="block font-normal">{dm(s.validFrom)}–{dm(s.validTo)}{s.validTo.slice(0, 4) !== String(year) || s.validFrom.slice(0, 4) !== String(year) ? ` (${s.validFrom.slice(2, 4)}–${s.validTo.slice(2, 4)})` : ""}</span>
                    <span className="block font-normal">
                      {[s.dayType !== "ALL" && DAY_TYPE_LABEL[s.dayType], s.paxType !== "ALL" && PAX_TYPE_LABEL[s.paxType], (s.minPax !== undefined || s.maxPax !== undefined) && `${s.minPax ?? 1}–${s.maxPax ?? "∞"} khách`, s.currency === "USD" && "USD"].filter(Boolean).join(" · ")}
                    </span>
                  </>
                );
                return (
                  <th key={s.key} className="px-2 py-2 text-right font-medium whitespace-nowrap">
                    {canEdit ? (
                      <DropdownMenu>
                        <DropdownMenuTrigger asChild><button type="button" disabled={pending} aria-label={`Cột ${SEASON_LABEL[s.season]} ${dm(s.validFrom)}–${dm(s.validTo)}`} className="-m-1 rounded p-1 text-right hover:bg-muted">{head}</button></DropdownMenuTrigger>
                        <DropdownMenuContent align="end">
                          <DropdownMenuItem onSelect={() => setDialog({ kind: "move", from: s })}>Đổi mùa, ngày</DropdownMenuItem>
                          {rowsOf(s) > 0 && <DropdownMenuItem onSelect={() => setDialog({ kind: "copy", from: s })}>Chép cột</DropdownMenuItem>}
                          <DropdownMenuItem variant="destructive" onSelect={() => dropColumn(s)}>Xoá cột</DropdownMenuItem>
                        </DropdownMenuContent>
                      </DropdownMenu>
                    ) : head}
                  </th>
                );
              })}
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
                  </div>
                </th>
                {hasPer && (
                  <td className="px-2 py-1">
                    {o.per === undefined ? <span className="text-muted-foreground">Cabin / đêm</span> : canEdit ? (
                      <select aria-label={`Giá tính theo ${o.label}`} value={o.per} disabled={pending} onChange={(e) => setPer(o, Number(e.target.value))}
                        className={cn("h-8 rounded-md border bg-card px-1.5 text-sm", !o.per && "border-amber-500 bg-amber-50 text-amber-900 dark:bg-amber-500/10 dark:text-amber-100")}>
                        {!o.per && <option value={0}>{cabinUnitLabel(0)}</option>}
                        {cabinUnitOptions(o.per).map((n) => <option key={n} value={n}>{cabinUnitLabel(n)}</option>)}
                      </select>
                    ) : cabinUnitLabel(o.per)}
                  </td>
                )}
                {cols.map((s, j) => {
                  const v = cells[o.id]?.[s.key], twins = dups[o.id]?.[s.key];
                  return (
                    <td key={s.key} className="px-2 py-1 text-right">
                      {canEdit ? (
                        <NumCell
                          key={`${o.id}|${s.key}|${v ?? ""}`}
                          value={v}
                          kind={s.currency}
                          label={`Giá ${o.label} ${SEASON_LABEL[s.season]} ${dm(s.validFrom)}–${dm(s.validTo)}`}
                          disabled={pending}
                          clearable
                          check={(n) => lowPrice(n, s.currency)}
                          onSave={(cost) => save([{ productId: o.id, slot: s, cost }])}
                          onPaste={(e) => onPaste(e, i, j)}
                          className={cn("ml-auto", v === undefined && "border-dashed")}
                        />
                      ) : (
                        <span className="tabular-nums">{v === undefined ? <span className="text-muted-foreground">—</span> : showNum(v, s.currency)}</span>
                      )}
                      {twins && v !== undefined && (
                        <span className="block text-[11px] text-amber-700 dark:text-amber-300" title="Cùng khung có 2 giá, báo giá lấy giá cao hơn">trùng giá {twins.map((n) => showNum(n, s.currency)).join(", ")}
                          {canEdit && <> · <button type="button" disabled={pending} className="font-medium underline underline-offset-2" onClick={() => save([{ productId: o.id, slot: s, cost: v }])}>bỏ</button></>}
                        </span>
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
      {canEdit && <AddRooms supplierId={supplierId} category={category} noun={noun} year={year} cols={cols} pers={category === "CRUISE" && (hasPer || !options.length) ? options.flatMap((o) => (o.active && o.per !== undefined ? [o.per] : [])) : undefined} onDone={() => { setExtra([]); router.refresh(); }} />}
    </div>
  );
}

const stripKey = (s: PriceSlot & { key?: string }): PriceSlot => {
  const { key: _k, ...rest } = s;
  void _k;
  return rest;
};

/** Thêm 1 hạng phòng, hoặc dán nhiều dòng từ Excel: tên hạng phòng + giá theo đúng thứ tự cột đang hiện */
function AddRooms({ supplierId, category, noun, year, cols, pers, onDone }: { supplierId: string; category: "HOTEL" | "CRUISE"; noun: string; year: number; cols: Slot[]; /** Tàu trọn chuyến: đơn vị giá của các cabin đang có */ pers?: number[]; onDone: () => void }) {
  const [text, setText] = useState("");
  const [pending, start] = useRun();
  // Cả tàu đang cùng một đơn vị thì chọn sẵn, không thì phải chọn
  const [per, setPer] = useState(() => (pers?.length && pers.every((n) => n === pers[0]) ? pers[0] : 0));
  const slots: PriceSlot[] = cols.length ? cols.map(stripKey) : [{ season: "NORMAL", validFrom: `${year}-01-01`, validTo: `${year}-12-31`, dayType: "ALL", paxType: "ALL", currency: "VND" }];
  const rows = parsePasted(text).map((r) => ({ label: r[0]?.trim() ?? "", costs: slots.map((s, i) => { const n = readNum(r[i + 1] ?? "", s.currency); return n && lowPrice(n, s.currency) ? undefined : n; }) })).filter((r) => r.label);
  const bad = rows.reduce((t, r) => t + r.costs.filter((c) => c === undefined).length, 0);
  const add = () => start(async () => {
    const r = await addRooms({ supplierId, category, slots, ...(pers ? { perPax: per } : {}), rows: rows.map((x) => ({ label: x.label, costs: x.costs.map((c) => c ?? null) })) });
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
        {pers && (
          <label className="flex items-center gap-2 text-sm">Giá tính theo
            <select aria-label="Giá tính theo" value={per} disabled={pending} onChange={(e) => setPer(Number(e.target.value))} className={cn("h-8 rounded-md border bg-card px-1.5 text-sm", !per && rows.length > 0 && "border-amber-500 bg-amber-50 text-amber-900 dark:bg-amber-500/10 dark:text-amber-100")}>
              {!per && <option value={0}>Chọn…</option>}
              {cabinUnitOptions(per).map((n) => <option key={n} value={n}>{cabinUnitLabel(n)}</option>)}
            </select>
          </label>
        )}
        <Button type="submit" size="sm" disabled={pending || !rows.length || (!!pers && !per)}><Plus /> {rows.length > 1 ? `Thêm ${rows.length} dòng` : `Thêm ${noun}`}</Button>
        {bad > 0 && <span className="text-xs text-amber-700 dark:text-amber-300">{bad} ô không đọc được hoặc dưới 1.000đ, sẽ bỏ qua</span>}
      </div>
    </form>
  );
}

const nextYear = (d: string) => (d.slice(5) === "02-29" ? `${Number(d.slice(0, 4)) + 1}-02-28` : `${Number(d.slice(0, 4)) + 1}${d.slice(4)}`);
const SLOT_TITLE = { add: "Thêm khung giá", move: "Đổi mùa, ngày của cột", copy: "Chép cột giá" };

function SlotDialog({ kind, from: base, year, allowUsd, pending, onClose, onSubmit }: { kind: "add" | "move" | "copy"; from?: Slot; year: number; allowUsd: boolean; pending: boolean; onClose: () => void; onSubmit: (s: PriceSlot, percent: number) => void }) {
  const next = kind === "copy" ? nextYear : (d: string) => d;
  const [season, setSeason] = useState<Season>(base?.season ?? "NORMAL");
  const [from, setFrom] = useState(base ? next(base.validFrom) : `${year}-01-01`);
  const [to, setTo] = useState(base ? next(base.validTo) : `${year}-12-31`);
  const [dayType, setDayType] = useState<DayType>(base?.dayType ?? "ALL");
  const [paxType, setPaxType] = useState<PaxType>(base?.paxType ?? "ALL");
  const [currency, setCurrency] = useState<"VND" | "USD">(base?.currency ?? "VND");
  const [percent, setPercent] = useState("0");
  const pct = Number(percent.trim().replace(",", ".")), pctOk = percent.trim() !== "" && pct >= -50 && pct <= 100;
  const ok = /^\d{4}-\d{2}-\d{2}$/.test(from) && /^\d{4}-\d{2}-\d{2}$/.test(to) && to >= from && (kind !== "copy" || pctOk);
  return (
    <Dialog open onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader><DialogTitle>{SLOT_TITLE[kind]}{base && `: ${SEASON_LABEL[base.season]} ${dm(base.validFrom)}–${dm(base.validTo)}`}</DialogTitle></DialogHeader>
        <form
          className="grid gap-3 sm:grid-cols-2"
          onSubmit={(e) => {
            e.preventDefault();
            if (!ok) return;
            onSubmit({ season, validFrom: from, validTo: to, dayType, paxType, currency, ...(base?.minPax !== undefined ? { minPax: base.minPax } : {}), ...(base?.maxPax !== undefined ? { maxPax: base.maxPax } : {}) }, pct);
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
          {kind === "add" && (
            <Field label="Loại khách" htmlFor="slot-pax">
              <NativeSelect id="slot-pax" value={paxType} onChange={(e) => setPaxType(e.target.value as PaxType)}>
                {paxTypeOptions(base?.paxType).map((x) => <option key={x} value={x}>{PAX_TYPE_LABEL[x]}</option>)}
              </NativeSelect>
            </Field>
          )}
          {kind === "add" && allowUsd && (
            <Field label="Tiền tệ" htmlFor="slot-cur">
              <NativeSelect id="slot-cur" value={currency} onChange={(e) => setCurrency(e.target.value as "VND" | "USD")}>
                <option value="VND">VND</option>
                <option value="USD">USD</option>
              </NativeSelect>
            </Field>
          )}
          {kind === "copy" && <Field label="Tăng giá (%)" htmlFor="slot-pct" error={pctOk ? undefined : "Từ −50 đến 100, 0 = giữ nguyên"}><Input id="slot-pct" inputMode="decimal" value={percent} onChange={(e) => setPercent(e.target.value)} /></Field>}
          <div className="flex justify-end sm:col-span-2"><Button type="submit" size="sm" disabled={!ok || pending}>{kind === "add" ? "Thêm cột" : kind === "move" ? "Lưu" : "Chép cột"}</Button></div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
