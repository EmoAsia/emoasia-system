"use client";

import { useState } from "react";
import { toast } from "sonner";
import { duplicateService } from "@/app/actions/bookings";
import { Copy, CopyPlus, FileCheck2, MoreHorizontal, Send, Wallet } from "lucide-react";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import type { FundOption } from "@/components/fund-select";
import { useRun } from "@/components/use-run";
import { InvoiceButton } from "./docs-client";
import { PaySupplierDialog } from "./ops-actions";
import { PayRequestOne, usePayPick } from "./pay-select";

/**
 * Menu ⋯ của 1 dòng dịch vụ ở phiếu điều tour — gom các thao tác phụ (trên dòng chỉ còn Sửa · Xoá):
 * Đề nghị thanh toán (điều hành) · Thanh toán NCC (kế toán / quản lý) · Hoá đơn NCC.
 */
export function ServiceRowMenu({ bookingId, bookingNo, serviceId, label, today, invoice, pay, copy }: {
  bookingId: string;
  bookingNo: string;
  serviceId: string;
  label: string;
  today: string;
  /** Ghi hoá đơn NCC (điều hành) */
  invoice?: { invoiceNo?: string; receivedAt?: string };
  /** Nhân dòng (điều hành, phiếu đang mở) */
  copy?: { hotel: boolean; dated: boolean };
  /** Trả NCC trực tiếp (quyền tài chính) */
  pay?: { due: number; bankUnverified?: boolean; funds?: FundOption[]; methods: string[] };
}) {
  const [open, setOpen] = useState<"req" | "pay" | "inv" | null>(null);
  const [pending, start] = useRun();
  const pick = usePayPick(serviceId);
  if (!invoice && !pay && !pick && !copy) return null;
  const dup = (next: boolean) => start(async () => {
    const r = await duplicateService(bookingId, serviceId, next);
    if (r.error) toast.error(r.error); else toast.success("Đã nhân dòng");
  });
  const close = () => setOpen(null);
  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="ghost" size="icon" className="size-7" disabled={pending} aria-label={`Thao tác khác · ${label}`}><MoreHorizontal className="size-4" /></Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-60">
          {copy && <DropdownMenuItem onSelect={() => dup(false)}><Copy /> Nhân dòng</DropdownMenuItem>}
          {copy?.dated && <DropdownMenuItem onSelect={() => dup(true)}><CopyPlus /> {copy.hotel ? "Nhân dòng, nối tiếp từ ngày trả phòng" : "Nhân dòng sang ngày kế tiếp"}</DropdownMenuItem>}
          {pick && <DropdownMenuItem onSelect={() => setOpen("req")}><Send /> Đề nghị thanh toán</DropdownMenuItem>}
          {pay && <DropdownMenuItem onSelect={() => setOpen("pay")}><Wallet /> Thanh toán NCC</DropdownMenuItem>}
          {invoice && (
            <DropdownMenuItem onSelect={() => setOpen("inv")}>
              <FileCheck2 className={invoice.receivedAt ? "text-emerald-700" : undefined} /> {invoice.receivedAt ? `Hoá đơn NCC · ${invoice.invoiceNo || "đã nhận"}` : "Ghi hoá đơn NCC"}
            </DropdownMenuItem>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
      {open === "req" && <PayRequestOne id={serviceId} bookingNo={bookingNo} today={today} onClose={close} />}
      {pay && open === "pay" && <PaySupplierDialog bookingId={bookingId} serviceId={serviceId} due={pay.due} today={today} funds={pay.funds} methods={pay.methods} bankUnverified={pay.bankUnverified} open onOpenChange={(o) => !o && close()} />}
      {invoice && open === "inv" && <InvoiceButton bookingId={bookingId} serviceId={serviceId} invoiceNo={invoice.invoiceNo} receivedAt={invoice.receivedAt} today={today} open onOpenChange={(o) => !o && close()} />}
    </>
  );
}
