"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { ArrowDown, ArrowUp, ExternalLink } from "lucide-react";
import { peekTrip, type PeekData } from "@/app/actions/quick";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { cn } from "@/lib/utils";

/** Đường dẫn xem nhanh được: trang hồ sơ booking / request (không phải trang con) */
export const peekable = (href: string) => /^\/(bookings|requests)\/[0-9a-f-]{36}$/.test(href);

const timeFmt = new Intl.DateTimeFormat("vi-VN", { timeZone: "Asia/Ho_Chi_Minh", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });
const TONE = { red: "text-rose-600", amber: "text-amber-600", green: "text-emerald-600" } as const;

/**
 * Ngăn xem nhanh 1 dòng (docs/UX-PLAN.md 1.4): bấm dòng ở danh sách → ngăn bên phải, bảng + bộ lọc giữ nguyên.
 * ↑ ↓ chuyển dòng; Enter / "Mở trang đầy đủ" mới chuyển trang.
 */
export function PeekDrawer({ hrefs, index, onIndex, onClose }: { hrefs: string[]; index: number | null; onIndex: (i: number) => void; onClose: () => void }) {
  const href = index !== null ? hrefs[index] : undefined;
  const [data, setData] = useState<{ href: string; d: PeekData | null } | null>(null);
  useEffect(() => {
    if (!href) return;
    let alive = true;
    peekTrip(href).then((d) => alive && setData({ href, d }));
    return () => { alive = false; };
  }, [href]);
  useEffect(() => {
    if (index === null) return;
    const onKey = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement).closest("input,textarea,select")) return;
      if (e.key === "ArrowDown" && index < hrefs.length - 1) { e.preventDefault(); onIndex(index + 1); }
      if (e.key === "ArrowUp" && index > 0) { e.preventDefault(); onIndex(index - 1); }
      if (e.key === "Enter" && href) { e.preventDefault(); window.location.assign(href); }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [index, hrefs.length, href, onIndex]);
  const d = data && data.href === href ? data.d : undefined;
  return (
    <Sheet open={index !== null} onOpenChange={(o) => !o && onClose()} modal={false}>
      <SheetContent side="right" className="flex w-full flex-col gap-0 p-0 shadow-2xl data-[side=right]:w-full data-[side=right]:sm:max-w-md" onInteractOutside={(e) => e.preventDefault()}>
        <SheetHeader className="flex-row items-center gap-1 border-b px-3 py-2">
          <Button variant="ghost" size="icon" className="size-8" disabled={!index} onClick={() => index && onIndex(index - 1)} aria-label="Dòng trên"><ArrowUp /></Button>
          <Button variant="ghost" size="icon" className="size-8" disabled={index === null || index >= hrefs.length - 1} onClick={() => index !== null && onIndex(index + 1)} aria-label="Dòng dưới"><ArrowDown /></Button>
          <span className="text-xs text-muted-foreground tabular-nums">{index !== null ? `${index + 1}/${hrefs.length}` : ""}</span>
          {href && <Button asChild size="sm" variant="outline" className="mr-8 ml-auto h-8"><Link href={href}><ExternalLink /> Mở trang đầy đủ</Link></Button>}
        </SheetHeader>
        <div className="flex-1 overflow-y-auto px-5 py-4">
          {d === undefined && <p className="py-10 text-center text-sm text-muted-foreground">Đang tải…</p>}
          {d === null && <p className="py-10 text-center text-sm text-muted-foreground">Không xem được dòng này</p>}
          {d && (
            <div className="space-y-4">
              <div>
                <SheetTitle className="text-xl">{d.title}</SheetTitle>
                <SheetDescription className="mt-1">{d.sub}</SheetDescription>
                <div className="mt-2 text-sm font-medium text-primary">{d.status}</div>
              </div>
              {d.todo.length > 0 && (
                <div className="space-y-1 rounded-lg bg-amber-50 px-3 py-2.5 text-sm dark:bg-amber-950/30">
                  <div className="text-xs font-semibold tracking-wide text-amber-700 uppercase">Cần làm</div>
                  {d.todo.map((t) => <div key={t}>• {t}</div>)}
                </div>
              )}
              <dl className="grid grid-cols-[7rem_1fr] gap-x-3 gap-y-2 text-sm">
                {d.facts.map((f) => (
                  <div key={f.label} className="contents">
                    <dt className="text-muted-foreground">{f.label}</dt>
                    <dd className={cn("min-w-0 break-words", f.tone && TONE[f.tone])}>{f.value}</dd>
                  </div>
                ))}
              </dl>
              {d.notes.length > 0 && (
                <div className="space-y-2">
                  <div className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">Ghi chú gần đây</div>
                  {d.notes.map((n, i) => (
                    <div key={i} className="rounded-lg bg-muted px-3 py-2 text-sm">
                      <div className="text-xs text-muted-foreground"><b className="text-foreground">{n.who}</b> · {timeFmt.format(new Date(n.at))}</div>
                      <p className="line-clamp-3 whitespace-pre-wrap">{n.body}</p>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      </SheetContent>
    </Sheet>
  );
}
