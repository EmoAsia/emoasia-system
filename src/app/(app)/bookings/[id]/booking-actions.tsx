"use client";

import { ChannelFields, PartnerSellField, sharePartner, useChannel } from "@/components/channel-fields";
import type { Partner } from "@/lib/domain/channel";
import { MethodSelect } from "@/components/method-select";
import { MoneyInput } from "@/components/money-input";
import { NationalitySelect } from "@/components/nationality-select";
import { BookingDatesFields } from "@/components/travel-dates-fields";
import { TourCodeField, useTourCode, type CodeSales } from "@/components/tour-code-field";
import { saleLock } from "@/lib/domain/booking-state";
import { diffDays, fmtDate } from "@/lib/domain/dates";
import { useState } from "react";
import { toast } from "sonner";
import { Pencil, Send } from "lucide-react";
import { addPayment, previewBookingChange, sendToOps, updateBooking } from "@/app/actions/bookings";
import { ChangeImpact } from "@/components/change-impact";
import { ActionDialog, ConfirmCheck } from "@/components/action-dialog";
import { GuestFields, useGuests } from "@/components/guest-fields";
import { Field, NativeSelect } from "@/components/form-field";
import { FundSelect, suggestFund, type FundOption } from "@/components/fund-select";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { PAYMENT_KIND_LABEL } from "@/lib/domain/labels";
import { PAYMENT_KINDS, type Booking, type BookingCurrency } from "@/lib/domain/types";
import { BookingCurrencyFields, usePriceConvert } from "@/components/booking-currency-fields";
import { useRun } from "@/components/use-run";
import type { CheckItem } from "@/lib/domain/ops";
import { money, moneyCur } from "@/lib/format";

export function EditBookingDialog({ b, sales, codeLocked, closedAtLocked, usdRate, canReassign, partners }: { partners: Partner[]; /** Được chuyển sales chính */ canReassign?: boolean; b: Booking; sales: ({ id: string; name: string } & CodeSales)[]; codeLocked: boolean; /** Sales, đã gửi điều hành */ closedAtLocked?: boolean; usdRate: number }) {
  // Tour đã hoàn tất / booking đã huỷ: khoá ngày, số khách, giá với mọi vai trò
  const lock = saleLock(b);
  // Giá trị lúc mở form: server chỉ ghi ô vừa đổi, không đè phần người khác sửa trong lúc form đang mở
  const was = {
    code: b.code, customerName: b.customerName, phone: b.phone, email: b.email, nationality: b.nationality, startDate: b.startDate, endDate: b.endDate, closedAt: b.closedAt,
    adults: b.adults, children: b.children, infants: b.infants ?? 0, landTourVN: b.landTourVN, landTourIntl: b.landTourIntl, airfare: b.airfare, currency: b.currency ?? "VND", fxRate: b.currency === "USD" ? b.fxRate : 1,
    salesId: b.salesId, supportSalesId: b.supportSalesId, note: b.note, channel: b.channel ?? "B2C", partnerId: b.partnerId, partnerSell: b.partnerSell,
  };
  return (
    <ActionDialog
      trigger={<Button variant="outline" size="sm"><Pencil /> Sửa</Button>}
      title="Sửa booking"
      description={lock ? `${lock} ngày, số khách, giá bán.` : b.opsStatus !== "NOT_SENT" ? "Đã gửi điều hành: thay đổi giá bán, ngày, số khách, tên, liên hệ, ghi chú sẽ được báo cho điều hành phụ trách." : undefined}
      action={updateBooking.bind(null, b.id)}
      className="sm:max-w-2xl"
      formClassName="sm:grid-cols-2"
    >
      {(e) => (
        <>
          <input type="hidden" name="was" value={JSON.stringify(was)} />
          <EditBookingCore b={b} e={e} dateLocked={!!lock} owner={sales.find((s) => s.id === b.salesId)} codeLocked={codeLocked} closedAtHint={lock ?? (closedAtLocked ? "Đã khoá sau khi gửi điều hành — nhờ Quản lý sửa" : undefined)} />
          <BookingPriceFields b={b} partners={partners} e={e} usdRate={usdRate} locked={!!lock} lockHint={lock} />
          {canReassign && (
            <Field label="Sales chính" htmlFor="salesId" error={e.salesId} info="Chuyển booking cho người khác phụ trách: hoa hồng và doanh thu KPI của booking tính cho người mới. Cả hai người được báo. Tour đã hoàn tất thì không chuyển được.">
              <NativeSelect id="salesId" name="salesId" defaultValue={b.salesId}>
                {sales.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
              </NativeSelect>
            </Field>
          )}
          <Field label="Sales hỗ trợ" htmlFor="supportSalesId" error={e.supportSalesId}>
            <NativeSelect id="supportSalesId" name="supportSalesId" defaultValue={b.supportSalesId ?? ""}>
              <option value="">— Không —</option>
              {sales.filter((s) => s.id !== b.salesId).map((s) => (
                <option key={s.id} value={s.id}>{s.name}</option>
              ))}
            </NativeSelect>
          </Field>
          <Field label="Ghi chú" htmlFor="note" className="sm:col-span-2"><Textarea id="note" name="note" rows={2} defaultValue={b.note} /></Field>
          <ChangeImpact load={previewBookingChange.bind(null, b.id)} />
        </>
      )}
    </ActionDialog>
  );
}

/** Gửi điều hành: bắt buộc chọn 1 người team Ops phụ trách (người đó nhận thông báo) */
export function SendToOpsButton({ id, opsTeam, defaultOwnerId, checks = [] }: { id: string; opsTeam: { id: string; name: string }[]; defaultOwnerId?: string; checks?: CheckItem[] }) {
  const missing = checks.filter((c) => !c.ok).length;
  const [open, setOpen] = useState(false);
  const [owner, setOwner] = useState(defaultOwnerId && opsTeam.some((u) => u.id === defaultOwnerId) ? defaultOwnerId : "");
  const [pending, start] = useRun();
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button size="sm">
          <Send /> Gửi điều hành
        </Button>
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Gửi điều hành</DialogTitle>
          <DialogDescription>Chọn người điều hành phụ trách — người này nhận thông báo. Sau khi gửi, code và ngày chốt sẽ bị khoá; giá bán, ngày, số khách, danh sách khách vẫn sửa được (điều hành được báo).</DialogDescription>
        </DialogHeader>
        {checks.length > 0 && (
          <div className="rounded-lg border px-3 py-2 text-sm">
            <p className="mb-1 font-medium">Thông tin bàn giao{missing > 0 && <span className="font-normal text-muted-foreground"> · còn thiếu {missing} — vẫn gửi được, bổ sung sau ở tab Danh sách khách</span>}</p>
            <ul className="space-y-1">
              {checks.map((c) => (
                <li key={c.key} className="flex items-center gap-2">
                  <span className={c.ok ? "text-emerald-700" : "text-amber-700"} aria-hidden>{c.ok ? "✓" : "○"}</span>
                  <span className={c.ok ? "text-muted-foreground" : ""}>{c.label}</span>
                  {c.detail && <span className="text-xs text-muted-foreground">({c.detail})</span>}
                  <span className="sr-only">{c.ok ? "— đã có" : "— còn thiếu"}</span>
                </li>
              ))}
            </ul>
          </div>
        )}
        <Field label="Điều hành phụ trách *" htmlFor="ops-owner">
          <NativeSelect id="ops-owner" value={owner} onChange={(e) => setOwner(e.target.value)}>
            <option value="">— Chọn người team Ops —</option>
            {opsTeam.map((u) => (
              <option key={u.id} value={u.id}>{u.name}</option>
            ))}
          </NativeSelect>
        </Field>
        {opsTeam.length === 0 && <p className="text-sm text-destructive">Chưa có ai trong team Ops — Quản trị vào Quản trị › Người dùng để gán team.</p>}
        <DialogFooter>
          <Button
            disabled={pending || !owner}
            onClick={() =>
              start(async () => {
                const r = await sendToOps(id, owner);
                if (r.error) return void toast.error(r.error);
                toast.success("Đã gửi điều hành");
                setOpen(false);
              })
            }
          >
            <Send /> {pending ? "Đang gửi…" : "Gửi điều hành"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** Điền sẵn theo đợt thanh toán đang chờ thu */
export interface PaymentPreset {
  kind: "DEPOSIT" | "BALANCE";
  currency: "VND" | "USD";
  amount?: number;
  invoiceId?: string;
  note?: string;
}

/** Dữ liệu form Ghi tiền khách của một booking — dựng ở `paymentForm` (src/lib/data/customer-pay.ts) */
export interface PaymentFormProps {
  id: string;
  methods: string[];
  usdRate: number;
  today: string;
  /** Invoice còn hiệu lực (≥ 2 thì chọn khoản này trả cho invoice nào) */
  invoices: { id: string; label: string }[];
  preset: PaymentPreset;
  /** Quỹ nhận tiền — chỉ người có quyền tài chính; sales ghi thì Kế toán chọn quỹ lúc xác nhận */
  funds?: FundOption[];
  /** Guide của tour: chọn được "guide thu hộ" (tiền ở guide tới khi quyết toán) */
  guides?: { id: string; name: string }[];
}

export function AddPaymentDialog({ trigger, open, onOpenChange, head, ...form }: PaymentFormProps & {
  trigger?: React.ReactNode;
  /** Điều khiển từ ngoài (Thu chi: chọn booking trước rồi mở) — khi có thì không hiện nút */
  open?: boolean;
  onOpenChange?: (o: boolean) => void;
  /** Dòng đầu form (vd. booking đang ghi + nút đổi booking) */
  head?: React.ReactNode;
}) {
  return (
    <ActionDialog
      open={open}
      onOpenChange={onOpenChange}
      trigger={trigger}
      className="sm:max-w-md"
      title="Ghi tiền về"
      info="Số tiền khách thực trả. Sales ghi thì chờ Kế toán đối chiếu sao kê, xác nhận xong mới tính là đã thu."
      action={addPayment.bind(null, form.id)}
      once
      successMessage="Đã ghi tiền về"
      formClassName="grid-cols-2"
    >
      {(e) => <>{head && <div className="col-span-2">{head}</div>}<PaymentFields e={e} {...form} /></>}
    </ActionDialog>
  );
}

/** Tách riêng để mỗi lần mở form là một lần điền mới theo đợt đang chờ thu */
function PaymentFields({ e, methods, usdRate, today, invoices, preset, funds, guides }: PaymentFormProps & { e: Record<string, string> }) {
  const [cur, setCur] = useState(preset.currency);
  const [amt, setAmt] = useState(preset.amount ? String(preset.amount) : "");
  const [fx, setFx] = useState(String(usdRate));
  const [method, setMethod] = useState("");
  const [picked, setPicked] = useState<string>();
  const fund = picked ?? suggestFund(funds, method, cur)?.id ?? "";
  return (
    <>
      {invoices.length > 1 ? (
        <Field label="Invoice" htmlFor="invoiceId" className="col-span-2">
          <NativeSelect id="invoiceId" name="invoiceId" defaultValue={preset.invoiceId ?? ""}>
            {invoices.map((x) => <option key={x.id} value={x.id}>{x.label}</option>)}
            <option value="">— Chưa gán —</option>
          </NativeSelect>
        </Field>
      ) : preset.invoiceId && <input type="hidden" name="invoiceId" value={preset.invoiceId} />}
      <Field label="Loại" htmlFor="kind">
        <NativeSelect id="kind" name="kind" defaultValue={preset.kind}>
          {(["DEPOSIT", "BALANCE"] as const).map((k) => <option key={k} value={k}>{PAYMENT_KIND_LABEL[k]}</option>)}
        </NativeSelect>
      </Field>
      <Field label="Ngày" htmlFor="date" error={e.date}><Input id="date" name="date" type="date" defaultValue={today} max={today} /></Field>
      <Field label="Tiền tệ" htmlFor="currency">
        <NativeSelect id="currency" name="currency" value={cur} onChange={(ev) => setCur(ev.target.value as "VND" | "USD")}>
          <option>USD</option>
          <option>VND</option>
        </NativeSelect>
      </Field>
      <Field label={`Số tiền (${cur})`} htmlFor="originalAmount" error={e.originalAmount} hint={cur === "USD" && Number(amt) > 0 ? `= ${money(Number(amt) * (Number(fx) || usdRate))}đ` : undefined}>
        <MoneyInput id="originalAmount" name="originalAmount" currency={cur} value={amt} onChange={setAmt} />
      </Field>
      {cur === "USD" && (
        <Field label="Tỷ giá" htmlFor="fxRate" error={e.fxRate} info="Tỷ giá lúc nhận tiền, dùng tính số VND vào quỹ. Công nợ khách tính theo USD nên tỷ giá không làm khách thiếu / thừa tiền."><MoneyInput id="fxRate" name="fxRate" value={fx} onChange={setFx} /></Field>
      )}
      <Field label="Phương thức" htmlFor="method" className={cur === "VND" ? "col-span-2" : undefined}>
        <MethodSelect methods={methods} value={method} onChange={setMethod} />
      </Field>
      {funds ? (
        <FundSelect funds={funds} label="Vào quỹ" className="col-span-2" value={fund} onChange={setPicked} required error={e.accountId} currency={cur} extra={guides?.length ? { label: "Guide thu hộ (cấn khi quyết toán)", options: guides.map((g) => ({ value: `guide:${g.id}`, label: g.name })) } : undefined} />
      ) : !!guides?.length && (
        <Field label="Người thu" htmlFor="accountId" className="col-span-2" error={e.accountId}>
          <NativeSelect id="accountId" name="accountId" defaultValue="">
            <option value="">Công ty</option>
            {guides.map((g) => <option key={g.id} value={`guide:${g.id}`}>Guide {g.name} thu hộ</option>)}
          </NativeSelect>
        </Field>
      )}
      <Field label="Ghi chú" htmlFor="note" className="col-span-2"><Input id="note" name="note" defaultValue={preset.note} placeholder="Bank slip, tài khoản công ty / cá nhân…" /></Field>
      <ConfirmCheck text={e.confirm} />
    </>
  );
}

/** Tiền tệ + 3 ô giá bán của form sửa booking (state riêng: mỗi lần mở form lấy lại giá đang lưu) */
/** Kênh bán + giá: chọn đại lý ăn chia thì có ô giá bán cho khách */
function BookingPriceFields({ b, partners, e, usdRate, locked, lockHint }: { b: Booking; partners: Partner[]; e: Record<string, string>; usdRate: number; locked?: boolean; lockHint?: React.ReactNode }) {
  const [currency, setCurrency] = useState<BookingCurrency>(b.currency ?? "VND");
  const [fx, setFx] = useState(String(b.currency === "USD" ? b.fxRate ?? usdRate : usdRate));
  const [vn, setVn] = useState(String(b.landTourVN || 0));
  const [intl, setIntl] = useState(String(b.landTourIntl || 0));
  const [air, setAir] = useState(String(b.airfare || 0));
  const [sell, setSell] = useState(b.partnerSell ? String(b.partnerSell) : "");
  const ch = useChannel(b), share = sharePartner(ch, partners), auto = !!share && Number(sell) > 0;
  const convert = usePriceConvert();
  const onCurrency = (c: BookingCurrency) => {
    setCurrency(c);
    setVn(convert(vn, c, fx)); setIntl(convert(intl, c, fx)); setAir(convert(air, c, fx)); setSell(convert(sell, c, fx));
  };
  const total = (Number(vn) || 0) + (Number(intl) || 0) + (Number(air) || 0);
  return (
    <>
      <ChannelFields form={ch} partners={partners} errors={e} />
      <BookingCurrencyFields currency={currency} onCurrency={onCurrency} fxRate={fx} onFxRate={setFx} companyRate={usdRate} errors={e} readOnly={locked}
        hint={currency !== (b.currency ?? "VND") ? `Đã quy theo tỷ giá: tổng ${moneyCur(total, currency)}` : undefined} />
      {share && <PartnerSellField partner={share} currency={currency} value={sell} onChange={setSell} error={e.partnerSell} readOnly={locked} />}
      {auto ? <><input type="hidden" name="landTourVN" value={vn} /><input type="hidden" name="landTourIntl" value={intl} /><input type="hidden" name="airfare" value={air} /></> : <>
      <Field label={`Land tour VN (${currency})`} htmlFor="landTourVN" error={e.landTourVN} hint={lockHint}><MoneyInput id="landTourVN" name="landTourVN" currency={currency} value={vn} onChange={setVn} readOnly={locked} /></Field>
      <Field label={`Land tour nước ngoài (${currency})`} htmlFor="landTourIntl" error={e.landTourIntl}><MoneyInput id="landTourIntl" name="landTourIntl" currency={currency} value={intl} onChange={setIntl} readOnly={locked} /></Field>
      <Field label={`Vé máy bay — giá bán (${currency})`} htmlFor="airfare" error={e.airfare}><MoneyInput id="airfare" name="airfare" currency={currency} value={air} onChange={setAir} readOnly={locked} /></Field>
      </>}
    </>
  );
}

/** Tên, liên hệ, ngày, số khách, code tour của form sửa booking (code có gợi ý như form tạo booking) */
function EditBookingCore({ b, e, owner, codeLocked, closedAtHint, dateLocked }: {
  dateLocked: boolean; b: Booking; e: Record<string, string | undefined>; owner?: CodeSales; codeLocked: boolean; /** Có = khoá ngày chốt, lý do */ closedAtHint?: string;
}) {
  const [name, setName] = useState(b.customerName);
  const [start, setStart] = useState(b.startDate);
  const [end, setEnd] = useState(b.endDate);
  const guests = useGuests(b);
  const daysOf = (s?: string, en?: string) => (s && en && en >= s ? diffDays(s, en) + 1 : 0);
  // Code đang có giữ nguyên: đổi tên / ngày / số khách chỉ hiện gợi ý + nút "Theo gợi ý" (không tự đổi code đã dùng)
  const code = useTourCode({ name, sales: owner, start, days: daysOf(start, end), pax: guests.pax }, b.code);
  const sent = b.opsStatus !== "NOT_SENT";
  return (
    <>
      <Field label="Tên khách *" htmlFor="customerName" error={e.customerName}><Input id="customerName" name="customerName" value={name} onChange={(ev) => setName(ev.target.value)} /></Field>
      <Field label="Quốc tịch" htmlFor="nationality" error={e.nationality}><NationalitySelect id="nationality" defaultValue={b.nationality} /></Field>
      <Field label="Phone / WhatsApp" htmlFor="phone"><Input id="phone" name="phone" defaultValue={b.phone} /></Field>
      <Field label="Email" htmlFor="email"><Input id="email" name="email" defaultValue={b.email} /></Field>
      <BookingDatesFields start={start} setStart={setStart} end={end} setEnd={setEnd} errors={e} readOnly={dateLocked} />
      {b.holdUntil ? (
        <Field label="Giữ chỗ tới ngày" htmlFor="closedAt" info="Đổi hạn ở menu ⋯ › Gia hạn giữ chỗ"><Input value={fmtDate(b.holdUntil)} readOnly aria-label="Giữ chỗ tới ngày" /><input type="hidden" id="closedAt" name="closedAt" value={b.closedAt} /></Field>
      ) : (
        <Field label="Ngày chốt" htmlFor="closedAt" error={e.closedAt} hint={closedAtHint}><Input id="closedAt" name="closedAt" type="date" defaultValue={b.closedAt} readOnly={!!closedAtHint} /></Field>
      )}
      <GuestFields guests={guests} errors={e} readOnly={dateLocked} ages={b} />
      {codeLocked || sent ? (
        <Field label="Code tour *" htmlFor="code" error={e.code} hint={sent ? "Đã gửi điều hành — đổi code ở Phiếu điều tour (báo sales / NCC)" : "Đã khoá"} className="sm:col-span-2">
          <Input id="code" name="code" className="font-mono" defaultValue={b.code} readOnly />
        </Field>
      ) : (
        <TourCodeField code={code} label="Code tour *" error={e.code} />
      )}
    </>
  );
}
