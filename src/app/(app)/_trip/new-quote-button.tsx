"use client";

import { useTransition } from "react";
import { Calculator, ChevronDown } from "lucide-react";
import { toast } from "sonner";
import { createQuote } from "@/app/actions/quotes";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import type { PricingMode } from "@/lib/domain/quote-price";

/** Tạo báo giá mới. Request: chỉ từ danh mục. Booking: chọn từ danh mục hoặc giá tay (nhập booking chốt ngoài app). */
/** fromId: chép từ bản này (vd. sửa chương trình sau khi chốt chép từ bản mới nhất của booking) */
export function NewQuoteButton({ owner, label, variant = "default", fromId }: { owner: { requestId: string } | { bookingId: string }; label: string; variant?: "default" | "outline" | "ghost"; fromId?: string }) {
  const [pending, start] = useTransition();
  const create = (mode: PricingMode) =>
    start(async () => {
      const r = await createQuote(owner, fromId, mode);
      if (r?.error) toast.error(r.error);
    });
  if (!("bookingId" in owner))
    return (
      <Button size="sm" variant={variant} disabled={pending} onClick={() => create("CATALOG")}>
        <Calculator /> {pending ? "Đang tạo…" : label}
      </Button>
    );
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button size="sm" variant={variant} disabled={pending}>
          <Calculator /> {pending ? "Đang tạo…" : label} <ChevronDown className="opacity-60" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuItem onSelect={() => create("CATALOG")}>Từ danh mục</DropdownMenuItem>
        <DropdownMenuItem onSelect={() => create("MANUAL")}>Giá tay</DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
