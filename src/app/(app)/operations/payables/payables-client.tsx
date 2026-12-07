"use client";

import { useMemo, useState, useTransition } from "react";
import Link from "next/link";
import { ChevronDown, ChevronRight, Wallet } from "lucide-react";
import { toast } from "sonner";
import { paySupplierBatch } from "@/app/actions/ops-docs";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { fmtDate } from "@/lib/domain/dates";
import { money } from "@/lib/format";
import { cn } from "@/lib/utils";

export interface PayItem {
  /** Ops: chỉ trả được khoản của booking mình phụ trách */
  canPay?: boolean;
  serviceId: string;
  bookingId: string;
  code: string;
  customer: string;
  description: string;
  date?: string;
  dueDate?: string;
  amount: number;
  paid: number;
  due: number;
  invoiceNo?: string;
  invoiceReceivedAt?: string;
  status: string;
}
export interface PayGroup {
  key: string;
  name: string;
  phone?: string;
  bank?: string;
  terms?: string;
  total: number;
  items: PayItem[];
}

/** Trả NCC gộp: chọn các khoản của 1 NCC (nhiều booking) → ghi một lần chuyển khoản */
export function PayablesBoard({ groups, today, canPay, accounts }: { groups: PayGroup[]; today: string; canPay: boolean; accounts?: { id: string; name: string }[] }) {
  const [open, setOpen] = useState<string | null>(groups[0]?.key ?? null);
  return (
    <div className="space-y-3">
      {groups.length === 0 && <p className="text-sm text-muted-foreground">Không còn khoản nào phải trả nhà cung cấp 🎉</p>}
      {groups.map((g) => (
        <Card key={g.key} className="gap-0 py-0">
          <button type="button" onClick={() => setOpen(open === g.key ? null : g.key)} className="flex w-full items-center gap-3 px-4 py-3 text-left">
            {open === g.key ? <ChevronDown className="size-4" /> : <ChevronRight className="size-4" />}
            <div className="min-w-0 flex-1">
              <div className="font-medium">{g.name}</div>
              <div className="text-xs text-muted-foreground">
                {g.items.length} khoản · hạn sớm nhất {fmtDate(g.items[0]?.dueDate)}
                {g.items[0]?.dueDate && g.items[0].dueDate < today && <span className="ml-1 font-medium text-rose-600">· có khoản quá hạn</span>}
                {g.terms && <> · {g.terms}</>}
              </div>
            </div>
            <div className="text-right font-semibold tabular-nums">{money(g.total)}</div>
          </button>
          {open === g.key && <GroupPay g={g} today={today} canPay={canPay} accounts={accounts} />}
        </Card>
      ))}
    </div>
  );
}

function GroupPay({ g, today, canPay, accounts }: { g: PayGroup; today: string; canPay: boolean; accounts?: { id: string; name: string }[] }) {
  const [accountId, setAccountId] = useState("");
  const [sel, setSel] = useState<Record<string, number>>(Object.fromEntries(g.items.filter((i) => (i.dueDate ?? "9") <= today || g.items.length <= 5).map((i) => [i.serviceId, i.due])));
  const [date, setDate] = useState(today);
  const [method, setMethod] = useState("");
  const [note, setNote] = useState("");
  const [pending, start] = useTransition();
  const total = useMemo(() => Object.values(sel).reduce((t, x) => t + (x || 0), 0), [sel]);
  return (
    <CardContent className="space-y-3 border-t px-0 pb-4">
      {(g.phone || g.bank) && <p className="px-4 pt-3 text-xs text-muted-foreground">{g.phone && <>SĐT: {g.phone}</>}{g.bank && <> · TK: {g.bank}</>}</p>}
      <div className="overflow-x-auto">
        <table className="w-full min-w-[44rem] text-sm">
          <thead className="text-xs text-muted-foreground">
            <tr className="border-b"><th className="w-8 px-4" /><th className="py-1 text-left font-normal">Booking · dịch vụ</th><th className="text-left font-normal">Hạn</th><th className="text-left font-normal">Hoá đơn</th><th className="text-right font-normal">Thành tiền</th><th className="text-right font-normal">Đã trả</th><th className="pr-4 text-right font-normal">Trả lần này</th></tr>
          </thead>
          <tbody>
            {g.items.map((i) => {
              const on = i.serviceId in sel;
              return (
                <tr key={i.serviceId} className="border-b last:border-0">
                  <td className="px-4"><input type="checkbox" aria-label={`Chọn ${i.description}`} checked={on} disabled={!canPay || i.canPay === false} onChange={(e) => setSel((s) => { const n = { ...s }; if (e.target.checked) n[i.serviceId] = i.due; else delete n[i.serviceId]; return n; })} /></td>
                  <td className="py-1.5">
                    <Link href={`/bookings/${i.bookingId}/ops`} className="font-mono text-xs hover:underline">{i.code}</Link> <span className="text-xs text-muted-foreground">{i.customer}</span>
                    <div>{i.description}{i.date && <span className="text-xs text-muted-foreground"> · {fmtDate(i.date)}</span>}</div>
                  </td>
                  <td className={cn("whitespace-nowrap", i.dueDate && i.dueDate < today && "font-medium text-rose-600")}>{fmtDate(i.dueDate)}</td>
                  <td className="text-xs">{i.invoiceReceivedAt ? <span className="text-emerald-700">✓ {i.invoiceNo || "đã nhận"}</span> : <span className="text-muted-foreground">chưa</span>}</td>
                  <td className="text-right tabular-nums">{money(i.amount)}</td>
                  <td className="text-right tabular-nums text-muted-foreground">{money(i.paid)}</td>
                  <td className="pr-4 text-right">
                    <Input aria-label={`Số tiền trả ${i.description}`} inputMode="numeric" className="ml-auto h-8 w-32 text-right tabular-nums" disabled={!on || !canPay}
                      value={on ? String(sel[i.serviceId]) : ""} onChange={(e) => setSel((s) => ({ ...s, [i.serviceId]: Math.min(i.due, Number(e.target.value.replace(/\D/g, "")) || 0) }))} />
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {canPay && (
        <div className="flex flex-wrap items-end gap-3 px-4">
          <div className="grid gap-1"><Label htmlFor={`d-${g.key}`}>Ngày trả</Label><Input id={`d-${g.key}`} type="date" value={date} onChange={(e) => setDate(e.target.value)} className="h-8" /></div>
          {accounts ? (
            <div className="grid gap-1">
              <Label htmlFor={`a-${g.key}`}>Trả từ quỹ</Label>
              <select id={`a-${g.key}`} value={accountId} onChange={(e) => setAccountId(e.target.value)} className="h-8 w-48 rounded-md border bg-transparent px-2 text-sm">
                <option value="">— Chưa rõ —</option>
                {accounts.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
              </select>
            </div>
          ) : (
            <div className="grid gap-1"><Label htmlFor={`m-${g.key}`}>Phương thức</Label><Input id={`m-${g.key}`} value={method} onChange={(e) => setMethod(e.target.value)} className="h-8 w-48" placeholder="CK công ty / tiền mặt" /></div>
          )}
          <div className="grid flex-1 gap-1"><Label htmlFor={`n-${g.key}`}>Nội dung / số UNC</Label><Input id={`n-${g.key}`} value={note} onChange={(e) => setNote(e.target.value)} className="h-8" /></div>
          <Button
            disabled={pending || total <= 0}
            onClick={() =>
              start(async () => {
                const items = Object.entries(sel).filter(([, a]) => a > 0).map(([serviceId, amount]) => ({ serviceId, amount }));
                const r = await paySupplierBatch({ date, method, accountId, note, items });
                if ("error" in r && r.error) toast.error(r.error);
                else toast.success(`Đã ghi ${r.count} khoản · ${money(r.total)}đ`);
              })
            }
          >
            <Wallet /> Ghi đã trả {money(total)}đ
          </Button>
        </div>
      )}
    </CardContent>
  );
}
