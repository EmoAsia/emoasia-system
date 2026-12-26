"use client";

import { MethodSelect } from "@/components/method-select";
import { MoneyInput } from "@/components/money-input";
import { createContext, useContext, useMemo, useState } from "react";
import { toast } from "sonner";
import { Ban, Pencil, Plus } from "lucide-react";
import { loadTxnForm, saveCategory, saveFund, saveTxn, setTxnFund, setTxnInvoices, setVatInvoiceNo, updateTxn, voidTxn } from "@/app/actions/finance";
import { ActionDialog, ConfirmCheck } from "@/components/action-dialog";
import { Field, NativeSelect } from "@/components/form-field";
import { FundSelect, suggestFund, type FundOption } from "@/components/fund-select";
import { SelectionBar } from "@/components/lean";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useRun } from "@/components/use-run";
import { FIN_ACCOUNT_KIND_LABEL, PL_GROUP_LABEL, TXN_KIND_LABEL } from "@/lib/domain/labels";
import { FIN_ACCOUNT_KINDS, PL_GROUPS, type FinAccount, type FinCategory, type FinTxn, type TxnKind } from "@/lib/domain/finance/types";
import { money } from "@/lib/format";

export interface TxnFormData {
  funds: FundOption[];
  categories: { id: string; name: string; direction: "IN" | "OUT" }[];
  guides: { id: string; name: string }[];
  bookings: { bookingNo: string; code: string; customer: string }[];
  /** Dịch vụ còn nợ NCC; `prepaid` = tiền trả trước còn ở NCC đó */
  payables: { id: string; bookingNo: string; bookingCode: string; label: string; due: number; unverified?: boolean; prepaid?: FundOption }[];
  /** Dịch vụ NCC phải hoàn tiền (đã trả nhiều hơn phải trả) */
  refunds: { id: string; bookingNo: string; bookingCode: string; label: string; due: number }[];
  usdRate: number;
  today: string;
  /** Phương thức thanh toán (Thông số kinh doanh) */
  methods: string[];
}

/** Guide chi không ghi ở đây: thực chi theo từng dịch vụ ở Quyết toán guide */
const KINDS: TxnKind[] = ["EXPENSE", "INCOME", "TRANSFER", "SUPPLIER_PAY", "SUPPLIER_REFUND", "CUSTOMER_IN", "CUSTOMER_REFUND", "GUIDE_ADVANCE", "GUIDE_RETURN"];
const INTO_FUND: TxnKind[] = ["GUIDE_RETURN", "CUSTOMER_IN", "INCOME", "SUPPLIER_REFUND"];

/** Nút "+ Thu / chi": bấm mới tải dữ liệu form (khoản còn nợ, số dư quỹ) nên luôn là số mới nhất */
export function TxnDialog({ variant }: { variant?: "outline" }) {
  const [data, setData] = useState<TxnFormData>();
  const [open, setOpen] = useState(false);
  const [pending, run] = useRun();
  return (
    <>
      <Button size="sm" variant={variant} disabled={pending} onClick={() => run(async () => { const r = await loadTxnForm(); if (!r) return void toast.error("Bạn không có quyền ghi thu chi"); setData(r); setOpen(true); })}><Plus /> Thu / chi</Button>
      {data && <TxnForm key={String(open)} data={data} open={open} onOpenChange={setOpen} />}
    </>
  );
}

/** Một form cho mọi loại giao dịch — ô hiện theo loại */
function TxnForm({ data, open, onOpenChange }: { data: TxnFormData; open: boolean; onOpenChange: (o: boolean) => void }) {
  const [kind, setKind] = useState<TxnKind>("EXPENSE");
  const [cur, setCur] = useState<"VND" | "USD">("VND");
  const [code, setCode] = useState("");
  const [svc, setSvc] = useState("");
  const [fundId, setFundId] = useState("");
  const [toFundId, setToFundId] = useState("");
  const [method, setMethod] = useState("");
  const isCustomer = kind === "CUSTOMER_IN" || kind === "CUSTOMER_REFUND";
  const fund = fundId || (isCustomer ? suggestFund(data.funds, method, cur)?.id : undefined) || "";
  const isGuide = kind.startsWith("GUIDE_");
  const needService = kind === "SUPPLIER_PAY" || kind === "SUPPLIER_REFUND";
  const all: TxnFormData["payables"] = kind === "SUPPLIER_REFUND" ? data.refunds : data.payables;
  const payables = useMemo(() => {
    const c = code.trim().toLowerCase();
    return c ? all.filter((p) => p.bookingNo.toLowerCase().includes(c) || p.bookingCode.toLowerCase().includes(c)) : all;
  }, [code, all]);
  const picked = all.find((p) => p.id === svc);
  const funds = kind === "SUPPLIER_PAY" && picked?.prepaid ? [picked.prepaid, ...data.funds] : data.funds;
  const isCompany = kind === "EXPENSE" || kind === "INCOME";
  // Cảnh báo khi tiền tệ đang nhập khác tiền tệ quỹ (vẫn ghi được: quy theo tỉ giá)
  const mismatch = [fund, kind === "TRANSFER" ? toFundId : ""].map((id) => funds.find((f) => f.id === id)).filter((f): f is FundOption => !!f && f.currency !== cur);
  return (
    <ActionDialog
      open={open}
      onOpenChange={onOpenChange}
      title="Ghi thu / chi"
      info="Tiền khách và trả NCC cũng ghi được ngay trong booking / phiếu điều tour; trả trước NCC ở hồ sơ NCC › Công nợ. Trả lương: bấm Đã trả lương ở Nhân sự › Bảng lương, app tự ghi khoản chi."
      action={saveTxn}
      once
      successMessage="Đã ghi"
      formClassName="sm:grid-cols-2"
      className="sm:max-w-2xl"
    >
      {(e) => (
        <>
          <Field label="Loại" htmlFor="kind" className="sm:col-span-2">
            <NativeSelect id="kind" name="kind" value={kind} onChange={(ev) => { setKind(ev.target.value as TxnKind); setSvc(""); }}>
              {KINDS.map((k) => <option key={k} value={k}>{TXN_KIND_LABEL[k]}</option>)}
            </NativeSelect>
          </Field>
          <Field label="Ngày" htmlFor="date" error={e.date}><Input id="date" name="date" type="date" defaultValue={data.today} /></Field>
          <FundSelect funds={funds} value={fund} onChange={setFundId} label={INTO_FUND.includes(kind) ? "Vào quỹ" : "Từ quỹ"} spend={INTO_FUND.includes(kind) ? undefined : 0} required />
          {e.accountId && <p className="text-sm text-destructive sm:col-span-2">{e.accountId}</p>}
          {kind === "TRANSFER" && (
            <Field label="Sang quỹ" htmlFor="toAccountId" error={e.toAccountId}>
              <NativeSelect id="toAccountId" name="toAccountId" value={toFundId} onChange={(ev) => setToFundId(ev.target.value)}>
                <option value="" disabled>— Chọn quỹ —</option>
                {data.funds.map((f) => <option key={f.id} value={f.id}>{f.name}{f.currency === "USD" ? " (USD)" : ""}</option>)}
              </NativeSelect>
            </Field>
          )}
          {(kind === "EXPENSE" || kind === "INCOME") && (
            <Field label="Danh mục" htmlFor="categoryId" error={e.categoryId}>
              <NativeSelect id="categoryId" name="categoryId" defaultValue="">
                <option value="" disabled>— Chọn —</option>
                {data.categories.filter((c) => c.direction === (kind === "EXPENSE" ? "OUT" : "IN")).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
              </NativeSelect>
            </Field>
          )}
          {isGuide && (
            <Field label="Guide" htmlFor="resourceId" error={e.resourceId}>
              <NativeSelect id="resourceId" name="resourceId" defaultValue="">
                <option value="" disabled>— Chọn guide —</option>
                {data.guides.map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}
              </NativeSelect>
            </Field>
          )}
          {(kind.startsWith("CUSTOMER") || isGuide || needService || isCompany) && (
            <Field
              label={needService ? "Lọc theo booking" : isCompany ? "Booking (không bắt buộc)" : "Booking"}
              htmlFor="bookingCode"
              error={e.bookingCode}
              info={isCompany ? "Gắn booking: khoản này cộng vào lãi tour của booking (chi = chi phí tour, thu = thu thêm), không tính lại ở chi / thu công ty trong Báo cáo tháng. Để trống nếu là khoản chung của công ty." : "Số booking (EA26-0142) hoặc code tour"}
            >
              <Input id="bookingCode" name={needService ? undefined : "bookingCode"} list="fin-bookings" value={code} onChange={(ev) => setCode(ev.target.value)} autoComplete="off" />
              <datalist id="fin-bookings">{data.bookings.map((b) => <option key={b.bookingNo} value={b.bookingNo}>{b.code} · {b.customer}</option>)}</datalist>
            </Field>
          )}
          {needService && (
            <Field label="Dịch vụ" htmlFor="serviceId" error={e.serviceId} className="sm:col-span-2">
              <NativeSelect id="serviceId" name="serviceId" value={svc} onChange={(ev) => setSvc(ev.target.value)}>
                <option value="">{payables.length ? "— Chọn dịch vụ —" : kind === "SUPPLIER_REFUND" ? "Không có NCC nào phải hoàn" : "Không còn dịch vụ nào phải trả"}</option>
                {payables.slice(0, 300).map((p) => <option key={p.id} value={p.id}>{p.bookingNo} · {p.bookingCode} · {p.label} · {kind === "SUPPLIER_REFUND" ? "phải hoàn" : "còn"} {money(p.due)}</option>)}
              </NativeSelect>
            </Field>
          )}
          {kind === "CUSTOMER_IN" && (
            <Field label="Đợt" htmlFor="payKind">
              <NativeSelect id="payKind" name="payKind" defaultValue="BALANCE">
                <option value="DEPOSIT">Cọc</option>
                <option value="BALANCE">Phần còn lại</option>
              </NativeSelect>
            </Field>
          )}
          {isCompany && (
            <Field label="Tháng ghi nhận" htmlFor="recognizedMonth" error={e.recognizedMonth} info="Tháng tính vào Báo cáo tháng. Để trống = theo ngày giao dịch. Dùng khi chi / thu cho tháng khác, vd. đầu tháng trả tiền văn phòng tháng trước.">
              <Input id="recognizedMonth" name="recognizedMonth" type="month" />
            </Field>
          )}
          <Field label="Tiền tệ" htmlFor="currency">
            <NativeSelect id="currency" name="currency" value={cur} onChange={(ev) => setCur(ev.target.value as "VND" | "USD")}>
              <option>VND</option>
              <option>USD</option>
            </NativeSelect>
          </Field>
          <Field label={`Số tiền (${cur})`} htmlFor="amount" error={e.amount}>
            <MoneyInput id="amount" name="amount" currency={cur} defaultValue={picked && cur === "VND" ? Math.round(picked.due) : ""} key={(picked?.id ?? "x") + cur} />
          </Field>
          {cur === "USD" && <Field label="Tỉ giá" htmlFor="fxRate" error={e.fxRate} info="VND / 1 USD lúc giao dịch — lưu cùng giao dịch, đổi tỉ giá trong Thông số không làm đổi số đã ghi"><MoneyInput id="fxRate" name="fxRate" defaultValue={data.usdRate} /></Field>}
          {mismatch.length > 0 && (
            <p className="text-sm text-amber-700 sm:col-span-2">
              {mismatch.map((f) => f.name).join(", ")} là quỹ {mismatch[0].currency} — số tiền đang nhập {cur}, sẽ quy theo tỉ giá.
            </p>
          )}
          <Field label="Phương thức" htmlFor="method"><MethodSelect methods={data.methods} value={method} onChange={setMethod} /></Field>
          {isCompany && <Field label="Đối tượng" htmlFor="counterparty"><Input id="counterparty" name="counterparty" placeholder="Người nhận / người nộp" /></Field>}
          <Field label="Mã giao dịch NH" htmlFor="ref"><Input id="ref" name="ref" /></Field>
          <Field label="Nội dung" htmlFor="note"><Input id="note" name="note" /></Field>
          <Field label="Link chứng từ" htmlFor="attachment" error={e.attachment}><Input id="attachment" name="attachment" placeholder="https://…" /></Field>
          {isCompany && (
            <label className="flex items-center gap-2 text-sm sm:col-span-2">
              <input type="checkbox" name="hasInvoice" /> Có hoá đơn / chứng từ
            </label>
          )}
          <ConfirmCheck text={e.confirm} />
          {kind === "SUPPLIER_PAY" && picked?.unverified && picked.prepaid?.id !== fund && (
            <label className="flex items-start gap-2 text-sm text-amber-800 sm:col-span-2">
              <input type="checkbox" name="confirmUnverified" className="mt-1" /> TK ngân hàng của NCC chưa xác minh — tôi đã kiểm tra số TK, vẫn ghi
            </label>
          )}
        </>
      )}
    </ActionDialog>
  );
}

/** Sửa giao dịch đã ghi (lô trả gộp: cả lô). `fund` = false: quỹ không đổi được (chuyển quỹ, tiền ở guide, trả trước NCC) */
export function EditTxnDialog({ t, label, count, fund, dated, funds, categories, methods, today }: {
  t: Pick<FinTxn, "id" | "kind" | "date" | "currency" | "accountId" | "categoryId" | "method" | "ref" | "counterparty" | "note" | "recognizedMonth" | "hasInvoice" | "attachment">;
  label: string; count: number; fund: boolean; /** Phí ngân hàng ghi kèm tiền khách: ngày theo khoản tiền khách */ dated: boolean; funds: FundOption[]; categories: TxnFormData["categories"]; methods: string[]; today: string;
}) {
  const company = t.kind === "EXPENSE" || t.kind === "INCOME", f = `e-${t.id}`;
  return (
    <ActionDialog
      trigger={<Button variant="ghost" size="icon" className="size-7 text-muted-foreground print:hidden" aria-label={`Sửa ${label}`} title="Sửa giao dịch"><Pencil className="size-3.5" /></Button>}
      title="Sửa giao dịch"
      description={count > 1 ? `${label} · sửa cả lô ${count} khoản` : label}
      info="Số tiền, booking, dịch vụ ghi sai thì huỷ giao dịch rồi ghi lại."
      action={updateTxn.bind(null, t.id)}
      formClassName="sm:grid-cols-2"
    >
      {(e) => (
        <>
          {dated ? <Field label="Ngày" htmlFor={`${f}-date`} error={e.date}><Input id={`${f}-date`} name="date" type="date" defaultValue={t.date} max={today} /></Field> : <input type="hidden" name="date" value={t.date} />}
          {fund && <FundSelect id={`${f}-fund`} funds={funds.some((x) => x.id === t.accountId) || !t.accountId ? funds : [{ id: t.accountId, name: "Quỹ đang ghi (ngưng dùng)", currency: t.currency }, ...funds]} defaultValue={t.accountId} label={INTO_FUND.includes(t.kind) ? "Vào quỹ" : "Từ quỹ"} required error={e.accountId} />}
          {company && (
            <Field label="Danh mục" htmlFor={`${f}-cat`} error={e.categoryId}>
              <NativeSelect id={`${f}-cat`} name="categoryId" defaultValue={t.categoryId ?? ""}>
                {!categories.some((c) => c.id === t.categoryId) && <option value={t.categoryId ?? ""}>{t.categoryId ? "Danh mục đang ghi (ngưng dùng)" : "— Chọn —"}</option>}
                {categories.filter((c) => c.direction === (t.kind === "EXPENSE" ? "OUT" : "IN")).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
              </NativeSelect>
            </Field>
          )}
          {company && <Field label="Tháng ghi nhận" htmlFor={`${f}-month`} error={e.recognizedMonth} info="Tháng tính vào Báo cáo tháng. Để trống = theo ngày giao dịch."><Input id={`${f}-month`} name="recognizedMonth" type="month" defaultValue={t.recognizedMonth} /></Field>}
          <Field label="Phương thức" htmlFor={`${f}-method`}><MethodSelect id={`${f}-method`} methods={methods} defaultValue={t.method} /></Field>
          {company && <Field label="Đối tượng" htmlFor={`${f}-party`}><Input id={`${f}-party`} name="counterparty" defaultValue={t.counterparty} /></Field>}
          <Field label="Mã giao dịch NH" htmlFor={`${f}-ref`}><Input id={`${f}-ref`} name="ref" defaultValue={t.ref} /></Field>
          <Field label="Nội dung" htmlFor={`${f}-note`}><Input id={`${f}-note`} name="note" defaultValue={t.note} /></Field>
          <Field label="Link chứng từ" htmlFor={`${f}-att`} error={e.attachment}><Input id={`${f}-att`} name="attachment" defaultValue={t.attachment} placeholder="https://…" /></Field>
          {company && <label className="flex items-center gap-2 text-sm sm:col-span-2"><input type="checkbox" name="hasInvoice" defaultChecked={!!t.hasInvoice} /> Có hoá đơn / chứng từ</label>}
          <ConfirmCheck text={e.confirm} />
        </>
      )}
    </ActionDialog>
  );
}

const BulkCtx = createContext<{ sel: string[]; toggle: (ids: string[]) => void } | null>(null);

/**
 * Sổ thu chi đang lọc "Chưa ghi quỹ" / "Chưa có hoá đơn": tick nhiều dòng rồi ghi quỹ / đánh dấu có hoá đơn một lần.
 * `ids`: mọi giao dịch tick được trên màn.
 */
export function LedgerBulk({ mode, ids, funds, children }: { mode?: "fund" | "invoice"; ids: string[]; funds: FundOption[]; children: React.ReactNode }) {
  const [picked, setPicked] = useState<string[]>([]);
  const [pending, start] = useRun();
  if (!mode) return <>{children}</>;
  const sel = picked.filter((x) => ids.includes(x));
  const toggle = (xs: string[]) => setPicked(xs.every((x) => sel.includes(x)) ? sel.filter((x) => !xs.includes(x)) : [...new Set([...sel, ...xs])]);
  const run = (f: () => Promise<{ error?: string; count?: number }>, ok: string) => start(async () => {
    const r = await f();
    if (r.error) toast.error(r.error); else { toast.success(`${ok} ${r.count} giao dịch`); setPicked([]); }
  });
  return (
    <BulkCtx.Provider value={{ sel, toggle }}>
      {children}
      {sel.length > 0 && (
        <SelectionBar count={sel.length} onClear={() => setPicked([])} className="print:hidden">
          {mode === "invoice" ? <Button size="sm" className="bg-gold text-primary hover:bg-gold/90" disabled={pending} onClick={() => run(() => setTxnInvoices(sel), "Đã ghi có hoá đơn cho")}>Đã có hoá đơn</Button> : (
            <select aria-label="Ghi quỹ cho các dòng đang chọn" disabled={pending} value="" className="h-8 max-w-52 rounded-md border bg-card px-2 text-sm text-foreground" onChange={(e) => { const id = e.target.value; run(() => setTxnFund(sel, id), "Đã ghi quỹ cho"); }}>
              <option value="">Ghi quỹ…</option>
              {funds.map((x) => <option key={x.id} value={x.id}>{x.name}{x.currency === "USD" ? " (USD)" : ""}</option>)}
            </select>
          )}
        </SelectionBar>
      )}
    </BulkCtx.Provider>
  );
}

export function LedgerTick({ ids, label }: { ids: string[]; label: string }) {
  const c = useContext(BulkCtx);
  if (!c || !ids.length) return null;
  return <input type="checkbox" className="size-4 accent-primary print:hidden" aria-label={label} checked={ids.every((x) => c.sel.includes(x))} onChange={() => c.toggle(ids)} />;
}

/** Huỷ giao dịch / cả lô (bắt ghi lý do; giao dịch huỷ vẫn xem lại được trong Sổ thu chi) */
export function VoidTxnButton({ id, batchId, label }: { id?: string; batchId?: string; label: string }) {
  return (
    <ActionDialog
      trigger={<Button variant="ghost" size="icon" className="size-7 text-muted-foreground print:hidden" aria-label={`Huỷ ${label}`} title="Huỷ giao dịch"><Ban className="size-3.5" /></Button>}
      title={batchId ? "Huỷ lô trả gộp" : "Huỷ giao dịch"}
      description={`${label}: không còn tính vào số đã thu / đã chi và số dư quỹ. Dòng đã huỷ vẫn xem được ở Sổ thu chi, người ghi được báo.`}
      action={async (_, form) => voidTxn({ id, batchId }, String(form.get("reason") ?? ""))}
      submitLabel="Huỷ giao dịch"
      successMessage="Đã huỷ giao dịch"
    >
      {() => <Field label="Lý do" htmlFor="void-reason"><Input id="void-reason" name="reason" required maxLength={500} placeholder="Ghi nhầm số tiền, ghi trùng…" /></Field>}
    </ActionDialog>
  );
}

/** Giao dịch chưa ghi quỹ: chọn quỹ ngay trên dòng sổ (quỹ gợi ý theo phương thức đứng đầu) */
export function SetFundSelect({ ids, funds, currency, suggested, label }: { ids: string[]; funds: FundOption[]; currency: "VND" | "USD"; suggested?: string; label: string }) {
  const [pending, start] = useRun();
  const list = [...funds].sort((a, b) => Number(b.id === suggested) - Number(a.id === suggested) || Number(b.currency === currency) - Number(a.currency === currency));
  return (
    <select aria-label={`Quỹ của ${label}`} disabled={pending} value="" className="h-7 max-w-40 rounded border border-amber-400 bg-card px-1 text-amber-700"
      onChange={(e) => { const id = e.target.value; start(async () => { const r = await setTxnFund(ids, id); if (r.error) toast.error(r.error); else toast.success("Đã ghi quỹ"); }); }}>
      <option value="">Chưa ghi quỹ</option>
      {list.map((f) => <option key={f.id} value={f.id}>{f.name}{f.currency === "USD" ? " (USD)" : ""}</option>)}
    </select>
  );
}

/** Thêm / sửa quỹ + số dư đầu kỳ */
export function FundDialog({ fund, holders, methods }: { fund?: FinAccount; holders: string[]; /** Phương thức thanh toán (Thông số kinh doanh) */ methods: string[] }) {
  // Tên đang gán nhưng đã bỏ khỏi danh sách cấu hình: vẫn hiện để không mất khi lưu lại
  const opts = fund?.holder && !holders.includes(fund.holder) ? [...holders, fund.holder] : holders;
  return (
    <ActionDialog
      trigger={fund ? <Button variant="ghost" size="icon" className="size-7" aria-label={`Sửa ${fund.name}`}><Pencil className="size-3.5" /></Button> : <Button size="sm" variant="outline"><Plus /> Thêm quỹ</Button>}
      title={fund ? "Sửa quỹ" : "Thêm quỹ"}
      info="Số dư đầu kỳ = số tiền thực có trong quỹ vào ngày bắt đầu dùng app; giao dịch trước ngày đó không tính vào số dư."
      action={saveFund.bind(null, fund?.id ?? null)}
      formClassName="sm:grid-cols-2"
    >
      {(e) => (
        <>
          <Field label="Tên quỹ" htmlFor="name" error={e.name} className="sm:col-span-2"><Input id="name" name="name" defaultValue={fund?.name} placeholder="TK công ty VND, Tiền mặt văn phòng…" /></Field>
          <Field label="Loại" htmlFor="kind">
            <NativeSelect id="kind" name="kind" defaultValue={fund?.kind ?? "BANK"}>
              {FIN_ACCOUNT_KINDS.map((k) => <option key={k} value={k}>{FIN_ACCOUNT_KIND_LABEL[k]}</option>)}
            </NativeSelect>
          </Field>
          <Field label="Tiền tệ" htmlFor="currency" error={e.currency}>
            <NativeSelect id="currency" name="currency" defaultValue={fund?.currency ?? "VND"}><option>VND</option><option>USD</option></NativeSelect>
          </Field>
          <Field label="Người giữ" htmlFor="holder" error={e.holder} info="Danh sách sửa ở Thông số kinh doanh › Danh mục chọn">
            <NativeSelect id="holder" name="holder" defaultValue={fund?.holder ?? ""}>
              <option value="">— Không gán —</option>
              {opts.map((h) => <option key={h} value={h}>{h}{h === fund?.holder && !holders.includes(h) ? " (đã bỏ khỏi danh sách)" : ""}</option>)}
            </NativeSelect>
          </Field>
          <Field label="Số dư đầu kỳ" htmlFor="openingBalance" error={e.openingBalance}><Input id="openingBalance" name="openingBalance" inputMode="decimal" defaultValue={!fund ? "0" : fund.currency === "USD" ? String(fund.openingBalance) : fund.openingBalance.toLocaleString("vi-VN")} /></Field>
          <Field label="Ngày bắt đầu" htmlFor="openingDate" error={e.openingDate}><Input id="openingDate" name="openingDate" type="date" defaultValue={fund?.openingDate} /></Field>
          <Field label="Ghi chú" htmlFor="note"><Input id="note" name="note" defaultValue={fund?.note} /></Field>
          <Field label="Phương thức nhận tiền" className="sm:col-span-2" info="Khách trả bằng phương thức nào thì app gợi ý quỹ này khi ghi / xác nhận tiền về.">
            <div className="flex flex-wrap gap-x-4 gap-y-1.5 text-sm">
              {methods.map((x) => <label key={x} className="flex items-center gap-1.5"><input type="checkbox" name="methods" value={x} defaultChecked={fund?.methods?.includes(x)} /> {x}</label>)}
            </div>
          </Field>
          {fund && <label className="flex items-center gap-2 text-sm"><input type="checkbox" name="active" defaultChecked={fund.active} /> Đang dùng</label>}
        </>
      )}
    </ActionDialog>
  );
}

/** Thêm / sửa danh mục thu chi */
export function CategoryDialog({ cat }: { cat?: FinCategory }) {
  return (
    <ActionDialog
      trigger={cat ? <Button variant="ghost" size="icon" className="size-7" aria-label={`Sửa ${cat.name}`}><Pencil className="size-3.5" /></Button> : <Button size="sm" variant="outline"><Plus /> Thêm danh mục</Button>}
      title={cat ? "Sửa danh mục" : "Thêm danh mục"}
      info="Nhóm quyết định dòng trong Báo cáo tháng. Không tính lãi lỗ: trả lương (lương lấy từ bảng lương), nộp thuế, vay / góp vốn."
      action={saveCategory.bind(null, cat?.id ?? null)}
      formClassName="sm:grid-cols-2"
    >
      {(e) => (
        <>
          <Field label="Tên" htmlFor="name" error={e.name} className="sm:col-span-2"><Input id="name" name="name" defaultValue={cat?.name} /></Field>
          <Field label="Thu / chi" htmlFor="direction" error={e.direction}>
            <NativeSelect id="direction" name="direction" defaultValue={cat?.direction ?? "OUT"}><option value="OUT">Chi</option><option value="IN">Thu</option></NativeSelect>
          </Field>
          <Field label="Nhóm" htmlFor="plGroup" error={e.plGroup}>
            <NativeSelect id="plGroup" name="plGroup" defaultValue={cat?.plGroup ?? "ADMIN"}>
              {PL_GROUPS.map((g) => <option key={g} value={g}>{PL_GROUP_LABEL[g]}</option>)}
            </NativeSelect>
          </Field>
          <Field label="Mã TK kế toán" htmlFor="ledgerCode" info="Để trống được — dùng khi có module Kế toán"><Input id="ledgerCode" name="ledgerCode" defaultValue={cat?.ledgerCode} /></Field>
          {cat && <label className="flex items-center gap-2 text-sm"><input type="checkbox" name="active" defaultChecked={cat.active} /> Đang dùng</label>}
        </>
      )}
    </ActionDialog>
  );
}

/** Số HĐ VAT đầu ra của booking */
export function VatInvoiceDialog({ bookingId, value }: { bookingId: string; value?: string }) {
  return (
    <ActionDialog
      trigger={<button type="button" className="text-xs underline-offset-2 hover:underline">{value ? `HĐ ${value}` : <span className="text-muted-foreground">+ số HĐ</span>}</button>}
      title="Số hoá đơn VAT đầu ra"
      action={setVatInvoiceNo.bind(null, bookingId)}
    >
      {() => <Field label="Số HĐ" htmlFor="vatInvoiceNo"><Input id="vatInvoiceNo" name="vatInvoiceNo" defaultValue={value} /></Field>}
    </ActionDialog>
  );
}
