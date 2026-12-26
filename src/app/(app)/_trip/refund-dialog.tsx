"use client";

import { useState } from "react";
import { Undo2 } from "lucide-react";
import { refundCustomer, saveSupplierRefund } from "@/app/actions/refunds";
import { ActionDialog, ConfirmCheck } from "@/components/action-dialog";
import { Field, NativeSelect } from "@/components/form-field";
import { FundSelect, type FundOption } from "@/components/fund-select";
import { MethodSelect } from "@/components/method-select";
import { MoneyInput } from "@/components/money-input";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { money } from "@/lib/format";

/** Dữ liệu form Hoàn tiền khách của một booking — dựng ở `refundForm` (src/lib/data/customer-pay.ts) */
export interface RefundFormProps {
  bookingId: string;
  /** Sales gửi đề nghị cho kế toán; kế toán / quản lý ghi thẳng khoản đã chuyển */
  requestOnly: boolean;
  currency: "VND" | "USD";
  usdRate: number;
  /** Số phải hoàn, theo `currency` */
  amount?: number;
  note?: string;
  /** Booking đã huỷ: invoice không còn đòi tiền */
  cancelled: boolean;
  invoices: { id: string; label: string }[];
  funds?: FundOption[];
  methods: string[];
  today: string;
}

/** Hoàn tiền khách: sales gửi đề nghị cho kế toán; kế toán / quản lý ghi thẳng khoản đã chuyển */
export function RefundDialog({ trigger, ...form }: RefundFormProps & { trigger?: React.ReactNode }) {
  const { bookingId, requestOnly } = form;
  return (
    <ActionDialog
      trigger={trigger ?? <Button variant="outline" size="sm"><Undo2 /> Hoàn tiền</Button>}
      title={requestOnly ? "Đề nghị hoàn tiền khách" : "Hoàn tiền khách"}
      info={requestOnly ? "Kế toán lập lệnh chuyển ở Thu chi; tiền chỉ trừ vào số đã thu khi kế toán bấm Đã chi." : "Ghi khoản đã chuyển trả khách, trừ ngay vào số đã thu."}
      action={refundCustomer.bind(null, bookingId)}
      once
      submitLabel={requestOnly ? "Gửi kế toán" : "Lưu"}
      successMessage={requestOnly ? "Đã gửi kế toán" : "Đã ghi hoàn tiền"}
      formClassName="grid-cols-2"
    >
      {(e) => <RefundFields e={e} {...form} />}
    </ActionDialog>
  );
}

/** Tách riêng để mỗi lần mở form là một lần điền mới theo số phải hoàn hiện tại */
function RefundFields({ e, requestOnly, currency, usdRate, amount, note, cancelled, invoices, funds, methods, today }: RefundFormProps & { e: Record<string, string> }) {
  const [cur, setCur] = useState(currency);
  const [amt, setAmt] = useState(amount ? String(amount) : "");
  const [fx, setFx] = useState(String(usdRate));
  const [fund, setFund] = useState("");
  // Hoàn nhiều hơn phần trả thừa: tổng invoice không đổi nên link khách quay lại "còn phải trả" đúng số vừa hoàn
  const vnd = (n: number, c: string, rate: number) => (c === "USD" ? n * rate : n);
  const over = cancelled ? 0 : vnd(Number(amt) || 0, cur, Number(fx) || usdRate) - vnd(amount ?? 0, currency, usdRate);
  return (
    <>
      <Field label="Tiền tệ" htmlFor="currency">
        <NativeSelect id="currency" name="currency" value={cur} onChange={(ev) => setCur(ev.target.value as "VND" | "USD")}><option>USD</option><option>VND</option></NativeSelect>
      </Field>
      <Field label={`Số tiền (${cur})`} htmlFor="originalAmount" error={e.originalAmount} hint={cur === "USD" && Number(amt) > 0 ? `= ${money(Number(amt) * (Number(fx) || usdRate))}đ` : undefined}>
        <MoneyInput id="originalAmount" name="originalAmount" currency={cur} value={amt} onChange={setAmt} />
      </Field>
      {cur === "USD" && <Field label="Tỷ giá" htmlFor="fxRate" error={e.fxRate}><MoneyInput id="fxRate" name="fxRate" value={fx} onChange={setFx} /></Field>}
      {invoices.length > 1 ? (
        <Field label="Invoice" htmlFor="invoiceId" className={cur === "USD" ? undefined : "col-span-2"}>
          <NativeSelect id="invoiceId" name="invoiceId" defaultValue=""><option value="">— Chưa gán —</option>{invoices.map((x) => <option key={x.id} value={x.id}>{x.label}</option>)}</NativeSelect>
        </Field>
      ) : invoices[0] && <input type="hidden" name="invoiceId" value={invoices[0].id} />}
      <Field label="Lý do" htmlFor="note" error={e.note} className="col-span-2"><Input id="note" name="note" defaultValue={note} placeholder="Khách trả thừa, bỏ bớt dịch vụ…" /></Field>
      {over > 100_000 && (
        <p className="col-span-2 text-xs text-amber-700">Vượt phần khách trả thừa: hoàn xong, invoice ghi khách còn phải trả {money(over)}đ. Giảm giá / bớt dịch vụ thì thêm khoản Giảm trừ vào invoice trước.</p>
      )}
      <Field label="Nơi khách nhận tiền" htmlFor="payeeInfo" error={e.payeeInfo} className="col-span-2"><Input id="payeeInfo" name="payeeInfo" placeholder="Wise / ngân hàng, tên và số tài khoản" /></Field>
      {!requestOnly && (
        <>
          <Field label="Ngày chi" htmlFor="date" error={e.date}><Input id="date" name="date" type="date" defaultValue={today} max={today} /></Field>
          <Field label="Phương thức" htmlFor="method"><MethodSelect methods={methods} /></Field>
          <FundSelect funds={funds} label="Từ quỹ" className="col-span-2" value={fund} onChange={setFund} required error={e.accountId} currency={cur} />
          <ConfirmCheck text={e.confirm} />
        </>
      )}
    </>
  );
}

/** Ghi NCC hoàn tiền cho 1 dịch vụ: về quỹ công ty hoặc NCC giữ lại trừ kỳ sau */
export function SupplierRefundDialog({ serviceId, supplierName, description, over, canKeep, needsConfirm, funds, methods, today }: {
  serviceId: string; supplierName: string; description: string; over: number;
  /** Có hồ sơ NCC → chọn được "NCC giữ lại" */
  canKeep: boolean; needsConfirm: boolean; funds?: FundOption[]; methods: string[]; today: string;
}) {
  const [to, setTo] = useState("");
  return (
    <ActionDialog
      trigger={<Button size="sm" variant="outline"><Undo2 /> Ghi hoàn</Button>}
      title="NCC hoàn tiền"
      description={`${supplierName} · ${description}${needsConfirm ? " — kế toán xác nhận tiền về rồi mới tính" : ""}`}
      action={saveSupplierRefund.bind(null, serviceId)}
      successMessage={needsConfirm ? "Đã báo kế toán" : "Đã ghi NCC hoàn tiền"}
      formClassName="sm:grid-cols-2"
    >
      {(e) => (
        <>
          <Field label="Số tiền (VND)" htmlFor="amount" error={e.amount}><MoneyInput id="amount" name="amount" defaultValue={Math.round(over)} /></Field>
          <Field label="Ngày" htmlFor="date" error={e.date}><Input id="date" name="date" type="date" defaultValue={today} /></Field>
          <FundSelect funds={funds} label="Nhận vào" value={to} onChange={setTo} required error={e.accountId} currency="VND" className="sm:col-span-2" extra={canKeep && funds ? { label: "Không chuyển về", options: [{ value: "prepaid", label: `${supplierName} giữ lại, trừ kỳ sau` }] } : undefined} />
          {to !== "prepaid" && <Field label="Phương thức" htmlFor="method"><MethodSelect methods={methods} /></Field>}
          <Field label="Nội dung" htmlFor="note" className={to === "prepaid" ? "sm:col-span-2" : undefined}><Input id="note" name="note" /></Field>
        </>
      )}
    </ActionDialog>
  );
}
