"use client";

import Link from "next/link";
import { useState } from "react";
import { Check, ChevronDown, List, Pencil } from "lucide-react";
import { toast } from "sonner";
import { renameQuote } from "@/app/actions/quotes";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useRun } from "@/components/use-run";
import { REV_NAME_MAX } from "@/lib/domain/quote";
import { cn } from "@/lib/utils";

export interface RevisionOption {
  id: string;
  revision: number;
  href: string;
  /** Tên sales đặt */
  name?: string;
  /** Bản chính / Khách xác nhận / trạng thái */
  label: string;
  /** "USD 292" */
  price?: string;
  manual?: boolean;
  current?: boolean;
}

/** Chọn revision ở đầu Itinerary & Pricing: luôn là menu thả xuống, kèm Đổi tên bản đang mở */
export function RevisionPicker({ options, canRename, listHref }: { options: RevisionOption[]; canRename?: boolean; /** Trang danh sách revision (tạo bản mới, xoá…) */ listHref: string }) {
  const cur = options.find((o) => o.current);
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const [pending, start] = useRun();
  const status = (o: RevisionOption) => `${o.label}${o.manual ? " · Giá tay" : ""}`;
  const save = () => {
    if (!cur) return;
    start(async () => {
      const r = await renameQuote(cur.id, name);
      if (r.error) toast.error(r.error);
      else setOpen(false);
    });
  };
  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="outline" size="sm" className="max-w-[min(22rem,80vw)] gap-1.5" aria-label={`Revision: RV${cur?.revision}${cur?.name ? ` ${cur.name}` : ""}`}>
            <span className="font-mono font-semibold">RV{cur?.revision}</span>
            {cur?.name && <span className="min-w-0 truncate">{cur.name}</span>}
            {cur && <span className={cn("shrink-0 font-normal text-muted-foreground", cur.name && "max-sm:hidden")}>· {status(cur)}</span>}
            <ChevronDown className="shrink-0 text-muted-foreground" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start" className="w-80 max-w-[calc(100vw-2rem)]">
          <DropdownMenuLabel>Revision</DropdownMenuLabel>
          {[...options].sort((a, b) => b.revision - a.revision).map((o) => (
            <DropdownMenuItem key={o.revision} asChild>
              <Link href={o.href} aria-current={o.current ? "page" : undefined} className="flex items-center gap-2">
                <span className="w-9 shrink-0 font-mono font-semibold">RV{o.revision}</span>
                <span className="min-w-0 flex-1">
                  {o.name && <span className="block truncate">{o.name}</span>}
                  <span className="block truncate text-xs text-muted-foreground">{status(o)}</span>
                </span>
                {o.price && <span className="shrink-0 text-xs tabular-nums text-muted-foreground">{o.price}</span>}
                <Check className={cn("size-4 shrink-0", !o.current && "invisible")} />
              </Link>
            </DropdownMenuItem>
          ))}
          <DropdownMenuSeparator />
          <DropdownMenuItem asChild><Link href={listHref}><List /> Danh sách revision{canRename && " · Tạo mới"}</Link></DropdownMenuItem>
          {canRename && cur && (
            <>
              <DropdownMenuItem onSelect={() => { setName(cur.name ?? ""); setOpen(true); }}><Pencil /> Đổi tên RV{cur.revision}</DropdownMenuItem>
            </>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
      <Dialog open={open} onOpenChange={(o) => !pending && setOpen(o)}>
        <DialogContent className="sm:max-w-md">
          <form onSubmit={(e) => { e.preventDefault(); save(); }} className="grid gap-4">
            <DialogHeader>
              <DialogTitle>Đổi tên RV{cur?.revision}</DialogTitle>
              <DialogDescription>Tên nội bộ, không hiện trên chương trình gửi khách</DialogDescription>
            </DialogHeader>
            <div className="grid gap-1.5">
              <Label htmlFor="rev-name">Tên</Label>
              <Input id="rev-name" autoFocus value={name} maxLength={REV_NAME_MAX} onChange={(e) => setName(e.target.value)} placeholder="VD Khách sạn 4 sao" />
            </div>
            <DialogFooter>
              <Button type="button" variant="ghost" disabled={pending} onClick={() => setOpen(false)}>Huỷ</Button>
              <Button type="submit" disabled={pending}>{pending ? "Đang lưu…" : "Lưu"}</Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </>
  );
}
