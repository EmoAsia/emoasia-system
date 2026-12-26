"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { createContext, useActionState, useContext, useEffect, useMemo, useState } from "react";
import { Banknote, CalendarOff, FilePlus2, ListChecks, MessageSquarePlus, Plus } from "lucide-react";
import { toast } from "sonner";
import { followUpQueue, quickPayContext, quickRequestContext, type FollowUpQueueItem } from "@/app/actions/quick";
import { keepValues } from "@/components/action-dialog";
import { FollowUpForm } from "@/components/follow-up-form";
import { searchIndex, type SearchItem } from "@/app/actions/search";
import { addInternalNote } from "@/app/actions/notes";
import { RecordIncomeButton } from "@/app/(app)/cash/income-client";
import { NewRequestDialog } from "@/app/(app)/requests/new-request-dialog";
import type { PaletteAction } from "@/components/command-palette";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuShortcut, DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { guard, toastActionError } from "@/components/use-run";
import { textMatcher } from "@/lib/search-text";
import { cn } from "@/lib/utils";

export interface QuickPerms {
  pay: boolean;
  request: boolean;
  note: boolean;
}

type Ctx = { actions: PaletteAction[] };
const QuickCtx = createContext<Ctx>({ actions: [] });
export const useQuickActions = () => useContext(QuickCtx);

type PayCtx = Awaited<ReturnType<typeof quickPayContext>>;
type ReqCtx = NonNullable<Awaited<ReturnType<typeof quickRequestContext>>>;

/**
 * Thao tác nhanh mở từ mọi nơi (docs/UX-PLAN.md 1.3): nút Tạo trên thanh ngang, nhóm "Thao tác" trong Ctrl K, phím tắt.
 * Dùng lại đúng form của trang (Ghi tiền về ở Thu chi, Request mới ở Requests, ô ghi chú nội bộ) — một form, nhiều lối vào.
 */
export function QuickActionsProvider({ perms, children }: { perms: QuickPerms; children: React.ReactNode }) {
  const router = useRouter();
  const [pay, setPay] = useState<PayCtx | null>(null);
  const [payOpen, setPayOpen] = useState(false);
  const [req, setReq] = useState<ReqCtx | null>(null);
  const [reqOpen, setReqOpen] = useState(false);
  const [noteOpen, setNoteOpen] = useState(false);
  const [fuOpen, setFuOpen] = useState(false);

  // Mỗi lần mở tải lại: khung app không tải lại khi chuyển trang, giữ bản cũ sẽ thiếu booking mới / sai số còn phải thu
  const actions = useMemo(() => {
    const a: PaletteAction[] = [];
    if (perms.pay) a.push({ id: "pay", label: "Ghi tiền khách về", hint: "Chọn booking → số tiền, quỹ", keywords: "ghi tien thu coc thanh toan payment", run: () => { setPay(null); setPayOpen(true); quickPayContext().then(setPay, (e) => { setPayOpen(false); toastActionError(e); }); } });
    if (perms.request) a.push({ id: "request", label: "Request mới", hint: "Khách, nguồn, thời gian", keywords: "tao request lead moi", run: () => { setReq(null); setReqOpen(true); quickRequestContext().then((x) => x && setReq(x), (e) => { setReqOpen(false); toastActionError(e); }); } });
    if (perms.request) a.push({ id: "followup", label: "Follow-up đến hạn", hint: "Ghi lần lượt từng request quá hạn / hôm nay", keywords: "follow up lien he nhac khach", run: () => setFuOpen(true) });
    if (perms.note) a.push({ id: "note", label: "Ghi chú nội bộ", hint: "Chọn request / booking → ghi chú, gọi @người", keywords: "ghi chu note nhac", run: () => setNoteOpen(true) });
    a.push({ id: "leave", label: "Xin nghỉ phép", hint: "Nhân sự", keywords: "nghi phep leave", run: () => router.push("/hr?new=1") });
    return a;
  }, [perms, router]);

  // Phím tắt: T = Ghi tiền về, N = Ghi chú (khi không gõ trong ô nhập)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      if (e.metaKey || e.ctrlKey || e.altKey || t.closest("input,textarea,select,[contenteditable=true],[role=dialog]")) return;
      const a = actions.find((x) => (e.key === "t" && x.id === "pay") || (e.key === "n" && x.id === "note"));
      if (a) { e.preventDefault(); a.run(); }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [actions]);

  return (
    <QuickCtx.Provider value={{ actions }}>
      {children}
      {pay && <RecordIncomeButton {...pay} open={payOpen} onOpenChange={setPayOpen} />}
      {payOpen && !pay && <Loading onClose={() => setPayOpen(false)} />}
      {req && <NewRequestDialog {...req} open={reqOpen} onOpenChange={setReqOpen} />}
      {reqOpen && !req && <Loading onClose={() => setReqOpen(false)} />}
      <QuickNote open={noteOpen} onOpenChange={setNoteOpen} />
      {fuOpen && <FollowUpRunner onClose={() => setFuOpen(false)} />}
    </QuickCtx.Provider>
  );
}

function Loading({ onClose }: { onClose: () => void }) {
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-sm"><DialogHeader><DialogTitle>Đang tải…</DialogTitle></DialogHeader></DialogContent>
    </Dialog>
  );
}

const ICON = { pay: Banknote, request: FilePlus2, followup: ListChecks, note: MessageSquarePlus, leave: CalendarOff } as const;

/** Nút Tạo trên thanh ngang */
export function CreateMenu() {
  const { actions } = useQuickActions();
  if (actions.length === 0) return null;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button size="sm" className="h-9 shrink-0 max-sm:w-9 max-sm:px-0" aria-label="Tạo nhanh"><Plus /><span className="max-sm:hidden">Tạo</span></Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-72">
        <DropdownMenuLabel className="text-xs text-muted-foreground">Tạo nhanh</DropdownMenuLabel>
        <DropdownMenuSeparator />
        {actions.map((a) => {
          const Icon = ICON[a.id as keyof typeof ICON] ?? Plus;
          return (
            <DropdownMenuItem key={a.id} onSelect={() => a.run()} className="items-start gap-2.5 py-2">
              <Icon className="mt-0.5" />
              <span className="flex-1"><span className="block font-medium">{a.label}</span>{a.hint && <span className="block text-xs text-muted-foreground">{a.hint}</span>}</span>
              {a.id === "pay" && <DropdownMenuShortcut>T</DropdownMenuShortcut>}
              {a.id === "note" && <DropdownMenuShortcut>N</DropdownMenuShortcut>}
            </DropdownMenuItem>
          );
        })}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** Ghi chú nội bộ từ bất kỳ đâu: chọn request / booking (tìm như Ctrl K) rồi ghi */
function QuickNote({ open, onOpenChange }: { open: boolean; onOpenChange: (o: boolean) => void }) {
  const [trips, setTrips] = useState<SearchItem[] | null>(null);
  const [q, setQ] = useState("");
  const [pick, setPick] = useState<SearchItem | null>(null);
  useEffect(() => { if (open) searchIndex().then((x) => setTrips(x.trips), (e) => { setTrips((t) => t ?? []); toastActionError(e); }); }, [open]);
  useEffect(() => { if (!open) { setPick(null); setQ(""); } }, [open]);
  const hit = textMatcher(q);
  const list = (trips ?? []).filter((t) => hit(`${t.title} ${t.hay}`)).slice(0, 20);
  const target = pick ? (pick.href.startsWith("/bookings/") ? { bookingId: pick.href.split("/")[2] } : { requestId: pick.href.split("/")[2] }) : null;
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader><DialogTitle>Ghi chú nội bộ</DialogTitle></DialogHeader>
        {!pick ? (
          <div className="space-y-2">
            <input autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder="Tên khách, số booking, code…" className="h-9 w-full rounded-md border bg-card px-3 text-sm" />
            <ul className="max-h-80 divide-y overflow-y-auto rounded-lg border text-sm">
              {trips === null && <li className="px-3 py-6 text-center text-muted-foreground">Đang tải…</li>}
              {trips !== null && list.length === 0 && <li className="px-3 py-6 text-center text-muted-foreground">Không tìm thấy</li>}
              {list.map((t) => (
                <li key={t.id}><button type="button" onClick={() => setPick(t)} className="w-full px-3 py-2 text-left hover:bg-muted"><b className="font-medium">{t.title}</b><span className="block truncate text-xs text-muted-foreground">{t.sub}</span></button></li>
              ))}
            </ul>
          </div>
        ) : (
          target && <NoteForm key={pick.id} target={target} label={`${pick.title} · ${pick.sub}`} href={pick.href} onChange={() => setPick(null)} onDone={() => onOpenChange(false)} />
        )}
      </DialogContent>
    </Dialog>
  );
}

function NoteForm({ target, label, href, onChange, onDone }: { target: { requestId?: string; bookingId?: string }; label: string; href: string; onChange: () => void; onDone: () => void }) {
  const [state, action, pending] = useActionState(guard(addInternalNote.bind(null, target)), {});
  const router = useRouter();
  useEffect(() => {
    if (state.ok) {
      toast.success("Đã ghi chú", { action: { label: "Mở", onClick: () => router.push(href) } });
      onDone();
    }
  }, [state, onDone, href, router]);
  return (
    <form onSubmit={keepValues(action)} className="space-y-3">
      <div className="flex items-center gap-2 rounded-lg bg-muted px-3 py-2 text-sm">
        <span className="min-w-0 flex-1 truncate">{label}</span>
        <button type="button" onClick={onChange} className="text-xs text-primary hover:underline">Đổi</button>
      </div>
      <textarea name="body" rows={4} autoFocus placeholder="Nội dung… gõ @Tên để nhắc đồng nghiệp" className="w-full rounded-md border bg-card px-3 py-2 text-sm" />
      {state.error && <p className="text-sm text-destructive">{state.error}</p>}
      <div className="flex justify-end gap-2">
        <Link href={href} className={cn("inline-flex h-9 items-center px-3 text-sm text-muted-foreground hover:underline")}>Mở hồ sơ</Link>
        <Button type="submit" disabled={pending}>Gửi</Button>
      </div>
    </form>
  );
}

/**
 * Follow-up đến hạn, xử lý lần lượt (docs/UX-PLAN.md 1.7): mỗi request một màn — tóm tắt + form Ghi follow-up như trang request;
 * ghi xong tự sang request kế; Bỏ qua để sau.
 */
function FollowUpRunner({ onClose }: { onClose: () => void }) {
  const router = useRouter();
  const [q, setQ] = useState<{ today: string; items: FollowUpQueueItem[] } | null>(null);
  const [i, setI] = useState(0);
  const [done, setDone] = useState(0);
  useEffect(() => { followUpQueue().then(setQ); }, []);
  const it = q?.items[i];
  const close = () => { onClose(); router.refresh(); };
  return (
    <Dialog open onOpenChange={(o) => !o && close()}>
      <DialogContent className="max-h-[92svh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader><DialogTitle>Follow-up đến hạn{q && q.items.length > 0 && ` · ${Math.min(i + 1, q.items.length)} / ${q.items.length}`}</DialogTitle></DialogHeader>
        {!q && <p className="py-6 text-center text-sm text-muted-foreground">Đang tải…</p>}
        {q && q.items.length === 0 && <p className="py-6 text-center text-sm text-muted-foreground">Không có follow-up đến hạn.</p>}
        {q && q.items.length > 0 && (
          <div className="h-1 overflow-hidden rounded bg-muted"><div className="h-full bg-primary transition-all" style={{ width: `${(Math.min(i, q.items.length) / q.items.length) * 100}%` }} /></div>
        )}
        {it && (
          <div className="space-y-3">
            <div className="flex items-start gap-3 rounded-lg bg-muted px-3 py-2 text-sm">
              <div className="min-w-0 flex-1">
                <b className="text-base">{it.customer}</b> <span className={cn("ml-1 text-xs", it.overdue ? "text-rose-700" : "text-amber-700")}>{it.due}</span>
                <div className="text-xs text-muted-foreground">{it.sub}</div>
                {it.lastFeedback && <div className="mt-1 text-xs">Phản hồi gần nhất: {it.lastFeedback}</div>}
              </div>
              <Link href={it.leadHref} onClick={close} className="shrink-0 text-xs text-primary hover:underline">Mở hồ sơ</Link>
            </div>
            <FollowUpForm key={it.id} requestId={it.id} today={q!.today} quoted={it.quoted} streak={it.streak} travelStart={it.travelStart} travelDateText={it.travelDateText} contact={it.contact} leadHref={it.leadHref} booking={it.booking} onDone={() => { setDone((x) => x + 1); setI((x) => x + 1); }} />
            <div className="flex justify-end"><Button variant="ghost" size="sm" onClick={() => setI((x) => x + 1)}>Bỏ qua →</Button></div>
          </div>
        )}
        {q && q.items.length > 0 && !it && (
          <div className="space-y-3 py-4 text-center">
            <p className="text-lg font-semibold">Đã ghi {done} / {q.items.length} request</p>
            <Button onClick={close}>Đóng</Button>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
