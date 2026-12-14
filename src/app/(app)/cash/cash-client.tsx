"use client";

import Link from "next/link";
import { useState, useTransition } from "react";
import { toast } from "sonner";
import { confirmCustomerPayments, flagCustomerPayments } from "@/app/actions/payment-confirm";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Textarea } from "@/components/ui/textarea";
import { fmtDate } from "@/lib/domain/dates";
import { money } from "@/lib/format";

export interface IncomingRow {
  id: string; bookingId: string; bookingNo: string; customer: string; date: string; amount: number; original?: string; kind: string;
  invoice?: string; method?: string; by?: string; hasAccount: boolean; flag?: string; note?: string;
}

/** Hàng tick chọn nhiều + thanh thao tác theo lô */
export function useSelection(ids: string[]) {
  const [sel, setSel] = useState<Set<string>>(new Set());
  const live = new Set([...sel].filter((x) => ids.includes(x)));
  return {
    sel: live,
    toggle: (id: string) => setSel((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; }),
    all: (on: boolean) => setSel(on ? new Set(ids) : new Set()),
    clear: () => setSel(new Set()),
  };
}

export function IncomingTable({ rows, accounts }: { rows: IncomingRow[]; accounts: { id: string; name: string }[] }) {
  const s = useSelection(rows.map((r) => r.id));
  const [pending, start] = useTransition();
  const [account, setAccount] = useState("");
  const [flagOpen, setFlagOpen] = useState(false);
  const [reason, setReason] = useState("");
  const picked = rows.filter((r) => s.sel.has(r.id));
  const total = picked.reduce((t, r) => t + r.amount, 0);
  const needAccount = picked.some((r) => !r.hasAccount) && accounts.length > 0;
  if (rows.length === 0) return <p className="py-10 text-center text-sm text-muted-foreground">Không có khoản nào chờ xác nhận.</p>;
  const confirm = () => start(async () => {
    const r = await confirmCustomerPayments([...s.sel], account || undefined);
    if (r.error) toast.error(r.error); else { toast.success(`Đã xác nhận ${r.count} khoản`); s.clear(); }
  });
  const flag = () => start(async () => {
    const r = await flagCustomerPayments([...s.sel], reason);
    if (r.error) toast.error(r.error); else { toast.success("Đã báo sales"); s.clear(); setFlagOpen(false); setReason(""); }
  });
  return (
    <div className="space-y-3">
      <p className="text-sm text-muted-foreground">{rows.length} khoản · {money(rows.reduce((t, r) => t + r.amount, 0))}đ</p>
      <div className="overflow-x-auto border-y">
        <table className="w-full min-w-[720px] text-sm [&_td]:px-2 [&_th]:px-2 [&_th]:whitespace-nowrap">
          <thead className="text-left text-xs text-muted-foreground">
            <tr className="border-b">
              <th className="w-8 py-2 pl-2"><input type="checkbox" aria-label="Chọn tất cả" checked={s.sel.size === rows.length} onChange={(e) => s.all(e.target.checked)} className="size-4 accent-primary" /></th>
              <th className="py-2 font-medium">Booking</th>
              <th className="py-2 font-medium">Khoản</th>
              <th className="py-2 text-right font-medium">Số tiền</th>
              <th className="py-2 font-medium">Phương thức</th>
              <th className="py-2 font-medium">Ngày trả</th>
              <th className="py-2 pr-2 font-medium">Sales ghi</th>
            </tr>
          </thead>
          <tbody className="divide-y">
            {rows.map((r) => (
              <tr key={r.id} className={s.sel.has(r.id) ? "bg-primary/5" : undefined}>
                <td className="py-2 pl-2 align-top"><input type="checkbox" aria-label={`Chọn ${r.bookingNo} ${money(r.amount)}`} checked={s.sel.has(r.id)} onChange={() => s.toggle(r.id)} className="size-4 accent-primary" /></td>
                <td className="py-2 align-top">
                  <Link href={`/bookings/${r.bookingId}/receipts`} className="font-medium hover:underline">{r.customer}</Link>
                  <div className="font-mono text-xs text-muted-foreground">{r.bookingNo}</div>
                </td>
                <td className="py-2 align-top">
                  {r.kind}{r.invoice && <span className="ml-1 font-mono text-xs text-muted-foreground">{r.invoice}</span>}
                  {r.flag && <div className="text-xs text-rose-700">Chưa thấy tiền: {r.flag}</div>}
                  {r.note && <div className="max-w-64 truncate text-xs text-muted-foreground">{r.note}</div>}
                </td>
                <td className="py-2 text-right align-top tabular-nums">{money(r.amount)}{r.original && <div className="text-xs text-muted-foreground">{r.original}</div>}</td>
                <td className="py-2 align-top">{r.method ?? "—"}</td>
                <td className="py-2 align-top whitespace-nowrap">{fmtDate(r.date)}</td>
                <td className="py-2 pr-2 align-top">{r.by ?? "—"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {s.sel.size > 0 && (
        <div className="sticky bottom-3 flex flex-wrap items-center gap-2 rounded-lg border bg-background px-3 py-2 shadow-sm">
          <span className="text-sm"><b>{s.sel.size}</b> khoản · {money(total)}đ</span>
          <span className="flex-1" />
          {needAccount && (
            <select aria-label="Quỹ nhận" value={account} onChange={(e) => setAccount(e.target.value)} className="h-8 rounded-md border bg-background px-2 text-sm">
              <option value="">Quỹ nhận…</option>
              {accounts.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
            </select>
          )}
          <Button size="sm" variant="ghost" disabled={pending} onClick={() => setFlagOpen(true)}>Chưa thấy tiền</Button>
          <Button size="sm" disabled={pending} onClick={confirm}>Xác nhận tiền về</Button>
        </div>
      )}
      <Dialog open={flagOpen} onOpenChange={setFlagOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Chưa thấy tiền</DialogTitle>
            <DialogDescription>{s.sel.size} khoản · sales sẽ nhận thông báo kèm lý do.</DialogDescription>
          </DialogHeader>
          <Textarea aria-label="Lý do" rows={3} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Ví dụ: sao kê chưa có khoản này, sai số tiền…" />
          <DialogFooter><Button disabled={pending || !reason.trim()} onClick={flag}>Báo sales</Button></DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
