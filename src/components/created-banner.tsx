"use client";

import Link from "next/link";
import { useRouter, useSearchParams, usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import { CheckCircle2, X } from "lucide-react";
import { Button } from "@/components/ui/button";

export interface NextLink { label: string; href: string }

/**
 * Màn thành công sau khi chốt booking (docs/UX-PLAN.md 2.5): thay vì chỉ chuyển trang,
 * hiện việc tiếp theo ngay đầu Tổng quan. Đóng / bấm việc nào thì xoá `?created` khỏi địa chỉ.
 */
export function CreatedBanner({ title, links }: { title: string; links: NextLink[] }) {
  const sp = useSearchParams();
  const path = usePathname();
  const router = useRouter();
  const [open, setOpen] = useState(sp.get("created") === "1");
  useEffect(() => {
    if (sp.get("created") === "1") router.replace(path, { scroll: false });
  }, [sp, path, router]);
  if (!open) return null;
  return (
    <div role="status" className="relative mb-4 flex flex-wrap items-center gap-x-4 gap-y-2 rounded-lg border border-emerald-300 bg-emerald-50 py-3 pl-4 pr-12 text-sm dark:border-emerald-800 dark:bg-emerald-950/40">
      <CheckCircle2 className="size-5 shrink-0 text-emerald-600" aria-hidden />
      <span className="font-medium">{title}</span>
      <span className="text-muted-foreground">Tiếp theo:</span>
      <div className="flex flex-wrap gap-2">
        {links.map((l) => (
          <Button key={l.href} asChild size="sm" variant="outline" className="h-7 bg-background">
            <Link href={l.href} onClick={() => setOpen(false)}>{l.label}</Link>
          </Button>
        ))}
      </div>
      <Button size="icon" variant="ghost" className="absolute right-2 top-2 size-7" aria-label="Đóng" onClick={() => setOpen(false)}><X className="size-4" /></Button>
    </div>
  );
}
