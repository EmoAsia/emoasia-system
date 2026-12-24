"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { Copy } from "lucide-react";
import { toast } from "sonner";
import { peekEntity, type PeekData } from "@/app/actions/quick";
import { cn } from "@/lib/utils";

const RE = /^\/(bookings|requests|suppliers|customers)\/([0-9a-f-]{36})(?:[/?#]|$)/;
const OPEN_DELAY = 550;
const CLOSE_DELAY = 220;
const W = 320;

/** Tóm tắt tải 1 lần mỗi đối tượng, giữ 60 giây */
const cache = new Map<string, { at: number; p: Promise<PeekData | null> }>();
function load(key: string, href: string) {
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < 60_000) return hit.p;
  const p = peekEntity(href).catch(() => null);
  cache.set(key, { at: Date.now(), p });
  return p;
}

const TONE = { red: "text-rose-700", amber: "text-amber-700", green: "text-emerald-700" } as const;

/**
 * Thẻ di chuột (docs/UX-PLAN.md 2.1): rê chuột lên link booking / request / khách / NCC ở bất kỳ đâu → thẻ tóm tắt
 * + việc tiếp theo; bấm link vẫn mở trang như cũ. Một bộ nghe chung cho cả trang, không phải bọc từng link.
 * Bỏ qua: máy không có chuột, link trong menu, link tới chính trang đang mở, vùng `data-hover-off`, link của chính đối tượng dòng bảng (lướt bảng không bật thẻ liên tục).
 */
export function EntityHover() {
  const path = usePathname();
  const [card, setCard] = useState<{ key: string; rect: DOMRect; data: PeekData | null | undefined } | null>(null);
  const openT = useRef<number>(0);
  const closeT = useRef<number>(0);
  const cardRef = useRef<HTMLDivElement>(null);
  const cur = useRef<string | null>(null);

  useEffect(() => {
    if (!window.matchMedia("(hover: hover) and (pointer: fine)").matches) return;
    const onOver = (e: MouseEvent) => {
      const el = e.target as HTMLElement;
      if (cardRef.current?.contains(el)) { clearTimeout(closeT.current); return; }
      const a = el.closest?.("a[href]") as HTMLAnchorElement | null;
      const href = a?.getAttribute("href") ?? "";
      const m = href.match(RE);
      if (!a || !m || a.closest("nav,[data-hover-off],[role=dialog],[role=menu]")) return;
      const key = `/${m[1]}/${m[2]}`;
      if (window.location.pathname === key) return;
      // Dòng bảng: không hiện thẻ cho chính đối tượng của dòng (bấm dòng là mở trang)
      if ((a.closest("tr[data-peek-href]") as HTMLElement | null)?.dataset.peekHref?.startsWith(key)) return;
      clearTimeout(closeT.current);
      if (cur.current === key) return;
      clearTimeout(openT.current);
      openT.current = window.setTimeout(() => {
        cur.current = key;
        const rect = a.getBoundingClientRect();
        setCard({ key, rect, data: undefined });
        load(key, href).then((data) => setCard((c) => (c && c.key === key ? { ...c, data } : c)));
      }, OPEN_DELAY);
    };
    const onOut = (e: MouseEvent) => {
      const to = e.relatedTarget as HTMLElement | null;
      if (to && cardRef.current?.contains(to)) return;
      const from = (e.target as HTMLElement).closest?.("a[href]");
      if (!from && !cardRef.current?.contains(e.target as Node)) return;
      clearTimeout(openT.current);
      clearTimeout(closeT.current);
      closeT.current = window.setTimeout(() => { cur.current = null; setCard(null); }, CLOSE_DELAY);
    };
    const hide = () => { clearTimeout(openT.current); cur.current = null; setCard(null); };
    document.addEventListener("mouseover", onOver);
    document.addEventListener("mouseout", onOut);
    window.addEventListener("scroll", hide, { passive: true, capture: true });
    document.addEventListener("keydown", hide);
    const onDown = (e: MouseEvent) => { if (!cardRef.current?.contains(e.target as Node)) hide(); };
    document.addEventListener("mousedown", onDown);
    return () => {
      document.removeEventListener("mouseover", onOver);
      document.removeEventListener("mouseout", onOut);
      window.removeEventListener("scroll", hide, { capture: true });
      document.removeEventListener("keydown", hide);
      document.removeEventListener("mousedown", onDown);
    };
  }, []);

  // Chuyển trang → đóng
  useEffect(() => { cur.current = null; setCard(null); }, [path]);

  if (!card || card.data === null) return null;
  const { rect, data } = card;
  const below = rect.bottom + 8 + 260 < window.innerHeight || rect.top < 280;
  const left = Math.max(8, Math.min(rect.left, window.innerWidth - W - 8));
  const style = below ? { top: rect.bottom + 6, left } : { bottom: window.innerHeight - rect.top + 6, left };
  const close = () => { cur.current = null; setCard(null); };

  return (
    <div
      ref={cardRef}
      role="tooltip"
      style={{ ...style, width: W }}
      className="fixed z-[60] rounded-lg border bg-popover p-3 text-sm text-popover-foreground shadow-lg animate-in fade-in-0 zoom-in-95"
    >
      {!data ? (
        <div className="space-y-2" aria-busy>
          <div className="h-4 w-2/3 animate-pulse rounded bg-muted" />
          <div className="h-3 w-1/2 animate-pulse rounded bg-muted" />
          <div className="h-3 w-3/4 animate-pulse rounded bg-muted" />
        </div>
      ) : (
        <>
          <div className="flex items-start justify-between gap-2">
            <Link href={data.href} onClick={close} className="font-semibold leading-tight hover:underline">{data.title}</Link>
            {data.status && <span className="shrink-0 text-xs text-muted-foreground">{data.status}</span>}
          </div>
          {data.sub && <div className="mt-0.5 text-xs text-muted-foreground">{data.sub}</div>}
          {data.todo.length > 0 && (
            <ul className="mt-2 space-y-0.5">
              {data.todo.map((t) => <li key={t} className="text-xs font-medium text-rose-700">• {t}</li>)}
            </ul>
          )}
          <dl className="mt-2 grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5 text-xs">
            {data.facts.filter((f) => f.label !== "Ghi chú" && f.label !== "Khách ghi").slice(0, 7).map((f) => (
              <div key={f.label} className="contents">
                <dt className="text-muted-foreground">{f.label}</dt>
                <dd className={cn("truncate", f.tone && TONE[f.tone])}>{f.value}</dd>
              </div>
            ))}
          </dl>
          {(data.links?.length || data.copy?.length) && (
            <div className="mt-2.5 flex flex-wrap gap-1.5 border-t pt-2.5">
              {data.links?.map((l) => (
                <Link key={l.href} href={l.href} onClick={close} className="rounded-md border px-2 py-0.5 text-xs hover:bg-muted">{l.label}</Link>
              ))}
              {data.copy?.map((c) => (
                <button
                  key={c.label}
                  type="button"
                  className="inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-xs hover:bg-muted"
                  onClick={() => navigator.clipboard.writeText(c.value).then(() => toast.success(`Đã sao chép ${c.label}`))}
                >
                  <Copy className="size-3" /> {c.label}
                </button>
              ))}
            </div>
          )}
        </>
      )}
    </div>
  );
}
