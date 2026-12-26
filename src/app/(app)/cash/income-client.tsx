"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Banknote, Search } from "lucide-react";
import { confirmCustomerPayments, flagCustomerPayments } from "@/app/actions/payment-confirm";
import { Field } from "@/components/form-field";
import { FundSelect, suggestFund, type FundOption } from "@/components/fund-select";
import { MoneyInput } from "@/components/money-input";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { useRun } from "@/components/use-run";
import { fmtDate } from "@/lib/domain/dates";
import { money, moneyCur } from "@/lib/format";
import { textMatcher } from "@/lib/search-text";
import { cn } from "@/lib/utils";
import { AddPaymentDialog, type PaymentFormProps } from "../bookings/[id]/booking-actions";
import { useSelection } from "./cash-client";

/** Tiền vào do sales / điều hành báo (tiền khách, NCC hoàn, guide hoàn ứng), chờ Kế toán xác nhận */
export interface IncomingRow {
  id: string; href: string; bookingId: string; bookingNo: string; customer: string; date: string;
  /** VND theo tỷ giá người ghi */
  amount: number;
  currency: "VND" | "USD";
  /** Số tiền theo tiền tệ khách trả */
  value: number;
  fxRate?: number;
  /** Tiền khách; không thì NCC hoàn / guide hoàn ứng */
  fromCustomer: boolean;
  /** NCC · dịch vụ, tên guide */
  detail?: string;
  /** Tiền không về quỹ công ty: guide thu hộ, NCC giữ lại trừ kỳ sau → không chọn quỹ */
  heldBy?: string;
  kind: string; invoice?: string; method?: string; by?: string; accountId?: string; flag?: string; note?: string;
  /** Các khoản đang chờ của booking vượt số khách còn phải trả bao nhiêu (VND), 0 = không vượt */
  over: number;
}

const overText = (n: number) => `Vượt số khách còn phải trả ${money(n)}đ, có thể ghi trùng`;
const sum = (rows: IncomingRow[]) => rows.reduce((t, r) => t + r.amount, 0);

export function IncomingTable({ rows, funds, today }: { rows: IncomingRow[]; funds?: FundOption[]; today: string }) {
  const s = useSelection(rows.map((r) => r.id));
  const [pending, start] = useRun();
  const [fundOf, setFundOf] = useState<Record<string, string>>({});
  const [flagOpen, setFlagOpen] = useState(false);
  const [reason, setReason] = useState("");
  const [queue, setQueue] = useState<IncomingRow[]>();
  const picked = rows.filter((r) => s.sel.has(r.id));
  const fund = (r: IncomingRow) => fundOf[r.id] ?? r.accountId ?? suggestFund(funds, r.method, r.currency)?.id ?? "";
  const missing = funds?.length ? picked.filter((r) => !r.heldBy && !fund(r)) : [];
  // Hàng đợi chốt lúc mở: xác nhận xong một khoản thì `rows` ngắn đi, không được làm nhảy thứ tự đang duyệt
  const runner = queue && <IncomingRunner queue={queue} funds={funds} today={today} onClose={() => setQueue(undefined)} />;
  // `runner` luôn ở cùng vị trí: xác nhận khoản cuối thì bảng rỗng nhưng hộp thoại đang mở không bị dựng lại từ đầu
  if (rows.length === 0) return <div className="space-y-3">{runner}<p className="py-10 text-center text-sm text-muted-foreground">Không có khoản nào chờ xác nhận.</p></div>;
  const confirm = () => start(async () => {
    const r = await confirmCustomerPayments(picked.map((x) => ({ id: x.id, accountId: (!x.heldBy && fund(x)) || undefined })));
    if (r.error) toast.error(r.error); else { toast.success(`Đã xác nhận ${r.count} khoản`); s.clear(); }
  });
  const flag = () => start(async () => {
    const r = await flagCustomerPayments([...s.sel], reason);
    if (r.error) toast.error(r.error); else { toast.success("Đã báo người ghi"); s.clear(); setFlagOpen(false); setReason(""); }
  });
  const cells = (r: IncomingRow) => ({
    tick: <input type="checkbox" aria-label={`Chọn ${r.bookingNo} ${money(r.amount)}`} checked={s.sel.has(r.id)} onChange={() => s.toggle(r.id)} className="size-4 accent-primary" />,
    who: <><Link href={r.href} className="font-medium hover:underline">{r.customer}</Link><div className="font-mono text-xs text-muted-foreground">{r.bookingNo}</div></>,
    what: (
      <>
        {r.kind}{r.invoice && <span className="ml-1 font-mono text-xs text-muted-foreground">{r.invoice}</span>}
        {r.detail && <div className="max-w-64 truncate text-xs text-muted-foreground" title={r.detail}>{r.detail}</div>}
        {r.flag && <div className="text-xs text-rose-700">Chưa thấy tiền: {r.flag}</div>}
        {r.over > 0 && <div className="text-xs text-amber-700">{overText(r.over)}</div>}
        {r.note && <div className="max-w-64 truncate text-xs text-muted-foreground" title={r.note}>{r.note}</div>}
      </>
    ),
    amount: <>{moneyCur(r.value, r.currency)}{r.currency === "USD" && <div className="text-xs font-normal text-muted-foreground">{money(r.amount)}đ</div>}</>,
    fund: r.heldBy ? <span className="text-xs text-muted-foreground">{r.heldBy}</span> : <FundPicker funds={funds ?? []} value={fund(r)} onChange={(v) => setFundOf((x) => ({ ...x, [r.id]: v }))} currency={r.currency} label={`Quỹ ${r.bookingNo}`} />,
    check: <Button size="sm" variant="outline" className="h-7" onClick={() => setQueue([r])}>Đối chiếu</Button>,
  });
  return (
    <div className="space-y-3">
      {runner}
      <div className="flex flex-wrap items-center gap-2">
        <p className="flex-1 text-sm text-muted-foreground">{rows.length} khoản · {money(sum(rows))}đ</p>
        <Button size="sm" variant="outline" onClick={() => setQueue(rows)}>Xử lý lần lượt</Button>
      </div>
      {s.sel.size > 0 && (
        <div className="sticky top-14 z-10 md:top-28 flex flex-wrap items-center gap-2 rounded-lg bg-muted px-3 py-2">
          <span className="text-sm"><b>{s.sel.size}</b> khoản · {money(sum(picked))}đ</span>
          {missing.length > 0 && <span className="text-xs text-amber-700">{missing.length} khoản chưa chọn quỹ</span>}
          <span className="flex-1" />
          <Button size="sm" variant="ghost" disabled={pending} onClick={() => setFlagOpen(true)}>Chưa thấy tiền</Button>
          <Button size="sm" disabled={pending || missing.length > 0} onClick={confirm}>Xác nhận đủ số tiền</Button>
        </div>
      )}
      {/* Điện thoại: mỗi khoản một thẻ, số tiền luôn thấy */}
      <div className="divide-y rounded-lg border bg-card sm:hidden">
        {rows.map((r) => {
          const c = cells(r);
          return (
            <div key={r.id} className={cn("flex gap-2.5 p-3 text-sm", s.sel.has(r.id) && "bg-primary/5")}>
              <div className="pt-0.5">{c.tick}</div>
              <div className="min-w-0 flex-1 space-y-1">
                <div className="flex justify-between gap-3"><div className="min-w-0">{c.who}</div><div className="text-right font-medium whitespace-nowrap tabular-nums">{c.amount}</div></div>
                <div>{c.what}</div>
                <div className="text-xs text-muted-foreground">{fmtDate(r.date)}{r.method && ` · ${r.method}`}{r.by && ` · ${r.by}`}</div>
                <div className="flex flex-wrap items-center gap-2">{!!funds?.length && c.fund}<span className="ml-auto">{c.check}</span></div>
              </div>
            </div>
          );
        })}
      </div>
      <div className="relative hidden overflow-x-auto rounded-lg border bg-card sm:block">
        <table className="w-full min-w-[820px] text-sm [&_td]:px-2 [&_th]:px-2 [&_th]:whitespace-nowrap">
          <thead className="text-left text-xs text-muted-foreground">
            <tr className="border-b">
              <th className="w-8 py-2 pl-2"><input type="checkbox" aria-label="Chọn tất cả" checked={s.sel.size === rows.length} onChange={(e) => s.all(e.target.checked)} className="size-4 accent-primary" /></th>
              <th className="py-2 font-medium">Booking</th>
              <th className="py-2 font-medium">Khoản</th>
              <th className="py-2 text-right font-medium">Số tiền</th>
              <th className="py-2 font-medium">Phương thức</th>
              {!!funds?.length && <th className="py-2 font-medium">Vào quỹ</th>}
              <th className="py-2 font-medium">Ngày trả</th>
              <th className="py-2 font-medium">Người ghi</th>
              <th className="py-2 pr-2"><span className="sr-only">Thao tác</span></th>
            </tr>
          </thead>
          <tbody className="divide-y">
            {rows.map((r) => {
              const c = cells(r);
              return (
                <tr key={r.id} className={s.sel.has(r.id) ? "bg-primary/5" : undefined}>
                  <td className="py-2 pl-2 align-top">{c.tick}</td>
                  <td className="py-2 align-top">{c.who}</td>
                  <td className="py-2 align-top">{c.what}</td>
                  <td className="py-2 text-right align-top tabular-nums">{c.amount}</td>
                  <td className="py-2 align-top">{r.method ?? "—"}</td>
                  {!!funds?.length && <td className="py-1.5 align-top">{c.fund}</td>}
                  <td className="py-2 align-top whitespace-nowrap">{fmtDate(r.date)}</td>
                  <td className="py-2 align-top">{r.by ?? "—"}</td>
                  <td className="py-1.5 pr-2 text-right align-top">{c.check}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <Dialog open={flagOpen} onOpenChange={setFlagOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Chưa thấy tiền</DialogTitle>
            <DialogDescription>{s.sel.size} khoản · người ghi nhận thông báo kèm lý do.</DialogDescription>
          </DialogHeader>
          <Textarea aria-label="Lý do" rows={3} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Ví dụ: sao kê chưa có khoản này, sai số tiền…" />
          <DialogFooter><Button disabled={pending || !reason.trim()} onClick={flag}>Báo người ghi</Button></DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

/** Ô quỹ gọn trong bảng; quỹ khác tiền tệ khoản tiền thì viền vàng */
function FundPicker({ funds, value, onChange, currency, label }: { funds: FundOption[]; value: string; onChange: (v: string) => void; currency: "VND" | "USD"; label: string }) {
  const other = funds.find((f) => f.id === value && f.currency !== currency);
  return (
    <select aria-label={label} value={value} onChange={(e) => onChange(e.target.value)} title={other ? `Quỹ ${other.currency}, khoản tiền ${currency}: quy theo tỷ giá` : undefined}
      className={cn("h-8 max-w-44 rounded-md border bg-card px-2 text-sm", (!value || other) && "border-amber-400", !value && "text-amber-700")}>
      <option value="">Chọn quỹ</option>
      {funds.map((f) => <option key={f.id} value={f.id}>{f.name}{f.currency === "USD" ? " (USD)" : ""}</option>)}
    </select>
  );
}

/**
 * Đối chiếu sao kê từng khoản: sửa số thực nhận / tỷ giá / ngày về nếu khác số đã báo, chọn quỹ → Xác nhận (Y) · Chưa thấy tiền (N) · Bỏ qua (→);
 * xong khoản này tự sang khoản kế.
 */
export function IncomingRunner({ queue, funds, today, onClose }: { queue: IncomingRow[]; funds?: FundOption[]; today: string; onClose: () => void }) {
  const router = useRouter();
  const [i, setI] = useState(0);
  const [done, setDone] = useState(0);
  const one = queue.length === 1;
  const finish = () => { onClose(); router.refresh(); };
  const next = (ok: boolean) => {
    if (ok) setDone((d) => d + 1);
    if (one) finish(); else setI((x) => x + 1);
  };
  const r = queue[i];
  return (
    <Dialog open onOpenChange={(o) => !o && finish()}>
      <DialogContent className="max-h-[90svh] overflow-y-auto sm:max-w-lg" onOpenAutoFocus={(e) => e.preventDefault()}>
        <DialogHeader>
          <DialogTitle>Xác nhận tiền về{!one && ` · ${Math.min(i + 1, queue.length)} / ${queue.length}`}</DialogTitle>
          <DialogDescription>Đối chiếu sao kê; số thực nhận khác thì sửa ngay ở đây.</DialogDescription>
        </DialogHeader>
        {!one && <div className="h-1 overflow-hidden rounded bg-muted"><div className="h-full bg-primary transition-all" style={{ width: `${(Math.min(i, queue.length) / queue.length) * 100}%` }} /></div>}
        {r ? <IncomingItem key={r.id} r={r} funds={funds} today={today} skip={!one} onNext={next} /> : (
          <div className="space-y-3 py-4 text-center">
            <p className="text-lg font-semibold">Xong {done} / {queue.length} khoản</p>
            <Button autoFocus onClick={finish}>Đóng</Button>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}

const Key = ({ children }: { children: string }) => <kbd className="ml-1 rounded border border-current/30 px-1 text-[10px]">{children}</kbd>;

function IncomingItem({ r, funds, today, skip, onNext }: { r: IncomingRow; funds?: FundOption[]; today: string; skip: boolean; onNext: (done: boolean) => void }) {
  const [got, setGot] = useState(String(r.value));
  const [fx, setFx] = useState(String(r.fxRate ?? ""));
  const [date, setDate] = useState(r.date > today ? today : r.date);
  const [account, setAccount] = useState(r.accountId ?? suggestFund(funds, r.method, r.currency)?.id ?? "");
  const [short, setShort] = useState<"FEE" | "UNDERPAID">("FEE");
  const [flagging, setFlagging] = useState(false);
  const [reason, setReason] = useState("");
  const [pending, start] = useRun();
  const button = useRef<HTMLButtonElement>(null);
  // Con trỏ ở nút Xác nhận: khoản đúng số chỉ cần Enter / Y, không vướng ô nào
  useEffect(() => button.current?.focus(), []);
  const usd = r.currency === "USD";
  const cash = (n: number) => moneyCur(n, r.currency);
  const diff = Math.round((Number(got) - r.value) * 100) / 100;
  const noFund = !!funds?.length && !account && !r.heldBy;
  // Chỉ tiền khách chuyển về công ty mới có phí ngân hàng; guide thu hộ thì đưa bao nhiêu ghi bấy nhiêu
  const feeable = r.fromCustomer && !r.heldBy;
  const confirm = () => start(async () => {
    const x = await confirmCustomerPayments([{ id: r.id, accountId: (!r.heldBy && account) || undefined, received: Number(got), fxRate: usd ? Number(fx) : undefined, date, short: diff < 0 && feeable ? short : undefined }]);
    if (x.error) return void toast.error(x.error);
    toast.success(`Đã xác nhận ${cash(Number(got))} · ${r.customer}`);
    onNext(true);
  });
  const flag = () => reason.trim() && start(async () => {
    const x = await flagCustomerPayments([r.id], reason);
    if (x.error) return void toast.error(x.error);
    toast.success("Đã báo người ghi");
    onNext(true);
  });
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (flagging || pending || e.ctrlKey || e.metaKey || (e.target as HTMLElement).closest("input,textarea,select")) return;
      const k = e.key.toLowerCase();
      if (k === "y" && !noFund) { e.preventDefault(); confirm(); }
      if (k === "n") { e.preventDefault(); setFlagging(true); }
      if (k === "arrowright" && skip) { e.preventDefault(); onNext(false); }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });
  return (
    <div className="space-y-4">
      <div className="space-y-1">
        <div className="text-xs text-muted-foreground">{r.by ? `${r.by} ghi` : "Ghi"} · {fmtDate(r.date)}{r.method ? ` · ${r.method}` : ""}</div>
        <div className="text-3xl font-semibold tabular-nums">{cash(r.value)}{usd && <span className="ml-2 text-base font-normal text-muted-foreground">{money(r.amount)}đ</span>}</div>
        <div className="text-sm"><b>{r.customer}</b> <span className="font-mono text-xs text-muted-foreground">{r.bookingNo}</span> · {r.kind}{r.invoice && <span className="ml-1 font-mono text-xs text-muted-foreground">{r.invoice}</span>}</div>
        {r.detail && <div className="text-sm">{r.detail}</div>}
        {r.note && <div className="text-sm text-muted-foreground">{r.note}</div>}
        {r.flag && <div className="text-sm text-rose-700">Đã báo chưa thấy tiền: {r.flag}</div>}
        {r.over > 0 && <div className="text-sm text-amber-700">{overText(r.over)}. <Link href={`/bookings/${r.bookingId}/payments`} className="font-medium underline" target="_blank">Xem tiền khách</Link></div>}
      </div>
      <div className="grid grid-cols-2 items-end gap-3">
        <Field label={`Thực nhận (${r.currency})`} htmlFor="in-got"><MoneyInput id="in-got" currency={r.currency} value={got} onChange={setGot} /></Field>
        <Field label="Ngày về" htmlFor="in-date"><Input id="in-date" type="date" value={date} max={today} onChange={(e) => setDate(e.target.value)} /></Field>
        {usd && (
          <>
            <Field label="Tỷ giá" htmlFor="in-fx"><MoneyInput id="in-fx" value={fx} onChange={setFx} /></Field>
            <Field label="Thành tiền (VND)" htmlFor="in-vnd" info="Ngân hàng báo có bằng VND thì nhập số VND vào đây, app tự tính tỷ giá.">
              <MoneyInput id="in-vnd" value={String(Math.round(Number(got) * Number(fx)) || "")} onChange={(v) => { if (Number(got) > 0) setFx(v && String(Number(v) / Number(got))); }} />
            </Field>
          </>
        )}
        {r.heldBy ? <p className="col-span-2 text-sm text-muted-foreground">Tiền đang ở {r.heldBy}, chưa vào quỹ công ty.</p> : <FundSelect funds={funds} label="Vào quỹ" className="col-span-2" value={account} onChange={setAccount} required currency={r.currency} />}
      </div>
      {diff < 0 && feeable && Number(got) > 0 && (
        <fieldset className="space-y-1.5 rounded-lg border px-3 py-2 text-sm">
          <legend className="px-1 text-xs text-muted-foreground">Thiếu {cash(-diff)}</legend>
          <label className="flex items-start gap-2"><input type="radio" name="short" className="mt-1" checked={short === "FEE"} onChange={() => setShort("FEE")} /><span>Phí ngân hàng, công ty chịu<span className="block text-xs text-muted-foreground">Khách tính đã trả đủ {cash(r.value)}; ghi chi phí {cash(-diff)} vào booking</span></span></label>
          <label className="flex items-start gap-2"><input type="radio" name="short" className="mt-1" checked={short === "UNDERPAID"} onChange={() => setShort("UNDERPAID")} /><span>Khách trả thiếu<span className="block text-xs text-muted-foreground">Khách còn phải trả thêm {cash(-diff)}</span></span></label>
        </fieldset>
      )}
      {diff > 0 && <p className="text-sm text-amber-700">{r.fromCustomer ? `Nhiều hơn số đã báo ${cash(diff)}, ghi theo số thực nhận.` : `Nhiều hơn số đã báo ${cash(diff)}: bấm Chưa thấy tiền để người ghi báo lại cho đúng.`}</p>}
      {flagging ? (
        <div className="space-y-2">
          <Textarea aria-label="Lý do" rows={2} autoFocus value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Ví dụ: sao kê chưa có khoản này, sai số tiền…" />
          <div className="flex justify-end gap-2"><Button variant="ghost" onClick={() => setFlagging(false)}>Thôi</Button><Button disabled={pending || !reason.trim()} onClick={flag}>Báo người ghi</Button></div>
        </div>
      ) : (
        <div className="flex flex-wrap gap-2">
          <Button ref={button} disabled={pending || noFund || !(Number(got) > 0) || !date || (usd && !(Number(fx) > 0))} onClick={confirm}>Xác nhận<Key>Y</Key></Button>
          <Button variant="outline" disabled={pending} onClick={() => setFlagging(true)}>Chưa thấy tiền<Key>N</Key></Button>
          {skip && <Button variant="ghost" disabled={pending} onClick={() => onNext(false)}>Bỏ qua<Key>→</Key></Button>}
        </div>
      )}
    </div>
  );
}

export interface PickBooking extends Pick<PaymentFormProps, "id" | "invoices" | "preset" | "usdRate" | "guides"> {
  no: string; code?: string; customer: string; start: string; receivable: number;
  /** Khoản sales đã báo, chờ Kế toán xác nhận */
  waiting: IncomingRow[];
}

/** Thu chi: ghi tiền khách về — chọn booking (số booking / tên khách / code) rồi điền như ở booking › Thu */
export function RecordIncomeButton({ bookings, methods, today, funds, canConfirm, open, onOpenChange }: {
  bookings: PickBooking[]; methods: string[]; today: string; funds?: FundOption[];
  /** Kế toán / Quản lý: ghi là tính ngay, và xác nhận được khoản sales đã báo */
  canConfirm: boolean;
  /** Điều khiển từ ngoài (thao tác nhanh ở thanh trên) — khi có thì không hiện nút */
  open?: boolean; onOpenChange?: (o: boolean) => void;
}) {
  const [pickOpenOwn, setPickOpenOwn] = useState(false);
  const pickOpen = open ?? pickOpenOwn;
  const setPickOpen = (o: boolean) => (onOpenChange ? onOpenChange(o) : setPickOpenOwn(o));
  const [q, setQ] = useState("");
  const [b, setB] = useState<PickBooking | null>(null);
  const [check, setCheck] = useState<IncomingRow[]>();
  const hit = textMatcher(q);
  const list = (q.trim() ? bookings.filter((x) => hit(`${x.no} ${x.code ?? ""} ${x.customer}`)) : bookings.filter((x) => x.receivable > 0)).slice(0, 30);
  return (
    <>
      {open === undefined && <Button size="sm" onClick={() => { setQ(""); setPickOpen(true); }}><Banknote /> Ghi tiền về</Button>}
      <Dialog open={pickOpen} onOpenChange={setPickOpen}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>Ghi tiền về · chọn booking</DialogTitle>
            <DialogDescription>{canConfirm ? "Kế toán ghi thì tính ngay vào đã thu và quỹ." : "Kế toán đối chiếu sao kê rồi xác nhận, xác nhận xong mới tính là đã thu."}</DialogDescription>
          </DialogHeader>
          <div className="relative">
            <Search className="pointer-events-none absolute top-2.5 left-2.5 size-4 text-muted-foreground" />
            <Input autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder="Số booking, tên khách, code…" className="pl-8" aria-label="Tìm booking" />
          </div>
          {!q.trim() && <p className="text-xs text-muted-foreground">Booking còn phải thu</p>}
          <ul className="max-h-80 divide-y overflow-y-auto rounded-lg border text-sm">
            {list.length === 0 && <li className="px-3 py-6 text-center text-muted-foreground">Không có booking nào khớp</li>}
            {list.map((x) => (
              <li key={x.id}>
                <button type="button" className="flex w-full items-center justify-between gap-3 px-3 py-2 text-left hover:bg-muted" onClick={() => { setB(x); setPickOpen(false); }}>
                  <span className="min-w-0">
                    <span className="font-mono text-xs">{x.no}</span> <span className="font-medium">{x.customer}</span>
                    <span className="block truncate text-xs text-muted-foreground">{x.code ? `${x.code} · ` : ""}đến {fmtDate(x.start)}</span>
                  </span>
                  <span className={cn("shrink-0 text-right text-xs tabular-nums", x.receivable > 0 ? "text-amber-700" : "text-muted-foreground")}>
                    {x.receivable > 0 ? `còn ${money(x.receivable)}` : "đã thu đủ"}
                    {x.waiting.length > 0 && <span className="block">chờ xác nhận {money(sum(x.waiting))}</span>}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </DialogContent>
      </Dialog>
      {b && (
        <AddPaymentDialog
          key={b.id}
          open
          onOpenChange={(o) => { if (!o) setB(null); }}
          id={b.id} invoices={b.invoices} preset={b.preset} usdRate={b.usdRate} guides={b.guides}
          methods={methods} today={today} funds={funds}
          head={
            <div className="space-y-2">
              <div className="flex items-center justify-between gap-2 rounded-lg bg-muted px-3 py-2 text-sm">
                <span><span className="font-mono text-xs">{b.no}</span> <b>{b.customer}</b>{b.receivable > 0 && <span className="text-muted-foreground"> · còn {money(b.receivable)}</span>}</span>
                <Button type="button" size="sm" variant="ghost" className="h-7" onClick={() => { setB(null); setPickOpen(true); }}>Đổi</Button>
              </div>
              {b.waiting.map((w) => (
                <div key={w.id} className="flex items-center justify-between gap-2 rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-900">
                  <span>{w.by ?? "Sales"} đã báo {moneyCur(w.value, w.currency)} · {w.kind} · {fmtDate(w.date)}</span>
                  {canConfirm ? <Button type="button" size="sm" variant="outline" className="h-7 shrink-0 bg-card" onClick={() => { setB(null); setCheck([w]); }}>Xác nhận khoản này</Button> : <span className="shrink-0 text-xs">chờ kế toán</span>}
                </div>
              ))}
            </div>
          }
        />
      )}
      {check && <IncomingRunner queue={check} funds={funds} today={today} onClose={() => setCheck(undefined)} />}
    </>
  );
}
