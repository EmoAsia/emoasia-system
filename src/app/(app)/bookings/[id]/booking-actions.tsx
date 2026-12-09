"use client";

import { NationalitySelect } from "@/components/nationality-select";
import { BookingDatesFields } from "@/components/travel-dates-fields";
import { useState, useTransition } from "react";
import { toast } from "sonner";
import { CalendarClock, Pencil, Send, Trash2 } from "lucide-react";
import { addPayment, deletePayment, sendToOps, setBookingStatus, updateBooking } from "@/app/actions/bookings";
import { ActionDialog } from "@/components/action-dialog";
import { Field, NativeSelect } from "@/components/form-field";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { BOOKING_STATUS_LABEL, PAYMENT_KIND_LABEL } from "@/lib/domain/labels";
import { BOOKING_STATUSES, PAYMENT_KINDS, type Booking } from "@/lib/domain/types";
import type { CheckItem } from "@/lib/domain/ops";
import { money } from "@/lib/format";

export function EditBookingDialog({ b, sales, codeLocked, priceLocked }: { b: Booking; sales: { id: string; name: string }[]; codeLocked: boolean; priceLocked?: boolean }) {
  const lockHint = priceLocked ? "Đã khoá sau khi gửi điều hành — nhờ Quản lý sửa" : undefined;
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
          <Field label="Tên khách" htmlFor="customerName" error={e.customerName}><Input id="customerName" name="customerName" defaultValue={b.customerName} /></Field>
          <Field label="Quốc tịch" htmlFor="nationality" error={e.nationality}><NationalitySelect id="nationality" defaultValue={b.nationality} /></Field>
          <Field label="Phone" htmlFor="phone"><Input id="phone" name="phone" defaultValue={b.phone} /></Field>
          <Field label="Email" htmlFor="email"><Input id="email" name="email" defaultValue={b.email} /></Field>
          <EditBookingDates b={b} errors={e} />
          <Field label="Ngày chốt" htmlFor="closedAt" error={e.closedAt} hint={lockHint}><Input id="closedAt" name="closedAt" type="date" defaultValue={b.closedAt} readOnly={priceLocked} /></Field>
          <div className="grid grid-cols-2 gap-4">
            <Field label="Người lớn" htmlFor="adults" error={e.adults}><Input id="adults" name="adults" inputMode="numeric" defaultValue={b.adults} /></Field>
            <Field label="Trẻ em" htmlFor="children"><Input id="children" name="children" inputMode="numeric" defaultValue={b.children} /></Field>
          </div>
          <Field label="Code tour" htmlFor="code" error={e.code} hint={codeLocked ? "Đã khoá sau khi gửi điều hành" : undefined} className="sm:col-span-2">
            <Input id="code" name="code" className="font-mono" defaultValue={b.code} readOnly={codeLocked} />
          </Field>
          <Field label="Land tour VN" htmlFor="landTourVN" error={e.landTourVN} hint={lockHint}><Input id="landTourVN" name="landTourVN" inputMode="numeric" defaultValue={b.landTourVN} readOnly={priceLocked} /></Field>
          <Field label="Land tour nước ngoài" htmlFor="landTourIntl" error={e.landTourIntl}><Input id="landTourIntl" name="landTourIntl" inputMode="numeric" defaultValue={b.landTourIntl} readOnly={priceLocked} /></Field>
          <Field label="Vé máy bay (giá bán)" htmlFor="airfare" error={e.airfare}><Input id="airfare" name="airfare" inputMode="numeric" defaultValue={b.airfare} readOnly={priceLocked} /></Field>
          <Field label="Sales hỗ trợ" htmlFor="supportSalesId">
            <NativeSelect id="supportSalesId" name="supportSalesId" defaultValue={b.supportSalesId ?? ""}>
              <option value="">— Không —</option>
              {sales.filter((s) => s.id !== b.salesId).map((s) => (
                <option key={s.id} value={s.id}>{s.name}</option>
              ))}
            </NativeSelect>
          </Field>
          <Field label="Ghi chú" htmlFor="note" className="sm:col-span-2"><Textarea id="note" name="note" rows={2} defaultValue={b.note} /></Field>
        </>
      )}
    </ActionDialog>
  );
}

export function BookingStatusDialog({ b }: { b: Booking }) {
  return (
    <ActionDialog trigger={<Button variant="outline" size="sm"><CalendarClock /> Trạng thái</Button>} title="Trạng thái booking" action={setBookingStatus.bind(null, b.id)}>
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
                  <span className={c.ok ? "text-emerald-600" : "text-amber-600"} aria-hidden>{c.ok ? "✓" : "○"}</span>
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

/** Khi bật Kế toán (features.settlement): chọn quỹ, phí thu tiền, guide thu hộ thay cho "Phương thức" chữ tự do */
export interface PaymentFinanceOptions {
  accounts: { id: string; name: string; kind: string }[];
  guides: { id: string; name: string }[];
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
  id, methods, usdRate, today, finance, invoices, preset, trigger,
}: {
  id: string;
  methods: string[];
  usdRate: number;
  today: string;
  finance?: PaymentFinanceOptions;
  /** Invoice còn hiệu lực của booking (≥ 2 thì chọn khoản này trả cho invoice nào) */
  invoices?: { id: string; label: string }[];
  preset?: PaymentPreset;
  trigger?: React.ReactNode;
}) {
  const [collector, setCollector] = useState("");
  const [cur, setCur] = useState<"VND" | "USD">(preset?.currency ?? "USD");
  const [amt, setAmt] = useState(preset?.amount ? String(preset.amount) : "");
  const [fx, setFx] = useState(String(usdRate));
  return (
    <ActionDialog
      trigger={trigger ?? <Button variant="outline" size="sm" className="w-full">+ Ghi thanh toán</Button>}
      title="Ghi thanh toán của khách"
      info="Nhập số tiền khách thực trả (cọc hoặc phần còn lại)"
      action={addPayment.bind(null, id)}
      successMessage="Đã ghi thanh toán"
      formClassName="grid-cols-2"
    >
      {(e) => (
        <>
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
            <Input id="originalAmount" name="originalAmount" inputMode="decimal" value={amt} onChange={(ev) => setAmt(ev.target.value)} />
          </Field>
          {cur === "USD" && (
            <Field label="Tỉ giá" htmlFor="fxRate"><Input id="fxRate" name="fxRate" inputMode="numeric" value={fx} onChange={(ev) => setFx(ev.target.value)} /></Field>
          )}
          {finance ? (
            <>
              <Field label="Người thu" htmlFor="collectedByResourceId" info={collector ? "Tiền nằm ở guide tới khi nộp lại (sổ guide)" : undefined}>
                <NativeSelect id="collectedByResourceId" name="collectedByResourceId" value={collector} onChange={(ev) => setCollector(ev.target.value)}>
                  <option value="">Công ty nhận trực tiếp</option>
                  {finance.guides.map((g) => <option key={g.id} value={g.id}>Guide {g.name} thu hộ</option>)}
                </NativeSelect>
              </Field>
              {!collector && (
                <Field label="Vào quỹ" htmlFor="accountId">
                  <NativeSelect id="accountId" name="accountId" defaultValue="">
                    <option value="">— Chưa rõ —</option>
                    {finance.accounts.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
                  </NativeSelect>
                </Field>
              )}
              <Field label="Phí thu tiền (VND)" htmlFor="fee" info="Phí cổng / ngân hàng / POS — trừ vào lãi tour">
                <Input id="fee" name="fee" inputMode="numeric" placeholder="0" />
              </Field>
            </>
          ) : (
            <Field label="Phương thức" htmlFor="method">
              <NativeSelect id="method" name="method" defaultValue="">
                <option value="">—</option>
                {methods.map((m) => (
                  <option key={m}>{m}</option>
                ))}
              </NativeSelect>
            </Field>
          )}
          <Field label="Ghi chú" htmlFor="note" className="col-span-2"><Input id="note" name="note" defaultValue={preset?.note} placeholder="Bank slip, tài khoản công ty / cá nhân…" /></Field>
          {cur === "USD" && Number(amt) > 0 && (
            <p className="col-span-2 text-sm text-muted-foreground">= {money(Number(amt) * (Number(fx) || usdRate))}đ</p>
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

function EditBookingDates({ b, errors }: { b: Booking; errors: Record<string, string | undefined> }) {
  const [start, setStart] = useState(b.startDate);
  const [end, setEnd] = useState(b.endDate);
  return <BookingDatesFields start={start} setStart={setStart} end={end} setEnd={setEnd} errors={errors} />;
}
