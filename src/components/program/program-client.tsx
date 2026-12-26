"use client";

import { useEffect, useState } from "react";
import { askProgramChange, confirmProgram } from "@/app/actions/program";
import type { ProgramState } from "@/lib/domain/program-state";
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
export function TierTable({ rows, showAll, unit }: { rows: TierRow[]; showAll?: boolean; unit: string }) {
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
            <th className="px-2.5 py-1.5 text-right font-medium">{unit}</th>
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

const viDate = (iso: string) => new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "Asia/Ho_Chi_Minh" });
const field = "mt-1 w-full rounded-lg border bg-card px-3 py-2 text-base";
const primary = "no-print inline-flex h-10 w-full items-center justify-center rounded-lg bg-primary px-4 font-medium text-primary-foreground hover:bg-primary/90 disabled:opacity-60";
const secondary = "no-print inline-flex h-10 w-full items-center justify-center rounded-lg border bg-card px-4 text-sm font-medium hover:bg-muted";
const PREVIEW_ONLY = "Preview only — customers use their private link.";

/**
 * Phần khách trả lời: xác nhận (ghi nhận ý định, sales liên hệ để nhận cọc), nhắn sửa chương trình, hoặc xin báo lại giá khi hết hạn.
 * Nút ở thanh trên / đáy dẫn tới #confirm thì mở sẵn form.
 */
export function ConfirmBox({ token, state, startDate, confirmedAt, confirmedName, bookingNo }: { token?: string; state: ProgramState; /** Ngày đến khách đang thấy trên trang */ startDate?: string; confirmedAt?: string; confirmedName?: string; bookingNo?: string }) {
  const [form, setForm] = useState<"confirm" | "ask" | null>(null);
  const [done, setDone] = useState(false);
  const main = state === "OPEN" ? "confirm" : state === "EXPIRED" ? "ask" : null;
  useEffect(() => {
    if (!main) return;
    const check = () => { if (window.location.hash === "#confirm") setForm(main); };
    check();
    window.addEventListener("hashchange", check);
    // Bấm lại link #confirm khi hash đã là #confirm thì không có hashchange
    const click = (e: MouseEvent) => { if ((e.target as HTMLElement)?.closest?.('a[href="#confirm"]')) setForm(main); };
    document.addEventListener("click", click);
    return () => { window.removeEventListener("hashchange", check); document.removeEventListener("click", click); };
  }, [main]);
  const ask = (label: string) => <AskForm token={token} state={state} label={label} open={form === "ask"} onOpen={() => setForm("ask")} onClose={() => setForm(null)} />;
  if (done || state === "CONFIRMED" || state === "BOOKED") {
    const booked = state === "BOOKED";
    return (
      <div className="space-y-2.5">
        <div className="rounded-lg bg-emerald-50 p-3.5 text-emerald-900">
          <p className="font-semibold">{booked ? "✓ Your trip is booked" : `✓ Thank you${confirmedName && !done ? `, ${confirmedName}` : ""}!`}</p>
          <p className="mt-1 text-[13px]">
            {booked
              ? <>We have received your deposit{bookingNo && <> · booking <b>{bookingNo}</b></>}. Your travel consultant will keep you updated.</>
              : <>We have noted your confirmation{confirmedAt && ` on ${viDate(confirmedAt)}`}. Your booking is secured once the deposit is received — your travel consultant will contact you with the details.</>}
          </p>
        </div>
        {!done && ask("Request changes")}
      </div>
    );
  }
  if (state === "CANCELLED") return <Note>This trip has been cancelled. Please contact your travel consultant if you have any questions.</Note>;
  if (state === "REPLACED") return <Note>A newer version of this itinerary is available. Please review and confirm the latest version.</Note>;
  if (state === "CLOSED") return <Note>This version is not available for confirmation. Please contact your travel consultant.</Note>;
  if (state === "EXPIRED") return ask("Ask for an updated price");
  return (
    <div className="space-y-2.5">
      {form === "confirm" ? <ConfirmForm token={token} startDate={startDate} onDone={() => setDone(true)} /> : <button type="button" onClick={() => setForm("confirm")} className={primary}>Confirm this trip</button>}
      {ask("Request changes")}
    </div>
  );
}

const Note = ({ children }: { children: React.ReactNode }) => <p className="rounded-lg bg-amber-50 p-3 text-[13px] text-amber-900">{children}</p>;

function ConfirmForm({ token, startDate, onDone }: { token?: string; startDate?: string; onDone: () => void }) {
  const [name, setName] = useState("");
  const [note, setNote] = useState("");
  const [state, setState] = useState<{ error?: string; pending?: boolean }>({});
  return (
    <form
      className="no-print space-y-3 text-left"
      onSubmit={async (e) => {
        e.preventDefault();
        if (!token) return setState({ error: PREVIEW_ONLY });
        setState({ pending: true });
        const r = await confirmProgram({ token, name, note, startDate: startDate ?? "" }).catch(() => ({ ok: false, error: OFFLINE }));
        if (r.ok) onDone(); else setState({ error: r.error });
      }}
    >
      <label className="block text-sm font-medium">
        Your name
        <input required minLength={2} maxLength={120} value={name} onChange={(e) => setName(e.target.value)} className={field} autoComplete="name" />
      </label>
      <label className="block text-sm font-medium">
        Message (optional)
        <textarea value={note} onChange={(e) => setNote(e.target.value)} rows={3} maxLength={2000} className={field} placeholder="Room preferences, dietary needs, questions…" />
      </label>
      {state.error && <p role="alert" className="text-sm text-destructive">{state.error}</p>}
      <p className="text-xs text-muted-foreground">This tells your travel consultant you would like to go ahead. The booking is confirmed once the deposit is received.</p>
      <button type="submit" disabled={state.pending} className={primary}>{state.pending ? "Sending…" : "Send confirmation"}</button>
    </form>
  );
}

const OFFLINE = "Your message could not be sent. Please check your connection and try again.";

/** Khách nhắn sửa chương trình / xin báo lại giá → Internal notes + báo sales */
function AskForm({ token, state, label, open, onOpen, onClose }: { token?: string; state: ProgramState; label: string; open: boolean; onOpen: () => void; onClose: () => void }) {
  const [message, setMessage] = useState("");
  const [st, setSt] = useState<{ sent?: boolean; error?: string; pending?: boolean }>({});
  const expired = state === "EXPIRED";
  if (st.sent) return <p role="status" className="rounded-lg bg-emerald-50 p-3 text-[13px] text-emerald-900">✓ Message sent. Your travel consultant will get back to you shortly.</p>;
  if (!open) return <button type="button" onClick={onOpen} className={expired ? primary : secondary}>{label}</button>;
  return (
    <form
      className="no-print space-y-3 text-left"
      onSubmit={async (e) => {
        e.preventDefault();
        if (!token) return setSt({ error: PREVIEW_ONLY });
        setSt({ pending: true });
        const r = await askProgramChange({ token, message }).catch(() => ({ ok: false, error: OFFLINE }));
        setSt(r.ok ? { sent: true } : { error: r.error });
      }}
    >
      <label className="block text-sm font-medium">
        {expired ? "Your message" : "What would you like to change?"}
        <textarea required minLength={2} maxLength={2000} rows={4} value={message} onChange={(e) => setMessage(e.target.value)} className={field} placeholder={expired ? "We are still interested. Could you update the price for the same dates?" : "Dates, hotels, activities, number of travellers…"} />
      </label>
      {st.error && <p role="alert" className="text-sm text-destructive">{st.error}</p>}
      <div className="flex gap-2">
        <button type="submit" disabled={st.pending} className={primary}>{st.pending ? "Sending…" : "Send message"}</button>
        <button type="button" onClick={onClose} className={cn(secondary, "w-auto")}>Cancel</button>
      </div>
    </form>
  );
}
