"use client";

import { ChevronDown } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { cn } from "@/lib/utils";

export interface PickGroup { label?: string; options: { value: string; label: string }[] }

/** Ô chọn nhiều bằng tick (chọn cả nhóm ở dòng tiêu đề nhóm); đổi là áp dụng ngay */
export function MultiPick({ label, groups, value, text, onChange, className }: {
  label: string; groups: PickGroup[]; value: string[]; /** Chữ trên ô */ text: string; onChange: (v: string[]) => void; className?: string;
}) {
  const [open, setOpen] = useState(false);
  // Khi đang mở, giữ lựa chọn tại chỗ: tick nhanh nhiều ô không bị trang tải lại sau ghi đè
  const [draft, setDraft] = useState(value);
  const apply = (v: string[]) => { setDraft(v); onChange(v); };
  const toggle = (vs: string[], on: boolean) => apply(on ? [...new Set([...draft, ...vs])] : draft.filter((x) => !vs.includes(x)));
  const row = "flex cursor-pointer items-center gap-2 rounded px-2 py-1.5 text-sm hover:bg-muted";
  const box = "size-4 accent-primary";
  return (
    <Popover open={open} onOpenChange={(o) => { if (o) setDraft(value); setOpen(o); }}>
      <PopoverTrigger asChild>
        <button type="button" aria-label={`${label}: ${text}`} title={text}
          className={cn("flex h-8 w-full items-center gap-2 rounded-md border border-input bg-card px-3 text-left text-sm shadow-xs outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50", value.length ? "font-medium text-foreground" : "text-muted-foreground", className)}>
          <span className="min-w-0 flex-1 truncate">{text}</span><ChevronDown className="size-4 shrink-0 opacity-50" />
        </button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-56 gap-1 p-1.5">
        <div role="group" aria-label={label} className="max-h-72 overflow-y-auto">
          {groups.map((g, i) => {
            const all = g.options.map((o) => o.value), n = all.filter((v) => draft.includes(v)).length;
            return (
              <div key={g.label ?? i}>
                {g.label && (
                  <label className={cn(row, "font-semibold")}>
                    <input type="checkbox" className={box} checked={n === all.length} ref={(el) => { if (el) el.indeterminate = n > 0 && n < all.length; }} onChange={(e) => toggle(all, e.target.checked)} />{g.label}
                  </label>
                )}
                {g.options.map((o) => (
                  <label key={o.value} className={cn(row, g.label && "pl-6")}>
                    <input type="checkbox" className={box} checked={draft.includes(o.value)} onChange={(e) => toggle([o.value], e.target.checked)} />{o.label}
                  </label>
                ))}
              </div>
            );
          })}
        </div>
        <Button variant="ghost" size="sm" disabled={!draft.length} onClick={() => apply([])}>Bỏ chọn</Button>
      </PopoverContent>
    </Popover>
  );
}
