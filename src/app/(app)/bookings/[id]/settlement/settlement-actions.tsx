"use client";

import { useState, useTransition } from "react";
import { toast } from "sonner";
import { CheckCircle2, Lock, RotateCcw, Send, Trash2, Undo2 } from "lucide-react";
import { ActionDialog } from "@/components/action-dialog";
import { Field, NativeSelect } from "@/components/form-field";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import {
  addAdjustment, addGuideEntry, addSalesInvoice, approveSettlement, deleteAdjustment, deleteGuideEntry, deleteSalesInvoice,
  reopenSettlement, returnSettlement, saveInvoiceInfo, submitSettlement,
} from "@/app/actions/finance";
import { ADJUSTMENT_KINDS, GUIDE_LEDGER_KINDS, type GuideLedgerKind } from "@/lib/domain/accounting";
import { ADJUSTMENT_KIND_LABEL, GUIDE_LEDGER_KIND_LABEL } from "@/lib/domain/labels";
import type { Booking } from "@/lib/domain/types";

type Opt = { id: string; name: string };

function useRun() {
  const [pending, start] = useTransition();
  const run = (fn: () => Promise<{ error?: string }>, ok: string) =>
    start(async () => {
      const r = await fn();
      if (r.error) toast.error(r.error);
      else toast.success(ok);
    });
  return { pending, run };
}

export function SubmitSettlementButton({ bookingId, blocker }: { bookingId: string; blocker?: string }) {
  const { pending, run } = useRun();
  return (
    <Button
      size="sm"
      disabled={pending}
      title={blocker}
      onClick={() => {
        if (blocker) return toast.error(blocker);
        const note = prompt("Ghi chú cho kế toán (không bắt buộc):") ?? undefined;
        if (note === undefined) return;
        run(() => submitSettlement(bookingId, note), "Đã gửi kế toán duyệt");
      }}
    >
      <Send /> Gửi quyết toán
    </Button>
  );
}

export function WithdrawSettlementButton({ bookingId }: { bookingId: string }) {
  const { pending, run } = useRun();
  return (
    <Button variant="outline" size="sm" disabled={pending} onClick={() => confirm("Rút lại quyết toán để sửa?") && run(() => returnSettlement(bookingId, ""), "Đã rút lại")}>
      <Undo2 /> Rút lại
    </Button>
  );
}

export function ApproveSettlementButtons({ bookingId }: { bookingId: string }) {
  const { pending, run } = useRun();
  return (
    <>
      <Button
        variant="outline"
        size="sm"
        disabled={pending}
        onClick={() => {
          const reason = prompt("Lý do trả lại cho điều hành:");
          if (reason?.trim()) run(() => returnSettlement(bookingId, reason), "Đã trả lại");
        }}
      >
        <Undo2 /> Trả lại
      </Button>
      <Button size="sm" disabled={pending} onClick={() => confirm("Duyệt & khoá quyết toán? Sau khi duyệt không sửa được giá, thanh toán, chi phí.") && run(() => approveSettlement(bookingId), "Đã duyệt quyết toán")}>
        <CheckCircle2 /> Duyệt
      </Button>
    </>
  );
}

export function ReopenSettlementButton({ bookingId }: { bookingId: string }) {
  const { pending, run } = useRun();
  return (
    <Button
      variant="outline"
      size="sm"
      disabled={pending}
      onClick={() => {
        const reason = prompt("Lý do mở lại quyết toán (ghi vào lịch sử):");
        if (reason?.trim()) run(() => reopenSettlement(bookingId, reason), "Đã mở lại");
      }}
    >
      <RotateCcw /> Mở lại quyết toán
    </Button>
  );
}

export function AdjustmentDialog({ bookingId, today }: { bookingId: string; today: string }) {
  return (
    <ActionDialog
      trigger={<Button variant="outline" size="sm">+ Phát sinh</Button>}
      title="Thu thêm / giảm giá / phí huỷ"
      description="Thay đổi doanh thu thực tế của tour. Thu tiền thì ghi ở Thanh toán của khách."
      action={addAdjustment.bind(null, bookingId)}
      successMessage="Đã ghi phát sinh"
      formClassName="grid-cols-2"
    >
      {(e) => (
        <>
          <Field label="Loại" htmlFor="kind">
            <NativeSelect id="kind" name="kind" defaultValue="EXTRA">
              {ADJUSTMENT_KINDS.map((k) => <option key={k} value={k}>{ADJUSTMENT_KIND_LABEL[k]}</option>)}
            </NativeSelect>
          </Field>
          <Field label="Ngày" htmlFor="date" error={e.date}><Input id="date" name="date" type="date" defaultValue={today} /></Field>
          <Field label="Số tiền (VND)" htmlFor="amount" error={e.amount} className="col-span-2"><Input id="amount" name="amount" inputMode="numeric" /></Field>
          <Field label="Lý do *" htmlFor="reason" error={e.reason} className="col-span-2"><Input id="reason" name="reason" placeholder="Phụ thu phòng đơn, thêm 1 đêm Hạ Long…" /></Field>
        </>
      )}
    </ActionDialog>
  );
}

export function GuideEntryDialog({
  bookingId, today, guides, accounts, services, defaultKind = "ADVANCE", defaultGuideId,
}: {
  bookingId: string; today: string; guides: Opt[]; accounts: Opt[]; services: (Opt & { due: number })[]; defaultKind?: GuideLedgerKind; defaultGuideId?: string;
}) {
  const [kind, setKind] = useState<GuideLedgerKind>(defaultKind);
  return (
    <ActionDialog
      trigger={<Button variant="outline" size="sm">+ Sổ guide</Button>}
      title="Sổ guide"
      description="Tạm ứng · chi hộ (có chứng từ) · nộp lại · trả thêm. Tiền khách guide thu hộ ghi ở Thanh toán của khách (chọn guide thu)."
      action={addGuideEntry.bind(null, bookingId)}
      successMessage="Đã ghi sổ guide"
      formClassName="grid-cols-2"
    >
      {(e) => (
        <>
          <Field label="Guide" htmlFor="resourceId" error={e.resourceId}>
            <NativeSelect id="resourceId" name="resourceId" defaultValue={defaultGuideId ?? guides[0]?.id ?? ""}>
              {guides.length === 0 && <option value="">— Chưa có guide —</option>}
              {guides.map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}
            </NativeSelect>
          </Field>
          <Field label="Loại" htmlFor="kind">
            <NativeSelect id="kind" name="kind" value={kind} onChange={(ev) => setKind(ev.target.value as GuideLedgerKind)}>
              {GUIDE_LEDGER_KINDS.map((k) => <option key={k} value={k}>{GUIDE_LEDGER_KIND_LABEL[k]}</option>)}
            </NativeSelect>
          </Field>
          <Field label="Số tiền (VND)" htmlFor="amount" error={e.amount}><Input id="amount" name="amount" inputMode="numeric" /></Field>
          <Field label="Ngày" htmlFor="date" error={e.date}><Input id="date" name="date" type="date" defaultValue={today} /></Field>
          {kind === "SPEND" ? (
            <Field label="Trả cho dịch vụ (ghi là đã trả NCC)" htmlFor="opsServiceId" error={e.opsServiceId} className="col-span-2" hint="Để trống nếu là chi phí lặt vặt chưa có dòng trên phiếu điều tour">
              <NativeSelect id="opsServiceId" name="opsServiceId" defaultValue="">
                <option value="">—</option>
                {services.map((s) => <option key={s.id} value={s.id}>{s.name} · còn {s.due.toLocaleString("vi-VN")}đ</option>)}
              </NativeSelect>
            </Field>
          ) : (
            <Field label={kind === "RETURN" ? "Nộp vào quỹ" : "Chi từ quỹ"} htmlFor="accountId" error={e.accountId} className="col-span-2">
              <NativeSelect id="accountId" name="accountId" defaultValue={accounts[0]?.id ?? ""}>
                {accounts.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
              </NativeSelect>
            </Field>
          )}
          <Field label="Link chứng từ (ảnh hoá đơn, Drive…)" htmlFor="receiptUrl" error={e.receiptUrl} className="col-span-2"><Input id="receiptUrl" name="receiptUrl" placeholder="https://" /></Field>
          <Field label="Ghi chú" htmlFor="note" className="col-span-2"><Input id="note" name="note" /></Field>
        </>
      )}
    </ActionDialog>
  );
}

export function DeleteRowButton({ kind, bookingId, id }: { kind: "adjustment" | "guide" | "invoice"; bookingId: string; id: string }) {
  const { pending, run } = useRun();
  const fn = kind === "adjustment" ? deleteAdjustment : kind === "guide" ? deleteGuideEntry : deleteSalesInvoice;
  return (
    <Button variant="ghost" size="icon" className="size-7 print:hidden" disabled={pending} onClick={() => confirm("Xoá dòng này?") && run(() => fn(bookingId, id), "Đã xoá")}>
      <Trash2 className="size-3.5" />
    </Button>
  );
}

export function InvoiceInfoDialog({ b }: { b: Pick<Booking, "id" | "vatRequired" | "invoiceBuyerName" | "invoiceTaxCode" | "invoiceAddress" | "invoiceEmail"> }) {
  return (
    <ActionDialog
      trigger={<Button variant="outline" size="sm">Thông tin hoá đơn</Button>}
      title="Hoá đơn VAT cho khách"
      action={saveInvoiceInfo.bind(null, b.id)}
      formClassName="grid-cols-2"
    >
      {(e) => (
        <>
          <Field label="Khách lấy hoá đơn VAT?" htmlFor="vatRequired" className="col-span-2">
            <NativeSelect id="vatRequired" name="vatRequired" defaultValue={b.vatRequired === true ? "yes" : b.vatRequired === false ? "no" : ""}>
              <option value="">— Chưa rõ —</option>
              <option value="yes">Có, xuất hoá đơn</option>
              <option value="no">Không lấy</option>
            </NativeSelect>
          </Field>
          <Field label="Tên đơn vị / người mua" htmlFor="invoiceBuyerName" className="col-span-2"><Input id="invoiceBuyerName" name="invoiceBuyerName" defaultValue={b.invoiceBuyerName} /></Field>
          <Field label="Mã số thuế" htmlFor="invoiceTaxCode"><Input id="invoiceTaxCode" name="invoiceTaxCode" defaultValue={b.invoiceTaxCode} /></Field>
          <Field label="Email nhận hoá đơn" htmlFor="invoiceEmail" error={e.invoiceEmail}><Input id="invoiceEmail" name="invoiceEmail" defaultValue={b.invoiceEmail} /></Field>
          <Field label="Địa chỉ" htmlFor="invoiceAddress" className="col-span-2"><Textarea id="invoiceAddress" name="invoiceAddress" rows={2} defaultValue={b.invoiceAddress} /></Field>
        </>
      )}
    </ActionDialog>
  );
}

export function SalesInvoiceDialog({ bookingId, today, suggested }: { bookingId: string; today: string; suggested: number }) {
  return (
    <ActionDialog
      trigger={<Button variant="outline" size="sm">+ Hoá đơn đã xuất</Button>}
      title="Ghi hoá đơn đầu ra"
      description="Số hoá đơn đã xuất trên phần mềm hoá đơn điện tử. Tiền thuế để trống = tự tách từ tổng tiền."
      action={addSalesInvoice.bind(null, bookingId)}
      successMessage="Đã ghi hoá đơn"
      formClassName="grid-cols-2"
    >
      {(e) => (
        <>
          <Field label="Số hoá đơn" htmlFor="invoiceNo" error={e.invoiceNo}><Input id="invoiceNo" name="invoiceNo" /></Field>
          <Field label="Ngày hoá đơn" htmlFor="invoiceDate" error={e.invoiceDate}><Input id="invoiceDate" name="invoiceDate" type="date" defaultValue={today} /></Field>
          <Field label="Tổng tiền (gồm VAT)" htmlFor="amount" error={e.amount}><Input id="amount" name="amount" inputMode="numeric" defaultValue={suggested ? String(Math.round(suggested)) : ""} /></Field>
          <Field label="Thuế suất %" htmlFor="vatRate"><NativeSelect id="vatRate" name="vatRate" defaultValue="8"><option>0</option><option>5</option><option>8</option><option>10</option></NativeSelect></Field>
          <Field label="Tiền thuế (để trống = tự tính)" htmlFor="vatAmount" error={e.vatAmount} className="col-span-2"><Input id="vatAmount" name="vatAmount" inputMode="numeric" /></Field>
          <Field label="Ghi chú" htmlFor="note" className="col-span-2"><Input id="note" name="note" /></Field>
        </>
      )}
    </ActionDialog>
  );
}

export function LockedNote({ text }: { text: string }) {
  return <span className="inline-flex items-center gap-1 text-xs text-muted-foreground"><Lock className="size-3" /> {text}</span>;
}
