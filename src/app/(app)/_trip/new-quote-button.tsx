"use client";

import { useState } from "react";
import { Calculator, ChevronDown } from "lucide-react";
import { toast } from "sonner";
import { createQuote } from "@/app/actions/quotes";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { useRun } from "@/components/use-run";
import { QuoteSourceDialog } from "./quote-source-dialog";

/**
 * Tạo báo giá mới: mở popup chọn nguồn (revision trước · tour mẫu · báo giá khác · bản trống).
 * Booking có thêm Giá tay (nhập booking chốt ngoài app) — tạo thẳng, chép từ bản mới nhất nếu có.
 */
export function NewQuoteButton({ owner, label, variant = "default" }: { owner: { requestId: string } | { bookingId: string }; label: string; variant?: "default" | "outline" | "ghost" }) {
  const [pending, start] = useRun();
  const [open, setOpen] = useState(false);
  const dialog = <QuoteSourceDialog owner={owner} open={open} onOpenChange={setOpen} />;
  if (!("bookingId" in owner))
    return (
      <>
        <Button size="sm" variant={variant} onClick={() => setOpen(true)}><Calculator /> {label}</Button>
        {dialog}
      </>
    );
  const manual = () => start(async () => {
    const r = await createQuote(owner, undefined, "MANUAL");
    if (r?.error) toast.error(r.error);
  });
  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button size="sm" variant={variant} disabled={pending}>
            <Calculator /> {pending ? "Đang tạo…" : label} <ChevronDown className="opacity-60" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuItem onSelect={() => setOpen(true)}>Từ danh mục</DropdownMenuItem>
          <DropdownMenuItem onSelect={manual}>Giá tay</DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      {dialog}
    </>
  );
}
