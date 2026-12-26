"use client";

import Link from "next/link";
import { useState } from "react";
import { AlertTriangle, CircleDollarSign, ClipboardList, PhoneCall, Star, Users, XCircle } from "lucide-react";
import { ToneBadge } from "@/components/status-badge";
import type { QuoteBadge } from "@/lib/domain/quote";
import { moneyShort } from "@/lib/format";
import { cn } from "@/lib/utils";

const FLAG_ICON = { fu: PhoneCall, pay: CircleDollarSign, ops: ClipboardList, warn: AlertTriangle } as const;

export interface BoardCard {
  id: string;
  href: string;
  name: string;
  code?: string;
  when?: string;
  /** Số khách, có thể là khoảng "4–6" */
  pax?: number | string;
  /** Request ưu tiên */
  star?: boolean;
  /** Người phụ trách; `whoMissing`: chưa có người (chữ cam) */
  who?: string;
  whoMissing?: boolean;
  value?: number;
  quote?: Pick<QuoteBadge, "tone" | "label"> | null;
  flags: { icon: keyof typeof FLAG_ICON; text: string; tone: "red" | "amber" }[];
}

export interface BoardColumn<C extends string> {
  id: C;
  label: string;
  accent: string;
}

/** Kéo thả (tuỳ chọn): thẻ nào kéo được, thả vào cột nào, ô thả nổi ở đáy */
export interface BoardDnd<C extends string, K extends BoardCard> {
  canDrag: (c: K) => boolean;
  canDrop: (c: K, to: C) => boolean;
  onDrop: (c: K, to: C) => void;
  hint?: Partial<Record<C, string>>;
  trash?: { label: string; onDrop: (c: K) => void };
}

/** Bảng cột dùng chung cho view Board của Requests và Bookings */
export function Board<C extends string, K extends BoardCard>({ columns, cols, totals, allHref, dnd }: {
  columns: readonly BoardColumn<C>[];
  cols: Record<C, K[]>;
  /** Số thẻ + tổng tiền của cả cột (`cols` chỉ gồm các thẻ đầu) */
  totals: Record<C, { n: number; value: number }>;
  /** Link "xem tất cả" của cột bị cắt bớt */
  allHref: (col: C) => string;
  dnd?: BoardDnd<C, K>;
}) {
  const [drag, setDrag] = useState<K | null>(null);
  const [over, setOver] = useState<C | "TRASH" | null>(null);
  const from = drag && columns.find((x) => cols[x.id].some((c) => c.id === drag.id))?.id;
  return (
    <>
      <div className="-mx-4 overflow-x-auto px-4 pb-2 md:-mx-6 md:px-6">
        <div className="grid min-w-full auto-cols-[minmax(13rem,1fr)] grid-flow-col gap-3">
          {columns.map(({ id, label, accent }) => {
            const list = cols[id];
            const { n, value } = totals[id];
            const target = !!drag && !!dnd && from !== id && dnd.canDrop(drag, id);
            return (
              <section
                key={id}
                aria-label={label}
                onDragOver={target ? (e) => { e.preventDefault(); setOver(id); } : undefined}
                onDragLeave={target ? () => setOver((o) => (o === id ? null : o)) : undefined}
                onDrop={target ? (e) => { e.preventDefault(); setOver(null); if (drag) dnd?.onDrop(drag, id); setDrag(null); } : undefined}
                className={cn(
                  "flex max-h-[calc(100svh-13rem)] min-w-0 flex-col rounded-xl border bg-muted/40 transition",
                  target && "border-dashed border-primary/50",
                  over === id && "bg-primary/10 ring-2 ring-primary/40",
                  drag && !target && from !== id && "opacity-60",
                )}
              >
                <header className="flex flex-wrap items-center gap-x-2 border-b px-3 py-2.5">
                  <span className={cn("size-2 shrink-0 rounded-full", accent)} />
                  <h2 className="min-w-0 truncate text-sm font-semibold" title={label}>{label}</h2>
                  <span className="rounded-full bg-card px-1.5 text-xs text-muted-foreground tabular-nums">{n}</span>
                  {value > 0 && <span className="w-full pl-4 text-xs text-muted-foreground tabular-nums">{moneyShort(value)}</span>}
                </header>
                <ol className="flex-1 space-y-2 overflow-y-auto p-2">
                  {target && dnd?.hint?.[id] && <li className="rounded-lg border border-dashed border-violet-400 p-3 text-center text-xs text-violet-700">{dnd.hint[id]}</li>}
                  {list.length === 0 && !target && <li className="py-6 text-center text-xs text-muted-foreground">Trống</li>}
                  {list.map((c) => {
                    const can = !!dnd?.canDrag(c);
                    return (
                      <li
                        key={c.id}
                        draggable={can}
                        onDragStart={can ? (e) => { e.dataTransfer.effectAllowed = "move"; e.dataTransfer.setData("text/plain", c.id); setDrag(c); } : undefined}
                        onDragEnd={() => { setDrag(null); setOver(null); }}
                        className={cn(can && "cursor-grab active:cursor-grabbing", drag?.id === c.id && "opacity-40")}
                      >
                        <Card c={c} />
                      </li>
                    );
                  })}
                  {n > list.length && (
                    <li className="px-1 py-2 text-center text-xs text-muted-foreground">
                      + {n - list.length} nữa · <Link href={allHref(id)} className="underline">xem tất cả</Link>
                    </li>
                  )}
                </ol>
              </section>
            );
          })}
        </div>
      </div>
      {drag && dnd?.trash && (
        <div
          role="region"
          aria-label={dnd.trash.label}
          onDragOver={(e) => { e.preventDefault(); setOver("TRASH"); }}
          onDragLeave={() => setOver((o) => (o === "TRASH" ? null : o))}
          onDrop={(e) => { e.preventDefault(); setOver(null); dnd.trash?.onDrop(drag); setDrag(null); }}
          className={cn(
            "fixed bottom-6 left-1/2 z-40 flex -translate-x-1/2 items-center gap-2 rounded-xl border-2 border-dashed border-rose-300 bg-card px-6 py-4 text-sm font-medium text-rose-700 shadow-lg",
            over === "TRASH" && "border-rose-500 bg-rose-50",
          )}
        >
          <XCircle className="size-4" /> Thả vào đây: {dnd.trash.label}
        </div>
      )}
    </>
  );
}

function Card({ c }: { c: BoardCard }) {
  return (
    <Link href={c.href} draggable={false} className="block rounded-lg border bg-card p-3 text-sm shadow-xs transition hover:border-primary/40 hover:shadow-sm">
      <div className="flex items-start justify-between gap-2">
        <span className="min-w-0 leading-tight font-medium break-words">{c.star && <Star aria-label="Ưu tiên" className="mr-1 inline size-3.5 fill-current text-amber-500" />}{c.name}</span>
        {c.value ? <span className="shrink-0 text-xs font-medium">{moneyShort(c.value)}</span> : null}
      </div>
      {c.code && <div className="mt-0.5 truncate font-mono text-[11px] text-muted-foreground" title={c.code}>{c.code}</div>}
      <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
        {c.when && <span>✈ {c.when}</span>}
        {c.pax ? <span className="inline-flex items-center gap-1"><Users className="size-3" />{c.pax}</span> : null}
        {c.who && <span className={cn(c.whoMissing && "text-amber-700")}>{c.who}</span>}
      </div>
      {c.quote && (
        <div className="mt-2">
          <ToneBadge t={c.quote.tone} className="max-w-full truncate text-[11px]">{c.quote.label}</ToneBadge>
        </div>
      )}
      {c.flags.length > 0 && (
        <div className="mt-2 flex flex-wrap gap-1">
          {c.flags.map((f) => {
            const Icon = FLAG_ICON[f.icon];
            return (
              <span key={f.text} className={cn("inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] font-medium", f.tone === "red" ? "bg-red-100 text-red-800" : "bg-amber-100 text-amber-900")}>
                <Icon className="size-3" /> {f.text}
              </span>
            );
          })}
        </div>
      )}
    </Link>
  );
}
