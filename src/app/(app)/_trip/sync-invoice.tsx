"use client";

import { RefreshCw } from "lucide-react";
import { syncInvoiceWithBooking } from "@/app/actions/invoice";
import { ActionDialog } from "@/components/action-dialog";
import { openInvoiceSheet } from "@/components/invoice-sheet-event";
import { Button } from "@/components/ui/button";

/** Invoice lệch giá bán (booking đổi giá / số khách sau khi lập invoice) → dựng lại dòng theo booking, xem trước tổng */
export function SyncInvoiceButton({ bookingId, id, invoiceNo, sent, from, to, lines }: { bookingId: string; id: string; invoiceNo: string; sent: boolean; from: string; to: string; lines: string[] }) {
  return (
    <ActionDialog
      trigger={<Button size="sm" variant="outline" className="h-8 bg-card text-foreground"><RefreshCw /> Lấy theo giá booking</Button>}
      title={`Invoice ${invoiceNo} theo booking`}
      description={sent ? "Khách đang giữ bản đã gửi. Cập nhật xong mở invoice để gửi lại." : undefined}
      action={async () => {
        const r = await syncInvoiceWithBooking(id);
        if (r.ok && sent) openInvoiceSheet(bookingId, id);
        return r;
      }}
      submitLabel="Cập nhật"
      successMessage="Đã cập nhật invoice"
    >
      {() => (
        <div className="space-y-3 text-sm">
          <ul className="divide-y rounded-lg border px-3">
            {lines.map((x) => <li key={x} className="py-1.5 tabular-nums">{x}</li>)}
          </ul>
          <p className="flex justify-between font-medium tabular-nums"><span>Tổng</span><span><span className="font-normal text-muted-foreground line-through">{from}</span> → {to}</span></p>
        </div>
      )}
    </ActionDialog>
  );
}
