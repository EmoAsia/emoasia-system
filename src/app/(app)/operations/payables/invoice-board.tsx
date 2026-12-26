"use client";

import Link from "next/link";
import { useState } from "react";
import { toast } from "sonner";
import { setInvoices } from "@/app/actions/ops-docs";
import { ListBox, Section } from "@/components/lean";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useRun } from "@/components/use-run";
import { fmtDate } from "@/lib/domain/dates";
import { money } from "@/lib/format";

export interface InvoiceRow { id: string; key: string; supplier: string; bookingId: string; bookingNo: string; customer: string; description: string; date: string; amount: number; canEdit: boolean }

/** Dịch vụ đã dùng chưa có hoá đơn, gom theo NCC: tick các dòng cùng một hoá đơn → ghi 1 số cho tất cả */
export function InvoiceBoard({ rows, today }: { rows: InvoiceRow[]; today: string }) {
  if (!rows.length) return <p className="py-10 text-center text-sm text-muted-foreground">Mọi dịch vụ đã dùng đều có hoá đơn</p>;
  const groups = new Map<string, InvoiceRow[]>();
  for (const r of rows) groups.set(r.key, [...(groups.get(r.key) ?? []), r]);
  const sum = (xs: InvoiceRow[]) => xs.reduce((t, x) => t + x.amount, 0);
  return <>{[...groups].sort(([, a], [, b]) => sum(b) - sum(a)).map(([key, xs]) => <SupplierInvoices key={key} rows={[...xs].sort((a, b) => a.date.localeCompare(b.date))} total={sum(xs)} today={today} />)}</>;
}

function SupplierInvoices({ rows, total, today }: { rows: InvoiceRow[]; total: number; today: string }) {
  const [picked, setPicked] = useState<string[]>([]);
  const [no, setNo] = useState("");
  const [at, setAt] = useState(today);
  const [pending, run] = useRun();
  const sel = rows.filter((r) => picked.includes(r.id)), usable = rows.filter((r) => r.canEdit), id = rows[0].id;
  return (
    <Section title={rows[0].supplier} count={`${rows.length} dịch vụ · ${money(total)}đ`} action={usable.length > 1 && <Button type="button" size="sm" variant="ghost" onClick={() => setPicked(sel.length === usable.length ? [] : usable.map((r) => r.id))}>{sel.length === usable.length ? "Bỏ chọn" : "Chọn tất cả"}</Button>}>
      <ListBox>
        {rows.map((r) => (
          <label key={r.id} className="flex items-start gap-3 border-t px-4 py-2 text-sm first:border-t-0">
            <input type="checkbox" className="mt-0.5 size-4 accent-primary" disabled={!r.canEdit} checked={picked.includes(r.id)} onChange={(e) => setPicked((p) => (e.target.checked ? [...p, r.id] : p.filter((x) => x !== r.id)))} />
            <span className="min-w-0 flex-1">{r.description} <span className="text-xs whitespace-nowrap text-muted-foreground">· {fmtDate(r.date)}</span>
              <span className="block text-xs text-muted-foreground"><Link href={`/bookings/${r.bookingId}/ops`} className="font-mono hover:underline">{r.bookingNo}</Link> {r.customer}</span></span>
            <span className="tabular-nums">{money(r.amount)}</span>
          </label>
        ))}
        {sel.length > 0 && (
          <div className="flex flex-wrap items-end gap-3 border-t bg-muted/40 px-4 py-3">
            <div className="grid gap-1"><Label htmlFor={`no-${id}`}>Số hoá đơn</Label><Input id={`no-${id}`} value={no} onChange={(e) => setNo(e.target.value)} className="h-8 w-40" /></div>
            <div className="grid gap-1"><Label htmlFor={`at-${id}`}>Ngày nhận</Label><Input id={`at-${id}`} type="date" max={today} value={at} onChange={(e) => setAt(e.target.value)} className="h-8" /></div>
            <Button size="sm" disabled={pending || !at} onClick={() => run(async () => {
              const r = await setInvoices(sel.map((x) => x.id), no, at);
              if (r.error) return void toast.error(r.error);
              toast.success(`Đã ghi hoá đơn cho ${r.count} dịch vụ`); setPicked([]); setNo("");
            })}>Ghi hoá đơn {sel.length} dịch vụ · {money(sel.reduce((t, x) => t + x.amount, 0))}đ</Button>
          </div>
        )}
      </ListBox>
    </Section>
  );
}
