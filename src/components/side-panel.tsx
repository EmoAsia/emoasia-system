"use client";

import { Contact, FileText, Handshake, ListChecks, MessageSquare, PanelRight, Users, type LucideIcon } from "lucide-react";
import { useSelectedLayoutSegments } from "next/navigation";
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { PANEL_COOKIE, type PanelPref } from "@/lib/side-panel";
import { bookingActiveKey } from "@/lib/trip-nav";
import { cn } from "@/lib/utils";

/**
 * Panel phải của trang booking / request (docs/UX-PLAN.md): thanh icon 48px luôn hiện từ 1024px, bấm để đóng / mở.
 * Bề rộng tính bằng CSS (`.side-*` trong globals.css) nên lần tải đầu không giật:
 * từ 1720px mặc định mở · 1200–1719px mặc định đóng, mở thì đẩy nội dung · 1024–1199px đè lên nội dung ·
 * dưới 1024px và khi in không có panel (nút Hoạt động mở ngăn).
 * Lựa chọn đóng / mở nhớ bằng cookie theo trình duyệt; riêng Itinerary & Pricing luôn vào với panel đóng.
 */
const ICONS = { todo: ListChecks, activity: MessageSquare, people: Users, supplier: Handshake, guide: Contact, doc: FileText } satisfies Record<string, LucideIcon>;

type Meta = { id: string; icon: keyof typeof ICONS; label: string; count?: number; tone?: "warn" | "bad" | "info" };
export type PanelSection = Meta & { node: React.ReactNode; /** Không hiện ở Tổng quan (trang đã có sẵn nội dung này) */ notOnOverview?: boolean };

const DESKTOP = "(min-width: 64rem)";
const PUSH = "(min-width: 75rem)";
const WIDE = "(min-width: 107.5rem)";
const mq = (q: string) => typeof window !== "undefined" && window.matchMedia(q).matches;
function useMedia(q: string) {
  const sub = useCallback((cb: () => void) => { const m = window.matchMedia(q); m.addEventListener("change", cb); return () => m.removeEventListener("change", cb); }, [q]);
  return useSyncExternalStore(sub, () => window.matchMedia(q).matches, () => false);
}

type Ctx = { setSlot: (m: Meta) => void; dropSlot: (id: string) => void; hosts: Record<string, HTMLElement | null>; openSheet: () => void };
const PanelCtx = createContext<Ctx | null>(null);

// Giữ qua các trang trong cùng phiên (trang request dựng lại khung mỗi lần đổi tab)
let sessionPref: PanelPref | undefined;

export function SidePanelFrame({ sections, initial, requestTab, children }: {
  sections: PanelSection[];
  initial: PanelPref;
  /** Trang request: tab đang mở (booking tự lấy theo địa chỉ) */
  requestTab?: string;
  children: React.ReactNode;
}) {
  const seg = bookingActiveKey(useSelectedLayoutSegments());
  const tab = requestTab ?? seg;
  const quotes = tab === "quotes";
  const [pref, setPref] = useState<PanelPref>(() => sessionPref ?? initial);
  /** Mở tạm: màn 1024–1199px (đè) hoặc ở Itinerary & Pricing — không ghi nhớ */
  const [temp, setTemp] = useState(false);
  const [sheet, setSheet] = useState(false);
  const [current, setCurrent] = useState<string>();
  const [slots, setSlots] = useState<Meta[]>([]);
  const [hosts, setHosts] = useState<Record<string, HTMLElement | null>>({});
  const body = useRef<HTMLDivElement>(null);
  const push = useMedia(PUSH);
  const wide = useMedia(WIDE);

  // Đổi tab: bỏ trạng thái mở tạm
  const [lastTab, setLastTab] = useState(tab);
  if (lastTab !== tab) { setLastTab(tab); setTemp(false); setCurrent(undefined); }

  const byPref = pref === "open" || (pref === "auto" && wide);
  const isOpen = push && !quotes ? byPref : temp;
  const setOpen = useCallback((on: boolean) => {
    if (!mq(PUSH) || quotes) return setTemp(on);
    const v: PanelPref = on ? "open" : "closed";
    sessionPref = v;
    setPref(v);
    document.cookie = `${PANEL_COOKIE}=${v}; path=/; max-age=31536000; samesite=lax`;
  }, [quotes]);

  const shared = sections.filter((s) => !(s.notOnOverview && tab === "overview"));
  const goTo = (id: string) => {
    if (isOpen && current === id) return setOpen(false);
    setCurrent(id);
    if (!isOpen) setOpen(true);
    // Panel vừa mở: đợi hiện rồi mới cuộn
    requestAnimationFrame(() => requestAnimationFrame(() => {
      const el = body.current?.querySelector<HTMLElement>(`[data-panel="${id}"]`);
      if (el && body.current) body.current.scrollTop = el.offsetTop;
    }));
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "]" || e.metaKey || e.ctrlKey || e.altKey || !mq(DESKTOP)) return;
      if ((e.target as HTMLElement).closest("input,textarea,select,[contenteditable=true],[role=dialog],[role=menu]")) return;
      e.preventDefault();
      setOpen(!isOpen);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [isOpen, setOpen]);

  const setSlot = useCallback((m: Meta) => setSlots((l) => (l.some((x) => x.id === m.id) ? l.map((x) => (x.id === m.id ? m : x)) : [...l, m])), []);
  const dropSlot = useCallback((id: string) => setSlots((l) => l.filter((x) => x.id !== id)), []);
  const setHost = useCallback((id: string, el: HTMLElement | null) => setHosts((h) => (h[id] === el ? h : { ...h, [id]: el })), []);
  const ctx = useMemo<Ctx>(() => ({ setSlot, dropSlot, hosts, openSheet: () => setSheet(true) }), [setSlot, dropSlot, hosts]);

  const railBtn = (m: Meta) => {
    const Icon = ICONS[m.icon];
    const on = isOpen && current === m.id;
    return (
      <button
        key={m.id} type="button" title={m.label} aria-label={m.count ? `${m.label} (${m.count})` : m.label} aria-pressed={on} onClick={() => goTo(m.id)}
        className={cn("relative grid size-9.5 place-items-center rounded-lg text-muted-foreground transition-colors hover:bg-muted hover:text-foreground [&>svg]:size-4.5", on && "bg-muted text-primary")}
      >
        <Icon />
        {!!m.count && <span className={cn("absolute top-0 -right-0.5 min-w-4 rounded-full px-1 text-center text-[10px] leading-4 font-semibold text-white tabular-nums", m.tone === "bad" ? "bg-rose-600" : m.tone === "warn" ? "bg-amber-700" : "bg-muted-foreground")}>{m.count > 99 ? "99+" : m.count}</span>}
      </button>
    );
  };

  return (
    <PanelCtx.Provider value={ctx}>
      <div className="side-frame flex min-w-0 flex-1 flex-col" data-side={quotes ? (temp ? "open" : "closed") : pref} data-peek={temp || undefined}>
        <div className="side-main flex min-w-0 flex-1 flex-col">{children}</div>
        <aside id="side-panel" aria-label="Việc cần làm và thông tin chung" className="side-aside fixed top-12 bottom-0 z-[31] flex-col border-l bg-card">
          <div ref={body} className="relative min-h-0 flex-1 overflow-y-auto overscroll-contain pb-14">
            {shared.map((s) => <section key={s.id} data-panel={s.id} aria-label={s.label} className={SECTION}>{s.node}</section>)}
            {slots.map((s) => <SlotHost key={s.id} id={s.id} label={s.label} setHost={setHost} />)}
          </div>
        </aside>
        <nav aria-label="Panel phải" className="side-rail fixed top-12 right-0 bottom-0 z-[32] w-12 flex-col items-center gap-1 border-l bg-card pt-2">
          <button type="button" title="Đóng / mở panel ( ] )" aria-label={isOpen ? "Đóng panel" : "Mở panel"} aria-expanded={isOpen} aria-controls="side-panel" onClick={() => setOpen(!isOpen)} className="grid size-9.5 place-items-center rounded-lg text-muted-foreground transition-colors hover:bg-muted hover:text-foreground [&>svg]:size-4.5"><PanelRight /></button>
          <span className="my-1 h-px w-6 bg-border" />
          {shared.map(railBtn)}
          {slots.length > 0 && <span className="my-1 h-px w-6 bg-border" />}
          {slots.map(railBtn)}
        </nav>
      </div>
      {/* Điện thoại / tablet dọc: cùng nội dung trong ngăn */}
      <Sheet open={sheet} onOpenChange={setSheet}>
        <SheetContent className="w-full gap-0 overflow-y-auto sm:max-w-md">
          <SheetHeader className="sr-only">
            <SheetTitle>Hoạt động</SheetTitle>
            <SheetDescription>Việc cần làm, ghi chú nội bộ và nhật ký</SheetDescription>
          </SheetHeader>
          <div className="pt-6">{shared.map((s) => <section key={s.id} aria-label={s.label} className={SECTION}>{s.node}</section>)}</div>
        </SheetContent>
      </Sheet>
    </PanelCtx.Provider>
  );
}

function SlotHost({ id, label, setHost }: { id: string; label: string; setHost: (id: string, el: HTMLElement | null) => void }) {
  // Ref phải cố định: hàm mới mỗi lần render sẽ gỡ / gắn lại liên tục (lặp vô hạn)
  const ref = useCallback((el: HTMLElement | null) => setHost(id, el), [id, setHost]);
  return <section ref={ref} data-panel={id} aria-label={label} className={SECTION} />;
}

/** Thẻ (Card) trong panel bỏ khung; danh sách ghi chú / nhật ký dài thì cuộn riêng */
const SECTION = cn(
  "border-b px-4 py-3.5 last:border-b-0",
  "[&_[data-slot=card]]:rounded-none [&_[data-slot=card]]:border-0 [&_[data-slot=card]]:bg-transparent [&_[data-slot=card]]:px-0 [&_[data-slot=card]]:py-0 [&_[data-slot=card]]:shadow-none [&_[data-slot=card]]:ring-0 [&_[data-slot=card]]:[--card-spacing:0px]",
  "[&_ol]:max-h-96",
);

/**
 * Phần riêng của 1 trang con (vd. Nhà cung cấp ở Phiếu điều tour): từ 1024px chuyển vào panel,
 * màn nhỏ hơn vẫn nằm tại chỗ trong trang. Không in.
 */
export function PanelSlot({ id, icon, label, count, tone, children }: Meta & { children: React.ReactNode }) {
  const ctx = useContext(PanelCtx);
  const desktop = useMedia(DESKTOP);
  const { setSlot, dropSlot } = ctx ?? {};
  useEffect(() => { setSlot?.({ id, icon, label, count, tone }); }, [setSlot, id, icon, label, count, tone]);
  useEffect(() => () => dropSlot?.(id), [dropSlot, id]);
  const host = ctx?.hosts[id];
  if (desktop && host) return createPortal(children, host);
  return <div className={cn("print:hidden", ctx && "lg:hidden")}>{children}</div>;
}

/** Nút ở đầu trang cho màn dưới 1024px (màn lớn hơn đã có thanh icon) */
export function PanelSheetButton({ count }: { count?: number }) {
  const ctx = useContext(PanelCtx);
  return (
    <Button variant="outline" size="sm" className="lg:hidden" onClick={() => ctx?.openSheet()}>
      <MessageSquare /> Hoạt động{count ? <span className="ml-0.5 rounded-full bg-primary/15 px-1.5 text-[11px] text-primary tabular-nums">{count}</span> : null}
    </Button>
  );
}
