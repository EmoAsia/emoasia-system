"use client";

import { useState } from "react";
import { FileCheck2, MoreHorizontal, Send, Wallet } from "lucide-react";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import type { FundOption } from "@/components/fund-select";
import { InvoiceButton } from "./docs-client";
import { PaySupplierDialog } from "./ops-actions";
import { PayRequestOne, usePayPick } from "./pay-select";

/**
 * Menu ⋯ của 1 dòng dịch vụ ở phiếu điều tour — gom các thao tác phụ (trên dòng chỉ còn Sửa · Xoá):
 * Đề nghị thanh toán (điều hành) · Thanh toán NCC (kế toán / quản lý) · Hoá đơn NCC.
 */
export function ServiceRowMenu({ bookingId, bookingNo, serviceId, label, today, invoice, pay }: {
  bookingId: string;
  bookingNo: string;
  serviceId: string;
  label: string;
  today: string;
  /** Ghi hoá đơn NCC (điều hành) */
  invoice?: { invoiceNo?: string; receivedAt?: string };
  /** Trả NCC trực tiếp (quyền tài chính) */
  pay?: { due: number; bankUnverified?: boolean; funds?: FundOption[]; methods: string[] };
}) {
  const [open, setOpen] = useState<"req" | "pay" | "inv" | null>(null);
  const pick = usePayPick(serviceId);
  if (!invoice && !pay && !pick) return null;
  const close = () => setOpen(null);
  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="ghost" size="icon" className="size-7" aria-label={`Thao tác khác · ${label}`}><MoreHorizontal className="size-4" /></Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-52">
          {pick && <DropdownMenuItem onSelect={() => setOpen("req")}><Send /> Đề nghị thanh toán</DropdownMenuItem>}
          {pay && <DropdownMenuItem onSelect={() => setOpen("pay")}><Wallet /> Thanh toán NCC</DropdownMenuItem>}
          {invoice && (
            <DropdownMenuItem onSelect={() => setOpen("inv")}>
              <FileCheck2 className={invoice.receivedAt ? "text-emerald-600" : undefined} /> {invoice.receivedAt ? `Hoá đơn NCC · ${invoice.invoiceNo || "đã nhận"}` : "Ghi hoá đơn NCC"}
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
