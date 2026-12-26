"use client";

import Link from "next/link";
import { useState } from "react";
import { toast } from "sonner";
import { Copy } from "lucide-react";
import { UnverifiedBankConfirm } from "../bookings/[id]/ops/ops-actions";
import { FundSelect, type FundOption } from "@/components/fund-select";
import { usePayFund } from "@/components/use-pay-fund";
import { markOrdered, markPaid, rejectRequests } from "@/app/actions/payment-requests";
import { Input } from "@/components/ui/input";
import { todayISO } from "@/lib/domain/dates";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Textarea } from "@/components/ui/textarea";
import { useRun } from "@/components/use-run";
import { fmtDate } from "@/lib/domain/dates";
import { money } from "@/lib/format";
import { cn } from "@/lib/utils";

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

export interface RequestRow {
  id: string; status: "PENDING" | "ORDERED" | "PAID" | "REJECTED"; statusLabel: string; kind: string; payee: string; supplierId?: string;
  bank?: string; bankFull?: string; accountNo?: string; unverified: boolean; bookings: { id: string; href: string; no: string; customer: string; cancelled: boolean }[]; services: string[];
  /** Nơi nhận tiền ghi trên đề nghị (khách, guide) */
  payeeInfo?: string; needPayee: boolean;
  /** Tiền trả trước còn ở NCC này */
  prepaid?: FundOption;
  /** Khoản không nên chi nữa: dịch vụ / booking đã huỷ sau khi gửi đề nghị */
  dead: string[]; amount: number; original?: string;
  due?: string; overdue: boolean; by?: string; requestedAt: string; attachments: string[]; note?: string; reason?: string; paidDate?: string; doneAt: string;
}

const EMPTY: Record<"order" | "bank" | "done", string> = { order: "Không có đề nghị nào chờ lập lệnh.", bank: "Không có lệnh nào chờ ngân hàng duyệt.", done: "Chưa có đề nghị nào xong trong 60 ngày qua." };

/** Đề nghị chi theo bước (D26): NCC, tạm ứng / chi bù guide, hoàn tiền khách */
export function RequestTable({ stage, rows, funds }: { stage: "order" | "bank" | "done"; rows: RequestRow[]; funds?: FundOption[] }) {
  const s = useSelection(rows.map((r) => r.id));
  const [pending, start] = useRun();
  const [paidOpen, setPaidOpen] = useState(false);
  const [date, setDate] = useState(todayISO());
  const [lastFund, setAccount] = usePayFund(funds);
  const [rejectOpen, setRejectOpen] = useState(false);
  const [reason, setReason] = useState("");
  const [orderOpen, setOrderOpen] = useState(false);
  const [checked, setChecked] = useState(false);
  const pick = stage !== "done";
  const picked = rows.filter((r) => s.sel.has(r.id));
  const total = picked.reduce((t, r) => t + r.amount, 0);
  if (rows.length === 0) return <p className="py-10 text-center text-sm text-muted-foreground">{EMPTY[stage]}</p>;
  const run = (f: () => Promise<{ error?: string; count?: number }>, ok: string, after?: () => void) => start(async () => {
    const r = await f();
    if (r.error) toast.error(r.error); else { toast.success(ok.replace("{n}", String(r.count ?? 0))); s.clear(); after?.(); }
  });
  const risky = [...new Set(picked.filter((r) => r.unverified).map((r) => r.payee))], unverified = picked.filter((r) => r.unverified).length;
  const dead = picked.flatMap((r) => r.dead);
  // Cùng 1 NCC còn tiền trả trước → chọn trừ vào đó thay vì chuyển khoản
  const prepaid = picked.length && picked.every((r) => r.prepaid && r.prepaid.id === picked[0].prepaid?.id) ? picked[0].prepaid : undefined;
  const payFunds = prepaid ? [prepaid, ...(funds ?? [])] : funds;
  const account = payFunds?.some((x) => x.id === lastFund) ? lastFund : "";
  const order = () => run(() => markOrdered([...s.sel], { confirmUnverified: checked }), "Đã chuyển {n} đề nghị sang chờ ngân hàng duyệt", () => { setOrderOpen(false); setChecked(false); });
  const cells = (r: RequestRow) => ({
    tick: <input type="checkbox" aria-label={`Chọn ${r.payee} ${money(r.amount)}`} checked={s.sel.has(r.id)} onChange={() => s.toggle(r.id)} className="size-4 accent-primary" />,
    payee: (
      <>
        {r.supplierId ? <Link href={`/suppliers/${r.supplierId}`} className="font-medium hover:underline">{r.payee}</Link> : <span className="font-medium">{r.payee}</span>}
        <span className="ml-1.5 text-xs text-muted-foreground">{r.kind}</span>
        {r.bank ? <div className="flex items-center gap-1 text-xs text-muted-foreground" title={r.bankFull}>{r.bank}{r.accountNo && <CopyNo value={r.accountNo} />}</div> : r.payeeInfo ? <div className="flex max-w-56 items-start gap-1 text-xs whitespace-normal text-muted-foreground">{r.payeeInfo}<CopyNo value={r.payeeInfo} /></div> : <div className="text-xs text-rose-700">{r.needPayee ? "Chưa ghi nơi nhận tiền" : "Chưa có tài khoản nhận"}</div>}
        {r.prepaid && stage !== "done" && <div className="text-xs text-emerald-700">Trả trước còn {money(r.prepaid.balance)}</div>}
        {r.unverified && r.bank && <div className="text-xs text-amber-700">TK chưa xác minh</div>}
      </>
    ),
    what: (
      <>
        {r.bookings.map((b) => (
          <Link key={b.id} href={b.href} className="mr-2 inline-block hover:underline"><span className="font-mono text-xs">{b.no}</span> <span className="text-xs text-muted-foreground">{b.customer}</span>{b.cancelled && <span className="text-xs text-rose-700"> · booking huỷ</span>}</Link>
        ))}
        {r.dead.map((x) => <div key={x} className="text-xs font-medium text-rose-700">{x}</div>)}
        {r.services.length > 0 && <div className="max-w-80 truncate text-xs text-muted-foreground" title={r.services.join(" · ")}>{r.services.join(" · ")}</div>}
        {r.note && <div className="max-w-80 truncate text-xs text-muted-foreground" title={r.note}>{r.note}</div>}
        {r.attachments.map((a, i) => <a key={i} href={a} target="_blank" rel="noreferrer" className="mr-2 text-xs text-primary hover:underline">Chứng từ{r.attachments.length > 1 ? ` ${i + 1}` : ""}</a>)}
      </>
    ),
    amount: <>{money(r.amount)}{r.original && <div className="text-xs font-normal text-muted-foreground">{r.original}</div>}</>,
    when: stage === "done"
      ? <><span className={r.status === "REJECTED" ? "text-rose-700" : undefined}>{r.statusLabel}</span> <span className="text-xs text-muted-foreground">{fmtDate(r.paidDate ?? r.doneAt)}</span>{r.reason && <span className="block max-w-56 truncate text-xs text-muted-foreground" title={r.reason}>{r.reason}</span>}</>
      : r.due ? <span className={r.overdue ? "font-medium text-rose-700" : undefined}>{fmtDate(r.due)}</span> : <>—</>,
  });
  return (
    <div className="space-y-3">
      <p className="text-sm text-muted-foreground">{rows.length} đề nghị · {money(rows.reduce((t, r) => t + r.amount, 0))}đ{rows.some((r) => r.overdue) && <span className="text-rose-700"> · {rows.filter((r) => r.overdue).length} quá hạn</span>}</p>
      {pick && s.sel.size > 0 && (
        <div className="sticky top-14 z-10 md:top-28 flex flex-wrap items-center gap-2 rounded-lg bg-muted px-3 py-2">
          <span className="text-sm"><b>{s.sel.size}</b> đề nghị · {money(total)}đ</span>
          {unverified > 0 && <span className="text-xs text-amber-700">{unverified} TK chưa xác minh</span>}
          {dead.length > 0 && <span className="text-xs text-rose-700">{dead.length} khoản đã huỷ</span>}
          <span className="flex-1" />
          <Button size="sm" variant="ghost" disabled={pending} onClick={() => setRejectOpen(true)}>Từ chối</Button>
          {stage === "order" && <Button size="sm" disabled={pending} onClick={() => (risky.length ? setOrderOpen(true) : order())}>Đã lập lệnh</Button>}
          {stage === "bank" && <Button size="sm" disabled={pending} onClick={() => setPaidOpen(true)}>Đã chi</Button>}
        </div>
      )}
      {/* Điện thoại: mỗi đề nghị một thẻ, số tiền luôn thấy */}
      <div className="divide-y rounded-lg border bg-card sm:hidden">
        {rows.map((r) => {
          const c = cells(r);
          return (
            <div key={r.id} className={cn("flex gap-2.5 p-3 text-sm", s.sel.has(r.id) && "bg-primary/5")}>
              {pick && <div className="pt-0.5">{c.tick}</div>}
              <div className="min-w-0 flex-1 space-y-1">
                <div className="flex justify-between gap-3"><div className="min-w-0">{c.payee}</div><div className="text-right font-medium whitespace-nowrap tabular-nums">{c.amount}</div></div>
                <div>{c.what}</div>
                <div className="text-xs text-muted-foreground">{stage === "done" ? c.when : <>Hạn {c.when}</>} · {r.by ?? "—"}</div>
              </div>
            </div>
          );
        })}
      </div>
      <div className="relative hidden overflow-x-auto rounded-lg border bg-card sm:block">
        <table className="w-full min-w-[860px] text-sm [&_td]:px-2 [&_th]:px-2 [&_th]:whitespace-nowrap">
          <thead className="text-left text-xs text-muted-foreground">
            <tr className="border-b">
              {pick && <th className="w-8 py-2 pl-2"><input type="checkbox" aria-label="Chọn tất cả" checked={s.sel.size === rows.length} onChange={(e) => s.all(e.target.checked)} className="size-4 accent-primary" /></th>}
              <th className="py-2 font-medium">Người nhận</th>
              <th className="py-2 font-medium">Booking · dịch vụ</th>
              <th className="py-2 text-right font-medium">Số tiền</th>
              <th className="py-2 font-medium">{stage === "done" ? "Kết quả" : "Hạn"}</th>
              <th className="py-2 pr-2 font-medium">Người đề nghị</th>
            </tr>
          </thead>
          <tbody className="divide-y">
            {rows.map((r) => {
              const c = cells(r);
              return (
                <tr key={r.id} className={s.sel.has(r.id) ? "bg-primary/5" : undefined}>
                  {pick && <td className="py-2 pl-2 align-top">{c.tick}</td>}
                  <td className="py-2 align-top">{c.payee}</td>
                  <td className="py-2 align-top">{c.what}</td>
                  <td className="py-2 text-right align-top tabular-nums">{c.amount}</td>
                  <td className="py-2 align-top whitespace-nowrap">{c.when}</td>
                  <td className="py-2 pr-2 align-top">{r.by ?? "—"}<div className="text-xs text-muted-foreground">{fmtDate(r.requestedAt)}</div></td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <Dialog open={paidOpen} onOpenChange={setPaidOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Đã chi</DialogTitle>
            <DialogDescription>{s.sel.size} đề nghị · {money(total)}đ — ghi vào sổ chi theo từng booking.</DialogDescription>
          </DialogHeader>
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="grid gap-1 text-sm">Ngày chi<Input type="date" value={date} max={todayISO()} onChange={(e) => setDate(e.target.value)} /></label>
            <FundSelect funds={payFunds} label="Quỹ chi" value={account} onChange={setAccount} required currency="VND" spend={total} />
          </div>
          {dead.length > 0 && <p className="rounded-lg bg-rose-50 px-3 py-2 text-sm text-rose-800">{dead.join(" · ")}. Chỉ ghi nếu tiền đã đi: khoản này thành tiền trả thừa, phải đòi NCC hoàn. Tiền chưa đi thì đóng hộp thoại và bấm Từ chối.</p>}
          <DialogFooter><Button disabled={pending || !date || (!!funds?.length && !account)} variant={dead.length ? "destructive" : "default"} onClick={() => run(() => markPaid([...s.sel], { date, accountId: account }, dead.length > 0), "Đã ghi chi {n} đề nghị", () => setPaidOpen(false))}>{dead.length ? "Tiền đã đi, ghi đã chi" : "Ghi đã chi"}</Button></DialogFooter>
        </DialogContent>
      </Dialog>
      <Dialog open={orderOpen} onOpenChange={(o) => { setOrderOpen(o); if (!o) setChecked(false); }}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Đã lập lệnh</DialogTitle>
            <DialogDescription>{s.sel.size} đề nghị · {money(total)}đ — tài khoản chưa xác minh: {risky.join(", ")}</DialogDescription>
          </DialogHeader>
          <UnverifiedBankConfirm checked={checked} onChange={setChecked} />
          <DialogFooter><Button disabled={pending || !checked} onClick={order}>Đã lập lệnh</Button></DialogFooter>
        </DialogContent>
      </Dialog>
      <Dialog open={rejectOpen} onOpenChange={setRejectOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Từ chối đề nghị</DialogTitle>
            <DialogDescription>{s.sel.size} đề nghị · người đề nghị nhận thông báo kèm lý do.</DialogDescription>
          </DialogHeader>
          <Textarea aria-label="Lý do" rows={3} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Ví dụ: thiếu hoá đơn, sai số tài khoản…" />
          <DialogFooter><Button disabled={pending || !reason.trim()} onClick={() => run(() => rejectRequests([...s.sel], reason), "Đã từ chối {n} đề nghị", () => { setRejectOpen(false); setReason(""); })}>Từ chối</Button></DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

/** Chép số tài khoản đầy đủ (bảng chỉ hiện 4 số cuối) */
function CopyNo({ value }: { value: string }) {
  return (
    <button type="button" aria-label="Chép" title="Chép" className="rounded p-0.5 hover:bg-muted hover:text-foreground"
      onClick={() => navigator.clipboard.writeText(value).then(() => toast.success("Đã chép"), () => toast.error("Không chép được"))}>
      <Copy className="size-3" />
    </button>
  );
}
