"use client";

import { useState } from "react";
import { supplierConfirmAll, supplierRespond } from "@/app/actions/ops";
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

const LOST: { ok?: boolean; error?: string } = { error: "Mất kết nối, chưa gửi được. Anh/chị thử lại giúp em." };
const BY_KEY = "emo-supplier-by";
const savedBy = () => { try { return localStorage.getItem(BY_KEY) ?? ""; } catch { return ""; } };
const keepBy = (v: string) => { try { if (v.trim()) localStorage.setItem(BY_KEY, v.trim()); } catch { /* chế độ ẩn danh */ } };

/** Nhiều dịch vụ cùng xác nhận bằng 1 mã */
export function ConfirmAll({ token, count, seen }: { token: string; count: number; seen: Record<string, string> }) {
  const [ref, setRef] = useState("");
  const [by, setBy] = useState("");
  const [state, setState] = useState<{ pending?: boolean; error?: string }>({});
  return (
    <form
      className="space-y-2 rounded-xl border border-emerald-300 bg-emerald-50 p-4"
      onSubmit={async (e) => {
        e.preventDefault();
        setState({ pending: true });
        keepBy(by);
        const r = await supplierConfirmAll({ token, bookingRef: ref, by, seen }).catch(() => LOST);
        setState({ error: r.error });
      }}
    >
      <div className="grid gap-2 sm:grid-cols-2">
        <div className="grid gap-1"><Label htmlFor="all-ref">Mã đặt chỗ / số xác nhận</Label><Input id="all-ref" value={ref} onChange={(e) => setRef(e.target.value)} className="bg-background" /></div>
        <div className="grid gap-1"><Label htmlFor="all-by">Người xác nhận</Label><Input id="all-by" value={by} onChange={(e) => setBy(e.target.value)} autoComplete="name" className="bg-background" onFocus={() => !by && setBy(savedBy())} /></div>
      </div>
      {state.error && <p className="text-sm text-rose-700">{state.error}</p>}
      <Button type="submit" className="w-full bg-emerald-600 text-white hover:bg-emerald-700" disabled={state.pending}>{state.pending ? "Đang gửi…" : `✓ Xác nhận cả ${count} dịch vụ`}</Button>
    </form>
  );
}

/**
 * `booked`: đã xác nhận rồi, chỉ còn bổ sung mã / lái xe / ghi chú; đổi ý thì gọi điều hành (có thể đã trả tiền).
 * `answered`: đã trả lời (giữ chỗ, chờ, hết chỗ) → bấm Sửa trả lời mới hiện lại các nút.
 */
export function ReplyForm({ token, serviceId, seen, defaultRef, booked, answered, today, driver: driver0 }: { token: string; serviceId: string; /** Nội dung dịch vụ lúc mở trang (`askedKey`) */ seen: string; defaultRef?: string; booked?: boolean; answered?: boolean; today: string; /** Dòng xe: lái xe đang có */ driver?: string }) {
  const [edit, setEdit] = useState(!answered);
  const [driver, setDriver] = useState(driver0 ?? "");
  const [reply, setReply] = useState<SupplierReply | null>(null);
  const [ref, setRef] = useState(defaultRef ?? "");
  const [hold, setHold] = useState("");
  const [note, setNote] = useState("");
  const [by, setBy] = useState("");
  const [state, setState] = useState<{ pending?: boolean; error?: string; done?: string }>({});
  if (state.done) return <p className="rounded-md bg-emerald-50 p-3 text-sm text-emerald-900">Đã gửi: {state.done}. Cảm ơn anh/chị! <button type="button" className="underline" onClick={() => { setState({}); setReply(null); setEdit(true); }}>Sửa trả lời</button></p>;
  if (!booked && !edit) return <Button type="button" variant="outline" size="sm" onClick={() => setEdit(true)}>Sửa trả lời</Button>;
  return (
    <div className="space-y-3">
      {booked && !reply && <Button type="button" variant="outline" size="sm" onClick={() => setReply("CONFIRM")}>{driver0 === undefined ? "Bổ sung mã đặt chỗ, ghi chú" : "Bổ sung lái xe, mã đặt chỗ"}</Button>}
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
            keepBy(by);
            const r = await supplierRespond({ token, serviceId, seen, reply, bookingRef: ref, holdUntil: hold, note, by, driverInfo: driver }).catch(() => LOST);
            setState(r.ok ? { done: OPTIONS.find((o) => o[0] === reply)![1] } : { error: r.error });
          }}
        >
          {reply === "CONFIRM" && (
            <div className="grid gap-1"><Label htmlFor={`ref-${serviceId}`}>Mã đặt chỗ / số xác nhận</Label><Input id={`ref-${serviceId}`} value={ref} onChange={(e) => setRef(e.target.value)} /></div>
          )}
          {reply === "CONFIRM" && driver0 !== undefined && (
            <div className="grid gap-1"><Label htmlFor={`driver-${serviceId}`}>Lái xe, SĐT, biển số</Label><Input id={`driver-${serviceId}`} value={driver} onChange={(e) => setDriver(e.target.value)} /></div>
          )}
          {reply === "HOLD" && (
            <div className="grid gap-1"><Label htmlFor={`hold-${serviceId}`}>Giữ chỗ đến ngày *</Label><Input id={`hold-${serviceId}`} type="date" required min={today} value={hold} onChange={(e) => setHold(e.target.value)} /></div>
          )}
          <div className="grid gap-1"><Label htmlFor={`note-${serviceId}`}>Ghi chú (giá, điều kiện, hạn cọc…)</Label><Textarea id={`note-${serviceId}`} rows={2} value={note} onChange={(e) => setNote(e.target.value)} /></div>
          <div className="grid gap-1"><Label htmlFor={`by-${serviceId}`}>Người xác nhận</Label><Input id={`by-${serviceId}`} value={by} onChange={(e) => setBy(e.target.value)} autoComplete="name" onFocus={() => !by && setBy(savedBy())} /></div>
          {state.error && <p className="text-sm text-rose-700">{state.error}</p>}
          <Button type="submit" className="w-full" disabled={state.pending}>{state.pending ? "Đang gửi…" : "Gửi cho EmoAsia"}</Button>
        </form>
      )}
    </div>
  );
}
