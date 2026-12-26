"use client";

import { toast } from "sonner";
import { assignPaymentInvoice } from "@/app/actions/invoice";
import { cn } from "@/lib/utils";
import { useRun } from "@/components/use-run";

/** Khoản khách trả thuộc invoice nào (booking có từ 2 invoice): đổi ngay trên dòng tiền, không phải xoá ghi lại */
export function AssignInvoiceSelect({ txnId, value, invoices, label }: { txnId: string; value?: string; invoices: { id: string; label: string }[]; label: string }) {
  const [pending, start] = useRun();
  return (
    <select
      aria-label={`Invoice của khoản ${label}`}
      className={cn("h-6 max-w-56 rounded border bg-card px-1 text-xs font-normal", value ? "text-muted-foreground" : "border-amber-400 text-amber-700")}
      disabled={pending}
      value={value ?? ""}
      onChange={(e) => {
        const id = e.target.value;
        start(async () => {
          const r = await assignPaymentInvoice(txnId, id || null);
          if (r.error) toast.error(r.error);
          else toast.success(id ? "Đã gán invoice" : "Đã bỏ gán invoice");
        });
      }}
    >
      <option value="">Chưa gán invoice</option>
      {invoices.map((x) => <option key={x.id} value={x.id}>{x.label}</option>)}
    </select>
  );
}
