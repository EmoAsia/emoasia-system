"use client";

import { useState } from "react";
import { toast } from "sonner";
import { resolveCancel, resolveCancels, resolveChange } from "@/app/actions/ops-pending";
import { withdrawRequest } from "@/app/actions/payment-requests";
import { MoneyInput } from "@/components/money-input";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { useRun } from "@/components/use-run";

/** Nút "Đã đổi" của dòng Cần đổi */
export function ResolveChangeButton({ bookingId, serviceId }: { bookingId: string; serviceId: string }) {
  const [pending, start] = useRun();
  return (
    <Button size="sm" variant="outline" disabled={pending} onClick={() => start(async () => { const r = await resolveChange(bookingId, serviceId); if (r.error) toast.error(r.error); else { toast.success("Đã cập nhật dòng theo Booking form"); if (r.notice) toast.warning(r.notice); } })}>
      Đã đổi
    </Button>
  );
}

/** Nút "Đã huỷ" + ô phí huỷ */
export function ResolveCancelButton({ bookingId, serviceId, description }: { bookingId: string; serviceId: string; description: string }) {
  const [open, setOpen] = useState(false);
  const [fee, setFee] = useState("");
  const [pending, start] = useRun();
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild><Button size="sm" variant="outline">Đã huỷ</Button></DialogTrigger>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Đã huỷ với NCC</DialogTitle>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>
        <label className="grid gap-1 text-sm">
          <span className="font-medium">Phí huỷ (VND, bỏ trống nếu không mất phí)</span>
          <MoneyInput value={fee} onChange={setFee} aria-label="Phí huỷ" />
        </label>
        <DialogFooter>
          <Button
            disabled={pending}
            onClick={() => start(async () => {
              const r = await resolveCancel(bookingId, serviceId, Number(fee) || 0);
              if (r.error) toast.error(r.error);
              else {
                if (r.refund) toast.warning(`NCC phải hoàn ${r.refund.toLocaleString("vi-VN")}đ — ghi ở Chi khi nhận được`);
                else toast.success("Đã huỷ dịch vụ");
                setOpen(false);
              }
            })}
          >
            Đã huỷ
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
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
