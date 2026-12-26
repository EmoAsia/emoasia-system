"use client";

import { MethodSelect } from "@/components/method-select";
import { MoneyInput } from "@/components/money-input";
import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { ChevronDown, ChevronRight, Wallet } from "lucide-react";
import { toast } from "sonner";
import { paySupplierBatch } from "@/app/actions/ops-docs";
import { createPaymentRequest } from "@/app/actions/payment-requests";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { UnverifiedBankConfirm } from "@/app/(app)/bookings/[id]/ops/ops-actions";
import { FundSelect, type FundOption } from "@/components/fund-select";
import { usePayFund } from "@/components/use-pay-fund";
import { useRun } from "@/components/use-run";
import { allocateTotal } from "@/lib/domain/finance/reports";
import type { AgingRow } from "@/lib/domain/supplier-alerts";
import { fmtDate } from "@/lib/domain/dates";
import { money } from "@/lib/format";
import { cn } from "@/lib/utils";

export interface PayItem {
  /** Ops: chỉ trả được khoản của booking mình phụ trách */
  canPay?: boolean;
  /** Điều hành phụ trách — ghi ở dòng không tick được */
  owner?: string;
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
  /** Đang đề nghị thanh toán (chưa chi) */
  requested?: number;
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
  /** % cọc ở hồ sơ NCC */
  depositPct?: number;
  total: number;
  /** TK trả tiền chưa xác minh → chặn mềm khi ghi (D22 GĐ4) */
  bankUnverified?: boolean;
  /** Tiền trả trước còn ở NCC */
  prepaid?: FundOption;
  /** Nhóm của guide: mỗi booking mở được Quyết toán guide */
  guideId?: string;
  items: PayItem[];
}

/** Trả NCC gộp: chọn các khoản của 1 NCC (nhiều booking) → ghi một lần chuyển khoản */
export function PayablesBoard({ groups, aging, today, canPay, direct, openKey, funds, methods}: { groups: PayGroup[]; aging: AgingRow[]; today: string; canPay: boolean; /** Kế toán / Quản lý ghi đã trả trực tiếp; điều hành gửi đề nghị */ direct: boolean; openKey?: string; funds?: FundOption[]; methods: string[]}) {
  const [open, setOpen] = useState<string | null>(openKey && groups.some((g) => g.key === openKey) ? openKey : groups[0]?.key ?? null);
  const [onlyOverdue, setOnlyOverdue] = useState(false);
  const overdueKeys = new Set(aging.filter((a) => a.overdue > 0).map((a) => a.key));
  const shown = onlyOverdue ? groups.filter((g) => overdueKeys.has(g.key)) : groups;
  const jump = (key: string) => { setOpen(key); requestAnimationFrame(() => document.getElementById(`pay-${key}`)?.scrollIntoView({ behavior: "smooth", block: "start" })); };
  return (
    <div className="space-y-3">
      {aging.length > 0 && <AgingTable rows={onlyOverdue ? aging.filter((a) => a.overdue > 0) : aging} onPick={jump} />}
      {groups.length > 0 && (
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={onlyOverdue} onChange={(e) => setOnlyOverdue(e.target.checked)} /> Chỉ NCC có khoản quá hạn ({overdueKeys.size})
        </label>
      )}
      {groups.length === 0 && <p className="text-sm text-muted-foreground">Không còn khoản nào phải trả nhà cung cấp</p>}
      {shown.map((g) => (
        <Card key={g.key} id={`pay-${g.key}`} className="scroll-mt-4 gap-0 py-0">
          <button type="button" onClick={() => setOpen(open === g.key ? null : g.key)} className="flex w-full items-center gap-3 px-4 py-3 text-left">
            {open === g.key ? <ChevronDown className="size-4" /> : <ChevronRight className="size-4" />}
            <div className="min-w-0 flex-1">
              <div className="font-medium">{g.name}</div>
              <div className="text-xs text-muted-foreground">
                {g.items.length} khoản · hạn sớm nhất {fmtDate(g.items[0]?.dueDate)}
                {g.items[0]?.dueDate && g.items[0].dueDate < today && <span className="ml-1 font-medium text-rose-700">· có khoản quá hạn</span>}
                {g.terms && <> · {g.terms}</>}
                {g.bankUnverified && <span className="ml-1 font-medium text-amber-700">· TK chưa xác minh</span>}
                {g.prepaid && <span className="ml-1 font-medium text-emerald-700">· trả trước còn {money(g.prepaid.balance)}</span>}
              </div>
            </div>
            <div className="text-right font-semibold tabular-nums">{money(g.total)}</div>
          </button>
          {open === g.key && (direct ? <GroupPay g={g} today={today} canPay={canPay} funds={funds} methods={methods} /> : <GroupRequest g={g} today={today} canPay={canPay} />)}
        </Card>
      ))}
    </div>
  );
}

/** Còn trả / đề nghị được: trừ phần đang có đề nghị chờ Kế toán chi (trả thẳng nữa là chuyển tiền hai lần) */
const leftOf = (i: PayItem) => Math.max(0, i.due - (i.requested ?? 0));

function GroupPay({ g, today, canPay, funds, methods}: { g: PayGroup; today: string; canPay: boolean; funds?: FundOption[]; methods: string[]}) {
  const payable = g.items.filter((i) => canPay && i.canPay !== false && leftOf(i) > 0.5);
  const [sel, setSel] = useState<Record<string, number>>(() => Object.fromEntries(payable.filter((i) => (i.dueDate ?? "9") <= today || payable.length <= 5).map((i) => [i.serviceId, leftOf(i)])));
  const [date, setDate] = useState(today);
  const [method, setMethod] = useState("");
  const [note, setNote] = useState("");
  const [confirmBank, setConfirmBank] = useState(false);
  const [lastFund, setAccountId] = usePayFund(funds);
  const [picked, setPicked] = useState(!!g.prepaid);
  // NCC còn tiền trả trước: trừ vào đó trước, không thì quỹ vừa dùng
  const accountId = picked && g.prepaid ? g.prepaid.id : lastFund === g.prepaid?.id ? "" : lastFund;
  const [lump, setLump] = useState("");
  const askBank = g.bankUnverified && accountId !== g.prepaid?.id;
  const [pending, start] = useRun();
  const total = useMemo(() => Object.values(sel).reduce((t, x) => t + (x || 0), 0), [sel]);
  // Nhập tổng số tiền đã chuyển → chia vào các khoản, hạn sớm trước
  const split = () => {
    const n = Number(lump.replace(/\D/g, "")) || 0;
    const { amounts, left } = allocateTotal(n, payable.map((i) => ({ id: i.serviceId, due: leftOf(i), dueDate: i.dueDate })));
    setSel(amounts);
    if (left > 0) toast.warning(`Còn thừa ${money(left)}đ — tổng các khoản còn nợ nhỏ hơn số tiền nhập`);
  };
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
                  <td className="px-4"><input type="checkbox" aria-label={`Chọn ${i.description}`} checked={on} disabled={!payable.includes(i)} onChange={(e) => setSel((s) => { const n = { ...s }; if (e.target.checked) n[i.serviceId] = leftOf(i); else delete n[i.serviceId]; return n; })} /></td>
                  <td className="py-1.5">
                    <Link href={`/bookings/${i.bookingId}/ops`} className="font-mono text-xs hover:underline">{i.code}</Link> <span className="text-xs text-muted-foreground">{i.customer}</span>
                    <div>{i.description}{i.date && <span className="text-xs text-muted-foreground"> · {fmtDate(i.date)}</span>}</div>
                    {(i.requested ?? 0) > 0.5 && <Link href="/cash?tab=order" className="block text-xs text-amber-700 hover:underline">Đang đề nghị {money(i.requested)}đ, xử lý ở Thu chi</Link>}
                    {g.guideId && <Link href={`/bookings/${i.bookingId}/costs/guide/${g.guideId}`} className="text-xs text-primary hover:underline">Quyết toán guide</Link>}
                  </td>
                  <td className={cn("whitespace-nowrap", i.dueDate && i.dueDate < today && "font-medium text-rose-700")}>{fmtDate(i.dueDate)}</td>
                  <td className="text-xs">{i.invoiceReceivedAt ? <span className="text-emerald-700">✓ {i.invoiceNo || "đã nhận"}</span> : <span className="text-muted-foreground">chưa</span>}</td>
                  <td className="text-right tabular-nums">{money(i.amount)}</td>
                  <td className="text-right tabular-nums text-muted-foreground">{money(i.paid)}</td>
                  <td className="pr-4 text-right">
                    <MoneyInput aria-label={`Số tiền trả ${i.description}`} className="ml-auto h-8 w-32 text-right" disabled={!on || !canPay}
                      value={on ? String(sel[i.serviceId]) : ""} onChange={(v) => setSel((s) => ({ ...s, [i.serviceId]: Math.min(leftOf(i), Number(v) || 0) }))} />
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {canPay && payable.length > 1 && (
        <div className="flex flex-wrap items-end gap-2 px-4">
          <div className="grid gap-1"><Label htmlFor={`t-${g.key}`}>Tổng tiền đã chuyển</Label><Input id={`t-${g.key}`} inputMode="numeric" value={lump} onChange={(e) => setLump(e.target.value.replace(/\D/g, "") ? money(Number(e.target.value.replace(/\D/g, ""))) : "")} className="h-8 w-40 text-right tabular-nums" /></div>
          <Button type="button" size="sm" variant="secondary" disabled={!lump} onClick={split}>Chia vào các khoản (hạn sớm trước)</Button>
        </div>
      )}
      {canPay && (
        <div className="flex flex-wrap items-end gap-3 px-4">
          <FundSelect funds={g.prepaid ? [g.prepaid, ...(funds ?? [])] : funds} id={`f-${g.key}`} label="Trả từ quỹ" value={accountId} onChange={(v) => { setPicked(v === g.prepaid?.id); if (v !== g.prepaid?.id) setAccountId(v); }} required currency="VND" className="w-48" />
          <div className="grid gap-1"><Label htmlFor={`d-${g.key}`}>Ngày trả</Label><Input id={`d-${g.key}`} type="date" value={date} max={today} onChange={(e) => setDate(e.target.value)} className="h-8" /></div>
          <div className="grid gap-1"><Label htmlFor={`m-${g.key}`}>Phương thức</Label><MethodSelect id={`m-${g.key}`} name="" methods={methods} value={method} onChange={setMethod} className="h-8 w-48" /></div>
          <div className="grid flex-1 gap-1"><Label htmlFor={`n-${g.key}`}>Nội dung / số UNC</Label><Input id={`n-${g.key}`} value={note} onChange={(e) => setNote(e.target.value)} className="h-8" /></div>
          {askBank && <div className="basis-full"><UnverifiedBankConfirm checked={confirmBank} onChange={setConfirmBank} /></div>}
          <Button
            disabled={pending || total <= 0 || (!!funds?.length && !accountId) || (askBank && !confirmBank)}
            onClick={() =>
              start(async () => {
                const items = Object.entries(sel).filter(([, a]) => a > 0).map(([serviceId, amount]) => ({ serviceId, amount }));
                const r = await paySupplierBatch({ date, method, note, items, confirmUnverified: confirmBank, accountId: accountId || undefined });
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

/** Điều hành: chọn các khoản của 1 NCC (nhiều booking) → gửi kế toán 1 đề nghị thanh toán */
function GroupRequest({ g, today, canPay }: { g: PayGroup; today: string; canPay: boolean }) {
  const left = leftOf;
  const usable = g.items.filter((i) => canPay && i.canPay !== false && left(i) > 0.5);
  const [sel, setSel] = useState<Record<string, number>>(() => Object.fromEntries(usable.filter((i) => (i.dueDate ?? "9") <= today || usable.length <= 5).map((i) => [i.serviceId, left(i)])));
  const [kind, setKind] = useState<"DEPOSIT" | "FULL">("FULL");
  const [dueDate, setDueDate] = useState(() => usable.map((i) => i.dueDate).filter(Boolean).sort()[0] ?? today);
  const [attachment, setAttachment] = useState("");
  const [note, setNote] = useState("");
  const [pending, start] = useRun();
  useEffect(() => { if (g.bankUnverified) toast.warning(`TK ngân hàng của ${g.name} chưa xác minh — kế toán sẽ kiểm tra trước khi chi`, { id: `bank-${g.key}` }); }, [g.bankUnverified, g.key, g.name]);
  const total = Object.values(sel).reduce((t, x) => t + (x || 0), 0);
  // Cọc: điền sẵn % ở hồ sơ NCC (chưa có thì 50%), làm tròn nghìn
  const pickKind = (k: "DEPOSIT" | "FULL") => {
    setKind(k);
    setSel((s) => Object.fromEntries(usable.filter((i) => i.serviceId in s).map((i) => [i.serviceId, k === "DEPOSIT" ? Math.min(left(i), Math.round((left(i) * (g.depositPct || 50)) / 100 / 1000) * 1000) : left(i)])));
  };
  return (
    <CardContent className="space-y-3 border-t px-0 pb-4">
      {(g.phone || g.bank) && <p className="px-4 pt-3 text-xs text-muted-foreground">{g.phone && <>SĐT: {g.phone}</>}{g.bank && <> · TK: {g.bank}</>}</p>}
      <div className="overflow-x-auto">
        <table className="w-full min-w-[44rem] text-sm">
          <thead className="text-xs text-muted-foreground">
            <tr className="border-b"><th className="w-8 px-4" /><th className="py-1 text-left font-normal">Booking · dịch vụ</th><th className="text-left font-normal">Hạn</th><th className="text-right font-normal">Còn phải trả</th><th className="text-right font-normal">Đang đề nghị</th><th className="pr-4 text-right font-normal">Đề nghị lần này</th></tr>
          </thead>
          <tbody>
            {g.items.map((i) => {
              const on = i.serviceId in sel;
              const can = canPay && i.canPay !== false && left(i) > 0.5;
              return (
                <tr key={i.serviceId} className="border-b last:border-0">
                  <td className="px-4"><input type="checkbox" aria-label={`Chọn ${i.description}`} checked={on} disabled={!can} onChange={(e) => setSel((s) => { const n = { ...s }; if (e.target.checked) n[i.serviceId] = left(i); else delete n[i.serviceId]; return n; })} /></td>
                  <td className="py-1.5">
                    <Link href={`/bookings/${i.bookingId}/ops`} className="font-mono text-xs hover:underline">{i.code}</Link> <span className="text-xs text-muted-foreground">{i.customer}</span>
                    <div>{i.description}{i.date && <span className="text-xs text-muted-foreground"> · {fmtDate(i.date)}</span>}</div>
                    {i.canPay === false && <div className="text-xs text-muted-foreground">{i.owner ? `${i.owner} phụ trách` : "Chưa phân công điều hành"}</div>}
                    {g.guideId && <Link href={`/bookings/${i.bookingId}/costs/guide/${g.guideId}`} className="text-xs text-primary hover:underline">Quyết toán guide</Link>}
                  </td>
                  <td className={cn("whitespace-nowrap", i.dueDate && i.dueDate < today && "font-medium text-rose-700")}>{fmtDate(i.dueDate)}</td>
                  <td className="text-right tabular-nums">{money(i.due)}</td>
                  <td className="text-right tabular-nums text-muted-foreground">{i.requested ? money(i.requested) : "—"}</td>
                  <td className="pr-4 text-right">
                    <MoneyInput aria-label={`Số tiền đề nghị ${i.description}`} className="ml-auto h-8 w-32 text-right" disabled={!on}
                      value={on ? String(sel[i.serviceId]) : ""} onChange={(v) => setSel((s) => ({ ...s, [i.serviceId]: Math.min(left(i), Number(v) || 0) }))} />
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {canPay && usable.length > 0 && (
        <div className="flex flex-wrap items-end gap-3 px-4">
          <div className="grid gap-1">
            <Label htmlFor={`k-${g.key}`}>Loại</Label>
            <select id={`k-${g.key}`} value={kind} onChange={(e) => pickKind(e.target.value as "DEPOSIT" | "FULL")} className="h-8 rounded-md border bg-card px-2 text-sm">
              <option value="FULL">Trả đủ</option><option value="DEPOSIT">Cọc{g.depositPct ? ` ${g.depositPct}%` : ""}</option>
            </select>
          </div>
          <div className="grid gap-1"><Label htmlFor={`h-${g.key}`}>Hạn thanh toán</Label><Input id={`h-${g.key}`} type="date" value={dueDate} onChange={(e) => setDueDate(e.target.value)} className="h-8" /></div>
          <div className="grid min-w-56 flex-1 gap-1"><Label htmlFor={`a-${g.key}`}>Link chứng từ</Label><Input id={`a-${g.key}`} value={attachment} onChange={(e) => setAttachment(e.target.value)} placeholder="https://…" className="h-8" /></div>
          <div className="grid min-w-56 flex-1 gap-1"><Label htmlFor={`n-${g.key}`}>Ghi chú cho kế toán</Label><Input id={`n-${g.key}`} value={note} onChange={(e) => setNote(e.target.value)} className="h-8" /></div>
          <Button
            disabled={pending || total <= 0}
            onClick={() => start(async () => {
              const items = Object.entries(sel).filter(([, a]) => a > 0).map(([serviceId, amount]) => ({ serviceId, amount }));
              const r = await createPaymentRequest({ items, kind, dueDate, note, attachment });
              if (r.error) toast.error(r.error);
              else { toast.success(`Đã gửi kế toán · ${money(total)}đ`); setSel({}); }
            })}
          >
            <Wallet /> Gửi kế toán {money(total)}đ
          </Button>
        </div>
      )}
    </CardContent>
  );
}

/** Tuổi nợ theo NCC: còn phải trả chia theo số ngày quá hạn — bấm tên để mở phần trả */
function AgingTable({ rows, onPick }: { rows: AgingRow[]; onPick: (key: string) => void }) {
  const tot = rows.reduce((t, r) => ({ notDue: t.notDue + r.notDue, d1_30: t.d1_30 + r.d1_30, d31_60: t.d31_60 + r.d31_60, d60: t.d60 + r.d60, total: t.total + r.total }), { notDue: 0, d1_30: 0, d31_60: 0, d60: 0, total: 0 });
  const cell = (v: number, cls?: string) => <td className={cn("px-2 py-1.5 text-right tabular-nums", v ? cls : "text-muted-foreground")}>{v ? money(v) : "—"}</td>;
  return (
    <Card className="gap-0 py-0">
      <div className="px-4 pt-3 text-sm font-medium">Tuổi nợ theo NCC</div>
      <div className="max-h-80 overflow-auto">
        <table className="w-full min-w-[40rem] text-sm">
          <thead className="sticky top-0 bg-card text-xs text-muted-foreground">
            <tr className="border-b"><th className="px-4 py-1.5 text-left font-normal">Nhà cung cấp</th><th className="px-2 text-right font-normal">Chưa đến hạn</th><th className="px-2 text-right font-normal">Quá 1–30 ngày</th><th className="px-2 text-right font-normal">31–60 ngày</th><th className="px-2 text-right font-normal">&gt; 60 ngày</th><th className="px-4 text-right font-normal">Tổng</th></tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.key} className="border-b last:border-0">
                <td className="px-4 py-1.5"><button type="button" onClick={() => onPick(r.key)} className="text-left hover:underline">{r.name}</button></td>
                {cell(r.notDue)}{cell(r.d1_30, "text-amber-700")}{cell(r.d31_60, "text-rose-700")}{cell(r.d60, "font-medium text-rose-700")}
                <td className="px-4 text-right font-medium tabular-nums">{money(r.total)}</td>
              </tr>
            ))}
          </tbody>
          <tfoot className="sticky bottom-0 bg-card font-medium">
            <tr className="border-t"><td className="px-4 py-1.5">Tổng</td>{cell(tot.notDue)}{cell(tot.d1_30)}{cell(tot.d31_60)}{cell(tot.d60)}<td className="px-4 text-right tabular-nums">{money(tot.total)}</td></tr>
          </tfoot>
        </table>
      </div>
    </Card>
  );
}
