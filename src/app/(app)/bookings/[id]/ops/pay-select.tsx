"use client";

import { createContext, useContext, useMemo, useState, useTransition } from "react";
import { toast } from "sonner";
import { ChevronDown, Plus, Wallet } from "lucide-react";
import { createPaymentRequest } from "@/app/actions/payment-requests";
import { MoneyInput } from "@/components/money-input";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { fmtDate } from "@/lib/domain/dates";
import { SERVICE_CATEGORY_LABEL } from "@/lib/domain/labels";
import type { ServiceCategory } from "@/lib/domain/types";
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

type Ctx = { items: Map<string, PayPick>; sel: string[]; toggle: (id: string) => void; clear: () => void };
const PayCtx = createContext<Ctx | null>(null);

/**
 * Phiếu điều tour: tick các dịch vụ của 1 NCC → thanh "N dịch vụ · NCC · tổng" → Đề nghị thanh toán (gửi kế toán) ngay tại chỗ.
 * Chọn dòng của NCC khác thì bỏ các dòng đang chọn (1 đề nghị = 1 NCC).
 */
export function PaySelectProvider({ items, children }: { items: PayPick[]; children: React.ReactNode }) {
  const map = useMemo(() => new Map(items.map((i) => [i.serviceId, i])), [items]);
  const [sel, setSel] = useState<string[]>([]);
  const toggle = (id: string) =>
    setSel((cur) => {
      if (cur.includes(id)) return cur.filter((x) => x !== id);
      const k = map.get(id)?.supplierKey;
      return [...cur.filter((x) => map.get(x)?.supplierKey === k), id];
    });
  return <PayCtx.Provider value={{ items: map, sel, toggle, clear: () => setSel([]) }}>{children}</PayCtx.Provider>;
}

/** Ô tick đầu dòng dịch vụ (trống nếu dòng không đề nghị được) */
export function PaySelectBox({ id, label }: { id: string; label: string }) {
  const c = useContext(PayCtx);
  if (!c) return null;
  const it = c.items.get(id);
  if (!it) return <input type="checkbox" disabled checked={false} readOnly aria-label={`${label} — không đề nghị được`} className="size-4 opacity-40" />;
  return <input type="checkbox" className="size-4 accent-primary" aria-label={`Chọn ${label}`} checked={c.sel.includes(id)} onChange={() => c.toggle(id)} />;
}

/** Thanh nổi đáy khi đang chọn: Đã chọn N · NCC · tổng — Bỏ chọn / Đề nghị thanh toán */
export function PaySelectBar({ bookingNo, today }: { bookingNo: string; today: string }) {
  const c = useContext(PayCtx);
  const [open, setOpen] = useState(false);
  if (!c || c.sel.length === 0) return null;
  const picked = c.sel.map((id) => c.items.get(id)!).filter(Boolean);
  const total = picked.reduce((t, x) => t + x.left, 0);
  return (
    <>
      <SelectionBar count={picked.length} summary={<>{picked[0].supplierName} · <span className="tabular-nums">{money(total)}</span></>} onClear={c.clear} className="print:hidden">
        <Button size="sm" className="bg-gold text-primary hover:bg-gold/90" onClick={() => setOpen(true)}><Wallet /> Đề nghị thanh toán</Button>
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
            <select id="pr-kind" value={kind} onChange={(e) => setKind(e.target.value as "DEPOSIT" | "FULL")} className="h-9 rounded-md border bg-background px-2 text-sm">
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
