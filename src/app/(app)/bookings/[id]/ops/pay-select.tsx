"use client";

import { createContext, useContext, useMemo, useState } from "react";
import { toast } from "sonner";
import { ChevronDown, Plus, Wallet } from "lucide-react";
import { patchServices } from "@/app/actions/bookings";
import { createPaymentRequests } from "@/app/actions/payment-requests";
import { MoneyInput } from "@/components/money-input";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { fmtDate } from "@/lib/domain/dates";
import { SERVICE_CATEGORY_LABEL, SERVICE_STATUS_LABEL } from "@/lib/domain/labels";
import { DEFAULT_DEPOSIT_PCT, depositAsk } from "@/lib/domain/suppliers";
import { SERVICE_STATUSES, type ServiceCategory, type ServiceStatus } from "@/lib/domain/types";
import { money } from "@/lib/format";
import { ServiceDialog, type ServiceDialogProps } from "./service-form";
import { SelectionBar } from "@/components/lean";
import { useRun } from "@/components/use-run";

/** 1 dòng dịch vụ chọn được để đề nghị thanh toán */
export type PayPick = {
  serviceId: string;
  description: string;
  date?: string;
  /** Còn có thể đề nghị (= còn phải trả − đang đề nghị) */
  left: number;
  supplierKey: string;
  supplierName: string;
  bankUnverified?: boolean;
  dueDate?: string;
  /** Thành tiền; % cọc ở hồ sơ NCC → số điền sẵn khi chọn loại Cọc */
  amount: number;
  depositPct?: number;
};

/** Dòng chọn được: đề nghị thanh toán và / hoặc đổi tình trạng */
export type RowPick = { serviceId: string; label: string; amount: number; /** Dòng đã huỷ: "Chọn tất cả" bỏ qua, tick riêng vẫn được */ off?: boolean };

type Ctx = { items: Map<string, PayPick>; rows: Map<string, RowPick>; sel: string[]; toggle: (id: string) => void; setAll: (on: boolean) => void; clear: () => void };
const PayCtx = createContext<Ctx | null>(null);

/**
 * Phiếu điều tour: tick dịch vụ → thanh nổi: Đổi tình trạng (mọi dòng đang chọn) và Đề nghị thanh toán (gửi kế toán).
 * 1 đề nghị = 1 NCC: chọn lẫn NCC thì hộp thoại chia theo NCC, gửi một lần.
 */
export function PaySelectProvider({ items, rows, children }: { items: PayPick[]; rows: RowPick[]; children: React.ReactNode }) {
  const map = useMemo(() => new Map(items.map((i) => [i.serviceId, i])), [items]);
  const rowMap = useMemo(() => new Map(rows.map((r) => [r.serviceId, r])), [rows]);
  const [picked, setSel] = useState<string[]>([]);
  // Dòng vừa bị xoá / vừa đề nghị xong thì tự rời khỏi phần đang chọn
  const sel = picked.filter((id) => rowMap.has(id));
  const toggle = (id: string) => setSel(sel.includes(id) ? sel.filter((x) => x !== id) : [...sel, id]);
  const setAll = (on: boolean) => setSel(on ? rows.filter((r) => !r.off).map((r) => r.serviceId) : []);
  return <PayCtx.Provider value={{ items: map, rows: rowMap, sel, toggle, setAll, clear: () => setSel([]) }}>{children}</PayCtx.Provider>;
}

/** Ô tick đầu dòng dịch vụ (trống nếu dòng không đề nghị được) */
export function PaySelectBox({ id, label }: { id: string; label: string }) {
  const c = useContext(PayCtx);
  if (!c) return null;
  if (!c.rows.has(id)) return <input type="checkbox" disabled checked={false} readOnly aria-label={`${label} — không chọn được`} className="size-4 opacity-40" />;
  return <input type="checkbox" className="size-4 accent-primary" aria-label={`Chọn ${label}`} checked={c.sel.includes(id)} onChange={() => c.toggle(id)} />;
}

/** Ô tick tiêu đề: chọn / bỏ chọn mọi dòng */
export function PaySelectAll() {
  const c = useContext(PayCtx);
  if (!c || c.rows.size === 0) return null;
  const n = [...c.rows.values()].filter((r) => !r.off).length;
  return <input type="checkbox" className="size-4 accent-primary" aria-label="Chọn tất cả dịch vụ" checked={n > 0 && c.sel.length >= n} ref={(el) => { if (el) el.indeterminate = c.sel.length > 0 && c.sel.length < n; }} onChange={(e) => c.setAll(e.target.checked)} />;
}

/** Thanh nổi đáy khi đang chọn: Đã chọn N · tổng — Bỏ chọn / Đổi tình trạng / Đề nghị thanh toán */
export function PaySelectBar({ bookingId, bookingNo, today, canStatus, canRequest, hasPartner }: { /** Booking của đại lý: đánh dấu được dòng đại lý trả thẳng NCC */ hasPartner?: boolean; bookingId: string; bookingNo: string; today: string; canStatus: boolean; canRequest: boolean }) {
  const c = useContext(PayCtx);
  const [open, setOpen] = useState(false);
  const [pending, start] = useRun();
  if (!c || c.sel.length === 0) return null;
  const picked = c.sel.map((id) => c.items.get(id)!).filter(Boolean);
  const oneSupplier = picked.length === c.sel.length && new Set(picked.map((x) => x.supplierKey)).size === 1;
  const total = oneSupplier ? picked.reduce((t, x) => t + x.left, 0) : c.sel.reduce((t, id) => t + (c.rows.get(id)?.amount ?? 0), 0);
  const request = () => {
    const no = c.sel.filter((id) => !c.items.has(id));
    // Chọn cả bảng: bỏ qua dòng không đề nghị được, nói rõ dòng nào
    const names = no.map((id) => c.rows.get(id)?.label).join(", ");
    if (!picked.length) return toast.error(`Chưa đề nghị được: ${names} — chưa gắn NCC, chưa có giá hoặc đã trả / đề nghị đủ`);
    if (no.length) toast.warning(`Không gồm ${no.length} dòng (chưa gắn NCC, chưa có giá hoặc đã trả / đề nghị đủ): ${names}`, { duration: 8000 });
    setOpen(true);
  };
  const apply = (patch: { status: ServiceStatus } | { reconfirmed: true } | { partnerPaid: boolean }) =>
    start(async () => {
      const r = await patchServices(bookingId, c.sel, patch);
      if (r.error) return void toast.error(r.error);
      if (r.count) toast.success("status" in patch ? `Đã chuyển ${r.count} dịch vụ sang “${SERVICE_STATUS_LABEL[patch.status]}”` : "partnerPaid" in patch ? `${patch.partnerPaid ? "Đại lý trả" : "Công ty trả"} ${r.count} dịch vụ` : `Đã chốt lại ${r.count} dịch vụ`);
      if (r.skipped?.length) toast.warning(`${r.skipped.length} dòng không đổi: ${r.skipped.join(", ")}`, { duration: 8000 });
      c.clear();
    });
  return (
    <>
      <SelectionBar count={c.sel.length} summary={<>{oneSupplier && <>{picked[0].supplierName} · </>}<span className="tabular-nums">{money(total)}</span></>} onClear={c.clear} className="print:hidden">
        {canStatus && (
          <DropdownMenu>
            <DropdownMenuTrigger asChild><Button size="sm" variant="secondary" disabled={pending}>Đổi tình trạng <ChevronDown /></Button></DropdownMenuTrigger>
            <DropdownMenuContent align="end" side="top">
              {SERVICE_STATUSES.map((x) => <DropdownMenuItem key={x} onSelect={() => apply({ status: x })}>{SERVICE_STATUS_LABEL[x]}</DropdownMenuItem>)}
              <DropdownMenuSeparator />
              <DropdownMenuItem onSelect={() => apply({ reconfirmed: true })}>Đã chốt lại với NCC</DropdownMenuItem>
              {hasPartner && <><DropdownMenuSeparator /><DropdownMenuItem onSelect={() => apply({ partnerPaid: true })}>Đại lý trả NCC</DropdownMenuItem><DropdownMenuItem onSelect={() => apply({ partnerPaid: false })}>Công ty trả NCC</DropdownMenuItem></>}
            </DropdownMenuContent>
          </DropdownMenu>
        )}
        {canRequest && <Button size="sm" className="bg-gold text-primary hover:bg-gold/90" onClick={request}><Wallet /> Đề nghị thanh toán</Button>}
      </SelectionBar>
      {open && <PayRequestDialog picked={picked} bookingNo={bookingNo} today={today} onClose={(done) => { setOpen(false); if (done) c.clear(); }} />}
    </>
  );
}

/** Đề nghị thanh toán 1 dòng (mở từ menu ⋯ của dòng); null nếu dòng không đề nghị được */
export function usePayPick(id: string): PayPick | undefined {
  return useContext(PayCtx)?.items.get(id);
}
export function PayRequestOne({ id, bookingNo, today, onClose }: { id: string; bookingNo: string; today: string; onClose: () => void }) {
  const it = usePayPick(id);
  if (!it) return null;
  return <PayRequestDialog picked={[it]} bookingNo={bookingNo} today={today} onClose={onClose} />;
}

type ReqKind = "DEPOSIT" | "FULL";
const depositOf = (p: PayPick) => depositAsk(p.amount, p.left, p.depositPct || DEFAULT_DEPOSIT_PCT);

/** Đề nghị thanh toán cho các dòng đang chọn: mỗi NCC một đề nghị (loại, hạn riêng), gửi kế toán một lần */
function PayRequestDialog({ picked, bookingNo, today, onClose }: { picked: PayPick[]; bookingNo: string; today: string; onClose: (done: boolean) => void }) {
  const groups = useMemo(() => [...new Set(picked.map((p) => p.supplierKey))].map((key) => ({ key, items: picked.filter((p) => p.supplierKey === key) })), [picked]);
  const [amt, setAmt] = useState<Record<string, number>>(() => Object.fromEntries(picked.map((p) => [p.serviceId, p.left])));
  const [kind, setKind] = useState<Record<string, ReqKind>>({});
  const [due, setDue] = useState<Record<string, string>>(() => Object.fromEntries(groups.map((g) => [g.key, g.items.map((p) => p.dueDate).filter(Boolean).sort()[0] ?? today])));
  const [attachment, setAttachment] = useState("");
  const [note, setNote] = useState("");
  const [pending, start] = useRun();
  const total = Object.values(amt).reduce((t, x) => t + (x || 0), 0);
  const pickKind = (g: (typeof groups)[number], k: ReqKind) => {
    setKind((x) => ({ ...x, [g.key]: k }));
    setAmt((x) => ({ ...x, ...Object.fromEntries(g.items.map((p) => [p.serviceId, k === "DEPOSIT" ? depositOf(p) : p.left])) }));
  };
  const send = () => start(async () => {
    const r = await createPaymentRequests(groups.map((g) => ({
      items: g.items.filter((p) => (amt[p.serviceId] ?? 0) > 0).map((p) => ({ serviceId: p.serviceId, amount: amt[p.serviceId] })), kind: kind[g.key] ?? "FULL", dueDate: due[g.key], note, attachment,
    })).filter((x) => x.items.length));
    if (r.error) return void toast.error(r.error);
    toast.success(`Đã gửi kế toán${r.ids && r.ids.length > 1 ? ` ${r.ids.length} đề nghị` : ""} · ${money(total)}đ`);
    onClose(true);
  });
  return (
    <Dialog open onOpenChange={(o) => !o && onClose(false)}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader><DialogTitle>Đề nghị thanh toán · {groups.length > 1 ? `${groups.length} nhà cung cấp` : picked[0].supplierName}</DialogTitle></DialogHeader>
        {groups.map((g) => (
          <section key={g.key} aria-label={g.items[0].supplierName} className={groups.length > 1 ? "space-y-2 rounded-lg border p-3" : "space-y-2"}>
            {groups.length > 1 && <h3 className="text-sm font-semibold">{g.items[0].supplierName}</h3>}
            {g.items[0].bankUnverified && <p className="text-sm text-amber-700">TK ngân hàng của NCC chưa xác minh, kế toán sẽ kiểm tra trước khi chi</p>}
            <ul className="divide-y text-sm">
              {g.items.map((p) => (
                <li key={p.serviceId} className="flex items-center justify-between gap-3 py-1.5">
                  <span className="min-w-0"><span className="font-mono text-xs text-muted-foreground">{bookingNo}</span> {p.description}{p.date && <span className="text-xs text-muted-foreground"> · {fmtDate(p.date)}</span>}</span>
                  <MoneyInput
                    aria-label={`Số tiền ${p.description}`}
                    className="h-8 w-32 shrink-0 text-right"
                    value={String(amt[p.serviceId] ?? 0)}
                    onChange={(v) => setAmt((s) => ({ ...s, [p.serviceId]: Math.min(p.left, Number(v) || 0) }))}
                  />
                </li>
              ))}
            </ul>
            <div className="grid grid-cols-2 gap-3">
              <div className="grid gap-1">
                <Label htmlFor={`pr-kind-${g.key}`}>Loại</Label>
                <select id={`pr-kind-${g.key}`} value={kind[g.key] ?? "FULL"} onChange={(e) => pickKind(g, e.target.value as ReqKind)} className="h-9 rounded-md border bg-card px-2 text-sm">
                  <option value="FULL">Trả đủ</option>
                  <option value="DEPOSIT">Cọc {g.items[0].depositPct || DEFAULT_DEPOSIT_PCT}%</option>
                </select>
              </div>
              <div className="grid gap-1"><Label htmlFor={`pr-due-${g.key}`}>Hạn trả</Label><Input id={`pr-due-${g.key}`} type="date" value={due[g.key]} onChange={(e) => setDue((x) => ({ ...x, [g.key]: e.target.value }))} /></div>
            </div>
            {kind[g.key] === "DEPOSIT" && g.items.every((p) => (amt[p.serviceId] ?? 0) >= p.left - 0.5) && <p className="text-xs text-amber-700">Loại Cọc mà số tiền đang bằng 100%</p>}
          </section>
        ))}
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="grid gap-1"><Label htmlFor="pr-att">Link chứng từ</Label><Input id="pr-att" value={attachment} onChange={(e) => setAttachment(e.target.value)} placeholder="https://…" /></div>
          <div className="grid gap-1"><Label htmlFor="pr-note">Ghi chú cho kế toán</Label><Input id="pr-note" value={note} onChange={(e) => setNote(e.target.value)} placeholder="Không bắt buộc" /></div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onClose(false)}>Huỷ</Button>
          <Button disabled={pending || total <= 0} onClick={send}>Gửi kế toán {money(total)}đ</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** Nút "Thêm dịch vụ" của bảng dịch vụ gộp: chọn nhóm rồi mở form của nhóm đó */
export function AddServiceMenu({ categories, ...props }: { categories: ServiceCategory[] } & Omit<ServiceDialogProps, "category" | "open" | "onOpenChange" | "s">) {
  const [cat, setCat] = useState<ServiceCategory | null>(null);
  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button size="sm" variant="outline"><Plus /> Thêm dịch vụ <ChevronDown /></Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          {categories.map((c) => <DropdownMenuItem key={c} onSelect={() => setCat(c)}>{SERVICE_CATEGORY_LABEL[c]}</DropdownMenuItem>)}
        </DropdownMenuContent>
      </DropdownMenu>
      {cat && <ServiceDialog key={cat} {...props} category={cat} open onOpenChange={(o) => !o && setCat(null)} />}
    </>
  );
}
