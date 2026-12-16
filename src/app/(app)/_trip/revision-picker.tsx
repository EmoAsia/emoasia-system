"use client";

import Link from "next/link";
import { Check, ChevronDown } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";

export interface RevisionOption {
  revision: number;
  href: string;
  /** Bản chính / Khách xác nhận / trạng thái */
  label: string;
  manual?: boolean;
  current?: boolean;
}

/** D24: chọn revision ở đầu Itinerary & Pricing (thay dải chip RV) */
export function RevisionPicker({ options, newSlot }: { options: RevisionOption[]; newSlot?: React.ReactNode }) {
  const cur = options.find((o) => o.current);
  // Mockup D25: ít bản → nhóm nút liền "Revision [RV2 · bản chính | RV3 · nháp]"; nhiều bản → menu thả xuống
  // ≤ 2 bản → nhóm nút liền "[RV1 · đã gửi | RV2 · nháp]"; nhiều hơn → nút thả xuống (thanh báo giá giữ 1 dòng)
  if (options.length <= 2 && !newSlot)
    return (
      <div className="flex items-center gap-2">
        <nav aria-label="Chọn revision" className="inline-flex flex-wrap gap-0.5 rounded-lg bg-muted p-0.5">
          {[...options].sort((a, b) => a.revision - b.revision).map((o) => (
            <Link
              key={o.revision}
              href={o.href}
              aria-current={o.current ? "page" : undefined}
              className={cn("inline-flex h-7 items-center gap-1 rounded-md px-2.5 text-sm transition-colors", o.current ? "bg-background font-medium text-foreground shadow-sm ring-1 ring-border" : "text-muted-foreground hover:text-foreground")}
            >
              <span className="font-mono font-semibold">RV{o.revision}</span>
              <span className="text-xs font-normal text-muted-foreground max-sm:hidden">· {o.label.toLowerCase()}{o.manual ? " · giá tay" : ""}</span>
            </Link>
          ))}
        </nav>
      </div>
    );
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="outline" size="sm" className="gap-1.5" aria-label="Chọn revision">
          <span className="font-mono font-semibold">RV{cur?.revision}</span>
          {cur && <span className="font-normal text-muted-foreground">· {cur.label}</span>}
          <ChevronDown className="text-muted-foreground" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-64">
        <DropdownMenuLabel>Revision</DropdownMenuLabel>
        {[...options].sort((a, b) => b.revision - a.revision).map((o) => (
          <DropdownMenuItem key={o.revision} asChild>
            <Link href={o.href} className="flex items-center gap-2">
              <span className="w-10 font-mono font-semibold">RV{o.revision}</span>
              <span className="flex-1 text-muted-foreground">{o.label}{o.manual ? " · giá tay" : ""}</span>
              {o.current && <Check className="size-4" />}
            </Link>
          </DropdownMenuItem>
        ))}
        {newSlot && (
          <>
            <DropdownMenuSeparator />
            {newSlot}
          </>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
