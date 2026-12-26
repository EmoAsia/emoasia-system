"use client";

import type { CancelFee } from "@/lib/domain/cancel-policy";
import { confirmDialog } from "@/components/confirm-dialog";
import { useState } from "react";
import { toast } from "sonner";
import { resolveCancel, resolveCancels, resolveChange } from "@/app/actions/ops-pending";
import { withdrawRequest } from "@/app/actions/payment-requests";
import { MoneyInput } from "@/components/money-input";
import { NativeSelect } from "@/components/form-field";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { SERVICE_STATUS_LABEL } from "@/lib/domain/labels";
import { SERVICE_STATUSES, type ServiceCategory, type ServiceStatus } from "@/lib/domain/types";
import { Copy } from "lucide-react";
import { PayeePick } from "./service-cells";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { useRun } from "@/components/use-run";
import { money } from "@/lib/format";

/**
 * "Đã đổi": NCC đồng ý rồi thì ghi luôn giá, mã đặt chỗ, tình trạng. Đổi hẳn sang dịch vụ khác (`other`) thì NCC, giá, mã của dịch vụ cũ
 * không còn đúng → để trống, về Chưa đặt.
 */
export function ResolveChangeButton({ bookingId, serviceId, title, changes, category, other, payee, supplierName, unitPrice, bookingRef, status, hotel, canCreate }: {
  bookingId: string; serviceId: string; title: string; changes: string[]; category: ServiceCategory; other: boolean;
  payee?: string; supplierName?: string; unitPrice: number; bookingRef?: string; status: ServiceStatus; hotel: boolean; canCreate?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const init = { payee: other ? undefined : payee, price: other || !unitPrice ? "" : String(Math.round(unitPrice)), ref: other ? "" : bookingRef ?? "", status: (other ? "PENDING" : status) as ServiceStatus };
  const [v, setV] = useState(init);
  const [pending, start] = useRun();
  return (
    <Dialog open={open} onOpenChange={(o) => { setOpen(o); if (o) setV(init); }}>
      <DialogTrigger asChild><Button size="sm" variant="outline">Đã đổi</Button></DialogTrigger>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Đã đổi với NCC</DialogTitle>
          <DialogDescription>{title}</DialogDescription>
        </DialogHeader>
        <ul className="space-y-0.5 text-sm">{changes.map((c) => <li key={c}>{c}</li>)}</ul>
        <div className="grid gap-3 sm:grid-cols-2">
          {open && <div className="sm:col-span-2"><PayeePick bookingId={bookingId} serviceId={serviceId} label={title} category={category} payee={v.payee} name={other ? undefined : supplierName} canCreate={canCreate} autoFocus={other} onPick={(id) => setV((x) => ({ ...x, payee: id, ...(id !== payee ? { ref: "" } : {}) }))} /></div>}
          <div className="grid gap-1"><Label htmlFor={`rc-p-${serviceId}`}>{hotel ? "Giá / phòng / đêm" : "Đơn giá"}</Label><MoneyInput id={`rc-p-${serviceId}`} value={v.price} onChange={(price) => setV((x) => ({ ...x, price }))} placeholder="0" /></div>
          <div className="grid gap-1"><Label htmlFor={`rc-r-${serviceId}`}>Code booking</Label><Input id={`rc-r-${serviceId}`} value={v.ref} onChange={(e) => setV((x) => ({ ...x, ref: e.target.value }))} /></div>
          <div className="grid gap-1"><Label htmlFor={`rc-s-${serviceId}`}>Tình trạng</Label>
            <NativeSelect id={`rc-s-${serviceId}`} value={v.status} onChange={(e) => setV((x) => ({ ...x, status: e.target.value as ServiceStatus }))}>
              {SERVICE_STATUSES.filter((x) => x !== "CANCELLED").map((x) => <option key={x} value={x}>{SERVICE_STATUS_LABEL[x]}</option>)}
            </NativeSelect>
          </div>
        </div>
        <DialogFooter>
          <Button disabled={pending} onClick={() => start(async () => {
            const r = await resolveChange(bookingId, serviceId, { payee: v.payee, unitPrice: Number(v.price) || 0, bookingRef: v.ref, status: v.status as Exclude<ServiceStatus, "CANCELLED"> });
            if (r.error) return void toast.error(r.error);
            toast.success("Đã cập nhật dòng theo Booking form");
            if (r.notice) toast.warning(r.notice);
            setOpen(false);
          })}>Lưu</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** Tin soạn sẵn báo NCC đổi / huỷ dịch vụ đã đặt — chép hoặc mở Zalo */
export function SupplierNoteButton({ text, phone }: { text: string; phone?: string }) {
  const [v, setV] = useState(text);
  const copy = async () => { await navigator.clipboard?.writeText(v).catch(() => undefined); toast.success("Đã chép tin"); };
  return (
    <Dialog onOpenChange={(o) => o && setV(text)}>
      <DialogTrigger asChild><Button size="sm" variant="ghost">Tin cho NCC</Button></DialogTrigger>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader><DialogTitle>Tin cho NCC</DialogTitle></DialogHeader>
        <Textarea aria-label="Tin cho NCC" rows={9} value={v} onChange={(e) => setV(e.target.value)} className="text-sm" />
        <DialogFooter>
          <Button variant="outline" onClick={copy}><Copy /> Sao chép</Button>
          {phone && <Button onClick={async () => { await copy(); window.open(`https://zalo.me/${phone.replace(/\D/g, "")}`, "_blank", "noopener"); }}>Zalo</Button>}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** Huỷ 1 dịch vụ với NCC: phí huỷ NCC giữ (điền sẵn theo chính sách NCC, chưa có thì số đã trả), phần còn lại NCC phải hoàn */
export function CancelServiceDialog({ description, paid, suggest, onClose, run }: { description: string; paid: number; suggest: CancelFee; onClose: () => void; run: (fee: number) => Promise<{ error?: string; refund?: number }> }) {
  const [fee, setFee] = useState(suggest.fee > 0 ? String(suggest.fee) : "");
  const [pending, start] = useRun();
  const back = Math.max(0, Math.round(paid) - (Number(fee) || 0));
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Đã huỷ với NCC</DialogTitle>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>
        <label className="grid gap-1 text-sm">
          <span className="font-medium">Phí huỷ (VND, bỏ trống nếu không mất phí)</span>
          <MoneyInput value={fee} onChange={setFee} aria-label="Phí huỷ" />
        </label>
        {suggest.why && <p className="text-sm text-muted-foreground">{suggest.why}{(Number(fee) || 0) !== suggest.fee && <> · <button type="button" className="text-primary hover:underline" onClick={() => setFee(suggest.fee ? String(suggest.fee) : "")}>lấy {money(suggest.fee)}đ</button></>}</p>}
        {paid > 0 && <p className="text-sm text-muted-foreground">Đã trả {money(paid)}đ · {back > 0 ? <b className="font-medium text-amber-700">NCC phải hoàn {money(back)}đ</b> : (Number(fee) || 0) > Math.round(paid) ? `còn phải trả NCC ${money((Number(fee) || 0) - Math.round(paid))}đ` : "NCC giữ hết làm phí huỷ"}</p>}
        <DialogFooter>
          <Button
            disabled={pending}
            onClick={() => start(async () => {
              const r = await run(Number(fee) || 0);
              if (r.error) return void toast.error(r.error);
              if (r.refund) toast.warning(`NCC phải hoàn ${money(r.refund)}đ — ghi ở Chi khi nhận được`);
              else toast.success("Đã huỷ dịch vụ");
              onClose();
            })}
          >
            Đã huỷ
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** Nút "Đã huỷ" của dòng Cần huỷ */
export function ResolveCancelButton({ bookingId, serviceId, description, paid, suggest }: { bookingId: string; serviceId: string; description: string; paid: number; suggest: CancelFee }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button size="sm" variant="outline" onClick={() => setOpen(true)}>Đã huỷ</Button>
      {open && <CancelServiceDialog description={description} paid={paid} suggest={suggest} onClose={() => setOpen(false)} run={(fee) => resolveCancel(bookingId, serviceId, fee)} />}
    </>
  );
}

/** Booking huỷ, NCC đã huỷ hết: bấm một lần — không mất phí, hoặc theo phí điền sẵn của từng dòng (chính sách NCC / số đã trả) */
export function ResolveAllCancelButton({ bookingId, items }: { bookingId: string; items: { id: string; name: string; suggest: CancelFee }[] }) {
  const [pending, start] = useRun();
  const total = items.reduce((t, x) => t + x.suggest.fee, 0);
  const go = async (text: string, fees: number[]) => {
    if (!(await confirmDialog(text, "Đã huỷ hết"))) return;
    start(async () => {
      const r = await resolveCancels(bookingId, items.map((x, i) => ({ id: x.id, fee: fees[i] })));
      if (r.error) toast.error(r.error); else toast.success(`Đã huỷ ${r.count} dịch vụ`);
    });
  };
  return (
    <div className="flex flex-wrap gap-2">
      {total > 0 && (
        <Button size="sm" variant="outline" disabled={pending} onClick={() => go(
          `Đã huỷ cả ${items.length} dịch vụ với NCC, phí ${money(total)}đ?\n${items.filter((x) => x.suggest.fee).map((x) => `${x.name}: ${money(x.suggest.fee)}đ (${x.suggest.why ? "chính sách NCC" : "số đã trả"})`).join("\n")}`, items.map((x) => x.suggest.fee))}>
          Đã huỷ hết, phí {money(total)}đ
        </Button>
      )}
      <Button size="sm" variant="outline" disabled={pending} onClick={() => go(`Đã huỷ cả ${items.length} dịch vụ với NCC, không mất phí huỷ?`, items.map(() => 0))}>Đã huỷ hết, không phí</Button>
    </div>
  );
}

/** Rút đề nghị thanh toán khi kế toán chưa lập lệnh */
export function WithdrawRequestButton({ id, label }: { id: string; label: string }) {
  const [pending, start] = useRun();
  return (
    <Button size="sm" variant="ghost" className="h-7 px-2 text-xs" disabled={pending} aria-label={`Rút đề nghị ${label}`}
      onClick={async () => { if (await confirmDialog(`Rút đề nghị ${label}?`, "Rút đề nghị")) start(async () => { const r = await withdrawRequest(id); if (r.error) toast.error(r.error); else toast.success("Đã rút đề nghị"); }); }}>
      Rút
    </Button>
  );
}
