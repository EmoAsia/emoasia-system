"use client";

import { toast } from "sonner";
import { dropInvoiceFee } from "@/app/actions/invoice";
import { confirmDialog } from "@/components/confirm-dialog";
import { useRun } from "@/components/use-run";

/** Phần khách còn thiếu chỉ là phí thanh toán */
export function DropFeeButton({ id, text }: { id: string; text: string }) {
  const [pending, run] = useRun();
  return (
    <p className="text-xs text-amber-700">
      Còn thiếu {text} là phí thanh toán.{" "}
      <button type="button" disabled={pending} className="font-medium underline" onClick={() => confirmDialog("Bỏ phí thanh toán khỏi invoice này? Dùng khi khách trả bằng cách không mất phí.", "Bỏ phí").then((ok) => {
        if (ok) run(async () => { const r = await dropInvoiceFee(id); if (r.error) toast.error(r.error); });
      })}>Bỏ phí</button>
    </p>
  );
}
