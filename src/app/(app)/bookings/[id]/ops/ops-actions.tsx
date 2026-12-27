"use client";
import { confirmDialog } from "@/components/confirm-dialog";
import { MethodSelect } from "@/components/method-select";
import { MoneyInput } from "@/components/money-input";
import { useState } from "react";
import { toast } from "sonner";
import { CheckCircle2, Pencil, Printer, RotateCcw, Trash2, Wallet } from "lucide-react";
import { addOpsLog, changeBookingCode, completeOps, deleteService, paySupplier, reopenOps, updateOpsInfo } from "@/app/actions/bookings";
import { ActionDialog, InlineActionForm } from "@/components/action-dialog";
import { Field, NativeSelect } from "@/components/form-field";
import { FundSelect, type FundOption } from "@/components/fund-select";
import { usePayFund } from "@/components/use-pay-fund";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { money } from "@/lib/format";
import { cn } from "@/lib/utils";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { useRun } from "@/components/use-run";
import { type Booking } from "@/lib/domain/types";

export function DeleteServiceButton({ bookingId, serviceId, name }: { bookingId: string; serviceId: string; name: string }) {
  const [pending, start] = useRun();
  return (
    <Button variant="ghost" size="icon" className="size-7" aria-label={`Xoá ${name}`} disabled={pending} onClick={() => confirmDialog(`Xoá “${name}”?`, "Xoá").then((ok) => { if (ok) start(async () => { const r = await deleteService(bookingId, serviceId); if (r?.error) toast.error(r.error); }); })}>
      <Trash2 className="size-3.5" />
    </Button>
  );
}

export function PaySupplierDialog({ bookingId, serviceId, due, today, bankUnverified, funds, methods, open, onOpenChange }: { bookingId: string; serviceId: string; due: number; today: string; bankUnverified?: boolean; funds?: FundOption[]; methods: string[]; open?: boolean; onOpenChange?: (o: boolean) => void }) {
  const [fund, setFund] = usePayFund(funds);
  const usePrepaid = !!funds?.find((f) => f.id === fund)?.prepaid;
  return (
    <ActionDialog
      open={open}
      onOpenChange={onOpenChange}
      trigger={open !== undefined ? undefined : <Button variant="ghost" size="icon" className="size-7" aria-label="Thanh toán NCC"><Wallet className="size-3.5" /></Button>}
      title="Thanh toán nhà cung cấp"
      action={paySupplier.bind(null, bookingId, serviceId)}
      successMessage="Đã ghi thanh toán NCC"
    >
      {(e) => (
        <>
          <Field label="Ngày" htmlFor="date" error={e.date}><Input id="date" name="date" type="date" defaultValue={today} max={today} /></Field>
          <Field label="Số tiền" htmlFor="amount" error={e.amount}><MoneyInput id="amount" name="amount" defaultValue={due > 0 ? due : ""} /></Field>
          <FundSelect funds={funds} label="Trả từ quỹ" value={fund} onChange={setFund} required error={e.accountId} currency="VND" spend={due} />
          <Field label="Phương thức" htmlFor="method"><MethodSelect methods={methods} /></Field>
          <Field label="Thông tin chuyển khoản" htmlFor="note"><Input id="note" name="note" /></Field>
          {bankUnverified && !usePrepaid && <UnverifiedBankConfirm name="confirmUnverified" />}
        </>
      )}
    </ActionDialog>
  );
}

/** Trạng thái BKK: chọn trong các giá trị đã dùng (từ sheet / booking khác); "Khác…" để gõ giá trị mới */
function BkkStatusField({ value, options }: { value?: string; options: string[] }) {
  const list = [...new Set([...(value ? [value] : []), ...options])];
  const [custom, setCustom] = useState(false);
  return (
    <Field label="Trạng thái BKK" htmlFor="bkkStatus">
      {custom ? (
        <Input id="bkkStatus" name="bkkStatus" autoFocus />
      ) : (
        <NativeSelect id="bkkStatus" name="bkkStatus" defaultValue={value ?? ""} onChange={(e) => e.target.value === "__custom" && setCustom(true)}>
          <option value="">—</option>
          {list.map((o) => <option key={o} value={o}>{o}</option>)}
          <option value="__custom">Khác…</option>
        </NativeSelect>
      )}
    </Field>
  );
}

export function OpsInfoDialog({ b, bkkOptions }: { b: Booking; bkkOptions: string[] }) {
  return (
    <ActionDialog trigger={<Button variant="outline" size="sm"><Pencil /> Sửa</Button>} title="Thông tin điều hành" info="Chuyến bay / visa / ăn uống sửa ở tab Danh sách khách" action={updateOpsInfo.bind(null, b.id)} className="sm:max-w-2xl" formClassName="sm:grid-cols-2">
      {() => (
        <>
          <BkkStatusField value={b.bkkStatus} options={bkkOptions} />
          <Field label="Cut-off" htmlFor="cutOffDate" info="Ngày phải chốt xong mọi dịch vụ với NCC"><Input id="cutOffDate" name="cutOffDate" type="date" defaultValue={b.cutOffDate} /></Field>
          <Field label="VAT" htmlFor="vatNote"><Textarea id="vatNote" name="vatNote" rows={2} defaultValue={b.vatNote} /></Field>
        </>
      )}
    </ActionDialog>
  );
}

export interface CompleteSummary { revenue: number; cost: number; /** Chỉ người được xem lợi nhuận */ profit?: number; supplierDue: number; receivable: number; /** Dịch vụ còn giá 0 */ zero: string[] }

/** Hoàn tất tour: xem lại số sẽ chốt, dòng chưa có giá, công nợ còn lại rồi mới khoá. `ended` = tour đã kết thúc → nút chính */
export function CompleteOpsButton({ bookingId, blocker, warning, ended = true, sum }: { bookingId: string; blocker?: string; /** Điều nên xử lý trước, vẫn hoàn tất được */ warning?: string; ended?: boolean; sum: CompleteSummary }) {
  const [open, setOpen] = useState(false);
  const [free, setFree] = useState(false);
  const [pending, start] = useRun();
  const row = (label: string, value: number, cls?: string) => <div className="flex justify-between gap-3 py-1.5"><dt className="text-muted-foreground">{label}</dt><dd className={cn("font-medium tabular-nums", cls)}>{money(value)}</dd></div>;
  return (
    <Dialog open={open} onOpenChange={(o) => { setOpen(o); setFree(false); }}>
      <Button size="sm" variant={ended ? "default" : "outline"} title={blocker} onClick={() => (blocker ? toast.error(blocker) : setOpen(true))}><CheckCircle2 /> Hoàn tất tour</Button>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Hoàn tất tour</DialogTitle>
          <DialogDescription>{!ended && "Tour chưa kết thúc. "}Khoá giá bán, chi phí, ngày và số khách; hoa hồng chốt theo số dưới đây.</DialogDescription>
        </DialogHeader>
        <dl className="divide-y text-sm">
          {row("Doanh thu", sum.revenue)}
          {row("Chi phí", sum.cost)}
          {sum.profit !== undefined && row("Lãi", sum.profit, sum.profit < 0 ? "text-rose-700" : undefined)}
          {sum.receivable > 0 && row("Khách còn nợ", sum.receivable, "text-amber-700")}
          {sum.supplierDue > 0.5 && row("Còn phải trả NCC", sum.supplierDue, "text-amber-700")}
        </dl>
        {warning && <p className="text-sm text-amber-700">{warning}</p>}
        {sum.zero.length > 0 && (
          <div className="space-y-2 rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-900 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-100">
            <p><b>{sum.zero.length} dịch vụ chưa có giá:</b> {sum.zero.join(", ")}</p>
            <label className="flex items-center gap-2"><input type="checkbox" checked={free} onChange={(e) => setFree(e.target.checked)} className="size-4 accent-primary" /> Miễn phí / đã gồm trong dịch vụ khác</label>
          </div>
        )}
        <DialogFooter>
          <Button variant="outline" onClick={() => setOpen(false)}>Đóng</Button>
          <Button disabled={pending || (sum.zero.length > 0 && !free)} onClick={() => start(async () => {
            const r = await completeOps(bookingId, { zeroOk: free });
            if (r.error) toast.error(r.error); else { toast.success("Đã hoàn tất tour"); setOpen(false); }
          })}>Hoàn tất tour</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function ReopenDialog({ bookingId, settled }: { bookingId: string; /** Kế toán đã quyết toán */ settled?: boolean }) {
  return (
    <ActionDialog
      trigger={<Button variant="outline" size="sm"><RotateCcw /> Mở lại</Button>}
      title="Mở lại tour đã hoàn tất"
      description={`Giá bán / chi phí mở khoá, hoa hồng đã chốt (nếu có) quay về Tạm tính; Quản lý, sales và điều hành được báo.${settled ? " Kế toán đã quyết toán tour này: hoàn tất lại rồi phải quyết toán lại." : ""}`}
      action={reopenOps.bind(null, bookingId)}
      submitLabel="Mở lại"
      successMessage="Đã mở lại"
    >
      {(e) => (
        <Field label="Lý do *" htmlFor="reason" error={e.reason}>
          <Textarea id="reason" name="reason" rows={2} placeholder="Khách đổi khách sạn Sapa, phát sinh phụ thu…" />
        </Field>
      )}
    </ActionDialog>
  );
}

export function OpsLogForm({ bookingId, sales }: { bookingId: string; sales?: boolean }) {
  return (
    <InlineActionForm action={addOpsLog.bind(null, bookingId)} submitLabel="Thêm ghi chú" successMessage="Đã thêm" className="print:hidden">
      {(e) => (
        <Field label="Operation note" htmlFor="content" error={e.content} info={sales ? "Chuyển yêu cầu / thay đổi của khách cho điều hành — người điều hành phụ trách được báo" : undefined}>
          <Textarea id="content" name="content" rows={2} />
        </Field>
      )}
    </InlineActionForm>
  );
}

/** Đổi code sau khi gửi điều hành (Quản lý / điều hành) */
export function ChangeCodeDialog({ bookingId, code }: { bookingId: string; code: string }) {
  return (
    <ActionDialog trigger={<Button variant="outline" size="sm"><Pencil /> Đổi code</Button>} title="Đổi code tour" description="Sales được báo. Nhớ báo lại nhà cung cấp nếu đã gửi code cũ." action={changeBookingCode.bind(null, bookingId)}>
      {(e) => (
        <Field label="Code mới" htmlFor="code" error={e.code}><Input id="code" name="code" className="font-mono" defaultValue={code} /></Field>
      )}
    </ActionDialog>
  );
}

/** `file`: tên file gợi ý khi chọn Lưu thành PDF (trình duyệt lấy theo tiêu đề trang) */
export function PrintButton({ label = "In", file }: { label?: string; file?: string }) {
  const print = () => {
    const title = document.title;
    if (file) {
      document.title = file;
      window.addEventListener("afterprint", () => { document.title = title; }, { once: true });
    }
    window.print();
  };
  return (
    <Button variant="outline" size="sm" onClick={print} className="print:hidden">
      <Printer /> {label}
    </Button>
  );
}


/** Chặn mềm (D22 GĐ4): TK ngân hàng NCC chưa xác minh → phải tick xác nhận, kế toán được báo */
export function UnverifiedBankConfirm({ name, checked, onChange }: { name?: string; checked?: boolean; onChange?: (v: boolean) => void }) {
  return (
    <label className="flex items-start gap-2 rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-900 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-100">
      <input type="checkbox" name={name} required={!!name} checked={checked} onChange={onChange && ((e) => onChange(e.target.checked))} className="mt-0.5" />
      <span>TK ngân hàng của NCC chưa được xác minh. Tôi đã kiểm tra số tài khoản với NCC — vẫn ghi (kế toán sẽ được báo).</span>
    </label>
  );
}
