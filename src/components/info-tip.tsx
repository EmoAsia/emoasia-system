"use client";

import { Info } from "lucide-react";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { cn } from "@/lib/utils";

/**
 * Giải thích cách hoạt động — gom vào biểu tượng ⓘ (bấm / rê chuột mới hiện) thay cho câu mô tả dài trên giao diện.
 * Quy tắc: chữ trên màn hình chỉ giữ thông tin thật (số khách, ngày…); giải thích để trong ⓘ; cảnh báo giữ nguyên.
 */
export function InfoTip({ children, label = "Giải thích", className }: { children: React.ReactNode; label?: string; className?: string }) {
  return (
    <Popover>
      <PopoverTrigger asChild>
        <button
          type="button"
          data-slot="info-tip"
          // -my-1: dòng nhãn có ⓘ không cao hơn dòng không có (các ô số cạnh nhau thẳng hàng)
          aria-label={label}
          className={cn("-my-1 ml-1 inline-flex size-5 shrink-0 translate-y-px items-center justify-center rounded-full align-middle text-muted-foreground transition-colors hover:bg-muted hover:text-foreground", className)}
        >
          <Info className="size-3.5" />
        </button>
      </PopoverTrigger>
      <PopoverContent className="w-80 max-w-[calc(100vw-2rem)] text-sm font-normal leading-relaxed text-muted-foreground" align="start">
        {children}
      </PopoverContent>
    </Popover>
  );
}
