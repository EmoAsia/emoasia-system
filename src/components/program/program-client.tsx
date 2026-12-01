"use client";

import { useEffect, useState } from "react";
import { confirmProgram } from "@/app/actions/program";
import { Download } from "lucide-react";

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

/** Khách xác nhận chương trình (ghi nhận ý định, sales sẽ liên hệ để nhận cọc) */
export function ConfirmBox({ token, confirmedAt, confirmedName, disabledReason }: { token?: string; confirmedAt?: string; confirmedName?: string; disabledReason?: string }) {
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const [note, setNote] = useState("");
  const [state, setState] = useState<{ done?: boolean; error?: string; pending?: boolean }>({ done: !!confirmedAt });
  if (state.done) {
    return (
      <div className="rounded-2xl bg-[#11656d]/10 p-5 text-[#0d4f56]">
        <p className="font-serif text-xl">✓ Thank you{confirmedName ? `, ${confirmedName}` : ""}!</p>
        <p className="mt-1 text-sm">Your confirmation has been received{confirmedAt ? ` on ${new Date(confirmedAt).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" })}` : ""}. Your travel consultant will contact you shortly with the booking and deposit details.</p>
      </div>
    );
  }
  if (disabledReason) return <p className="rounded-2xl bg-amber-50 p-4 text-sm text-amber-900">{disabledReason}</p>;
  if (!open) {
    return (
      <button type="button" onClick={() => setOpen(true)} className="no-print inline-flex items-center gap-2 rounded-full bg-[#11656d] px-6 py-3 font-medium text-white shadow-sm">
        ✓ Confirm this itinerary
      </button>
    );
  }
  return (
    <form
      className="no-print mx-auto max-w-md space-y-3 text-left"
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
        <input required minLength={2} value={name} onChange={(e) => setName(e.target.value)} className="mt-1 w-full rounded-xl border px-3 py-2.5 text-base" autoComplete="name" />
      </label>
      <label className="block text-sm font-medium">
        Message (optional)
        <textarea value={note} onChange={(e) => setNote(e.target.value)} rows={3} maxLength={2000} className="mt-1 w-full rounded-xl border px-3 py-2.5 text-base" placeholder="Room preferences, dietary needs, questions…" />
      </label>
      {state.error && <p className="text-sm text-rose-700">{state.error}</p>}
      <p className="text-xs text-[#5b6b6c]">This tells your travel consultant you would like to go ahead. The booking is confirmed once the deposit is received.</p>
      <button type="submit" disabled={state.pending} className="w-full rounded-full bg-[#11656d] px-6 py-3 font-medium text-white disabled:opacity-60">
        {state.pending ? "Sending…" : "Send confirmation"}
      </button>
    </form>
  );
}
