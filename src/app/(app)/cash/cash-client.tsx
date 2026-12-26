"use client";

import Link from "next/link";
import { useEffect, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Banknote, Copy, Search } from "lucide-react";
import { AddPaymentDialog } from "../bookings/[id]/booking-actions";
import type { FundOption } from "@/components/fund-select";
import { confirmCustomerPayments, flagCustomerPayments } from "@/app/actions/payment-confirm";
import { markOrdered, markPaid, rejectRequests } from "@/app/actions/payment-requests";
import { Input } from "@/components/ui/input";
import { todayISO } from "@/lib/domain/dates";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Textarea } from "@/components/ui/textarea";
import { fmtDate } from "@/lib/domain/dates";
import { cn } from "@/lib/utils";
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
  const [run, setRun] = useState(false);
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
      <div className="flex flex-wrap items-center gap-2">
        <p className="flex-1 text-sm text-muted-foreground">{rows.length} khoản · {money(rows.reduce((t, r) => t + r.amount, 0))}đ</p>
        <Button size="sm" variant="outline" onClick={() => setRun(true)}>Xử lý lần lượt</Button>
      </div>
      {run && <IncomingRunner rows={rows} accounts={accounts} onClose={() => setRun(false)} />}
      {s.sel.size > 0 && (
        <div className="sticky top-28 z-10 flex flex-wrap items-center gap-2 rounded-lg bg-muted px-3 py-2">
          <span className="text-sm"><b>{s.sel.size}</b> khoản · {money(total)}đ</span>
          <span className="flex-1" />
          {needAccount && (
            <select aria-label="Quỹ nhận" value={account} onChange={(e) => setAccount(e.target.value)} className="h-8 rounded-md border bg-card px-2 text-sm">
              <option value="">Quỹ nhận…</option>
              {accounts.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
            </select>
          )}
          <Button size="sm" variant="ghost" disabled={pending} onClick={() => setFlagOpen(true)}>Chưa thấy tiền</Button>
          <Button size="sm" disabled={pending} onClick={confirm}>Xác nhận tiền về</Button>
        </div>
      )}
      <div className="overflow-x-auto rounded-lg border">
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
                  <Link href={`/bookings/${r.bookingId}/payments`} className="font-medium hover:underline">{r.customer}</Link>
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

export interface RequestRow {
  id: string; status: "PENDING" | "ORDERED" | "PAID" | "REJECTED"; statusLabel: string; kind: string; payee: string; supplierId?: string;
  bank?: string; bankFull?: string; accountNo?: string; unverified: boolean; bookings: { id: string; no: string; customer: string; cancelled: boolean }[]; services: string[];
  /** Khoản không nên chi nữa: dịch vụ / booking đã huỷ sau khi gửi đề nghị */
  dead: string[]; amount: number;
  due?: string; overdue: boolean; by?: string; requestedAt: string; attachments: string[]; note?: string; reason?: string; paidDate?: string; doneAt: string;
}

const EMPTY: Record<"order" | "bank" | "done", string> = { order: "Không có đề nghị nào chờ lập lệnh.", bank: "Không có lệnh nào chờ ngân hàng duyệt.", done: "Chưa có đề nghị nào xong trong 60 ngày qua." };

/** Đề nghị thanh toán NCC / tạm ứng guide theo bước (D26) */
export function RequestTable({ stage, rows, accounts }: { stage: "order" | "bank" | "done"; rows: RequestRow[]; accounts: { id: string; name: string }[] }) {
  const s = useSelection(rows.map((r) => r.id));
  const [pending, start] = useTransition();
  const [paidOpen, setPaidOpen] = useState(false);
  const [date, setDate] = useState(todayISO());
  const [account, setAccount] = useState("");
  const [rejectOpen, setRejectOpen] = useState(false);
  const [reason, setReason] = useState("");
  const pick = stage !== "done";
  const picked = rows.filter((r) => s.sel.has(r.id));
  const total = picked.reduce((t, r) => t + r.amount, 0);
  if (rows.length === 0) return <p className="py-10 text-center text-sm text-muted-foreground">{EMPTY[stage]}</p>;
  const run = (f: () => Promise<{ error?: string; count?: number }>, ok: string, after?: () => void) => start(async () => {
    const r = await f();
    if (r.error) toast.error(r.error); else { toast.success(ok.replace("{n}", String(r.count ?? 0))); s.clear(); after?.(); }
  });
  const unverified = picked.filter((r) => r.unverified).length;
  const dead = picked.flatMap((r) => r.dead);
  return (
    <div className="space-y-3">
      <p className="text-sm text-muted-foreground">{rows.length} đề nghị · {money(rows.reduce((t, r) => t + r.amount, 0))}đ{rows.some((r) => r.overdue) && <span className="text-rose-700"> · {rows.filter((r) => r.overdue).length} quá hạn</span>}</p>
      {pick && s.sel.size > 0 && (
        <div className="sticky top-28 z-10 flex flex-wrap items-center gap-2 rounded-lg bg-muted px-3 py-2">
          <span className="text-sm"><b>{s.sel.size}</b> đề nghị · {money(total)}đ</span>
          {unverified > 0 && <span className="text-xs text-amber-700">{unverified} TK chưa xác minh</span>}
          {dead.length > 0 && <span className="text-xs text-rose-700">{dead.length} khoản đã huỷ</span>}
          <span className="flex-1" />
          <Button size="sm" variant="ghost" disabled={pending} onClick={() => setRejectOpen(true)}>Từ chối</Button>
          {stage === "order" && <Button size="sm" disabled={pending} onClick={() => run(() => markOrdered([...s.sel]), "Đã chuyển {n} đề nghị sang chờ ngân hàng duyệt")}>Đã lập lệnh</Button>}
          {stage === "bank" && <Button size="sm" disabled={pending} onClick={() => setPaidOpen(true)}>Đã chi</Button>}
        </div>
      )}
      <div className="overflow-x-auto rounded-lg border">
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
            {rows.map((r) => (
              <tr key={r.id} className={s.sel.has(r.id) ? "bg-primary/5" : undefined}>
                {pick && <td className="py-2 pl-2 align-top"><input type="checkbox" aria-label={`Chọn ${r.payee} ${money(r.amount)}`} checked={s.sel.has(r.id)} onChange={() => s.toggle(r.id)} className="size-4 accent-primary" /></td>}
                <td className="py-2 align-top">
                  {r.supplierId ? <Link href={`/suppliers/${r.supplierId}`} className="font-medium hover:underline">{r.payee}</Link> : <span className="font-medium">{r.payee}</span>}
                  <span className="ml-1.5 text-xs text-muted-foreground">{r.kind}</span>
                  {r.bank ? <div className="flex items-center gap-1 text-xs text-muted-foreground" title={r.bankFull}>{r.bank}{r.accountNo && <CopyNo value={r.accountNo} />}</div> : r.supplierId && <div className="text-xs text-rose-700">Chưa có tài khoản nhận</div>}
                  {r.unverified && r.bank && <div className="text-xs text-amber-700">TK chưa xác minh</div>}
                </td>
                <td className="py-2 align-top">
                  {r.bookings.map((b) => (
                    <Link key={b.id} href={`/bookings/${b.id}/costs`} className="mr-2 inline-block hover:underline"><span className="font-mono text-xs">{b.no}</span> <span className="text-xs text-muted-foreground">{b.customer}</span>{b.cancelled && <span className="text-xs text-rose-700"> · booking huỷ</span>}</Link>
                  ))}
                  {r.dead.map((x) => <div key={x} className="text-xs font-medium text-rose-700">{x}</div>)}
                  {r.services.length > 0 && <div className="max-w-80 truncate text-xs text-muted-foreground" title={r.services.join(" · ")}>{r.services.join(" · ")}</div>}
                  {r.note && <div className="max-w-80 truncate text-xs text-muted-foreground" title={r.note}>{r.note}</div>}
                  {r.attachments.map((a, i) => <a key={i} href={a} target="_blank" rel="noreferrer" className="mr-2 text-xs text-primary hover:underline">Chứng từ{r.attachments.length > 1 ? ` ${i + 1}` : ""}</a>)}
                </td>
                <td className="py-2 text-right align-top tabular-nums">{money(r.amount)}</td>
                <td className="py-2 align-top whitespace-nowrap">
                  {stage === "done"
                    ? <><span className={r.status === "REJECTED" ? "text-rose-700" : undefined}>{r.statusLabel}</span> <span className="text-xs text-muted-foreground">{fmtDate(r.paidDate ?? r.doneAt)}</span>{r.reason && <div className="max-w-56 truncate text-xs text-muted-foreground" title={r.reason}>{r.reason}</div>}</>
                    : r.due ? <span className={r.overdue ? "font-medium text-rose-700" : undefined}>{fmtDate(r.due)}</span> : "—"}
                </td>
                <td className="py-2 pr-2 align-top">{r.by ?? "—"}<div className="text-xs text-muted-foreground">{fmtDate(r.requestedAt)}</div></td>
              </tr>
            ))}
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
            <label className="grid gap-1 text-sm">Ngày chi<Input type="date" value={date} onChange={(e) => setDate(e.target.value)} /></label>
            {accounts.length > 0 && (
              <label className="grid gap-1 text-sm">Quỹ chi
                <select value={account} onChange={(e) => setAccount(e.target.value)} className="h-9 rounded-md border bg-card px-2 text-sm">
                  <option value="">Chưa chọn</option>
                  {accounts.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
                </select>
              </label>
            )}
          </div>
          {dead.length > 0 && <p className="rounded-lg bg-rose-50 px-3 py-2 text-sm text-rose-800">{dead.join(" · ")}. Chỉ ghi nếu tiền đã đi: khoản này thành tiền trả thừa, phải đòi NCC hoàn. Tiền chưa đi thì đóng hộp thoại và bấm Từ chối.</p>}
          <DialogFooter><Button disabled={pending || !date} variant={dead.length ? "destructive" : "default"} onClick={() => run(() => markPaid([...s.sel], { date, accountId: account }, dead.length > 0), "Đã ghi chi {n} đề nghị", () => setPaidOpen(false))}>{dead.length ? "Tiền đã đi, ghi đã chi" : "Ghi đã chi"}</Button></DialogFooter>
        </DialogContent>
      </Dialog>
      <Dialog open={rejectOpen} onOpenChange={setRejectOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Từ chối đề nghị</DialogTitle>
            <DialogDescription>{s.sel.size} đề nghị · điều hành sẽ nhận thông báo kèm lý do.</DialogDescription>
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
    <button type="button" aria-label="Chép số tài khoản" title="Chép số tài khoản" className="rounded p-0.5 hover:bg-muted hover:text-foreground"
      onClick={() => navigator.clipboard.writeText(value).then(() => toast.success("Đã chép số tài khoản"), () => toast.error("Không chép được"))}>
      <Copy className="size-3" />
    </button>
  );
}

export interface PickBooking { id: string; no: string; code?: string; customer: string; start: string; receivable: number; invoices: { id: string; label: string }[]; /** Tỷ giá của booking tính bằng USD (db/0150) */ fxRate?: number }

/** Thu chi: ghi tiền khách về — chọn booking (số booking / tên khách / code) rồi điền như ở booking › Thu */
export function RecordIncomeButton({ bookings, methods, usdRate, today, funds, open, onOpenChange }: {
  bookings: PickBooking[]; methods: string[]; usdRate: number; today: string; funds?: FundOption[];
  /** Điều khiển từ ngoài (thao tác nhanh ở thanh trên) — khi có thì không hiện nút */
  open?: boolean; onOpenChange?: (o: boolean) => void;
}) {
  const [pickOpenOwn, setPickOpenOwn] = useState(false);
  const pickOpen = open ?? pickOpenOwn;
  const setPickOpen = (o: boolean) => (onOpenChange ? onOpenChange(o) : setPickOpenOwn(o));
  const [q, setQ] = useState("");
  const [b, setB] = useState<PickBooking | null>(null);
  const norm = (x: string) => x.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
  const nq = norm(q.trim());
  const list = (nq ? bookings.filter((x) => norm(`${x.no} ${x.code ?? ""} ${x.customer}`).includes(nq)) : bookings.filter((x) => x.receivable > 0)).slice(0, 30);
  return (
    <>
      {open === undefined && <Button size="sm" onClick={() => { setQ(""); setPickOpen(true); }}><Banknote /> Ghi tiền về</Button>}
      <Dialog open={pickOpen} onOpenChange={setPickOpen}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>Ghi tiền về · chọn booking</DialogTitle>
            <DialogDescription>Kế toán ghi thì tính ngay vào đã thu và quỹ.</DialogDescription>
          </DialogHeader>
          <div className="relative">
            <Search className="pointer-events-none absolute top-2.5 left-2.5 size-4 text-muted-foreground" />
            <Input autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder="Số booking, tên khách, code…" className="pl-8" aria-label="Tìm booking" />
          </div>
          {!nq && <p className="text-xs text-muted-foreground">Booking còn phải thu</p>}
          <ul className="max-h-80 divide-y overflow-y-auto rounded-lg border text-sm">
            {list.length === 0 && <li className="px-3 py-6 text-center text-muted-foreground">Không có booking nào khớp</li>}
            {list.map((x) => (
              <li key={x.id}>
                <button type="button" className="flex w-full items-center justify-between gap-3 px-3 py-2 text-left hover:bg-muted" onClick={() => { setB(x); setPickOpen(false); }}>
                  <span className="min-w-0">
                    <span className="font-mono text-xs">{x.no}</span> <span className="font-medium">{x.customer}</span>
                    <span className="block truncate text-xs text-muted-foreground">{x.code ? `${x.code} · ` : ""}đi {fmtDate(x.start)}</span>
                  </span>
                  <span className={cn("shrink-0 text-xs tabular-nums", x.receivable > 0 ? "text-amber-700" : "text-muted-foreground")}>{x.receivable > 0 ? `còn ${money(x.receivable)}` : "đã thu đủ"}</span>
                </button>
              </li>
            ))}
          </ul>
        </DialogContent>
      </Dialog>
      {b && (
        <AddPaymentDialog
          key={b.id}
          id={b.id}
          open
          onOpenChange={(o) => { if (!o) setB(null); }}
          methods={methods}
          usdRate={b.fxRate ?? usdRate}
          today={today}
          invoices={b.invoices}
          preset={b.invoices.length === 1 ? { invoiceId: b.invoices[0].id } : undefined}
          funds={funds}
          head={
            <div className="flex items-center justify-between gap-2 rounded-lg bg-muted px-3 py-2 text-sm">
              <span><span className="font-mono text-xs">{b.no}</span> <b>{b.customer}</b>{b.receivable > 0 && <span className="text-muted-foreground"> · còn {money(b.receivable)}</span>}</span>
              <Button type="button" size="sm" variant="ghost" className="h-7" onClick={() => { setB(null); setPickOpen(true); }}>Đổi</Button>
            </div>
          }
        />
      )}
    </>
  );
}

/**
 * Chế độ xử lý liên tục (giao diện mới, docs/UX-PLAN.md 1.7): từng khoản một — Xác nhận (Y) · Chưa thấy tiền (N) · Bỏ qua (→);
 * xong khoản này tự sang khoản kế, không phải quay lại danh sách.
 */
function IncomingRunner({ rows, accounts, onClose }: { rows: IncomingRow[]; accounts: { id: string; name: string }[]; onClose: () => void }) {
  const router = useRouter();
  const [i, setI] = useState(0);
  const [done, setDone] = useState(0);
  const [account, setAccount] = useState("");
  const [flagging, setFlagging] = useState(false);
  const [reason, setReason] = useState("");
  const [pending, start] = useTransition();
  const r = rows[i];
  const next = () => { setFlagging(false); setReason(""); setI((x) => x + 1); };
  const finish = () => { onClose(); router.refresh(); };
  const confirm = () => r && start(async () => {
    const x = await confirmCustomerPayments([r.id], account || undefined);
    if (x.error) toast.error(x.error); else { setDone((d) => d + 1); next(); }
  });
  const flag = () => r && reason.trim() && start(async () => {
    const x = await flagCustomerPayments([r.id], reason);
    if (x.error) toast.error(x.error); else { toast.success("Đã báo sales"); setDone((d) => d + 1); next(); }
  });
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!r || flagging || pending || (e.target as HTMLElement).closest("input,textarea,select")) return;
      if (e.key === "y" || e.key === "Y") { e.preventDefault(); confirm(); }
      if (e.key === "n" || e.key === "N") { e.preventDefault(); setFlagging(true); }
      if (e.key === "ArrowRight") { e.preventDefault(); next(); }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });
  return (
    <Dialog open onOpenChange={(o) => !o && finish()}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Xác nhận tiền về · {Math.min(i + 1, rows.length)} / {rows.length}</DialogTitle>
          <DialogDescription>Đối chiếu sao kê rồi xác nhận từng khoản.</DialogDescription>
        </DialogHeader>
        <div className="h-1 overflow-hidden rounded bg-muted"><div className="h-full bg-primary transition-all" style={{ width: `${(Math.min(i, rows.length) / rows.length) * 100}%` }} /></div>
        {r ? (
          <div className="space-y-3">
            <div className="text-xs text-muted-foreground">{r.by ? `${r.by} ghi` : "Ghi"} · {fmtDate(r.date)}{r.method ? ` · ${r.method}` : ""}</div>
            <div className="text-3xl font-semibold tabular-nums">{money(r.amount)}đ{r.original && <span className="ml-2 text-base font-normal text-muted-foreground">{r.original}</span>}</div>
            <div className="text-sm"><b>{r.customer}</b> <span className="font-mono text-xs text-muted-foreground">{r.bookingNo}</span> · {r.kind}{r.invoice && <span className="ml-1 font-mono text-xs text-muted-foreground">{r.invoice}</span>}</div>
            {r.note && <div className="text-sm text-muted-foreground">{r.note}</div>}
            {r.flag && <div className="text-sm text-rose-700">Đã báo chưa thấy tiền: {r.flag}</div>}
            {!r.hasAccount && accounts.length > 0 && (
              <select aria-label="Quỹ nhận" value={account} onChange={(e) => setAccount(e.target.value)} className="h-9 w-full rounded-md border bg-card px-2 text-sm">
                <option value="">Quỹ nhận…</option>
                {accounts.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
              </select>
            )}
            {flagging ? (
              <div className="space-y-2">
                <Textarea aria-label="Lý do" rows={2} autoFocus value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Ví dụ: sao kê chưa có khoản này, sai số tiền…" />
                <div className="flex justify-end gap-2"><Button variant="ghost" onClick={() => setFlagging(false)}>Thôi</Button><Button disabled={pending || !reason.trim()} onClick={flag}>Báo sales</Button></div>
              </div>
            ) : (
              <div className="flex flex-wrap gap-2">
                <Button disabled={pending} onClick={confirm}>Xác nhận <kbd className="ml-1 rounded border border-current/30 px-1 text-[10px]">Y</kbd></Button>
                <Button variant="outline" disabled={pending} onClick={() => setFlagging(true)}>Chưa thấy tiền <kbd className="ml-1 rounded border px-1 text-[10px]">N</kbd></Button>
                <Button variant="ghost" disabled={pending} onClick={next}>Bỏ qua <kbd className="ml-1 rounded border px-1 text-[10px]">→</kbd></Button>
              </div>
            )}
          </div>
        ) : (
          <div className="space-y-3 py-4 text-center">
            <p className="text-lg font-semibold">Xong {done} / {rows.length} khoản</p>
            <Button onClick={finish}>Đóng</Button>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
