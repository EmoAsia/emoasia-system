"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { toast } from "sonner";
import { AlertTriangle, CircleDollarSign, PhoneCall, Users, XCircle } from "lucide-react";
import { setRequestStatus } from "@/app/actions/requests";
import { ToneBadge } from "@/components/status-badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Textarea } from "@/components/ui/textarea";
import type { QuoteBadge } from "@/lib/domain/quote";
import { TRIP_STAGE_LABEL, type TripStage } from "@/lib/domain/trip";
import type { RequestStatus } from "@/lib/domain/types";
import { moneyShort } from "@/lib/format";
import { cn } from "@/lib/utils";

export interface CardData {
  id: string;
  href: string;
  name: string;
  code?: string;
  sales?: string;
  when?: string;
  pax?: number;
  value?: number;
  flags: { icon: "fu" | "pay" | "margin"; text: string; tone: "red" | "amber" }[];
  quote?: QuoteBadge | null;
  sortKey: string;
  /** Kéo được (giao diện mới): request chưa chốt người dùng sửa được — trạng thái hiện tại + hạn follow-up để hoàn tác */
  drag?: { status: RequestStatus; fu?: string };
}

const COL_ACCENT: Record<string, string> = {
  LEAD: "bg-sky-500", QUOTE: "bg-amber-500", WON: "bg-violet-500", OPS: "bg-indigo-500", TRAVELING: "bg-emerald-500", DONE: "bg-muted-foreground/50",
};
/** Cột thả được và trạng thái request tương ứng */
const DROP: Partial<Record<TripStage, RequestStatus | "CONVERT">> = { LEAD: "CONTACTED", QUOTE: "QUOTED", WON: "CONVERT" };

async function setStatus(id: string, status: RequestStatus, extra: Record<string, string> = {}) {
  const f = new FormData();
  f.set("status", status);
  for (const [k, v] of Object.entries(extra)) f.set(k, v);
  return setRequestStatus(id, {}, f);
}

/**
 * Bảng Pipeline. Giao diện mới (docs/UX-PLAN.md 2.3): kéo thẻ request giữa Lead ↔ Báo giá để đổi trạng thái (có Hoàn tác),
 * thả vào Chốt mở hộp thoại chốt booking của request, thả vào "Không chốt" hỏi lý do. Thẻ đã thành booking tự chuyển cột, không kéo.
 */
export function PipelineBoard({ stages, cols, totals, showSales, dnd }: {
  stages: readonly TripStage[];
  cols: Record<string, CardData[]>;
  /** Số thẻ + tổng tiền của cả cột (`cols` chỉ gồm các thẻ đầu) */
  totals: Record<string, { n: number; value: number }>;
  showSales: boolean;
  dnd: boolean;
}) {
  const router = useRouter();
  const [drag, setDrag] = useState<CardData | null>(null);
  const [over, setOver] = useState<string | null>(null);
  const [lost, setLost] = useState<CardData | null>(null);
  const [moved, setMoved] = useState<Record<string, TripStage>>({});
  const [pending, start] = useTransition();

  const stageOf = (c: CardData, st: TripStage) => moved[c.id] ?? st;
  const canDrop = (st: TripStage) => !!drag && !!DROP[st] && stageOf(drag, findStage(drag)) !== st;
  const findStage = (c: CardData) => stages.find((s) => cols[s]?.some((x) => x.id === c.id)) ?? "LEAD";

  const move = (c: CardData, st: TripStage) => {
    const to = DROP[st];
    if (!to || !c.drag) return;
    if (to === "CONVERT") return router.push(`/requests/${c.id}?chot=1`);
    const prev = c.drag;
    setMoved((m) => ({ ...m, [c.id]: st }));
    start(async () => {
      const r = await setStatus(c.id, to);
      if (r.error || r.fieldErrors) {
        setMoved((m) => { const n = { ...m }; delete n[c.id]; return n; });
        return void toast.error(r.error ?? "Không đổi được trạng thái");
      }
      router.refresh();
      toast.success(`${c.name} → ${TRIP_STAGE_LABEL[st]}`, {
        action: { label: "Hoàn tác", onClick: () => void setStatus(c.id, prev.status, prev.fu ? { nextFollowUpAt: prev.fu } : {}).then(() => { setMoved((m) => { const n = { ...m }; delete n[c.id]; return n; }); router.refresh(); }) },
      });
    });
  };

  // Thẻ vừa thả hiện ngay ở cột mới trong lúc chờ server
  const view: Record<string, CardData[]> = {};
  for (const st of stages) view[st] = [];
  for (const st of stages) for (const c of cols[st] ?? []) view[stageOf(c, st)]?.push(c);

  return (
    <>
      <div className="-mx-4 overflow-x-auto px-4 pb-2 md:-mx-6 md:px-6">
        <div className="grid min-w-max auto-cols-[17rem] grid-flow-col gap-3">
          {stages.map((st) => {
            const list = view[st];
            // Thẻ vừa kéo sang / đi → cộng trừ vào số của cả cột
            const sum = (xs: CardData[]) => xs.reduce((t, c) => t + (c.value ?? 0), 0);
            const sent = cols[st] ?? [];
            const count = (totals[st]?.n ?? 0) + list.length - sent.length;
            const total = (totals[st]?.value ?? 0) + sum(list) - sum(sent);
            const target = dnd && canDrop(st);
            return (
              <section
                key={st}
                aria-label={TRIP_STAGE_LABEL[st]}
                onDragOver={target ? (e) => { e.preventDefault(); setOver(st); } : undefined}
                onDragLeave={target ? () => setOver((o) => (o === st ? null : o)) : undefined}
                onDrop={target ? (e) => { e.preventDefault(); setOver(null); if (drag) move(drag, st); setDrag(null); } : undefined}
                className={cn(
                  "flex max-h-[calc(100svh-14rem)] flex-col rounded-xl border bg-muted/40 transition",
                  target && "border-dashed border-primary/50",
                  over === st && "bg-primary/10 ring-2 ring-primary/40",
                  dnd && drag && !target && findStage(drag) !== st && "opacity-60",
                )}
              >
                <header className="flex items-center gap-2 border-b px-3 py-2.5">
                  <span className={cn("size-2 rounded-full", COL_ACCENT[st])} />
                  <h2 className="text-sm font-semibold">{TRIP_STAGE_LABEL[st]}</h2>
                  <span className="rounded-full bg-card px-1.5 text-xs text-muted-foreground">{count}</span>
                  {total > 0 && <span className="ml-auto text-xs text-muted-foreground">{moneyShort(total)}</span>}
                </header>
                <ol className="flex-1 space-y-2 overflow-y-auto p-2">
                  {target && DROP[st] === "CONVERT" && <li className="rounded-lg border border-dashed border-violet-400 p-3 text-center text-xs text-violet-700">Thả vào đây để chốt booking</li>}
                  {list.length === 0 && !target && <li className="py-6 text-center text-xs text-muted-foreground">Trống</li>}
                  {list.map((c) => (
                    <li
                      key={c.id}
                      draggable={dnd && !!c.drag}
                      onDragStart={dnd && c.drag ? (e) => { e.dataTransfer.effectAllowed = "move"; e.dataTransfer.setData("text/plain", c.id); setDrag(c); } : undefined}
                      onDragEnd={() => { setDrag(null); setOver(null); }}
                      className={cn(dnd && c.drag && "cursor-grab active:cursor-grabbing", drag?.id === c.id && "opacity-40")}
                    >
                      <Card c={c} showSales={showSales} />
                    </li>
                  ))}
                  {count > list.length && (
                    <li className="px-1 py-2 text-center text-xs text-muted-foreground">
                      + {count - list.length} chuyến nữa ·{" "}
                      <Link href={st === "LEAD" || st === "QUOTE" ? "/requests" : "/bookings"} className="underline">xem tất cả</Link>
                    </li>
                  )}
                </ol>
              </section>
            );
          })}
        </div>
      </div>
      {dnd && drag && (
        <div
          role="region"
          aria-label="Không chốt"
          onDragOver={(e) => { e.preventDefault(); setOver("LOST"); }}
          onDragLeave={() => setOver((o) => (o === "LOST" ? null : o))}
          onDrop={(e) => { e.preventDefault(); setOver(null); setLost(drag); setDrag(null); }}
          className={cn(
            "fixed bottom-6 left-1/2 z-40 flex -translate-x-1/2 items-center gap-2 rounded-xl border-2 border-dashed border-rose-300 bg-card px-6 py-4 text-sm font-medium text-rose-700 shadow-lg",
            over === "LOST" && "border-rose-500 bg-rose-50",
          )}
        >
          <XCircle className="size-4" /> Thả vào đây: Không chốt
        </div>
      )}
      <LostDialog
        card={lost}
        pending={pending}
        onClose={() => setLost(null)}
        onSubmit={(reason) => {
          const c = lost!;
          const prev = c.drag!;
          setLost(null);
          setMoved((m) => ({ ...m, [c.id]: "LOST" as TripStage }));
          start(async () => {
            const r = await setStatus(c.id, "LOST", { lostReason: reason });
            if (r.error || r.fieldErrors) {
              setMoved((m) => { const n = { ...m }; delete n[c.id]; return n; });
              return void toast.error(r.error ?? r.fieldErrors?.lostReason ?? "Không đổi được trạng thái");
            }
            router.refresh();
            toast.success(`${c.name} → Không chốt`, {
              action: { label: "Hoàn tác", onClick: () => void setStatus(c.id, prev.status, prev.fu ? { nextFollowUpAt: prev.fu } : {}).then(() => { setMoved((m) => { const n = { ...m }; delete n[c.id]; return n; }); router.refresh(); }) },
            });
          });
        }}
      />
    </>
  );
}

function LostDialog({ card, pending, onClose, onSubmit }: { card: CardData | null; pending: boolean; onClose: () => void; onSubmit: (reason: string) => void }) {
  const [reason, setReason] = useState("");
  return (
    <Dialog open={!!card} onOpenChange={(o) => { if (!o) { setReason(""); onClose(); } }}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader><DialogTitle>Không chốt — {card?.name}</DialogTitle></DialogHeader>
        <label className="space-y-1.5 text-sm">
          <span className="font-medium">Lý do</span>
          <Textarea autoFocus rows={3} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Khách chọn công ty khác, đổi kế hoạch…" />
        </label>
        <DialogFooter>
          <Button variant="ghost" onClick={onClose}>Huỷ</Button>
          <Button variant="destructive" disabled={pending || reason.trim().length < 2} onClick={() => { onSubmit(reason.trim()); setReason(""); }}>Không chốt</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function Card({ c, showSales }: { c: CardData; showSales: boolean }) {
  return (
    <Link href={c.href} draggable={false} className="block rounded-lg border bg-card p-3 text-sm shadow-xs transition hover:border-primary/40 hover:shadow-sm">
      <div className="flex items-start justify-between gap-2">
        <span className="font-medium leading-tight">{c.name}</span>
        {c.value ? <span className="shrink-0 text-xs font-medium">{moneyShort(c.value)}</span> : null}
      </div>
      {c.code && <div className="mt-0.5 truncate font-mono text-[11px] text-muted-foreground">{c.code}</div>}
      <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
        {c.when && <span>✈ {c.when}</span>}
        {c.pax ? <span className="inline-flex items-center gap-1"><Users className="size-3" />{c.pax}</span> : null}
        {showSales && <span className={cn(!c.sales && "text-amber-600")}>{c.sales ?? "Chưa chia"}</span>}
      </div>
      {c.quote && (
        <div className="mt-2">
          <ToneBadge t={c.quote.tone} className="max-w-full truncate text-[11px]">{c.quote.label}</ToneBadge>
        </div>
      )}
      {c.flags.length > 0 && (
        <div className="mt-2 flex flex-wrap gap-1">
          {c.flags.map((f) => {
            const Icon = f.icon === "fu" ? PhoneCall : f.icon === "pay" ? CircleDollarSign : AlertTriangle;
            return (
              <span key={f.text} className={cn("inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] font-medium", f.tone === "red" ? "bg-red-100 text-red-800 dark:bg-red-500/20 dark:text-red-200" : "bg-amber-100 text-amber-900 dark:bg-amber-500/20 dark:text-amber-100")}>
                <Icon className="size-3" /> {f.text}
              </span>
            );
          })}
        </div>
      )}
    </Link>
  );
}
