"use client";

import { createContext, useContext, useMemo, useState, useTransition } from "react";
import { toast } from "sonner";
import { ChevronDown, Plus, Wallet } from "lucide-react";
import { patchServices } from "@/app/actions/bookings";
import { createPaymentRequest } from "@/app/actions/payment-requests";
import { MoneyInput } from "@/components/money-input";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { fmtDate } from "@/lib/domain/dates";
import { SERVICE_CATEGORY_LABEL, SERVICE_STATUS_LABEL } from "@/lib/domain/labels";
import { SERVICE_STATUSES, type ServiceCategory, type ServiceStatus } from "@/lib/domain/types";
import { money } from "@/lib/format";
import { ServiceDialog } from "./ops-actions";
import { SelectionBar } from "@/components/lean";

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
};

/** Dòng chọn được: đề nghị thanh toán và / hoặc đổi tình trạng */
export type RowPick = { serviceId: string; label: string; amount: number };

type Ctx = { items: Map<string, PayPick>; rows: Map<string, RowPick>; sel: string[]; toggle: (id: string) => void; setAll: (on: boolean) => void; clear: () => void };
const PayCtx = createContext<Ctx | null>(null);

/**
 * Phiếu điều tour: tick dịch vụ → thanh nổi: Đổi tình trạng (mọi dòng đang chọn) và Đề nghị thanh toán (gửi kế toán).
 * 1 đề nghị = 1 NCC: chọn lẫn NCC thì nút Đề nghị báo lý do.
 */
export function PaySelectProvider({ items, rows, children }: { items: PayPick[]; rows: RowPick[]; children: React.ReactNode }) {
  const map = useMemo(() => new Map(items.map((i) => [i.serviceId, i])), [items]);
  const rowMap = useMemo(() => new Map(rows.map((r) => [r.serviceId, r])), [rows]);
  const [picked, setSel] = useState<string[]>([]);
  // Dòng vừa bị xoá / vừa đề nghị xong thì tự rời khỏi phần đang chọn
  const sel = picked.filter((id) => rowMap.has(id));
  const toggle = (id: string) => setSel(sel.includes(id) ? sel.filter((x) => x !== id) : [...sel, id]);
  const setAll = (on: boolean) => setSel(on ? rows.map((r) => r.serviceId) : []);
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
  return <input type="checkbox" className="size-4 accent-primary" aria-label="Chọn tất cả dịch vụ" checked={c.sel.length === c.rows.size} ref={(el) => { if (el) el.indeterminate = c.sel.length > 0 && c.sel.length < c.rows.size; }} onChange={(e) => c.setAll(e.target.checked)} />;
}

/** Thanh nổi đáy khi đang chọn: Đã chọn N · tổng — Bỏ chọn / Đổi tình trạng / Đề nghị thanh toán */
export function PaySelectBar({ bookingId, bookingNo, today, canStatus, canRequest }: { bookingId: string; bookingNo: string; today: string; canStatus: boolean; canRequest: boolean }) {
  const c = useContext(PayCtx);
  const [open, setOpen] = useState(false);
  const [pending, start] = useTransition();
  if (!c || c.sel.length === 0) return null;
  const picked = c.sel.map((id) => c.items.get(id)!).filter(Boolean);
  const oneSupplier = picked.length === c.sel.length && new Set(picked.map((x) => x.supplierKey)).size === 1;
  const total = oneSupplier ? picked.reduce((t, x) => t + x.left, 0) : c.sel.reduce((t, id) => t + (c.rows.get(id)?.amount ?? 0), 0);
  const request = () => {
    const no = c.sel.filter((id) => !c.items.has(id));
    if (no.length) return toast.error(`Chưa đề nghị được: ${no.map((id) => c.rows.get(id)?.label).join(", ")} — chưa gắn NCC, chưa có giá hoặc đã trả / đề nghị đủ`);
    if (!oneSupplier) return toast.error("Một đề nghị chỉ gồm dịch vụ của 1 nhà cung cấp");
    setOpen(true);
  };
  const setStatus = (status: ServiceStatus) =>
    start(async () => {
      const r = await patchServices(bookingId, c.sel, { status });
      if (r.error) return void toast.error(r.error);
      if (r.count) toast.success(`Đã chuyển ${r.count} dịch vụ sang “${SERVICE_STATUS_LABEL[status]}”`);
      if (r.skipped?.length) toast.warning(`${r.skipped.length} dòng chưa đổi vì chưa chọn NCC / guide: ${r.skipped.join(", ")}`, { duration: 8000 });
      c.clear();
    });
  return (
    <>
      <SelectionBar count={picked.length} summary={<>{oneSupplier && <>{picked[0].supplierName} · </>}<span className="tabular-nums">{money(total)}</span></>} onClear={c.clear} className="print:hidden">
        {canStatus && (
          <DropdownMenu>
            <DropdownMenuTrigger asChild><Button size="sm" variant="secondary" disabled={pending}>Đổi tình trạng <ChevronDown /></Button></DropdownMenuTrigger>
            <DropdownMenuContent align="end" side="top">
              {SERVICE_STATUSES.map((x) => <DropdownMenuItem key={x} onSelect={() => setStatus(x)}>{SERVICE_STATUS_LABEL[x]}</DropdownMenuItem>)}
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

function PayRequestDialog({ picked, bookingNo, today, onClose }: { picked: PayPick[]; bookingNo: string; today: string; onClose: (done: boolean) => void }) {
  const [amt, setAmt] = useState<Record<string, number>>(() => Object.fromEntries(picked.map((p) => [p.serviceId, p.left])));
  const [kind, setKind] = useState<"DEPOSIT" | "FULL">("FULL");
  const [dueDate, setDueDate] = useState(() => picked.map((p) => p.dueDate).filter(Boolean).sort()[0] ?? today);
  const [attachment, setAttachment] = useState("");
  const [note, setNote] = useState("");
  const [pending, start] = useTransition();
  const total = Object.values(amt).reduce((t, x) => t + (x || 0), 0);
  const sup = picked[0];
  return (
    <Dialog open onOpenChange={(o) => !o && onClose(false)}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader><DialogTitle>Đề nghị thanh toán · {sup.supplierName}</DialogTitle></DialogHeader>
        {sup.bankUnverified && <p className="text-sm text-amber-700">TK ngân hàng của NCC chưa xác minh — kế toán sẽ kiểm tra trước khi chi</p>}
        <ul className="divide-y text-sm">
          {picked.map((p) => (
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
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="grid gap-1">
            <Label htmlFor="pr-kind">Loại</Label>
            <select id="pr-kind" value={kind} onChange={(e) => setKind(e.target.value as "DEPOSIT" | "FULL")} className="h-9 rounded-md border bg-card px-2 text-sm">
              <option value="FULL">Trả đủ</option>
              <option value="DEPOSIT">Cọc</option>
            </select>
          </div>
          <div className="grid gap-1"><Label htmlFor="pr-due">Hạn trả</Label><Input id="pr-due" type="date" value={dueDate} onChange={(e) => setDueDate(e.target.value)} /></div>
          <div className="grid gap-1 sm:col-span-2"><Label htmlFor="pr-att">Link chứng từ</Label><Input id="pr-att" value={attachment} onChange={(e) => setAttachment(e.target.value)} placeholder="https://…" /></div>
          <div className="grid gap-1 sm:col-span-2"><Label htmlFor="pr-note">Ghi chú cho kế toán</Label><Input id="pr-note" value={note} onChange={(e) => setNote(e.target.value)} placeholder="Không bắt buộc" /></div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onClose(false)}>Huỷ</Button>
          <Button
            disabled={pending || total <= 0}
            onClick={() =>
              start(async () => {
                const items = Object.entries(amt).filter(([, a]) => a > 0).map(([serviceId, amount]) => ({ serviceId, amount }));
                const r = await createPaymentRequest({ items, kind, dueDate, note, attachment });
                if (r.error) toast.error(r.error);
                else { toast.success(`Đã gửi kế toán · ${money(total)}đ`); onClose(true); }
              })
            }
          >
            Gửi kế toán {money(total)}đ
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** Nút "Thêm dịch vụ" của bảng dịch vụ gộp: chọn nhóm rồi mở form của nhóm đó */
export function AddServiceMenu({ categories, ...props }: { categories: ServiceCategory[] } & Omit<React.ComponentProps<typeof ServiceDialog>, "category" | "open" | "onOpenChange" | "s">) {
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

/** Nút "+ Thêm" ở tiêu đề từng loại: mở thẳng form của loại đó */
export function AddServiceButton({ category, ...props }: Omit<React.ComponentProps<typeof ServiceDialog>, "open" | "onOpenChange" | "s">) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button size="sm" variant="ghost" className="h-7 px-2 text-xs text-primary print:hidden" aria-label={`Thêm ${SERVICE_CATEGORY_LABEL[category]}`} onClick={() => setOpen(true)}><Plus className="size-3.5" /> Thêm</Button>
      {open && <ServiceDialog {...props} category={category} open onOpenChange={setOpen} />}
    </>
  );
}
