"use client";

import Link from "next/link";
import { Check, ChevronDown } from "lucide-react";
import { Button } from "@/components/ui/button";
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
