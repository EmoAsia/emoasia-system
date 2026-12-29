"use client";

import { Cake } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { calendarTour } from "@/app/actions/resources";
import { Pill, type PillTone } from "@/components/lean";
import { Popover, PopoverAnchor, PopoverContent } from "@/components/ui/popover";
import { fmtDate } from "@/lib/domain/dates";
import type { ServiceStatus } from "@/lib/domain/types";
import { cn } from "@/lib/utils";
import { AssignDialog } from "../operations/resources-client";

type Data = NonNullable<Awaited<ReturnType<typeof calendarTour>>>;
const TONE: Partial<Record<ServiceStatus, PillTone>> = { BOOKED: "green", ON_HOLD: "amber", REQUESTED: "amber", DECLINED: "red" };
const dm = (d?: string) => (d ? fmtDate(d).slice(0, 5) : "");

/** Phần tử nằm trong hộp thoại (vd. Phân công) — bấm vào đó không đóng popup */
const inDialog = (e: Event) => !!(e.target as HTMLElement | null)?.closest?.("[role=dialog],[data-radix-popper-content-wrapper]");

/**
 * Bookings › Calendar (docs/UX-PLAN.md 2.2): bấm thanh tour → popup tóm tắt lưu trú / xe / guide / tình trạng đặt,
 * phân công guide / tài xế ngay tại chỗ. Ctrl / Cmd bấm vẫn mở phiếu điều tour.
 */
export function TourBar({ bookingId, href, className, style, title, birthdays, children }: {
  bookingId: string;
  href: string;
  className?: string;
  style?: React.CSSProperties;
  title?: string;
  /** Sinh nhật khách trong tour, đã thành chữ */
  birthdays?: string[];
  children: React.ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const [data, setData] = useState<Data | null | undefined>(undefined);
  const load = () => calendarTour(bookingId).then(setData, () => setData(null));
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverAnchor asChild>
        <a
          href={href}
          className={className}
          style={style}
          title={title}
          data-hover-off
          aria-haspopup="dialog"
          aria-expanded={open}
          onClick={(e) => {
            if (e.metaKey || e.ctrlKey || e.shiftKey) return;
            e.preventDefault();
            setOpen(true);
            if (data === undefined) load();
          }}
        >
          {children}
        </a>
      </PopoverAnchor>
      <PopoverContent
        align="start"
        className="w-[22rem] p-0 text-sm"
        onInteractOutside={(e) => { if (inDialog(e as unknown as Event)) e.preventDefault(); }}
        onFocusOutside={(e) => { if (inDialog(e as unknown as Event)) e.preventDefault(); }}
      >
        {data === undefined && <div className="space-y-2 p-4"><div className="h-4 w-1/2 animate-pulse rounded bg-muted" /><div className="h-16 animate-pulse rounded bg-muted" /></div>}
        {data === null && <p className="p-4 text-muted-foreground">Không mở được tour</p>}
        {data && (
          <>
            <div className="border-b px-4 py-3">
              <div className="flex items-baseline justify-between gap-2">
                <Link href={href} className="font-mono font-semibold hover:underline">{data.code ?? data.bookingNo}</Link>
                <span className={cn("text-xs", data.booked < data.total ? "text-amber-700" : "text-emerald-700")}>{data.total ? `${data.booked}/${data.total} dịch vụ đã đặt` : "Chưa có dịch vụ"}</span>
              </div>
              <div className="text-xs text-muted-foreground">{data.customer} · {data.pax} khách · {dm(data.start)} → {dm(data.end)}</div>
              {birthdays?.map((x) => <div key={x} className="flex items-center gap-1 text-xs text-rose-700 dark:text-rose-300"><Cake className="size-3.5 shrink-0" aria-label="Sinh nhật" /> {x}</div>)}
            </div>
            <div className="max-h-[50svh] space-y-3 overflow-y-auto px-4 py-3">
              <Block title="Lưu trú" empty="Chưa có khách sạn">
                {data.hotels.map((h, i) => (
                  <Row key={i} left={`${dm(h.date)}${h.checkOut ? `→${dm(h.checkOut)}` : ""}`} main={h.name} status={h.status} label={h.statusLabel} />
                ))}
              </Block>
              <Block title="Xe" empty="Chưa có xe">
                {data.transport.map((t, i) => <Row key={i} left={dm(t.date)} main={t.desc} status={t.status} label={t.statusLabel} />)}
              </Block>
              <Block title="Guide & tài xế" empty="Chưa phân công">
                {data.crew.map((c) => (
                  <li key={c.id} className="flex items-baseline gap-2">
                    <span className="w-20 shrink-0 text-xs tabular-nums text-muted-foreground">{dm(c.from)}{c.to !== c.from ? `→${dm(c.to)}` : ""}</span>
                    <span className="min-w-0 flex-1 truncate">{c.name} <span className="text-xs text-muted-foreground">· {c.kind === "GUIDE" ? "guide" : "tài xế"}</span></span>
                  </li>
                ))}
              </Block>
            </div>
            <div className="flex items-center gap-2 border-t px-4 py-2.5">
              {data.assign && (
                <AssignDialog bookingId={data.id} start={data.start} end={data.end} {...data.assign} onAssigned={load} />
              )}
              <Link href={href} className="ml-auto text-xs text-primary hover:underline">{href.endsWith("/ops") ? "Phiếu điều tour" : "Mở booking"} →</Link>
            </div>
          </>
        )}
      </PopoverContent>
    </Popover>
  );
}

function Block({ title, empty, children }: { title: string; empty: string; children: React.ReactNode[] }) {
  return (
    <section>
      <h3 className="mb-1 text-xs font-semibold uppercase tracking-wide text-muted-foreground">{title}</h3>
      {children.length ? <ul className="space-y-1">{children}</ul> : <p className="text-xs text-muted-foreground">{empty}</p>}
    </section>
  );
}

function Row({ left, main, status, label }: { left: string; main: string; status: ServiceStatus; label: string }) {
  return (
    <li className="flex items-baseline gap-2">
      <span className="w-20 shrink-0 text-xs tabular-nums text-muted-foreground">{left}</span>
      <span className="min-w-0 flex-1 truncate" title={main}>{main}</span>
      <Pill tone={TONE[status] ?? "gray"}>{label}</Pill>
    </li>
  );
}
