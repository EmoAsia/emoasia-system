"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { ExternalLink } from "lucide-react";
import { invoiceSheetData } from "@/app/actions/invoice-sheet";
import { InvoiceEditor } from "@/app/(app)/bookings/[id]/invoices/invoice-client";
import { ToneBadge } from "@/components/status-badge";
import { Button } from "@/components/ui/button";
import { LEAVE_UNSAVED } from "@/components/use-leave-guard";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";

const RE = /^\/bookings\/([0-9a-f-]{36})\/invoices\/([0-9a-f-]{36})$/;
type Data = NonNullable<Awaited<ReturnType<typeof invoiceSheetData>>>;

/**
 * Invoice soạn trong ngăn lớn (docs/UX-PLAN.md 2.4): bấm link invoice / tạo invoice → mở trình soạn + bản xem trước
 * ngay trên trang đang đứng; đóng ngăn là về đúng chỗ. Ctrl / Cmd bấm, hoặc link có `?v=` (bản đã gửi) vẫn mở trang đầy đủ.
 */
export function InvoiceSheetHost() {
  const path = usePathname();
  const [ref, setRef] = useState<{ bookingId: string; invId: string } | null>(null);
  const [data, setData] = useState<Data | null | undefined>(undefined);

  const load = useCallback((r: { bookingId: string; invId: string }) => {
    invoiceSheetData(r.bookingId, r.invId).then(setData, () => setData(null));
  }, []);
  const open = useCallback((r: { bookingId: string; invId: string }) => { setRef(r); setData(undefined); load(r); }, [load]);

  useEffect(() => {
    const onClick = (e: MouseEvent) => {
      if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      const a = (e.target as HTMLElement).closest?.("a[href]") as HTMLAnchorElement | null;
      if (!a || a.target === "_blank" || a.closest("[data-invoice-sheet]")) return;
      const m = (a.getAttribute("href") ?? "").match(RE);
      if (!m) return;
      e.preventDefault();
      open({ bookingId: m[1], invId: m[2] });
    };
    const onOpen = (e: Event) => open((e as CustomEvent<{ bookingId: string; invId: string }>).detail);
    document.addEventListener("click", onClick, true);
    window.addEventListener("emo:open-invoice", onOpen);
    return () => { document.removeEventListener("click", onClick, true); window.removeEventListener("emo:open-invoice", onOpen); };
  }, [open]);

  // Đang ở đúng trang invoice thì không mở ngăn chồng lên; chuyển trang thì đóng
  useEffect(() => { setRef(null); }, [path]);

  const dirty = useRef(false);
  const onDirtyChange = useCallback((x: boolean) => { dirty.current = x; }, []);
  const close = () => { dirty.current = false; setRef(null); };
  const full = ref ? `/bookings/${ref.bookingId}/invoices/${ref.invId}` : "";
  const inv = data?.editor.inv;

  return (
    <Sheet open={!!ref} onOpenChange={(o) => !o && (!dirty.current || confirm(LEAVE_UNSAVED)) && close()}>
      <SheetContent side="right" data-invoice-sheet className="gap-0 p-0 data-[side=right]:sm:max-w-[min(1400px,96vw)]">
        <SheetHeader className="shrink-0 flex-row flex-wrap items-center gap-x-3 gap-y-1 space-y-0 border-b px-5 py-3 pr-12">
          <SheetTitle className="font-mono text-base whitespace-nowrap">{inv ? inv.invoiceNo : "Invoice"}</SheetTitle>
          {data && <ToneBadge t={data.badge.tone}>{data.badge.text}</ToneBadge>}
          <SheetDescription className="min-w-0 truncate text-sm max-sm:order-last max-sm:basis-full">{data ? `${data.editor.booking.bookingNo} · ${data.editor.booking.customerName}` : data === null ? "Không mở được invoice" : "Đang tải…"}</SheetDescription>
          <Button asChild size="sm" variant="ghost" className="ml-auto"><Link href={full} aria-label="Trang đầy đủ"><ExternalLink /> <span className="max-sm:hidden">Trang đầy đủ</span></Link></Button>
        </SheetHeader>
        <div className="min-h-0 flex-1 overflow-y-auto p-5">
          {data === undefined && <div className="h-96 animate-pulse rounded-xl bg-muted" />}
          {data && inv && ref && (
            <InvoiceEditor
              key={inv.id}
              {...data.editor}
              onChanged={() => load(ref)}
              onDeleted={close}
              onDirtyChange={onDirtyChange}
            />
          )}
        </div>
      </SheetContent>
    </Sheet>
  );
}
