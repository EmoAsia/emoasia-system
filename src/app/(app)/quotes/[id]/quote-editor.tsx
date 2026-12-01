"use client";

import { useCallback, useEffect, useMemo, useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  AlertTriangle, Ban, CopyPlus, Lock, PackagePlus, Plus, RefreshCw, Save, Send, Trash2, X,
} from "lucide-react";
import { toast } from "sonner";
import { createQuote, declineQuote, deleteQuote, saveQuote, sendQuote } from "@/app/actions/quotes";
import { ToneBadge } from "@/components/status-badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from "@/components/ui/command";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Textarea } from "@/components/ui/textarea";
import {
  PRODUCT_CATEGORIES, PRODUCT_CATEGORY_LABEL, REGION_LABEL, SEASON_LABEL, UNIT_LABEL, priceFor, type Product, type ProductPrice, type Unit,
} from "@/lib/domain/catalog";
import { fmtDate } from "@/lib/domain/dates";
import { minMarginFor } from "@/lib/domain/finance";
import {
  PRICE_GROUP_LABEL, QUOTE_STATUS_LABEL, dayDate, defaultQuantity, insertDay, lineAmount, quoteTotals, removeDay,
  type PriceGroup, type Quote, type QuoteDay, type QuoteLine,
} from "@/lib/domain/quote";
import { money } from "@/lib/format";
import { cn } from "@/lib/utils";

type Line = QuoteLine & { key: string };
type Header = Pick<Quote, "title" | "startDate" | "adults" | "children" | "rooms" | "marginLand" | "marginFlight" | "marginOverseas" | "usdRate" | "singleSupplement" | "note">;

const weekday = new Intl.DateTimeFormat("vi-VN", { weekday: "short", timeZone: "UTC" });
const dayLabel = (iso?: string) => (iso ? `${weekday.format(new Date(`${iso}T00:00:00Z`))}, ${fmtDate(iso)}` : "Chưa có ngày");
const fold = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/đ/g, "d").replace(/Đ/g, "D").toLowerCase();
let seq = 0;
const newKey = () => `n${++seq}`;

export function QuoteEditor({
  quote, initialDays, initialLines, products, prices, editable, canRevise, margins, tripHref,
}: {
  quote: Quote;
  initialDays: QuoteDay[];
  initialLines: QuoteLine[];
  products: Product[];
  prices: ProductPrice[];
  editable: boolean;
  canRevise: boolean;
  margins: { minMarginB2C: number; minMarginGroup10: number; minMarginGroup20: number };
  tripHref: string;
}) {
  const router = useRouter();
  const [h, setH] = useState<Header>({
    title: quote.title, startDate: quote.startDate, adults: quote.adults, children: quote.children, rooms: quote.rooms,
    marginLand: quote.marginLand, marginFlight: quote.marginFlight, marginOverseas: quote.marginOverseas, usdRate: quote.usdRate,
    singleSupplement: quote.singleSupplement, note: quote.note,
  });
  const [days, setDays] = useState<QuoteDay[]>(initialDays.length ? initialDays : [{ dayNo: 1 }]);
  const [lines, setLines] = useState<Line[]>(initialLines.map((l) => ({ ...l, key: l.id ?? newKey() })));
  const [dirty, setDirty] = useState(false);
  const [updatedAt, setUpdatedAt] = useState(quote.updatedAt);
  const [pending, start] = useTransition();

  const pricesBy = useMemo(() => {
    const m = new Map<string, ProductPrice[]>();
    for (const p of prices) m.set(p.productId, [...(m.get(p.productId) ?? []), p]);
    return m;
  }, [prices]);
  const pax = Math.max(1, h.adults + h.children);
  const minMargin = minMarginFor(pax, margins);
  const totals = useMemo(() => quoteTotals(h, lines, minMargin), [h, lines, minMargin]);

  const edit = <T,>(fn: (x: T) => T, set: React.Dispatch<React.SetStateAction<T>>) => {
    set(fn);
    setDirty(true);
  };
  const setHeader = (patch: Partial<Header>) => edit<Header>((x) => ({ ...x, ...patch }), setH);
  const setLine = (key: string, patch: Partial<QuoteLine>) => edit<Line[]>((ls) => ls.map((l) => (l.key === key ? { ...l, ...patch } : l)), setLines);
  const setDay = (dayNo: number, patch: Partial<QuoteDay>) => edit<QuoteDay[]>((ds) => ds.map((d) => (d.dayNo === dayNo ? { ...d, ...patch } : d)), setDays);

  const addProduct = (p: Product, dayNo: number | null) => {
    const date = dayNo ? dayDate(h.startDate, dayNo) : h.startDate;
    const pr = date ? priceFor(pricesBy.get(p.id) ?? [], p.unit, date, pax) : undefined;
    edit<Line[]>(
      (ls) => [
        ...ls,
        {
          key: newKey(), dayNo, sort: ls.length, productId: p.id, category: p.category, name: p.vehicle ? `${p.name} · ${p.vehicle}` : p.name, unit: p.unit,
          unitCost: pr?.cost ?? 0, quantity: defaultQuantity(p.unit, h), times: 1,
        },
      ],
      setLines,
    );
    if (!pr) toast.warning(`“${p.name}” chưa có giá cho ${date ? fmtDate(date) : "ngày này"} — nhập giá vốn tay`);
  };
  const addManual = (dayNo: number | null) =>
    edit<Line[]>((ls) => [...ls, { key: newKey(), dayNo, sort: ls.length, category: "SURCHARGE", name: "", unit: "ITEM", unitCost: 0, quantity: 1, times: 1 }], setLines);

  /** Lấy lại giá vốn từ danh mục theo ngày + số khách hiện tại */
  const refreshPrices = () => {
    let changed = 0;
    let missing = 0;
    const next = lines.map((l) => {
      if (!l.productId) return l;
      const p = products.find((x) => x.id === l.productId);
      const date = l.dayNo ? dayDate(h.startDate, l.dayNo) : h.startDate;
      const pr = p && date ? priceFor(pricesBy.get(p.id) ?? [], p.unit, date, pax) : undefined;
      if (!pr) {
        missing++;
        return l;
      }
      if (pr.cost !== l.unitCost) changed++;
      return { ...l, unitCost: pr.cost };
    });
    setLines(next);
    if (changed) setDirty(true);
    toast.success(`Đã cập nhật ${changed} dòng theo giá danh mục${missing ? ` · ${missing} dòng không có giá cho ngày đó` : ""}`);
  };

  const payload = useCallback(
    () => ({
      updatedAt,
      ...h,
      title: h.title ?? "",
      startDate: h.startDate ?? "",
      singleSupplement: h.singleSupplement ?? null,
      note: h.note ?? "",
      days: days.map((d) => ({ dayNo: d.dayNo, title: d.title ?? "", meals: d.meals ?? "", overnight: d.overnight ?? "", descriptionEn: d.descriptionEn ?? "" })),
      lines: lines.map(({ key: _k, id: _i, quoteId: _q, ...l }, i) => ({ ...l, sort: i, dayNo: l.dayNo ?? null, productId: l.productId ?? null, note: l.note ?? "" })),
    }),
    [updatedAt, h, days, lines],
  );

  const save = useCallback(
    async (silent = false) => {
      const r = await saveQuote(quote.id, payload());
      if (r.error) {
        toast.error(r.error);
        return false;
      }
      if (r.updatedAt) setUpdatedAt(r.updatedAt);
      setDirty(false);
      if (!silent) toast.success("Đã lưu báo giá");
      return true;
    },
    [quote.id, payload],
  );

  // Ctrl+S để lưu; cảnh báo khi rời trang chưa lưu
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s" && editable) {
        e.preventDefault();
        start(async () => {
          await save();
        });
      }
    };
    const onLeave = (e: BeforeUnloadEvent) => {
      if (dirty) e.preventDefault();
    };
    window.addEventListener("keydown", onKey);
    window.addEventListener("beforeunload", onLeave);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("beforeunload", onLeave);
    };
  }, [dirty, editable, save]);

  const run = (fn: () => Promise<unknown>) => start(async () => void (await fn()));
  const lockedNote = quote.status === "SENT" ? "Đã gửi khách — bản này được khoá để giữ đúng giá đã báo." : quote.status === "DECLINED" ? "Bản này đã đánh dấu không dùng." : quote.status === "ACCEPTED" ? "Khách đã chốt bản này." : "";
  const dayLines = (dayNo: number | null) => lines.filter((l) => (l.dayNo ?? null) === dayNo);

  return (
    <div className="space-y-4">
      {/* Thanh công cụ */}
      <div className="sticky top-14 z-10 -mx-4 flex flex-wrap items-center gap-2 border-b bg-background/95 px-4 py-2 backdrop-blur md:-mx-6 md:px-6">
        <span className="rounded-md bg-primary px-2 py-0.5 font-mono text-sm font-semibold text-primary-foreground">RV{quote.revision}</span>
        <ToneBadge t={quote.status === "DRAFT" ? "amber" : quote.status === "SENT" ? "blue" : quote.status === "ACCEPTED" ? "green" : "gray"}>{QUOTE_STATUS_LABEL[quote.status]}</ToneBadge>
        {!editable && <span className="inline-flex items-center gap-1 text-xs text-muted-foreground"><Lock className="size-3" /> {lockedNote || "Chỉ xem"}</span>}
        {editable && <span className={cn("text-xs", dirty ? "text-amber-700 dark:text-amber-300" : "text-muted-foreground")}>{dirty ? "● Chưa lưu (Ctrl+S)" : "Đã lưu"}</span>}
        <div className="ml-auto flex flex-wrap gap-2">
          {editable && (
            <>
              <Button variant="outline" size="sm" onClick={refreshPrices} disabled={pending} title="Lấy lại giá vốn theo ngày và số khách hiện tại">
                <RefreshCw /> Cập nhật giá danh mục
              </Button>
              <Button size="sm" variant={dirty ? "default" : "outline"} disabled={pending || !dirty} onClick={() => run(() => save())}>
                <Save /> Lưu
              </Button>
              <Button
                size="sm"
                disabled={pending}
                onClick={() =>
                  run(async () => {
                    if (!confirm(`Gửi RV${quote.revision} cho khách? Bản này sẽ được khoá; muốn sửa phải tạo RV mới.`)) return;
                    if (dirty && !(await save(true))) return;
                    const r = await sendQuote(quote.id);
                    if (r.error) toast.error(r.error);
                    else {
                      toast.success(`Đã đánh dấu gửi RV${quote.revision}`);
                      router.refresh();
                    }
                  })
                }
              >
                <Send /> Gửi khách
              </Button>
            </>
          )}
          {canRevise && (
            <Button size="sm" variant="outline" disabled={pending} onClick={() => run(async () => { const r = await createQuote(quote.requestId, quote.id); if (r?.error) toast.error(r.error); })}>
              <CopyPlus /> Tạo RV mới từ bản này
            </Button>
          )}
          {canRevise && quote.status === "SENT" && (
            <Button size="sm" variant="ghost" disabled={pending} onClick={() => run(async () => { const r = await declineQuote(quote.id); if (r.error) toast.error(r.error); else router.refresh(); })}>
              <Ban /> Không dùng
            </Button>
          )}
          {editable && (
            <Button size="sm" variant="ghost" disabled={pending} aria-label="Xoá bản nháp" onClick={() => run(async () => { if (!confirm(`Xoá bản nháp RV${quote.revision}?`)) return; const r = await deleteQuote(quote.id); if (r?.error) toast.error(r.error); })}>
              <Trash2 />
            </Button>
          )}
        </div>
      </div>

      <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_20rem]">
        <div className="min-w-0 space-y-4">
          {/* Thông tin chung */}
          <Card className="gap-4">
            <CardHeader>
              <CardTitle>Thông tin báo giá</CardTitle>
              <CardDescription>Đổi ngày đến thì ngày của từng ngày trong lịch trình tự cập nhật. % lợi nhuận tính trên giá bán (giống cách tính margin của booking).</CardDescription>
            </CardHeader>
            <CardContent className="grid gap-3 sm:grid-cols-4">
              <Fld label="Tên tour" className="sm:col-span-4">
                <Input value={h.title ?? ""} disabled={!editable} onChange={(e) => setHeader({ title: e.target.value })} placeholder="7D Northern Vietnam Highlights" />
              </Fld>
              <Fld label="Ngày đến"><Input type="date" value={h.startDate ?? ""} disabled={!editable} onChange={(e) => setHeader({ startDate: e.target.value || undefined })} /></Fld>
              <Fld label="Người lớn"><NumInput value={h.adults} min={1} disabled={!editable} onChange={(v) => setHeader({ adults: Math.max(1, v) })} /></Fld>
              <Fld label="Trẻ em"><NumInput value={h.children} disabled={!editable} onChange={(v) => setHeader({ children: v })} /></Fld>
              <Fld label="Số phòng"><NumInput value={h.rooms} disabled={!editable} onChange={(v) => setHeader({ rooms: v })} /></Fld>
              <Fld label="% LN land" hint={`Tối thiểu ${minMargin}% cho ${pax} khách`}>
                <NumInput value={h.marginLand} step={0.5} disabled={!editable} onChange={(v) => setHeader({ marginLand: Math.min(90, v) })} className={cn(h.marginLand < minMargin && "border-amber-500")} />
              </Fld>
              <Fld label="% LN vé MB"><NumInput value={h.marginFlight} step={0.5} disabled={!editable} onChange={(v) => setHeader({ marginFlight: Math.min(90, v) })} /></Fld>
              <Fld label="% LN tour nước ngoài"><NumInput value={h.marginOverseas} step={0.5} disabled={!editable} onChange={(v) => setHeader({ marginOverseas: Math.min(90, v) })} /></Fld>
              <Fld label="Tỉ giá USD"><MoneyInput value={h.usdRate} disabled={!editable} onChange={(v) => setHeader({ usdRate: Math.max(1, v) })} /></Fld>
              <Fld label="Phụ thu phòng đơn / khách (VND)" className="sm:col-span-2"><MoneyInput value={h.singleSupplement ?? 0} disabled={!editable} onChange={(v) => setHeader({ singleSupplement: v || undefined })} /></Fld>
              <Fld label="Ghi chú nội bộ" className="sm:col-span-2"><Input value={h.note ?? ""} disabled={!editable} onChange={(e) => setHeader({ note: e.target.value })} /></Fld>
            </CardContent>
          </Card>

          {/* Lịch trình từng ngày */}
          {days.map((d) => {
            const date = dayDate(h.startDate, d.dayNo);
            const ls = dayLines(d.dayNo);
            return (
              <Card key={d.dayNo} className="gap-3" data-day={d.dayNo}>
                <CardHeader className="gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="rounded bg-muted px-2 py-0.5 text-sm font-semibold">Ngày {d.dayNo}</span>
                    <span className="text-sm text-muted-foreground">{dayLabel(date)}</span>
                    <span className="ml-auto text-sm tabular-nums text-muted-foreground">Vốn {money(totals.byDay.get(d.dayNo) ?? 0)}</span>
                    {editable && (
                      <>
                        <Button variant="ghost" size="sm" onClick={() => { const r = insertDay(days, lines, d.dayNo); setDays(r.days); setLines(r.lines as Line[]); setDirty(true); }} title="Chèn 1 ngày sau ngày này">
                          <Plus /> Ngày
                        </Button>
                        <Button variant="ghost" size="icon" className="size-8" aria-label={`Xoá ngày ${d.dayNo}`} disabled={days.length <= 1} onClick={() => { if (ls.length && !confirm(`Xoá ngày ${d.dayNo} và ${ls.length} dịch vụ của ngày đó?`)) return; const r = removeDay(days, lines, d.dayNo); setDays(r.days); setLines(r.lines as Line[]); setDirty(true); }}>
                          <X />
                        </Button>
                      </>
                    )}
                  </div>
                  <div className="grid gap-2 sm:grid-cols-[1fr_auto_14rem]">
                    <Input aria-label={`Tiêu đề ngày ${d.dayNo}`} value={d.title ?? ""} disabled={!editable} onChange={(e) => setDay(d.dayNo, { title: e.target.value })} placeholder="Tiêu đề ngày (tiếng Anh), vd: Hanoi Arrival" />
                    <Meals value={d.meals} disabled={!editable} onChange={(m) => setDay(d.dayNo, { meals: m })} />
                    <Input aria-label={`Nơi nghỉ ngày ${d.dayNo}`} value={d.overnight ?? ""} disabled={!editable} onChange={(e) => setDay(d.dayNo, { overnight: e.target.value })} placeholder="Nghỉ đêm tại…" />
                  </div>
                </CardHeader>
                <CardContent className="px-0">
                  <LinesTable lines={ls} editable={editable} onChange={setLine} onRemove={(k) => edit<Line[]>((x) => x.filter((l) => l.key !== k), setLines)} />
                  {editable && (
                    <div className="flex flex-wrap gap-2 px-6 pt-2">
                      <ProductPicker products={products} pricesBy={pricesBy} date={date} pax={pax} onPick={(p) => addProduct(p, d.dayNo)} />
                      <Button variant="ghost" size="sm" onClick={() => addManual(d.dayNo)}><Plus /> Dòng tự nhập</Button>
                    </div>
                  )}
                </CardContent>
              </Card>
            );
          })}

          <Card className="gap-3">
            <CardHeader>
              <CardTitle>Dịch vụ chung cả tour</CardTitle>
              <CardDescription>Không gắn với ngày cụ thể: vé máy bay, bảo hiểm, eVisa, nước uống, tips…</CardDescription>
            </CardHeader>
            <CardContent className="px-0">
              <LinesTable lines={dayLines(null)} editable={editable} onChange={setLine} onRemove={(k) => edit<Line[]>((x) => x.filter((l) => l.key !== k), setLines)} />
              {editable && (
                <div className="flex flex-wrap gap-2 px-6 pt-2">
                  <ProductPicker products={products} pricesBy={pricesBy} date={h.startDate} pax={pax} onPick={(p) => addProduct(p, null)} />
                  <Button variant="ghost" size="sm" onClick={() => addManual(null)}><Plus /> Dòng tự nhập</Button>
                </div>
              )}
            </CardContent>
          </Card>
          {editable && (
            <Button variant="outline" onClick={() => { const r = insertDay(days, lines, days.length); setDays(r.days); setLines(r.lines as Line[]); setDirty(true); }}>
              <Plus /> Thêm ngày cuối
            </Button>
          )}
        </div>

        {/* Tổng kết */}
        <aside className="space-y-4 xl:sticky xl:top-30 xl:self-start">
          <Card className="gap-3">
            <CardHeader>
              <CardTitle>Giá báo khách</CardTitle>
              <CardDescription>{pax} khách · {days.length} ngày</CardDescription>
            </CardHeader>
            <CardContent className="space-y-3 text-sm">
              <div className="rounded-lg bg-primary/5 p-3">
                <div className="text-xs text-muted-foreground">Giá / khách</div>
                <div className="text-2xl font-semibold tabular-nums">{money(totals.pricePerPax)}đ</div>
                <div className="text-lg font-medium tabular-nums text-primary">USD {totals.pricePerPaxUsd.toLocaleString("en-US")}</div>
                {h.singleSupplement ? <div className="mt-1 text-xs text-muted-foreground">Phụ thu phòng đơn: {money(h.singleSupplement)}đ · USD {Math.ceil(h.singleSupplement / h.usdRate)}</div> : null}
              </div>
              <table className="w-full">
                <thead className="text-xs text-muted-foreground"><tr><th className="text-left font-normal" /><th className="text-right font-normal">Vốn</th><th className="text-right font-normal">Bán</th></tr></thead>
                <tbody className="tabular-nums">
                  {(["LAND", "FLIGHT", "OVERSEAS"] as PriceGroup[]).filter((g) => g === "LAND" || totals.cost[g] > 0).map((g) => (
                    <tr key={g}>
                      <td className="py-0.5">{PRICE_GROUP_LABEL[g]}</td>
                      <td className="text-right">{money(totals.cost[g])}</td>
                      <td className="text-right">{money(totals.price[g])}</td>
                    </tr>
                  ))}
                  <tr className="border-t font-medium">
                    <td className="pt-1">Tổng</td>
                    <td className="pt-1 text-right">{money(totals.totalCost)}</td>
                    <td className="pt-1 text-right">{money(totals.totalPrice)}</td>
                  </tr>
                </tbody>
              </table>
              <div className="flex justify-between border-t pt-2">
                <span>Lợi nhuận</span>
                <span className={cn("font-medium tabular-nums", (totals.marginPct ?? 0) < minMargin && "text-amber-700 dark:text-amber-300")}>
                  {money(totals.profit)} · {totals.marginPct === null ? "–" : `${totals.marginPct.toFixed(1)}%`}
                </span>
              </div>
              <p className="text-xs text-muted-foreground">Giá/khách làm tròn lên 10.000đ; USD làm tròn lên 1 USD.</p>
              {totals.warnings.map((w) => (
                <p key={w} className="flex gap-1.5 rounded-md bg-amber-50 p-2 text-xs text-amber-900 dark:bg-amber-500/10 dark:text-amber-100"><AlertTriangle className="size-3.5 shrink-0" />{w}</p>
              ))}
            </CardContent>
          </Card>
          <Link href={tripHref} className="block text-sm text-muted-foreground hover:underline">← Về chuyến đi</Link>
        </aside>
      </div>
    </div>
  );
}

// ---------------- Thành phần nhỏ ----------------

function Fld({ label, hint, className, children }: { label: string; hint?: string; className?: string; children: React.ReactNode }) {
  return (
    <div className={cn("grid gap-1", className)}>
      <Label className="text-xs text-muted-foreground">{label}</Label>
      {children}
      {hint && <span className="text-[11px] text-muted-foreground">{hint}</span>}
    </div>
  );
}

function NumInput({ value, onChange, step = 1, min = 0, className, disabled }: { value: number; onChange: (v: number) => void; step?: number; min?: number; className?: string; disabled?: boolean }) {
  return (
    <Input
      type="number"
      inputMode="decimal"
      step={step}
      min={min}
      value={Number.isFinite(value) ? value : 0}
      disabled={disabled}
      onChange={(e) => onChange(Math.max(min, Number(e.target.value) || 0))}
      className={cn("tabular-nums", className)}
    />
  );
}

/** Ô tiền: hiện có dấu chấm nghìn, nhận số gõ có/không dấu */
function MoneyInput({ value, onChange, disabled, className, ariaLabel }: { value: number; onChange: (v: number) => void; disabled?: boolean; className?: string; ariaLabel?: string }) {
  const [text, setText] = useState<string | null>(null);
  return (
    <Input
      inputMode="numeric"
      aria-label={ariaLabel}
      disabled={disabled}
      value={text ?? (value ? value.toLocaleString("vi-VN") : "")}
      onFocus={() => setText(value ? String(value) : "")}
      onChange={(e) => {
        setText(e.target.value);
        onChange(Number(e.target.value.replace(/[^\d]/g, "")) || 0);
      }}
      onBlur={() => setText(null)}
      className={cn("text-right tabular-nums", className)}
    />
  );
}

const MEALS = [["B", "Sáng"], ["L", "Trưa"], ["D", "Tối"]] as const;
function Meals({ value, onChange, disabled }: { value?: string; onChange: (v: string) => void; disabled?: boolean }) {
  const set = new Set((value ?? "").split("/").filter(Boolean));
  return (
    <div className="flex items-center gap-1" role="group" aria-label="Bữa ăn">
      {MEALS.map(([k, l]) => (
        <button
          key={k}
          type="button"
          disabled={disabled}
          title={l}
          aria-pressed={set.has(k)}
          onClick={() => {
            const n = new Set(set);
            if (n.has(k)) n.delete(k);
            else n.add(k);
            onChange(MEALS.map(([x]) => x).filter((x) => n.has(x)).join("/"));
          }}
          className={cn("size-9 rounded-md border text-sm font-medium transition-colors disabled:opacity-60", set.has(k) ? "border-primary bg-primary text-primary-foreground" : "text-muted-foreground hover:bg-muted")}
        >
          {k}
        </button>
      ))}
    </div>
  );
}

function LinesTable({ lines, editable, onChange, onRemove }: { lines: Line[]; editable: boolean; onChange: (key: string, p: Partial<QuoteLine>) => void; onRemove: (key: string) => void }) {
  if (lines.length === 0) return <p className="px-6 text-sm text-muted-foreground">Chưa có dịch vụ.</p>;
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[40rem] text-sm">
        <thead className="text-xs text-muted-foreground">
          <tr className="border-b">
            <th className="py-1.5 pl-6 text-left font-normal">Dịch vụ</th>
            <th className="w-36 text-right font-normal">Giá vốn</th>
            <th className="w-20 text-right font-normal">SL</th>
            <th className="w-20 text-right font-normal" title="Số lần / số đêm / số ngày">× lần</th>
            <th className="w-32 pr-2 text-right font-normal">Thành tiền</th>
            {editable && <th className="w-10 pr-4" />}
          </tr>
        </thead>
        <tbody>
          {lines.map((l) => (
            <tr key={l.key} className="border-b last:border-0">
              <td className="py-1.5 pl-6">
                {editable && !l.productId ? (
                  <div className="flex gap-1.5">
                    <select aria-label="Nhóm" value={l.category} onChange={(e) => onChange(l.key, { category: e.target.value as QuoteLine["category"] })} className="h-8 w-28 rounded-md border bg-transparent px-1 text-xs">
                      {PRODUCT_CATEGORIES.map((c) => <option key={c} value={c}>{PRODUCT_CATEGORY_LABEL[c]}</option>)}
                    </select>
                    <Input aria-label="Tên dịch vụ" value={l.name} onChange={(e) => onChange(l.key, { name: e.target.value })} placeholder="Tên dịch vụ" className="h-8" />
                  </div>
                ) : (
                  <div>
                    <span className="font-medium">{l.name}</span>
                    <span className="ml-1 text-xs text-muted-foreground">· {PRODUCT_CATEGORY_LABEL[l.category]} · /{UNIT_LABEL[l.unit as Unit]}</span>
                  </div>
                )}
              </td>
              <td className="py-1.5 text-right">
                {editable ? <MoneyInput ariaLabel={`Giá vốn ${l.name}`} value={l.unitCost} onChange={(v) => onChange(l.key, { unitCost: v })} className={cn("h-8", !l.unitCost && "border-amber-500")} /> : <span className="tabular-nums">{money(l.unitCost)}</span>}
              </td>
              <td className="py-1.5 pl-2 text-right">{editable ? <NumInput value={l.quantity} step={1} onChange={(v) => onChange(l.key, { quantity: v })} className="h-8 text-right" /> : l.quantity}</td>
              <td className="py-1.5 pl-2 text-right">{editable ? <NumInput value={l.times} step={1} onChange={(v) => onChange(l.key, { times: v })} className="h-8 text-right" /> : l.times}</td>
              <td className="py-1.5 pr-2 text-right font-medium tabular-nums">{money(lineAmount(l))}</td>
              {editable && (
                <td className="pr-4 text-right">
                  <Button variant="ghost" size="icon" className="size-7" aria-label={`Xoá ${l.name || "dòng"}`} onClick={() => onRemove(l.key)}><X className="size-3.5" /></Button>
                </td>
              )}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function ProductPicker({ products, pricesBy, date, pax, onPick }: { products: Product[]; pricesBy: Map<string, ProductPrice[]>; date?: string; pax: number; onPick: (p: Product) => void }) {
  const [open, setOpen] = useState(false);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button variant="outline" size="sm"><PackagePlus /> Thêm từ danh mục</Button>
      </PopoverTrigger>
      <PopoverContent className="w-[26rem] p-0" align="start">
        {/* Lọc chính xác theo từng từ (bỏ dấu) thay cho tìm gần đúng mặc định */}
        <Command filter={(value, search, keywords) => {
          const hay = fold(`${value} ${(keywords ?? []).join(" ")}`);
          return fold(search).split(/\s+/).filter(Boolean).every((t) => hay.includes(t)) ? 1 : 0;
        }}>
          <CommandInput placeholder="Tìm xe, khách sạn, vé… (gõ không dấu được)" />
          <CommandList className="max-h-80">
            <CommandEmpty>Không tìm thấy. Thêm sản phẩm ở Danh mục & giá.</CommandEmpty>
            {PRODUCT_CATEGORIES.map((c) => {
              const ps = products.filter((p) => p.category === c && p.active);
              if (ps.length === 0) return null;
              return (
                <CommandGroup key={c} heading={PRODUCT_CATEGORY_LABEL[c]}>
                  {ps.map((p) => {
                    const pr = date ? priceFor(pricesBy.get(p.id) ?? [], p.unit, date, pax) : undefined;
                    return (
                      <CommandItem
                        key={p.id}
                        value={`${p.id} ${fold(`${p.name} ${p.vehicle ?? ""} ${p.region ? REGION_LABEL[p.region] : ""}`)}`}
                        keywords={[p.name, p.vehicle ?? ""]}
                        onSelect={() => {
                          onPick(p);
                          setOpen(false);
                        }}
                      >
                        <div className="min-w-0 flex-1">
                          <div className="truncate">{p.name}{p.vehicle && <span className="text-muted-foreground"> · {p.vehicle}</span>}</div>
                          <div className="text-xs text-muted-foreground">{p.region ? REGION_LABEL[p.region] : ""} · /{UNIT_LABEL[p.unit]}</div>
                        </div>
                        <span className="shrink-0 text-xs tabular-nums">{pr ? <>{money(pr.cost)}{pr.season !== "NORMAL" && <span className="ml-1 text-amber-700 dark:text-amber-300">{SEASON_LABEL[pr.season]}</span>}</> : <span className="text-muted-foreground">chưa có giá</span>}</span>
                      </CommandItem>
                    );
                  })}
                </CommandGroup>
              );
            })}
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}
