"use client";

import { keepValues } from "@/components/action-dialog";
import Link from "next/link";
import { useActionState, useCallback, useEffect, useMemo, useState } from "react";
import { Bell, Check, Send } from "lucide-react";
import { toast } from "sonner";
import { markAllNotificationsRead, markNotificationRead, notificationPanel, type PanelItem } from "@/app/actions/notifications";
import { addInternalNote } from "@/app/actions/notes";
import { useCheckNow } from "@/components/live";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { guard, toastActionError, useRun } from "@/components/use-run";
import { cn } from "@/lib/utils";

const timeFmt = new Intl.DateTimeFormat("vi-VN", { timeZone: "Asia/Ho_Chi_Minh", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });
type Tab = "unread" | "all" | "mention";

/**
 * Ngăn thông báo (giao diện mới, docs/UX-PLAN.md 1.2): chuông mở ngăn bên phải thay vì sang trang /notifications —
 * trang đang làm giữ nguyên. Nhóm theo chuyến đi; trả lời @ ngay trong ngăn; Mở / Đã đọc từng tin; Đọc hết.
 */
export function NotificationDrawer({ count, className }: { count: number; className?: string }) {
  const [open, setOpen] = useState(false);
  const [items, setItems] = useState<PanelItem[] | null>(null);
  const [tab, setTab] = useState<Tab>("unread");
  const [, start] = useRun();
  const checkNow = useCheckNow();

  const load = useCallback(() => { notificationPanel().then(setItems, (e) => { toastActionError(e); setItems((x) => x ?? []); }); }, []);
  useEffect(() => { if (open) load(); }, [open, load]);

  const shown = useMemo(() => (items ?? []).filter((i) => (tab === "unread" ? i.unread : tab === "mention" ? i.mention : true)), [items, tab]);
  const groups = useMemo(() => {
    const m = new Map<string, { label: string; items: PanelItem[] }>();
    for (const it of shown) {
      const g = m.get(it.groupKey) ?? { label: it.groupLabel, items: [] };
      g.items.push(it);
      m.set(it.groupKey, g);
    }
    return [...m.values()];
  }, [shown]);
  const unread = (items ?? []).filter((i) => i.unread).length;

  const markRead = (id: string) => {
    setItems((xs) => xs?.map((x) => (x.id === id ? { ...x, unread: false } : x)) ?? null);
    start(async () => { await markNotificationRead(id); checkNow?.(); });
  };
  const readAll = () => {
    setItems((xs) => xs?.map((x) => ({ ...x, unread: false })) ?? null);
    start(async () => { await markAllNotificationsRead(); toast.success("Đã đánh dấu đọc hết"); checkNow?.(); });
  };

  return (
    <Sheet open={open} onOpenChange={setOpen}>
      <button
        type="button"
        onClick={() => setOpen(true)}
        aria-label={count > 0 ? `Thông báo, ${count} chưa đọc` : "Thông báo"}
        title="Thông báo"
        className={cn("relative inline-flex size-8 shrink-0 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground", className)}
      >
        <Bell className="size-[18px]" />
        {count > 0 && <span className="absolute -top-0.5 -right-0.5 min-w-4 rounded-full bg-rose-600 px-1 text-center text-[10px] leading-4 font-semibold text-white tabular-nums">{count > 99 ? "99+" : count}</span>}
      </button>
      <SheetContent side="right" className="gap-0 p-0">
        <SheetHeader className="flex-row items-center gap-3 border-b px-4 py-3">
          <SheetTitle className="text-base whitespace-nowrap">Thông báo</SheetTitle>
          <div role="tablist" aria-label="Lọc thông báo" className="flex gap-0.5 rounded-lg bg-muted p-0.5">
            {([["unread", `Chưa đọc ${unread}`], ["all", "Tất cả"], ["mention", "@ Tôi"]] as const).map(([k, l]) => (
              <button key={k} type="button" role="tab" aria-selected={tab === k} onClick={() => setTab(k)}
                className={cn("rounded-md px-2 py-0.5 text-xs whitespace-nowrap", tab === k ? "bg-card font-medium shadow-sm ring-1 ring-border" : "text-muted-foreground hover:text-foreground")}>{l}</button>
            ))}
          </div>
          {unread > 0 && <Button variant="ghost" size="sm" className="mr-6 ml-auto h-7 px-2 text-xs" onClick={readAll}>Đọc hết</Button>}
        </SheetHeader>
        <div className="flex-1 overflow-y-auto px-4 pb-6">
          {items === null && <p className="py-10 text-center text-sm text-muted-foreground">Đang tải…</p>}
          {items !== null && shown.length === 0 && <p className="py-10 text-center text-sm text-muted-foreground">{tab === "unread" ? "Đã đọc hết" : "Chưa có thông báo"}</p>}
          {groups.map((g) => (
            <section key={g.label} className="pt-3">
              <h3 className="pb-1 text-[11px] font-semibold tracking-wide text-muted-foreground uppercase">{g.label}</h3>
              <ul className="divide-y">
                {g.items.map((it) => <Row key={it.id} it={it} onRead={() => markRead(it.id)} onOpen={() => { if (it.unread) markRead(it.id); setOpen(false); }} />)}
              </ul>
            </section>
          ))}
          <div className="pt-4 text-center">
            <Link href="/notifications" onClick={() => setOpen(false)} className="text-xs text-primary hover:underline">Xem trang thông báo</Link>
          </div>
        </div>
      </SheetContent>
    </Sheet>
  );
}

function Row({ it, onRead, onOpen }: { it: PanelItem; onRead: () => void; onOpen: () => void }) {
  const [replying, setReplying] = useState(false);
  return (
    <li className={cn("flex gap-2.5 py-2.5 text-sm", !it.unread && "opacity-70")}>
      <span className={cn("mt-1.5 size-2 shrink-0 rounded-full", it.unread ? "bg-rose-600" : "bg-transparent")} />
      <div className="min-w-0 flex-1 space-y-1">
        <div className="flex items-start gap-2">
          <b className="flex-1 font-medium">{it.head}</b>
          <time className="shrink-0 text-[11px] text-muted-foreground tabular-nums">{timeFmt.format(new Date(it.at))}</time>
        </div>
        {it.body && <p className="line-clamp-3 whitespace-pre-wrap text-muted-foreground">{it.body.replace(/@\[([^\]]+)\]\([^)]*\)/g, "@$1")}</p>}
        <div className="flex flex-wrap gap-1.5 pt-0.5">
          {it.href && <Button asChild size="sm" variant="outline" className="h-7 px-2 text-xs"><Link href={it.href} onClick={onOpen}>Mở</Link></Button>}
          {it.extra?.map((x) => <Button key={x.href} asChild size="sm" variant="outline" className="h-7 px-2 text-xs"><Link href={x.href} onClick={onOpen}>{x.label}</Link></Button>)}
          {it.target && !replying && <Button size="sm" variant="outline" className="h-7 px-2 text-xs" onClick={() => setReplying(true)}>Trả lời</Button>}
          {it.unread && <Button size="sm" variant="ghost" className="h-7 px-2 text-xs" onClick={onRead}><Check /> Đã đọc</Button>}
        </div>
        {replying && it.target && <Reply target={it.target} onDone={() => { setReplying(false); onRead(); }} />}
      </div>
    </li>
  );
}

/** Trả lời @ ngay trong ngăn: ghi một ghi chú nội bộ vào chuyến đi đó */
function Reply({ target, onDone }: { target: { requestId?: string; bookingId?: string }; onDone: () => void }) {
  const [state, action, pending] = useActionState(guard(addInternalNote.bind(null, target)), {});
  useEffect(() => {
    if (state && "ok" in state && state.ok) { toast.success("Đã gửi ghi chú"); onDone(); }
  }, [state, onDone]);
  return (
    <form onSubmit={keepValues(action)} className="flex items-end gap-1.5 pt-1">
      <textarea name="body" rows={2} autoFocus placeholder="Trả lời… (ghi chú nội bộ)" className="min-h-9 flex-1 resize-none rounded-md border bg-card px-2 py-1.5 text-sm" />
      <Button type="submit" size="icon" className="size-8" disabled={pending} aria-label="Gửi"><Send /></Button>
      {state && "error" in state && state.error && <span className="text-xs text-destructive">{state.error}</span>}
    </form>
  );
}
