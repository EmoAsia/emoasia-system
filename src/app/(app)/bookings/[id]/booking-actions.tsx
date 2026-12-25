"use client";

import { stripThousands } from "@/lib/domain/money-text";
import { MethodSelect } from "@/components/method-select";
import { MoneyInput } from "@/components/money-input";
import { NationalitySelect } from "@/components/nationality-select";
import { BookingDatesFields } from "@/components/travel-dates-fields";
import { TourCodeField, useTourCode, type CodeSales } from "@/components/tour-code-field";
import { diffDays } from "@/lib/domain/dates";
import { useState, useTransition } from "react";
import { toast } from "sonner";
import { CalendarClock, ChevronDown, Ellipsis, Pencil, Send, Trash2 } from "lucide-react";
import { addPayment, deletePayment, previewBookingChange, sendToOps, setBookingStatus, updateBooking } from "@/app/actions/bookings";
import { ChangeImpact } from "@/components/change-impact";
import { ActionDialog } from "@/components/action-dialog";
import { Field, NativeSelect } from "@/components/form-field";
import { FundSelect, type FundOption } from "@/components/fund-select";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { BOOKING_STATUS_LABEL, PAYMENT_KIND_LABEL } from "@/lib/domain/labels";
import { BOOKING_STATUSES, PAYMENT_KINDS, type Booking, type BookingCurrency } from "@/lib/domain/types";
import { BookingCurrencyFields } from "@/components/booking-currency-fields";
import type { CheckItem } from "@/lib/domain/ops";
import { money } from "@/lib/format";
import { pillCls, type PillTone } from "@/components/lean";
import { cn } from "@/lib/utils";

export function EditBookingDialog({ b, sales, codeLocked, priceLocked, usdRate, canReassign }: { /** Được chuyển sales chính */ canReassign?: boolean; b: Booking; sales: ({ id: string; name: string } & CodeSales)[]; codeLocked: boolean; priceLocked?: boolean; usdRate: number }) {
  const lockHint = priceLocked ? "Đã khoá sau khi gửi điều hành — nhờ Quản lý sửa" : undefined;
  const [currency, setCurrency] = useState<BookingCurrency>(b.currency ?? "VND");
  const [fx, setFx] = useState(String(b.currency === "USD" ? b.fxRate ?? usdRate : usdRate));
  return (
    <ActionDialog
      trigger={<Button variant="outline" size="sm"><Pencil /> Sửa</Button>}
      title="Sửa booking"
      description={b.opsStatus !== "NOT_SENT" ? "Đã gửi điều hành: thay đổi ngày, số khách, tên, liên hệ, ghi chú sẽ được báo cho điều hành phụ trách." : undefined}
      action={updateBooking.bind(null, b.id)}
      className="sm:max-w-2xl"
      formClassName="sm:grid-cols-2"
    >
      {(e) => (
        <>
          <EditBookingCore b={b} e={e} owner={sales.find((s) => s.id === b.salesId)} codeLocked={codeLocked} priceLocked={priceLocked} lockHint={lockHint} />
          <BookingCurrencyFields currency={currency} onCurrency={setCurrency} fxRate={fx} onFxRate={setFx} errors={e} readOnly={priceLocked}
            hint={currency !== (b.currency ?? "VND") ? "Đổi tiền tệ không tự đổi số tiền bên dưới — nhập lại giá theo tiền tệ mới" : undefined} />
          <Field label={`Land tour VN (${currency})`} htmlFor="landTourVN" error={e.landTourVN} hint={lockHint}><MoneyInput id="landTourVN" name="landTourVN" defaultValue={b.landTourVN} readOnly={priceLocked} /></Field>
          <Field label={`Land tour nước ngoài (${currency})`} htmlFor="landTourIntl" error={e.landTourIntl}><MoneyInput id="landTourIntl" name="landTourIntl" defaultValue={b.landTourIntl} readOnly={priceLocked} /></Field>
          <Field label={`Vé máy bay — giá bán (${currency})`} htmlFor="airfare" error={e.airfare}><MoneyInput id="airfare" name="airfare" defaultValue={b.airfare} readOnly={priceLocked} /></Field>
          {canReassign && (
            <Field label="Sales chính" htmlFor="salesId" error={e.salesId} info="Chuyển booking cho người khác phụ trách: hoa hồng và doanh thu KPI của booking tính cho người mới. Cả hai người được báo. Tour đã hoàn tất thì không chuyển được.">
              <input type="hidden" name="salesIdWas" value={b.salesId} />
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

export function BookingStatusDialog({ b, open, onOpenChange }: { b: Booking; open?: boolean; onOpenChange?: (o: boolean) => void }) {
  return (
    <ActionDialog
      trigger={open === undefined ? <Button variant="outline" size="sm"><CalendarClock /> Trạng thái</Button> : undefined}
      open={open}
      onOpenChange={onOpenChange}
      title="Trạng thái booking"
      action={setBookingStatus.bind(null, b.id)}
    >
      {() => (
        <Field label="Trạng thái" htmlFor="status">
          <NativeSelect id="status" name="status" defaultValue={b.status}>
            {BOOKING_STATUSES.map((s) => (
              <option key={s} value={s}>{BOOKING_STATUS_LABEL[s]}</option>
            ))}
          </NativeSelect>
        </Field>
      )}
    </ActionDialog>
  );
}

/** Menu ··· ở đầu trang booking: thao tác ít dùng (đổi trạng thái booking) */
export function BookingMoreMenu({ b, status }: { b: Booking; status: boolean }) {
  const [statusOpen, setStatusOpen] = useState(false);
  if (!status) return null;
  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="outline" size="sm" aria-label="Thao tác khác"><Ellipsis /></Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuItem onSelect={() => setStatusOpen(true)}><CalendarClock /> Đổi trạng thái</DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <BookingStatusDialog b={b} open={statusOpen} onOpenChange={setStatusOpen} />
    </>
  );
}

/** Trạng thái duy nhất ở đầu trang booking; ai sửa được thì bấm để đổi trạng thái booking */
export function BookingStatusPill({ b, tone, label, title, canChange }: { b: Booking; tone: PillTone; label: string; title?: string; canChange: boolean }) {
  const [open, setOpen] = useState(false);
  if (!canChange) return <span className={pillCls(tone)} title={title}>{label}</span>;
  return (
    <>
      <button type="button" className={cn(pillCls(tone), "cursor-pointer hover:brightness-95")} title={title} aria-label={`${label} — đổi trạng thái booking`} onClick={() => setOpen(true)}>
        {label}<ChevronDown className="-ml-0.5 size-3 opacity-60" />
      </button>
      <BookingStatusDialog b={b} open={open} onOpenChange={setOpen} />
    </>
  );
}

/** Gửi điều hành: bắt buộc chọn 1 người team Ops phụ trách (người đó nhận thông báo) */
export function SendToOpsButton({ id, opsTeam, defaultOwnerId, checks = [] }: { id: string; opsTeam: { id: string; name: string }[]; defaultOwnerId?: string; checks?: CheckItem[] }) {
  const missing = checks.filter((c) => !c.ok).length;
  const [open, setOpen] = useState(false);
  const [owner, setOwner] = useState(defaultOwnerId && opsTeam.some((u) => u.id === defaultOwnerId) ? defaultOwnerId : "");
  const [pending, start] = useTransition();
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
          <DialogDescription>Chọn người điều hành phụ trách — người này nhận thông báo. Sau khi gửi, code và giá bán sẽ bị khoá; ngày, số khách, danh sách khách vẫn sửa được (điều hành được báo).</DialogDescription>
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

/** Điền sẵn khi ghi tiền từ 1 đợt thanh toán của invoice */
export interface PaymentPreset {
  kind?: "DEPOSIT" | "BALANCE";
  currency?: "VND" | "USD";
  amount?: number;
  invoiceId?: string;
  note?: string;
}

export function AddPaymentDialog({
  id, methods, usdRate, today, invoices, preset, trigger, funds, open, onOpenChange, head,
}: {
  /** Điều khiển từ ngoài (Thu chi: chọn booking trước rồi mở) — khi có thì không hiện nút */
  open?: boolean;
  onOpenChange?: (o: boolean) => void;
  /** Dòng đầu form (vd. booking đang ghi + nút đổi booking) */
  head?: React.ReactNode;
  id: string;
  methods: string[];
  usdRate: number;
  today: string;
  /** Invoice còn hiệu lực của booking (≥ 2 thì chọn khoản này trả cho invoice nào) */
  invoices?: { id: string; label: string }[];
  preset?: PaymentPreset;
  trigger?: React.ReactNode;
  /** Quỹ nhận tiền (module Tài chính bật) */
  funds?: FundOption[];
}) {
  const [cur, setCur] = useState<"VND" | "USD">(preset?.currency ?? "USD");
  const [amt, setAmt] = useState(preset?.amount ? String(preset.amount) : "");
  const [fx, setFx] = useState(String(usdRate));
  return (
    <ActionDialog
      open={open}
      onOpenChange={onOpenChange}
      trigger={open !== undefined ? undefined : trigger ?? <Button variant="outline" size="sm" className="w-full">+ Ghi thanh toán</Button>}
      title="Ghi thanh toán của khách"
      info="Nhập số tiền khách thực trả (cọc hoặc phần còn lại)"
      action={addPayment.bind(null, id)}
      successMessage="Đã ghi thanh toán"
      formClassName="grid-cols-2"
    >
      {(e) => (
        <>
          {head && <div className="col-span-2">{head}</div>}
          {invoices && invoices.length > 1 && (
            <Field label="Trả cho invoice" htmlFor="invoiceId" className="col-span-2">
              <NativeSelect id="invoiceId" name="invoiceId" defaultValue={preset?.invoiceId ?? ""}>
                <option value="">— Chưa gán —</option>
                {invoices.map((x) => <option key={x.id} value={x.id}>{x.label}</option>)}
              </NativeSelect>
            </Field>
          )}
          {invoices && invoices.length <= 1 && preset?.invoiceId && <input type="hidden" name="invoiceId" value={preset.invoiceId} />}
          <Field label="Loại" htmlFor="kind">
            <NativeSelect id="kind" name="kind" defaultValue={preset?.kind ?? "DEPOSIT"}>
              {PAYMENT_KINDS.map((k) => (
                <option key={k} value={k}>{PAYMENT_KIND_LABEL[k]}</option>
              ))}
            </NativeSelect>
          </Field>
          <Field label="Ngày" htmlFor="date" error={e.date}><Input id="date" name="date" type="date" defaultValue={today} /></Field>
          <Field label="Tiền tệ" htmlFor="currency">
            <NativeSelect id="currency" name="currency" value={cur} onChange={(ev) => setCur(ev.target.value as "VND" | "USD")}>
              <option>USD</option>
              <option>VND</option>
            </NativeSelect>
          </Field>
          <Field label={`Số tiền (${cur})`} htmlFor="originalAmount" error={e.originalAmount}>
            {cur === "VND" ? (
              <MoneyInput id="originalAmount" name="originalAmount" value={amt} onChange={setAmt} />
            ) : (
              <Input id="originalAmount" name="originalAmount" inputMode="decimal" value={amt} onChange={(ev) => setAmt(ev.target.value)} />
            )}
          </Field>
          {cur === "USD" && (
            <Field label="Tỉ giá" htmlFor="fxRate"><Input id="fxRate" name="fxRate" inputMode="numeric" value={fx} onChange={(ev) => setFx(ev.target.value)} /></Field>
          )}
            <Field label="Phương thức" htmlFor="method">
              <MethodSelect methods={methods} />
            </Field>
          <FundSelect funds={funds} label="Vào quỹ" className="col-span-2" />
          <Field label="Ghi chú" htmlFor="note" className="col-span-2"><Input id="note" name="note" defaultValue={preset?.note} placeholder="Bank slip, tài khoản công ty / cá nhân…" /></Field>
          {cur === "USD" && Number(amt) > 0 && (
            <p className="col-span-2 text-sm text-muted-foreground">= {money(Number(amt) * (Number(stripThousands(fx)) || usdRate))}đ</p>
          )}
        </>
      )}
    </ActionDialog>
  );
}

export function DeletePaymentButton({ bookingId, paymentId }: { bookingId: string; paymentId: string }) {
  const [pending, start] = useTransition();
  return (
    <Button
      variant="ghost"
      size="icon"
      className="size-7"
      disabled={pending}
      aria-label="Xoá thanh toán"
      onClick={() => {
        if (confirm("Xoá dòng thanh toán này?")) start(() => deletePayment(bookingId, paymentId));
      }}
    >
      <Trash2 className="size-3.5" />
    </Button>
  );
}

/** Tên, liên hệ, ngày, số khách, code tour của form sửa booking (code có gợi ý như form tạo booking) */
function EditBookingCore({ b, e, owner, codeLocked, priceLocked, lockHint }: {
  b: Booking; e: Record<string, string | undefined>; owner?: CodeSales; codeLocked: boolean; priceLocked?: boolean; lockHint?: string;
}) {
  const [name, setName] = useState(b.customerName);
  const [start, setStart] = useState(b.startDate);
  const [end, setEnd] = useState(b.endDate);
  const [adults, setAdults] = useState(String(b.adults ?? ""));
  const [children, setChildren] = useState(String(b.children ?? ""));
  const daysOf = (s?: string, en?: string) => (s && en && en >= s ? diffDays(s, en) + 1 : 0);
  // Code đang có giữ nguyên: đổi tên / ngày / số khách chỉ hiện gợi ý + nút "Theo gợi ý" (không tự đổi code đã dùng)
  const code = useTourCode({ name, sales: owner, start, days: daysOf(start, end), pax: (Number(adults) || 0) + (Number(children) || 0) }, b.code);
  const num = (f: (v: string) => void) => (ev: React.ChangeEvent<HTMLInputElement>) => f(ev.target.value.replace(/\D/g, ""));
  const sent = b.opsStatus !== "NOT_SENT";
  return (
    <>
      <Field label="Tên khách *" htmlFor="customerName" error={e.customerName}><Input id="customerName" name="customerName" value={name} onChange={(ev) => setName(ev.target.value)} /></Field>
      <Field label="Quốc tịch" htmlFor="nationality" error={e.nationality}><NationalitySelect id="nationality" defaultValue={b.nationality} /></Field>
      <Field label="Phone / WhatsApp" htmlFor="phone"><Input id="phone" name="phone" defaultValue={b.phone} /></Field>
      <Field label="Email" htmlFor="email"><Input id="email" name="email" defaultValue={b.email} /></Field>
      <BookingDatesFields start={start} setStart={setStart} end={end} setEnd={setEnd} errors={e} />
      <Field label="Ngày chốt" htmlFor="closedAt" error={e.closedAt} hint={lockHint}><Input id="closedAt" name="closedAt" type="date" defaultValue={b.closedAt} readOnly={priceLocked} /></Field>
      <div className="grid grid-cols-2 gap-4">
        <Field label="Người lớn" htmlFor="adults" error={e.adults}><Input id="adults" name="adults" inputMode="numeric" value={adults} onChange={num(setAdults)} /></Field>
        <Field label="Trẻ em" htmlFor="children"><Input id="children" name="children" inputMode="numeric" value={children} onChange={num(setChildren)} /></Field>
      </div>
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
