"use client";

import { useState } from "react";
import { supplierRespond } from "@/app/actions/ops";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import type { SupplierReply } from "@/lib/domain/ops";
import { cn } from "@/lib/utils";

const OPTIONS: [SupplierReply, string, string][] = [
  ["CONFIRM", "✓ Xác nhận", "bg-emerald-600 text-white"],
  ["HOLD", "Giữ chỗ đến ngày…", "bg-violet-600 text-white"],
  ["WAITLIST", "Chờ chỗ", "bg-amber-500 text-white"],
  ["DECLINE", "Hết chỗ / Từ chối", "bg-rose-600 text-white"],
];

/** `booked`: đã xác nhận rồi, chỉ còn bổ sung mã / ghi chú; đổi ý thì gọi điều hành (có thể đã trả tiền) */
export function ReplyForm({ token, serviceId, defaultRef, booked }: { token: string; serviceId: string; defaultRef?: string; booked?: boolean }) {
  const [reply, setReply] = useState<SupplierReply | null>(null);
  const [ref, setRef] = useState(defaultRef ?? "");
  const [hold, setHold] = useState("");
  const [note, setNote] = useState("");
  const [by, setBy] = useState("");
  const [state, setState] = useState<{ pending?: boolean; error?: string; done?: string }>({});
  if (state.done) return <p className="rounded-md bg-emerald-50 p-3 text-sm text-emerald-900">Đã gửi: {state.done}. Cảm ơn anh/chị!</p>;
  return (
    <div className="space-y-3">
      {booked && !reply && <Button type="button" variant="outline" size="sm" onClick={() => setReply("CONFIRM")}>Bổ sung mã đặt chỗ, ghi chú</Button>}
      {!booked && <div className="grid grid-cols-2 gap-2">
        {OPTIONS.map(([k, l, c]) => (
          <button key={k} type="button" onClick={() => setReply(k)} className={cn("rounded-lg border px-3 py-2.5 text-sm font-medium", reply === k ? c : "bg-background")}>
            {l}
          </button>
        ))}
      </div>}
      {reply && (
        <form
          className="space-y-2"
          onSubmit={async (e) => {
            e.preventDefault();
            setState({ pending: true });
            const r = await supplierRespond({ token, serviceId, reply, bookingRef: ref, holdUntil: hold, note, by });
            setState(r.ok ? { done: OPTIONS.find((o) => o[0] === reply)![1] } : { error: r.error });
          }}
        >
          {reply === "CONFIRM" && (
            <div className="grid gap-1"><Label htmlFor={`ref-${serviceId}`}>Mã đặt chỗ / số xác nhận</Label><Input id={`ref-${serviceId}`} value={ref} onChange={(e) => setRef(e.target.value)} /></div>
          )}
          {reply === "HOLD" && (
            <div className="grid gap-1"><Label htmlFor={`hold-${serviceId}`}>Giữ chỗ đến ngày *</Label><Input id={`hold-${serviceId}`} type="date" required value={hold} onChange={(e) => setHold(e.target.value)} /></div>
          )}
          <div className="grid gap-1"><Label htmlFor={`note-${serviceId}`}>Ghi chú (giá, điều kiện, hạn cọc…)</Label><Textarea id={`note-${serviceId}`} rows={2} value={note} onChange={(e) => setNote(e.target.value)} /></div>
          <div className="grid gap-1"><Label htmlFor={`by-${serviceId}`}>Người xác nhận</Label><Input id={`by-${serviceId}`} value={by} onChange={(e) => setBy(e.target.value)} autoComplete="name" /></div>
          {state.error && <p className="text-sm text-rose-700">{state.error}</p>}
          <Button type="submit" className="w-full" disabled={state.pending}>{state.pending ? "Đang gửi…" : "Gửi cho EmoAsia"}</Button>
        </form>
      )}
    </div>
  );
}
