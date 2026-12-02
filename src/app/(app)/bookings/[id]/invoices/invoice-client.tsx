"use client";

import { useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Copy, ExternalLink, FilePlus2, Link2, Plus, Save, Send, Trash2 } from "lucide-react";
import { createInvoice, deleteInvoice, markInvoiceSent, saveInvoice, shareInvoice } from "@/app/actions/invoice";
import { InvoiceDocument, type InvoiceParty } from "@/components/invoice-document";
import { SendMessageDialog } from "@/components/send-message-dialog";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { INVOICE_GROUPS, INVOICE_GROUP_LABEL, fmtUsd, invoiceTotals, lineTotal, type CustomerInvoice, type InvoiceLine } from "@/lib/domain/invoice";
import type { Settings } from "@/lib/domain/types";

export function NewInvoiceButton({ bookingId, hasPrevious }: { bookingId: string; hasPrevious: boolean }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  return (
    <Button
      size="sm"
      disabled={pending}
      onClick={() =>
        start(async () => {
          const r = await createInvoice(bookingId);
          if (r.error || !r.id) return void toast.error(r.error ?? "Không tạo được invoice");
          router.push(`/bookings/${bookingId}/invoices/${r.id}`);
        })
      }
    >
      <FilePlus2 /> {hasPrevious ? "Tạo invoice mới (đòi phần còn lại)" : "Tạo invoice"}
    </Button>
  );
}

type Draft = Pick<CustomerInvoice, "issuedDate" | "fxRate" | "lines" | "depositLandPct" | "depositOtherPct" | "showReceived" | "notes">;

const num = (v: string) => {
  const n = Number(v.replace(/[^\d.]/g, ""));
  return Number.isFinite(n) ? n : 0;
};

export function InvoiceEditor({
  inv, bookingId, code, customer, settings, received, phone, email, firstName, sales, canEdit,
}: {
  inv: CustomerInvoice;
  bookingId: string;
  code: string;
  customer: InvoiceParty;
  settings: Settings;
  /** USD khách đã trả (theo tỉ giá đã lưu) */
  received: number;
  phone?: string;
  email?: string;
  firstName: string;
  sales: string;
  canEdit: boolean;
}) {
  const router = useRouter();
  const [d, setD] = useState<Draft>({
    issuedDate: inv.issuedDate, fxRate: inv.fxRate, lines: inv.lines, depositLandPct: inv.depositLandPct,
    depositOtherPct: inv.depositOtherPct, showReceived: inv.showReceived, notes: inv.notes ?? "",
  });
  const [dirty, setDirty] = useState(false);
  const [token, setToken] = useState(inv.token);
  const [pending, start] = useTransition();
  const t = invoiceTotals(d, received);
  const set = (patch: Partial<Draft>) => {
    setD((x) => ({ ...x, ...patch }));
    setDirty(true);
  };
  const setLine = (i: number, patch: Partial<InvoiceLine>) => set({ lines: d.lines.map((l, j) => (j === i ? { ...l, ...patch } : l)) });
  const url = token && typeof window !== "undefined" ? `${window.location.origin}/i/${token}` : token ? `/i/${token}` : "";

  const save = () =>
    start(async () => {
      const r = await saveInvoice(inv.id, { ...d, notes: d.notes || undefined });
      if (r.error) return void toast.error(r.error);
      setDirty(false);
      toast.success("Đã lưu invoice");
      router.refresh();
    });

  const template = useMemo(() => {
    const lines = [
      `Dear ${firstName},`,
      "",
      `Please find below your invoice ${inv.invoiceNo} for booking ${code}:`,
      url,
      "",
      `Total cost: ${fmtUsd(t.total)}`,
      d.showReceived ? `Amount received: ${fmtUsd(t.received)}` : `Deposit due: ${fmtUsd(t.totalDeposit)}`,
      d.showReceived ? `Balance due: ${fmtUsd(t.balanceDue)}` : `Remaining balance: ${fmtUsd(t.remaining)}`,
      "",
      settings.invoicePaymentInfo ? `Payment details:\n${settings.invoicePaymentInfo}\n` : "",
      "Please let us know once the payment is made. Thank you!",
      "",
      "Best regards,",
      sales,
      settings.companyName || "EmoAsia Travel",
    ];
    return { id: "", name: "Gửi invoice", subject: `Invoice ${inv.invoiceNo} - ${code}`, body: lines.join("\n"), stage: "BOOKING", sort: 0, active: true } as never;
  }, [firstName, inv.invoiceNo, code, url, t, d.showReceived, settings.invoicePaymentInfo, settings.companyName, sales]);

  return (
    <div className="grid gap-4 xl:grid-cols-[minmax(0,34rem)_1fr]">
      <div className="space-y-4">
        <Card>
          <CardHeader>
            <CardTitle className="font-mono text-base">{inv.invoiceNo}</CardTitle>
            <CardDescription>Giá USD theo khách. Package (1) = land tour; Other (2) = vé máy bay, hành lý, dịch vụ khác.</CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="grid grid-cols-2 gap-3">
              <div className="grid gap-1.5"><Label htmlFor="inv-date">Ngày xuất</Label><Input id="inv-date" type="date" value={d.issuedDate} disabled={!canEdit} onChange={(e) => set({ issuedDate: e.target.value })} /></div>
              <div className="grid gap-1.5"><Label htmlFor="inv-fx">Tỉ giá (VND/USD)</Label><Input id="inv-fx" inputMode="numeric" value={String(d.fxRate)} disabled={!canEdit} onChange={(e) => set({ fxRate: num(e.target.value) })} /></div>
            </div>
            {INVOICE_GROUPS.map((g) => (
              <div key={g} className="space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-sm font-medium">{INVOICE_GROUP_LABEL[g]}</span>
                  {canEdit && (
                    <Button type="button" variant="ghost" size="sm" onClick={() => set({ lines: [...d.lines, { group: g, description: "", pax: d.lines[0]?.pax ?? 1, unitPrice: 0 }] })}>
                      <Plus /> Thêm dòng
                    </Button>
                  )}
                </div>
                {d.lines.map((l, i) =>
                  l.group !== g ? null : (
                    <div key={i} className="grid grid-cols-[1fr_4rem_5.5rem_auto] items-center gap-2">
                      <Input aria-label="Dịch vụ" value={l.description} disabled={!canEdit} placeholder="6-day tour Vietnam / International flight…" onChange={(e) => setLine(i, { description: e.target.value })} />
                      <Input aria-label="Số khách" inputMode="numeric" value={String(l.pax)} disabled={!canEdit} onChange={(e) => setLine(i, { pax: num(e.target.value) })} />
                      <Input aria-label="Đơn giá USD" inputMode="decimal" value={String(l.unitPrice)} disabled={!canEdit} onChange={(e) => setLine(i, { unitPrice: num(e.target.value) })} />
                      <div className="flex items-center gap-1">
                        <span className="w-16 text-right text-xs tabular-nums text-muted-foreground">{fmtUsd(lineTotal(l))}</span>
                        {canEdit && <Button type="button" variant="ghost" size="icon" className="size-7" aria-label="Xoá dòng" onClick={() => set({ lines: d.lines.filter((_, j) => j !== i) })}><Trash2 className="size-3.5" /></Button>}
                      </div>
                    </div>
                  ),
                )}
              </div>
            ))}
            <div className="grid grid-cols-2 gap-3">
              <div className="grid gap-1.5"><Label htmlFor="inv-dl">Cọc land tour (%)</Label><Input id="inv-dl" inputMode="numeric" value={String(d.depositLandPct)} disabled={!canEdit} onChange={(e) => set({ depositLandPct: Math.min(100, num(e.target.value)) })} /></div>
              <div className="grid gap-1.5"><Label htmlFor="inv-do">Cọc dịch vụ khác / vé (%)</Label><Input id="inv-do" inputMode="numeric" value={String(d.depositOtherPct)} disabled={!canEdit} onChange={(e) => set({ depositOtherPct: Math.min(100, num(e.target.value)) })} /></div>
            </div>
            <label className="flex items-start gap-2 text-sm">
              <input type="checkbox" className="mt-1" checked={d.showReceived} disabled={!canEdit} onChange={(e) => set({ showReceived: e.target.checked })} />
              <span>Hiện &quot;Amount received&quot; + &quot;Balance due&quot; (đã thu {fmtUsd(received)} theo thanh toán đã ghi)</span>
            </label>
            <div className="grid gap-1.5"><Label htmlFor="inv-notes">Notes (tiếng Anh, khách đọc)</Label><Textarea id="inv-notes" rows={3} value={d.notes ?? ""} disabled={!canEdit} onChange={(e) => set({ notes: e.target.value })} /></div>
            <div className="rounded-md bg-muted/50 p-3 text-sm tabular-nums">
              Tổng {fmtUsd(t.total)} · Cọc {fmtUsd(t.totalDeposit)} · Còn lại {fmtUsd(t.remaining)}
              <span className="block text-xs text-muted-foreground">≈ {(t.total * d.fxRate).toLocaleString("vi-VN")}đ theo tỉ giá {d.fxRate.toLocaleString("vi-VN")}</span>
            </div>
          </CardContent>
        </Card>
        {canEdit && (
          <div className="flex flex-wrap gap-2">
            <Button disabled={pending || !dirty} onClick={save}><Save /> Lưu</Button>
            {!token ? (
              <Button variant="outline" disabled={pending} onClick={() => start(async () => {
                if (dirty) return void toast.error("Lưu thay đổi trước khi tạo link");
                const r = await shareInvoice(inv.id);
                if (r.error) return void toast.error(r.error);
                setToken(r.token);
                toast.success("Đã tạo link cho khách");
              })}>
                <Link2 /> Tạo link cho khách
              </Button>
            ) : (
              <>
                <SendMessageDialog
                  templates={[template]}
                  vars={{}}
                  stage="BOOKING"
                  phone={phone}
                  email={email}
                  target={{ bookingId }}
                  onSent={() => start(async () => { await markInvoiceSent(inv.id); router.refresh(); })}
                  trigger={<Button variant="outline" disabled={dirty} title={dirty ? "Lưu trước khi gửi" : undefined}><Send /> Gửi khách</Button>}
                />
                <Button variant="ghost" onClick={() => { void navigator.clipboard?.writeText(url); toast.success("Đã sao chép link"); }}><Copy /> Sao chép link</Button>
                <Button asChild variant="ghost"><a href={`/i/${token}`} target="_blank" rel="noreferrer"><ExternalLink /> Mở như khách</a></Button>
              </>
            )}
            <Button variant="ghost" className="text-rose-600" disabled={pending} onClick={() => confirm(inv.status === "SENT" ? "Invoice đã gửi khách — vẫn xoá? Link khách sẽ không mở được nữa." : "Xoá invoice nháp?") && start(async () => {
              const r = await deleteInvoice(inv.id);
              if (r.error) return void toast.error(r.error);
              router.push(`/bookings/${bookingId}/invoices`);
            })}>
              <Trash2 /> Xoá
            </Button>
          </div>
        )}
      </div>
      <div className="rounded-xl border bg-white shadow-sm">
        <InvoiceDocument inv={{ ...d, invoiceNo: inv.invoiceNo }} settings={settings} customer={customer} code={code} received={received} />
      </div>
    </div>
  );
}
