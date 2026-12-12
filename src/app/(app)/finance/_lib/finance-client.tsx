"use client";

import { MethodSelect } from "@/components/method-select";
import { MoneyInput } from "@/components/money-input";
import { useMemo, useState, useTransition } from "react";
import { Ban, Check, Flag, Pencil, Plus } from "lucide-react";
import { toast } from "sonner";
import { approveTxnForm, confirmTxns, flagTxns, saveCategory, saveFund, saveTxn, setVatInvoiceNo, voidTxn } from "@/app/actions/finance";
import { ActionDialog } from "@/components/action-dialog";
import { InfoTip } from "@/components/info-tip";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Field, NativeSelect } from "@/components/form-field";
import { FundSelect, type FundOption } from "@/components/fund-select";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { FIN_ACCOUNT_KIND_LABEL, PL_GROUP_LABEL, TXN_KIND_LABEL } from "@/lib/domain/labels";
import { FIN_ACCOUNT_KINDS, PL_GROUPS, type FinAccount, type FinCategory, type TxnKind } from "@/lib/domain/finance/types";
import { money } from "@/lib/format";

export interface TxnFormData {
  funds: FundOption[];
  categories: { id: string; name: string; direction: "IN" | "OUT" }[];
  guides: { id: string; name: string }[];
  bookings: { bookingNo: string; code: string; customer: string }[];
  /** Dịch vụ còn nợ NCC (trả NCC / guide chi) */
  payables: { id: string; bookingNo: string; bookingCode: string; label: string; due: number; unverified?: boolean }[];
  usdRate: number;
  today: string;
  /** Phương thức thanh toán (Thông số kinh doanh) */
  methods: string[];
}

const KINDS: TxnKind[] = ["EXPENSE", "INCOME", "TRANSFER", "SUPPLIER_PAY", "CUSTOMER_IN", "CUSTOMER_REFUND", "GUIDE_ADVANCE", "GUIDE_SPEND", "GUIDE_RETURN"];

/** "+ Thu / chi": một form cho mọi loại giao dịch — ô hiện theo loại */
export function TxnDialog({ data }: { data: TxnFormData }) {
  const [kind, setKind] = useState<TxnKind>("EXPENSE");
  const [cur, setCur] = useState<"VND" | "USD">("VND");
  const [code, setCode] = useState("");
  const [svc, setSvc] = useState("");
  const [fundId, setFundId] = useState("");
  const [toFundId, setToFundId] = useState("");
  const isGuide = kind.startsWith("GUIDE_");
  const needService = kind === "SUPPLIER_PAY" || kind === "GUIDE_SPEND";
  const payables = useMemo(() => {
    const c = code.trim().toLowerCase();
    return c ? data.payables.filter((p) => p.bookingNo.toLowerCase().includes(c) || p.bookingCode.toLowerCase().includes(c)) : data.payables;
  }, [code, data.payables]);
  const picked = data.payables.find((p) => p.id === svc);
  const isCompany = kind === "EXPENSE" || kind === "INCOME";
  // Cảnh báo khi tiền tệ đang nhập khác tiền tệ quỹ (vẫn ghi được: quy theo tỉ giá)
  const fundCur = (id: string) => data.funds.find((f) => f.id === id)?.currency;
  const mismatch = [fundId, kind === "TRANSFER" ? toFundId : ""].filter((id) => id && fundCur(id) !== cur).map((id) => data.funds.find((f) => f.id === id)!);
  return (
    <ActionDialog
      trigger={<Button size="sm"><Plus /> Thu / chi</Button>}
      title="Ghi thu / chi"
      info="Tiền khách và trả NCC cũng ghi được ngay trong booking / phiếu điều tour. Chi trả lương: chọn danh mục Trả lương (không tính lãi lỗ hai lần — chi phí lương lấy từ bảng lương)."
      action={saveTxn}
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
          {kind !== "GUIDE_SPEND" && (
            <FundSelect funds={data.funds} value={fundId} onChange={setFundId} label={kind === "TRANSFER" ? "Từ quỹ" : kind === "GUIDE_RETURN" || kind === "CUSTOMER_IN" || kind === "INCOME" ? "Vào quỹ" : "Từ quỹ"} required={["EXPENSE", "INCOME", "TRANSFER", "GUIDE_ADVANCE", "GUIDE_RETURN"].includes(kind)} />
          )}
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
                <option value="">{kind === "GUIDE_SPEND" ? "— Không gắn dịch vụ —" : "— Chọn dịch vụ còn nợ —"}</option>
                {payables.slice(0, 300).map((p) => <option key={p.id} value={p.id}>{p.bookingNo} · {p.bookingCode} · {p.label} · còn {money(p.due)}</option>)}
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
            {cur === "USD" ? (
              <Input id="amount" name="amount" inputMode="decimal" key="usd" />
            ) : (
              <MoneyInput id="amount" name="amount" defaultValue={picked ? Math.round(picked.due) : ""} key={(picked?.id ?? "x") + cur} />
            )}
          </Field>
          {cur === "USD" && <Field label="Tỉ giá" htmlFor="fxRate" error={e.fxRate} info="VND / 1 USD lúc giao dịch — lưu cùng giao dịch, đổi tỉ giá trong Thông số không làm đổi số đã ghi"><Input id="fxRate" name="fxRate" inputMode="numeric" defaultValue={String(data.usdRate)} /></Field>}
          {mismatch.length > 0 && (
            <p className="text-sm text-amber-700 sm:col-span-2">
              {mismatch.map((f) => f.name).join(", ")} là quỹ {mismatch[0].currency} — số tiền đang nhập {cur}, sẽ quy theo tỉ giá.
            </p>
          )}
          <Field label="Phương thức" htmlFor="method"><MethodSelect methods={data.methods} /></Field>
          {isCompany && <Field label="Đối tượng" htmlFor="counterparty"><Input id="counterparty" name="counterparty" placeholder="Người nhận / người nộp" /></Field>}
          <Field label="Mã giao dịch NH" htmlFor="ref"><Input id="ref" name="ref" /></Field>
          <Field label="Nội dung" htmlFor="note" className="sm:col-span-2"><Input id="note" name="note" /></Field>
          {isCompany && (
            <label className="flex items-center gap-2 text-sm sm:col-span-2">
              <input type="checkbox" name="hasInvoice" /> Có hoá đơn / chứng từ
            </label>
          )}
          {kind === "SUPPLIER_PAY" && picked?.unverified && (
            <label className="flex items-start gap-2 text-sm text-amber-800 sm:col-span-2">
              <input type="checkbox" name="confirmUnverified" className="mt-1" /> TK ngân hàng của NCC chưa xác minh — tôi đã kiểm tra số TK, vẫn ghi
            </label>
          )}
        </>
      )}
    </ActionDialog>
  );
}

/** Huỷ giao dịch / cả lô (hỏi lý do) */
export function VoidTxnButton({ id, batchId, label }: { id?: string; batchId?: string; label: string }) {
  const [pending, start] = useTransition();
  return (
    <Button
      variant="ghost"
      size="icon"
      className="size-7 text-muted-foreground"
      aria-label={`Huỷ ${label}`}
      title="Huỷ giao dịch"
      disabled={pending}
      onClick={() => {
        const reason = prompt(batchId ? "Huỷ cả lô trả gộp — lý do:" : "Huỷ giao dịch — lý do:");
        if (!reason?.trim()) return;
        start(async () => {
          const r = await voidTxn({ id, batchId }, reason);
          if (r.error) toast.error(r.error);
          else toast.success(`Đã huỷ ${r.count} giao dịch`);
        });
      }}
    >
      <Ban className="size-3.5" />
    </Button>
  );
}

/** Thêm / sửa quỹ + số dư đầu kỳ */
export function FundDialog({ fund, holders }: { fund?: FinAccount; holders: string[] }) {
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
          <Field label="Số dư đầu kỳ" htmlFor="openingBalance" error={e.openingBalance}><Input id="openingBalance" name="openingBalance" inputMode="decimal" defaultValue={fund ? String(fund.openingBalance) : "0"} /></Field>
          <Field label="Ngày bắt đầu" htmlFor="openingDate" error={e.openingDate}><Input id="openingDate" name="openingDate" type="date" defaultValue={fund?.openingDate} /></Field>
          <Field label="Ghi chú" htmlFor="note"><Input id="note" name="note" defaultValue={fund?.note} /></Field>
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

/** Kế toán: xác nhận đã đối chiếu / đánh dấu sai (kèm lý do) khoản chờ xác nhận — cả lô trả gộp khi có batchId */
/** Đề nghị chi chờ duyệt: số liệu điền sẵn vào form Duyệt */
export interface ApprovePrefill {
  date: string;
  accountId?: string;
  amount: number;
  /** Sửa được số tiền (một khoản VND, không phải lô gộp) */
  editAmount: boolean;
}

/**
 * Nút duyệt / xác nhận một khoản (hoặc một lô trả gộp) + nút đánh dấu sai / từ chối.
 * Đề nghị chi (`approve`): mở form sửa ngày, quỹ, số tiền rồi duyệt; khoản khác: xác nhận ngay.
 */
export function ConfirmTxnButtons({ id, batchId, label, flagged, approve, funds }: { id?: string; batchId?: string; label: string; flagged?: boolean; approve?: ApprovePrefill; funds?: FundOption[] }) {
  const [pending, start] = useTransition();
  const target = { id, batchId };
  return (
    <span className="inline-flex">
      {approve ? (
        <ActionDialog
          trigger={<Button variant="ghost" size="icon" className="size-7 text-emerald-700" aria-label={`Duyệt ${label}`} title="Duyệt"><Check className="size-3.5" /></Button>}
          title="Duyệt đề nghị chi"
          description={label}
          info="Duyệt xong mới trừ quỹ và tính vào Đã trả / chi phí. Sửa ngày, quỹ cho đúng lần chi thực tế; người ghi được báo khi có sửa."
          action={approveTxnForm.bind(null, target)}
          submitLabel="Duyệt"
          successMessage="Đã duyệt"
          formClassName="sm:grid-cols-2"
        >
          {(e) => (
            <>
              <Field label="Ngày chi" htmlFor="adate" error={e.date}><Input id="adate" name="date" type="date" defaultValue={approve.date} /></Field>
              <FundSelect funds={funds} label="Chi từ quỹ" id="aaccount" defaultValue={approve.accountId} />
              {approve.editAmount && <Field label="Số tiền (VND)" htmlFor="aamount" error={e.amount}><MoneyInput id="aamount" name="amount" defaultValue={approve.amount} /></Field>}
            </>
          )}
        </ActionDialog>
      ) : (
        <Button
          variant="ghost"
          size="icon"
          className="size-7 text-emerald-700"
          aria-label={`Xác nhận ${label}`}
          title="Xác nhận đã đối chiếu"
          disabled={pending}
          onClick={() => start(async () => {
            const r = await confirmTxns(target);
            if (r.error) toast.error(r.error);
            else toast.success(`Đã xác nhận ${r.count} khoản`);
          })}
        >
          <Check className="size-3.5" />
        </Button>
      )}
      {!flagged && (
        <Button
          variant="ghost"
          size="icon"
          className="size-7 text-amber-700"
          aria-label={`${approve ? "Từ chối" : "Đánh dấu sai"} ${label}`}
          title={approve ? "Từ chối" : "Đánh dấu sai"}
          disabled={pending}
          onClick={() => {
            const note = prompt(`${approve ? "Từ chối đề nghị" : "Đánh dấu sai"} — lý do (người ghi được báo để huỷ / ghi lại):`);
            if (!note?.trim()) return;
            start(async () => {
              const r = await flagTxns(target, note);
              if (r.error) toast.error(r.error);
              else toast.success("Đã báo người ghi");
            });
          }}
        >
          <Flag className="size-3.5" />
        </Button>
      )}
    </span>
  );
}

/** Một khoản trong hộp "Duyệt cả tour" */
export interface TourApproveItem {
  id: string;
  date: string;
  kindLabel: string;
  text: string;
  amount: number;
  by?: string;
  /** Đề nghị chi (duyệt) — còn lại là xác nhận khoản đã tính */
  awaiting: boolean;
  flagNote?: string;
}

/** Duyệt / xác nhận nhiều khoản của một tour một lần (bỏ tick khoản chưa ổn — giữ chờ duyệt) */
export function ApproveTourDialog({ items, label, compact }: { items: TourApproveItem[]; label: string; compact?: boolean }) {
  const [open, setOpen] = useState(false);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [pending, start] = useTransition();
  const chosen = items.filter((x) => picked.has(x.id));
  const total = chosen.reduce((t, x) => t + x.amount, 0);
  return (
    <Dialog
      open={open}
      onOpenChange={(o) => {
        setOpen(o);
        // Mở lại: tick sẵn mọi khoản trừ khoản đang bị báo sai
        if (o) setPicked(new Set(items.filter((x) => !x.flagNote).map((x) => x.id)));
      }}
    >
      <DialogTrigger asChild>
        <Button size="sm" variant="outline" className={compact ? "h-7 px-2 text-xs" : undefined}><Check /> Duyệt cả tour ({items.length})</Button>
      </DialogTrigger>
      <DialogContent className="max-h-[90svh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle className="flex items-center">Duyệt cả tour {label}<InfoTip>Khoản bỏ tick vẫn chờ duyệt. Cần sửa ngày / quỹ / số tiền hoặc từ chối thì làm ở từng dòng.</InfoTip></DialogTitle>
          <DialogDescription>Đề nghị chi được duyệt sẽ trừ quỹ và tính vào Đã trả / chi phí ngay.</DialogDescription>
        </DialogHeader>
        <ul className="divide-y rounded-md border text-sm">
          {items.map((x) => (
            <li key={x.id}>
              <label className="flex cursor-pointer items-start gap-3 px-3 py-2 hover:bg-muted/40">
                <input
                  type="checkbox"
                  className="mt-1"
                  checked={picked.has(x.id)}
                  onChange={(e) => setPicked((p) => { const n = new Set(p); if (e.target.checked) n.add(x.id); else n.delete(x.id); return n; })}
                />
                <span className="min-w-0 flex-1">
                  <span className="font-medium">{x.kindLabel}</span>
                  {!x.awaiting && <span className="ml-1 text-xs text-muted-foreground">(xác nhận)</span>}
                  <span className="text-muted-foreground"> · {x.date.split("-").reverse().join("/")}{x.by && <> · {x.by}</>}</span>
                  {x.text && <span className="block truncate text-xs text-muted-foreground">{x.text}</span>}
                  {x.flagNote && <span className="block text-xs text-rose-700">KT báo sai: {x.flagNote}</span>}
                </span>
                <span className="shrink-0 tabular-nums">{money(x.amount)}</span>
              </label>
            </li>
          ))}
        </ul>
        <DialogFooter className="items-center gap-2 sm:justify-between">
          <span className="text-sm text-muted-foreground">{chosen.length}/{items.length} khoản · <span className="font-medium text-foreground tabular-nums">{money(total)}đ</span></span>
          <Button
            disabled={pending || !chosen.length}
            onClick={() => start(async () => {
              const r = await confirmTxns({ ids: chosen.map((x) => x.id) });
              if (r.error) toast.error(r.error);
              else {
                toast.success(`Đã duyệt ${r.count} khoản`);
                setOpen(false);
              }
            })}
          >
            Duyệt {chosen.length} khoản
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** Nhãn trạng thái duyệt / xác nhận của một khoản */
export function TxnConfirmTag({ needsConfirm, flagNote, awaiting }: { needsConfirm?: boolean; flagNote?: string; awaiting?: boolean }) {
  if (flagNote) return <span className="rounded bg-rose-50 px-1 text-xs text-rose-700 dark:bg-rose-950/40" title={flagNote}>{awaiting ? "KT từ chối" : "KT báo sai"}: {flagNote}</span>;
  if (awaiting) return <span className="rounded bg-amber-50 px-1 text-xs text-amber-800 dark:bg-amber-950/40">Chờ KT duyệt</span>;
  if (needsConfirm) return <span className="rounded bg-amber-50 px-1 text-xs text-amber-800 dark:bg-amber-950/40">Chờ KT xác nhận</span>;
  return null;
}
