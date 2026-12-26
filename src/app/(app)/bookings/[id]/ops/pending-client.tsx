"use client";

import { useState } from "react";
import { toast } from "sonner";
import { resolveCancel, resolveCancels, resolveChange } from "@/app/actions/ops-pending";
import { withdrawRequest } from "@/app/actions/payment-requests";
import { MoneyInput } from "@/components/money-input";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useRun } from "@/components/use-run";
import { money } from "@/lib/format";

/** Nút "Đã đổi" của dòng Cần đổi */
export function ResolveChangeButton({ bookingId, serviceId }: { bookingId: string; serviceId: string }) {
  const [pending, start] = useRun();
  return (
    <Button size="sm" variant="outline" disabled={pending} onClick={() => start(async () => { const r = await resolveChange(bookingId, serviceId); if (r.error) toast.error(r.error); else { toast.success("Đã cập nhật dòng theo Booking form"); if (r.notice) toast.warning(r.notice); } })}>
      Đã đổi
    </Button>
  );
}

/** Huỷ 1 dịch vụ với NCC: phí huỷ NCC giữ (điền sẵn số đã trả), phần còn lại NCC phải hoàn */
export function CancelServiceDialog({ description, paid, onClose, run }: { description: string; paid: number; onClose: () => void; run: (fee: number) => Promise<{ error?: string; refund?: number }> }) {
  const [fee, setFee] = useState(paid > 0 ? String(Math.round(paid)) : "");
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
        {paid > 0 && <p className="text-sm text-muted-foreground">Đã trả {money(paid)}đ · {back > 0 ? <b className="font-medium text-amber-700">NCC phải hoàn {money(back)}đ</b> : "NCC giữ hết làm phí huỷ"}</p>}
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
export function ResolveCancelButton({ bookingId, serviceId, description, paid }: { bookingId: string; serviceId: string; description: string; paid: number }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button size="sm" variant="outline" onClick={() => setOpen(true)}>Đã huỷ</Button>
      {open && <CancelServiceDialog description={description} paid={paid} onClose={() => setOpen(false)} run={(fee) => resolveCancel(bookingId, serviceId, fee)} />}
    </>
  );
}

/** Booking huỷ mà NCC cho huỷ hết, không mất phí: bấm một lần */
export function ResolveAllCancelButton({ bookingId, serviceIds }: { bookingId: string; serviceIds: string[] }) {
  const [pending, start] = useRun();
  return (
    <Button size="sm" variant="outline" disabled={pending} onClick={() => {
      if (!confirm(`Đã huỷ cả ${serviceIds.length} dịch vụ với NCC, không mất phí huỷ?`)) return;
      start(async () => {
        const r = await resolveCancels(bookingId, serviceIds);
        if (r.error) toast.error(r.error); else toast.success(`Đã huỷ ${r.count} dịch vụ`);
      });
    }}>
      Đã huỷ hết, không phí
    </Button>
  );
}

/** Rút đề nghị thanh toán khi kế toán chưa lập lệnh */
export function WithdrawRequestButton({ id, label }: { id: string; label: string }) {
  const [pending, start] = useRun();
  return (
    <Button size="sm" variant="ghost" className="h-7 px-2 text-xs" disabled={pending} aria-label={`Rút đề nghị ${label}`}
      onClick={() => { if (confirm(`Rút đề nghị ${label}?`)) start(async () => { const r = await withdrawRequest(id); if (r.error) toast.error(r.error); else toast.success("Đã rút đề nghị"); }); }}>
      Rút
    </Button>
  );
}
