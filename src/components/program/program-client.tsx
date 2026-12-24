"use client";

import { useEffect, useState } from "react";
import { confirmProgram } from "@/app/actions/program";
import { Download } from "lucide-react";
import { cn } from "@/lib/utils";

/** Tải PDF = in trang (cùng một mẫu với link web). Khi in, mở hết các phần thu gọn. */
export function PrintButton({ label = "Download PDF", className }: { label?: string; className?: string }) {
  useEffect(() => {
    const open = () => document.querySelectorAll("details").forEach((d) => d.setAttribute("open", ""));
    window.addEventListener("beforeprint", open);
    return () => window.removeEventListener("beforeprint", open);
  }, []);
  return (
    <button type="button" onClick={() => window.print()} className={className}>
      <Download className="size-4" /> {label}
    </button>
  );
}

export interface TierRow {
  label: string;
  value: string;
  /** Cỡ nhóm của đoàn */
  me?: boolean;
}

/** Bảng giá theo cỡ nhóm; ≥ 7 cỡ thì chỉ hiện 3 dòng quanh cỡ của đoàn + "See all sizes" (bản in luôn đủ) */
export function TierTable({ rows, showAll }: { rows: TierRow[]; showAll?: boolean }) {
  const [all, setAll] = useState(!!showAll);
  const me = Math.max(0, rows.findIndex((r) => r.me));
  const collapse = rows.length >= 7 && !all;
  const from = Math.min(Math.max(0, me - 1), rows.length - 3);
  const visible = (i: number) => !collapse || (i >= from && i < from + 3);
  return (
    <>
      <table className="mt-2.5 w-full border-separate border-spacing-0 overflow-hidden rounded-lg border text-[13px]">
        <thead>
          <tr className="text-[11.5px] text-muted-foreground">
            <th className="px-2.5 py-1.5 text-left font-medium">Group size</th>
            <th className="px-2.5 py-1.5 text-right font-medium">Per person</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r, i) => (
            <tr key={i} className={cn(r.me && "bg-emerald-50", !visible(i) && "hidden print:table-row")}>
              <td className="border-t px-2.5 py-1.5">
                {r.label}
                {r.me && <span className="ml-1.5 inline-flex items-center gap-1 text-[11px] font-medium text-emerald-700"><span className="size-1.5 rounded-full bg-emerald-600" />your group</span>}
              </td>
              <td className={cn("border-t px-2.5 py-1.5 text-right whitespace-nowrap", r.me && "font-semibold")}>{r.value}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {collapse && (
        <button type="button" onClick={() => setAll(true)} className="no-print mt-1 text-xs font-medium text-primary underline-offset-2 hover:underline">
          See all sizes ({rows.length})
        </button>
      )}
    </>
  );
}

/** Khách xác nhận chương trình (ghi nhận ý định, sales sẽ liên hệ để nhận cọc). Nút "Confirm" ở thanh trên / đáy dẫn tới #confirm thì mở sẵn form. */
export function ConfirmBox({ token, confirmedAt, confirmedName, disabledReason }: { token?: string; confirmedAt?: string; confirmedName?: string; disabledReason?: string }) {
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const [note, setNote] = useState("");
  const [state, setState] = useState<{ done?: boolean; error?: string; pending?: boolean }>({ done: !!confirmedAt });
  useEffect(() => {
    const check = () => { if (window.location.hash === "#confirm") setOpen(true); };
    check();
    window.addEventListener("hashchange", check);
    // Bấm lại link #confirm khi hash đã là #confirm thì không có hashchange
    const click = (e: MouseEvent) => { if ((e.target as HTMLElement)?.closest?.('a[href="#confirm"]')) setOpen(true); };
    document.addEventListener("click", click);
    return () => { window.removeEventListener("hashchange", check); document.removeEventListener("click", click); };
  }, []);
  if (state.done) {
    return (
      <div className="rounded-lg bg-emerald-50 p-3.5 text-emerald-900">
        <p className="font-semibold">✓ Thank you{confirmedName ? `, ${confirmedName}` : ""}!</p>
        <p className="mt-1 text-[13px]">Your confirmation has been received{confirmedAt ? ` on ${new Date(confirmedAt).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "Asia/Ho_Chi_Minh" })}` : ""}. Your travel consultant will contact you shortly with the booking and deposit details.</p>
      </div>
    );
  }
  if (disabledReason) return <p className="rounded-lg bg-amber-50 p-3 text-[13px] text-amber-900">{disabledReason}</p>;
  if (!open) {
    return (
      <button type="button" onClick={() => setOpen(true)} className="no-print inline-flex h-10 w-full items-center justify-center rounded-lg bg-primary px-4 font-medium text-primary-foreground hover:bg-primary/90">
        Confirm this trip
      </button>
    );
  }
  return (
    <form
      className="no-print space-y-3 text-left"
      onSubmit={async (e) => {
        e.preventDefault();
        if (!token) return setState({ error: "Preview only — customers confirm from their private link." });
        setState({ pending: true });
        const r = await confirmProgram({ token, name, note });
        setState(r.ok ? { done: true } : { error: r.error });
      }}
    >
      <label className="block text-sm font-medium">
        Your name
        <input required minLength={2} maxLength={120} value={name} onChange={(e) => setName(e.target.value)} className="mt-1 w-full rounded-lg border bg-card px-3 py-2 text-base" autoComplete="name" />
      </label>
      <label className="block text-sm font-medium">
        Message (optional)
        <textarea value={note} onChange={(e) => setNote(e.target.value)} rows={3} maxLength={2000} className="mt-1 w-full rounded-lg border bg-card px-3 py-2 text-base" placeholder="Room preferences, dietary needs, questions…" />
      </label>
      {state.error && <p className="text-sm text-destructive">{state.error}</p>}
      <p className="text-xs text-muted-foreground">This tells your travel consultant you would like to go ahead. The booking is confirmed once the deposit is received.</p>
      <button type="submit" disabled={state.pending} className="inline-flex h-10 w-full items-center justify-center rounded-lg bg-primary px-4 font-medium text-primary-foreground disabled:opacity-60">
        {state.pending ? "Sending…" : "Send confirmation"}
      </button>
    </form>
  );
}
