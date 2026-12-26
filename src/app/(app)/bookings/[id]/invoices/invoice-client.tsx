"use client";

import { InfoTip } from "@/components/info-tip";
import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Ban, ChevronDown, Copy, ExternalLink, FilePlus2, Link2, Plus, RotateCcw, Save, Send, Trash2, TriangleAlert } from "lucide-react";
import { createInvoice, deleteInvoice, markInvoiceSent, saveInvoice, shareInvoice, voidInvoice } from "@/app/actions/invoice";
import { InvoiceDocument } from "@/components/invoice-document";
import { openInvoiceSheet } from "@/components/invoice-sheet-event";
import { SendMessageDialog } from "@/components/send-message-dialog";
import { ToneBadge } from "@/components/status-badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { NativeSelect } from "@/components/form-field";
import { AmountInput } from "@/components/money-input";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { useRun } from "@/components/use-run";
import { fmtDate } from "@/lib/domain/dates";
import {
  DOC_MODES, DOC_MODE_LABEL, INSTALLMENT_PART_LABEL, INVOICE_CURRENCIES, INVOICE_GROUPS, INVOICE_GROUP_LABEL,
  computeInvoice, fmtInv, invoiceInCurrency, lineTotal, newInstallmentId, priceGap, toVnd,
  type CustomerInvoice, type Installment, type InstallmentPart, type InvoiceAdjustment, type InvoiceDocData, type InvoiceLine,
} from "@/lib/domain/invoice";
import { DUE_TONE, installmentBadge } from "@/lib/invoice-labels";
import type { ISODate, Payment, Settings } from "@/lib/domain/types";
import { invoiceDocData } from "@/lib/invoice-view";
import { cn } from "@/lib/utils";

const money = (n: number) => Math.round(n).toLocaleString("vi-VN");

/** Tạo invoice mới rồi mở trình soạn: bấm nút = theo tiền tệ booking, tiền tệ khác nằm trong menu */
export function NewInvoiceButton({ bookingId, currency, more, label = "Tạo invoice", size = "sm", variant = "outline" }: {
  bookingId: string;
  /** Tiền tệ booking */
  currency: "USD" | "VND";
  /** Booking đã có invoice: bản mới chỉ gồm phần chưa có invoice */
  more?: boolean;
  label?: string; size?: "sm" | "default"; variant?: "outline" | "default";
}) {
  const router = useRouter();
  const [pending, start] = useRun();
  const other = currency === "USD" ? "VND" : "USD";
  const go = (cur: "USD" | "VND") =>
    start(async () => {
      const r = await createInvoice(bookingId, cur);
      if (r.error || !r.id) return void toast.error(r.error ?? "Không tạo được invoice");
      router.refresh();
      openInvoiceSheet(bookingId, r.id);
    });
  return (
    <span className="inline-flex items-center">
      <Button size={size} variant={variant} disabled={pending} className="rounded-r-none" onClick={() => go(currency)}><FilePlus2 /> {label}</Button>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button size={size} variant={variant} disabled={pending} className="rounded-l-none border-l-0 px-1.5" aria-label="Tiền tệ khác"><ChevronDown className="size-3.5" /></Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuItem onSelect={() => go(other)}>Invoice {other}</DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      {more && <InfoTip>Invoice mới gồm phần giá bán chưa có trong invoice nào; đã đủ thì là phát sinh ngoài giá bán. Tách theo người trả: sửa invoice đang có còn phần của người thứ nhất, rồi tạo invoice mới cho phần còn lại.</InfoTip>}
    </span>
  );
}

type Draft = Pick<CustomerInvoice, "title" | "issuedDate" | "currency" | "fxRate" | "billTo" | "lines" | "depositLandPct" | "depositOtherPct" | "adjustments" | "installments" | "docMode" | "notes">;

export interface InvoiceBookingInfo {
  id: string;
  bookingNo: string;
  customerName: string;
  email?: string;
  phone?: string;
  nationality?: string;
  startDate: ISODate;
  /** Giá bán booking (VND) */
  price: number;
}

export function InvoiceEditor({
  inv, booking, otherInvoicesVnd, payments, settings, today, firstName, sales, canEdit, backHref, onChanged, onDeleted,
}: {
  inv: CustomerInvoice;
  /** Mở trong ngăn (giao diện mới): tải lại dữ liệu ngăn sau khi lưu / gửi / huỷ */
  onChanged?: () => void;
  /** Mở trong ngăn: xoá xong thì đóng ngăn thay vì chuyển trang */
  onDeleted?: () => void;
  /** Về mục Thanh toán (sau khi xoá) */
  backHref: string;
  booking: InvoiceBookingInfo;
  /** Tổng (VND) các invoice khác còn hiệu lực của booking — để so với giá bán */
  otherInvoicesVnd: number;
  /** Các khoản khách trả tính cho invoice này */
  payments: Pick<Payment, "date" | "kind" | "amount" | "currency" | "originalAmount">[];
  settings: Settings;
  today: ISODate;
  firstName: string;
  sales: string;
  canEdit: boolean;
}) {
  const router = useRouter();
  const refresh = () => { router.refresh(); onChanged?.(); };
  const [d, setD] = useState<Draft>({
    title: inv.title ?? "", issuedDate: inv.issuedDate, currency: inv.currency, fxRate: inv.fxRate, billTo: inv.billTo,
    lines: inv.lines, depositLandPct: inv.depositLandPct, depositOtherPct: inv.depositOtherPct, adjustments: inv.adjustments,
    installments: inv.installments.length ? inv.installments : computeInvoice(inv, { payments: [], arrival: booking.startDate, today }).installments.map((x) => ({
      id: x.id, part: x.part, label: x.label, dueDate: x.dueDate === booking.startDate ? null : x.dueDate, amount: null,
    })),
    docMode: inv.docMode, notes: inv.notes ?? "",
  });
  const [dirty, setDirty] = useState(false);
  const [token, setToken] = useState(inv.token);
  const [pending, start] = useRun();
  const editable = canEdit && inv.status !== "VOID";
  const calc = useMemo(() => computeInvoice(d, { payments, arrival: booking.startDate, today }), [d, payments, booking.startDate, today]);
  const byId = new Map(calc.installments.map((x) => [x.id, x]));
  const f = (n: number) => fmtInv(d.currency, n);
  const set = (patch: Partial<Draft>) => {
    setD((x) => ({ ...x, ...patch }));
    setDirty(true);
  };
  const setLine = (i: number, patch: Partial<InvoiceLine>) => set({ lines: d.lines.map((l, j) => (j === i ? { ...l, ...patch } : l)) });
  const setInst = (id: string, patch: Partial<Installment>) => set({ installments: d.installments.map((x) => (x.id === id ? { ...x, ...patch } : x)) });
  const addInst = (part: InstallmentPart) => {
    const n = d.installments.filter((x) => x.part === part).length + 1;
    const hasAuto = d.installments.some((x) => x.part === part && (x.amount === null || x.amount === undefined));
    set({
      installments: [...d.installments, {
        id: newInstallmentId(), part,
        label: part === "DEPOSIT" ? (n === 1 ? "Deposit" : `${["1st", "2nd", "3rd"][n - 1] ?? `${n}th`} deposit`) : n === 1 ? "Remaining balance" : `Balance ${n}`,
        dueDate: part === "DEPOSIT" ? today : null,
        amount: hasAuto ? 0 : null,
      }],
    });
  };
  /** Đổi tiền tệ: quy đơn giá, giảm trừ, số tiền đợt theo tỷ giá trên invoice — không thì $349 thành 349 VND */
  const changeCurrency = (to: Draft["currency"]) => {
    if (to === d.currency) return;
    if (!(d.fxRate > 0)) return void toast.error("Nhập tỉ giá trước khi đổi tiền tệ");
    if (payments.length && !confirm(`Khách đã trả ${f(calc.received)} cho invoice này. Vẫn đổi sang ${to}?`)) return;
    const before = d, wasDirty = dirty;
    set(invoiceInCurrency(d, to));
    toast.success(`Đã quy đổi theo tỉ giá ${money(d.fxRate)}`, { action: { label: "Hoàn tác", onClick: () => { setD(before); setDirty(wasDirty); } } });
  };
  const url = token && typeof window !== "undefined" ? `${window.location.origin}/i/${token}` : token ? `/i/${token}` : "";
  const docData: InvoiceDocData = invoiceDocData({ inv: { ...inv, ...d, title: d.title || undefined, billTo: d.billTo?.name ? d.billTo : undefined }, calc }, booking, today, d.docMode);
  const gap = priceGap(otherInvoicesVnd + (inv.status === "VOID" ? 0 : toVnd(d, calc.total)), booking.price);
  const schedGap = Math.abs(calc.scheduled - calc.total) > 0.5;

  const save = () =>
    start(async () => {
      const r = await saveInvoice(inv.id, {
        ...d,
        title: d.title || undefined,
        billTo: d.billTo?.name ? d.billTo : null,
        notes: d.notes || undefined,
        installments: d.installments.map((x) => ({ ...x, dueDate: x.dueDate || null, amount: x.amount ?? null })),
      });
      if (r.error) return void toast.error(r.error);
      setDirty(false);
      toast.success("Đã lưu invoice");
      refresh();
    });

  const template = useMemo(() => {
    const next = calc.installments.find((x) => x.state !== "PAID" && x.amount > 0);
    const receipt = d.docMode === "RECEIPT";
    const lines = [
      `Dear ${firstName},`,
      "",
      receipt
        ? `Thank you for your payment. Please find your receipt for booking ${booking.bookingNo} (${inv.invoiceNo}):`
        : `Please find below your invoice ${inv.invoiceNo} for booking ${booking.bookingNo}:`,
      url,
      "",
      `Total: ${f(calc.total)}`,
      calc.received ? `Amount received: ${f(calc.received)}` : "",
      next ? `Next payment: ${next.label} — ${f(next.remaining)} due ${new Intl.DateTimeFormat("en-US", { timeZone: "UTC", month: "long", day: "numeric", year: "numeric" }).format(new Date(`${next.dueDate}T00:00:00Z`))}` : calc.paidInFull ? "Your booking is paid in full." : "",
      "",
      !receipt && settings.invoicePaymentInfo ? `Payment details:\n${settings.invoicePaymentInfo}\n` : "",
      receipt ? "" : "Please let us know once the payment is made. Thank you!",
      "",
      "Best regards,",
      sales,
      settings.companyName || "EmoAsia Travel",
    ].filter((x, i, a) => x !== "" || a[i - 1] !== "");
    return { id: `inv-${d.docMode}`, name: receipt ? "Gửi receipt" : "Gửi invoice", subject: `${receipt ? "Receipt" : "Invoice"} ${inv.invoiceNo} - ${booking.bookingNo}`, body: lines.join("\n"), stage: "BOOKING", sort: 0, active: true } as never;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [firstName, inv.invoiceNo, booking.bookingNo, url, calc, d.docMode, d.currency, settings.invoicePaymentInfo, settings.companyName, sales]);

  return (
    <div className="grid gap-4 xl:grid-cols-[minmax(0,36rem)_1fr]">
      <div className="min-w-0 space-y-4">
        <Card>
          <CardHeader>
            <CardTitle className="font-mono text-base">{inv.invoiceNo}<InfoTip>Mỗi invoice cho 1 người trả hoặc 1 phần dịch vụ. Giá theo tiền tệ của invoice; tiền khách trả (USD / VND) tự quy đổi.</InfoTip></CardTitle>
          </CardHeader>
          <CardContent className="@container space-y-4">
            <div className="grid gap-1.5"><Label htmlFor="inv-title">Tiêu đề</Label><Input id="inv-title" value={d.title ?? ""} disabled={!editable} placeholder="Land tour / Airfare – Mr. B…" onChange={(e) => set({ title: e.target.value })} /></div>
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
              <div className="grid gap-1.5"><Label htmlFor="inv-date">Ngày xuất</Label><Input id="inv-date" type="date" value={d.issuedDate} disabled={!editable} onChange={(e) => set({ issuedDate: e.target.value })} /></div>
              <div className="grid gap-1.5">
                <Label htmlFor="inv-cur">Tiền tệ</Label>
                <select id="inv-cur" className="h-9 rounded-md border bg-card px-2 text-sm" value={d.currency} disabled={!editable} onChange={(e) => changeCurrency(e.target.value as Draft["currency"])}>
                  {INVOICE_CURRENCIES.map((c) => <option key={c}>{c}</option>)}
                </select>
              </div>
              <div className="grid gap-1.5"><Label htmlFor="inv-fx">Tỉ giá (VND/USD)</Label><AmountInput id="inv-fx" value={d.fxRate} disabled={!editable} onValue={(n) => set({ fxRate: n ?? 0 })} /></div>
            </div>

            <div className="space-y-2">
              <label className="flex items-center gap-2 text-sm">
                <input type="checkbox" checked={!!d.billTo} disabled={!editable} onChange={(e) => set({ billTo: e.target.checked ? { name: "" } : undefined })} />
                Người thanh toán khác khách chính ({booking.customerName})
              </label>
              {d.billTo && (
                <div className="grid grid-cols-2 gap-2">
                  {(["name", "email", "phone", "address"] as const).map((k) => (
                    <Input key={k} aria-label={{ name: "Tên người thanh toán", email: "Email", phone: "Điện thoại", address: "Địa chỉ" }[k]} placeholder={{ name: "Tên (bắt buộc)", email: "Email", phone: "Điện thoại", address: "Địa chỉ / quốc gia" }[k]} value={d.billTo?.[k] ?? ""} disabled={!editable} onChange={(e) => set({ billTo: { ...d.billTo!, [k]: e.target.value } })} />
                  ))}
                </div>
              )}
            </div>

            {INVOICE_GROUPS.map((g) => (
              <div key={g} className="space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-sm font-medium">{INVOICE_GROUP_LABEL[g]}</span>
                  {editable && (
                    <Button type="button" variant="ghost" size="sm" onClick={() => set({ lines: [...d.lines, { group: g, description: "", pax: d.lines[0]?.pax ?? 1, unitPrice: 0 }] })}>
                      <Plus /> Thêm dòng
                    </Button>
                  )}
                </div>
                {d.lines.some((l) => l.group === g) && (
                  <div className="grid grid-cols-[1fr_3rem_3rem_5.5rem_auto] gap-2 text-[11px] text-muted-foreground"><span>Dịch vụ</span><span>Khách</span><span>FOC</span><span>Đơn giá</span><span className="w-[6.5rem]" /></div>
                )}
                {d.lines.map((l, i) =>
                  l.group !== g ? null : (
                    <div key={i} className="grid grid-cols-[1fr_3rem_3rem_5.5rem_auto] items-center gap-2">
                      <Input aria-label="Dịch vụ" value={l.description} disabled={!editable} placeholder="6-day tour Vietnam / International flight…" onChange={(e) => setLine(i, { description: e.target.value })} />
                      <AmountInput aria-label="Số khách" value={l.pax} disabled={!editable} onValue={(n) => setLine(i, { pax: n ?? 0 })} />
                      <AmountInput aria-label="Khách FOC" value={l.foc} placeholder="0" disabled={!editable} onValue={(n) => setLine(i, { foc: n || undefined })} />
                      <AmountInput aria-label={`Đơn giá ${d.currency}`} currency={d.currency} value={l.unitPrice} disabled={!editable} onValue={(n) => setLine(i, { unitPrice: n ?? 0 })} />
                      <div className="flex w-[6.5rem] items-center justify-end gap-1">
                        <span className="truncate text-right text-xs tabular-nums text-muted-foreground">{f(lineTotal(l, d.currency))}</span>
                        {editable && <Button type="button" variant="ghost" size="icon" className="size-7 shrink-0" aria-label="Xoá dòng" onClick={() => set({ lines: d.lines.filter((_, j) => j !== i) })}><Trash2 className="size-3.5" /></Button>}
                      </div>
                    </div>
                  ),
                )}
              </div>
            ))}

            <div className="grid grid-cols-2 gap-3">
              <div className="grid gap-1.5"><Label htmlFor="inv-dl">Cọc land tour (%)</Label><AmountInput id="inv-dl" currency="USD" value={d.depositLandPct} disabled={!editable} onValue={(n) => set({ depositLandPct: Math.min(100, n ?? 0) })} /></div>
              <div className="grid gap-1.5"><Label htmlFor="inv-do">Cọc dịch vụ khác / vé (%)</Label><AmountInput id="inv-do" currency="USD" value={d.depositOtherPct} disabled={!editable} onValue={(n) => set({ depositOtherPct: Math.min(100, n ?? 0) })} /></div>
            </div>

            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <span className="flex items-center gap-1 text-sm font-medium">Giảm trừ / phụ thu<InfoTip>Tính sau Remaining balance.</InfoTip></span>
                {editable && <Button type="button" variant="ghost" size="sm" onClick={() => set({ adjustments: [...d.adjustments, { label: "", amount: 0 }] })}><Plus /> Thêm</Button>}
              </div>
              {d.adjustments.map((a, i) => (
                <AdjustmentRow key={i} a={a} currency={d.currency} editable={editable}
                  onChange={(patch) => set({ adjustments: d.adjustments.map((x, j) => (j === i ? { ...x, ...patch } : x)) })}
                  onRemove={() => set({ adjustments: d.adjustments.filter((_, j) => j !== i) })} />
              ))}
            </div>

            <div className="rounded-md bg-muted/50 p-3 text-sm tabular-nums">
              Tổng {f(calc.total)} · Cọc {f(calc.totalDeposit)} · Còn lại {f(calc.totalRemaining)}
              {d.currency === "USD" && <span className="block text-xs text-muted-foreground">≈ {money(calc.total * d.fxRate)}đ theo tỉ giá {money(d.fxRate)}</span>}
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="text-base">Đợt thanh toán<InfoTip>Để trống số tiền = tự tính phần còn thiếu (cọc: tổng cọc − các đợt cọc trước; còn lại: tổng − các đợt trước). Để trống hạn = ngày đến. Tiền khách trả được khớp lần lượt từ đợt đầu.</InfoTip></CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            {(["DEPOSIT", "BALANCE"] as const).map((part) => (
              <div key={part} className="space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-sm font-medium">{part === "DEPOSIT" ? "Đợt cọc" : "Đợt còn lại"}</span>
                  {editable && <Button type="button" variant="ghost" size="sm" onClick={() => addInst(part)}><Plus /> Thêm đợt</Button>}
                </div>
                {d.installments.filter((x) => x.part === part).map((x) => {
                  const s = byId.get(x.id);
                  const auto = x.amount === null || x.amount === undefined;
                  return (
                    <div key={x.id} className="space-y-2 rounded-lg border p-2.5">
                      <div className="grid grid-cols-[1fr_auto] items-center gap-2">
                        <Input aria-label={`Tên đợt ${INSTALLMENT_PART_LABEL[part].toLowerCase()}`} value={x.label} disabled={!editable} onChange={(e) => setInst(x.id, { label: e.target.value })} />
                        <div className="flex items-center gap-1">
                          {s && s.amount > 0 && <ToneBadge t={DUE_TONE[s.state]}>{installmentBadge(s, f)}</ToneBadge>}
                          {editable && d.installments.length > 1 && <Button type="button" variant="ghost" size="icon" className="size-7" aria-label="Xoá đợt" onClick={() => set({ installments: d.installments.filter((y) => y.id !== x.id) })}><Trash2 className="size-3.5" /></Button>}
                        </div>
                      </div>
                      <div className="grid grid-cols-2 gap-2">
                        <div className="grid gap-1">
                          <span className="text-[11px] text-muted-foreground">Hạn</span>
                          <div className="flex items-center gap-2">
                            <Input aria-label="Hạn thanh toán" type="date" value={x.dueDate ?? ""} disabled={!editable || !x.dueDate} onChange={(e) => setInst(x.id, { dueDate: e.target.value || null })} className={cn(!x.dueDate && "hidden")} />
                            {!x.dueDate && <span className="text-sm">Ngày đến ({fmtDate(booking.startDate)})</span>}
                          </div>
                          {editable && (
                            <label className="flex items-center gap-1.5 text-xs text-muted-foreground">
                              <input type="checkbox" checked={!x.dueDate} onChange={(e) => setInst(x.id, { dueDate: e.target.checked ? null : booking.startDate })} /> Theo ngày đến
                            </label>
                          )}
                        </div>
                        <div className="grid gap-1">
                          <span className="text-[11px] text-muted-foreground">Số tiền ({d.currency})</span>
                          <AmountInput aria-label="Số tiền đợt" currency={d.currency} value={x.amount} placeholder={`Tự tính: ${s ? f(s.amount) : ""}`} disabled={!editable} onValue={(n) => setInst(x.id, { amount: n })} />
                          {!auto && s?.settled && <span className="text-xs text-muted-foreground">Chốt theo số đã nhận: {f(s.amount)}</span>}
                          {!auto && editable && (
                            <label className="flex items-center gap-1.5 text-xs text-muted-foreground" title="Khách trả thiếu đợt này thì coi như xong, phần thiếu dồn sang đợt tự tính sau (vd. The rest deposit)">
                              <input type="checkbox" checked={!!x.settle} onChange={(e) => setInst(x.id, { settle: e.target.checked || undefined })} /> Chốt theo số đã nhận
                            </label>
                          )}
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            ))}
            {schedGap && <p className="flex items-start gap-1.5 text-xs text-amber-700"><TriangleAlert className="mt-0.5 size-3.5 shrink-0" /> Tổng các đợt ({f(calc.scheduled)}) khác tổng phải trả ({f(calc.total)}) — để 1 đợt “tự tính” để khớp.</p>}
            <div className="rounded-md bg-muted/50 p-3 text-sm tabular-nums">
              Đã nhận {f(calc.received)} · Còn phải trả {f(calc.paidInFull ? 0 : calc.balanceDue)}
              {calc.overpaid > 0.5 && <span className="text-amber-700"> · Trả thừa {f(calc.overpaid)}</span>}
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardContent className="space-y-3 pt-6">
            <div className="grid gap-1.5"><Label htmlFor="inv-notes">Notes (tiếng Anh)</Label><Textarea id="inv-notes" rows={3} value={d.notes ?? ""} disabled={!editable} onChange={(e) => set({ notes: e.target.value })} /></div>
            {gap !== undefined && (
              <p className="flex items-start gap-1.5 text-xs text-amber-700">
                <TriangleAlert className="mt-0.5 size-3.5 shrink-0" />
                Tổng các invoice của booking ≈ {money(otherInvoicesVnd + toVnd(d, calc.total))}đ, giá bán booking {money(booking.price)}đ (lệch {gap > 0 ? "+" : ""}{money(gap)}đ).
              </p>
            )}
          </CardContent>
        </Card>

        {canEdit && (
          <div className="flex flex-wrap items-center gap-2">
            {editable && <Button disabled={pending || !dirty} onClick={save}><Save /> Lưu</Button>}
            {editable && (
              <div className="inline-flex rounded-md border p-0.5" role="group" aria-label="Dạng gửi khách">
                {DOC_MODES.map((m) => (
                  <button key={m} type="button" aria-pressed={d.docMode === m} className={cn("rounded px-2.5 py-1 text-sm", d.docMode === m ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:text-foreground")} onClick={() => set({ docMode: m })}>
                    {DOC_MODE_LABEL[m]}
                  </button>
                ))}
              </div>
            )}
            {editable && !token && (
              <Button variant="outline" disabled={pending} onClick={() => start(async () => {
                if (dirty) return void toast.error("Lưu thay đổi trước khi tạo link");
                const r = await shareInvoice(inv.id);
                if (r.error) return void toast.error(r.error);
                setToken(r.token);
                toast.success("Đã tạo link cho khách");
              })}>
                <Link2 /> Tạo link
              </Button>
            )}
            {editable && token && (
              <SendMessageDialog
                templates={[template]}
                vars={{}}
                stage="BOOKING"
                phone={d.billTo?.phone || booking.phone}
                email={d.billTo?.email || booking.email}
                target={{ bookingId: booking.id }}
                onSent={() => start(async () => {
                  const r = await markInvoiceSent(inv.id, d.docMode);
                  if (r.error) return void toast.error(r.error);
                  toast.success(`Đã lưu bản gửi v${r.n}`);
                  refresh();
                })}
                trigger={<Button variant="outline" disabled={dirty} title={dirty ? "Lưu trước khi gửi" : undefined}><Send /> Gửi {DOC_MODE_LABEL[d.docMode].toLowerCase()}</Button>}
              />
            )}
            {token && (
              <>
                <Button variant="ghost" onClick={() => { void navigator.clipboard?.writeText(url); toast.success("Đã sao chép link"); }}><Copy /> Sao chép link</Button>
                <Button asChild variant="ghost"><a href={`/i/${token}`} target="_blank" rel="noreferrer"><ExternalLink /> Mở như khách</a></Button>
              </>
            )}
            {inv.status === "VOID" ? (
              <Button variant="ghost" disabled={pending} onClick={() => start(async () => { const r = await voidInvoice(inv.id, false); if (r.error) toast.error(r.error); else refresh(); })}><RotateCcw /> Khôi phục</Button>
            ) : inv.versions.length ? (
              <Button variant="ghost" className="text-rose-700" disabled={pending} onClick={() => confirm("Huỷ invoice này? Invoice vẫn được giữ để tra cứu, link khách hiện “Cancelled”, không còn tính vào lịch thu. Tiền khách đã gán cho invoice này chuyển về “chưa gán” (khôi phục thì gán lại).") && start(async () => {
                const r = await voidInvoice(inv.id, true);
                if (r.error) return void toast.error(r.error);
                refresh();
              })}>
                <Ban /> Huỷ invoice
              </Button>
            ) : (
              <Button variant="ghost" className="text-rose-700" disabled={pending} onClick={() => confirm("Xoá invoice nháp này?") && start(async () => {
                const r = await deleteInvoice(inv.id);
                if (r.error) return void toast.error(r.error);
                if (onDeleted) { router.refresh(); onDeleted(); } else router.push(backHref);
              })}>
                <Trash2 /> Xoá
              </Button>
            )}
          </div>
        )}
      </div>
      <div className="min-w-0 overflow-hidden rounded-xl border bg-white shadow-sm">
        <InvoiceDocument data={docData} settings={settings} />
      </div>
    </div>
  );
}

/** 1 khoản sau Remaining balance: chọn Giảm trừ / Phụ thu rồi ghi số dương (bàn phím số trên điện thoại không có dấu trừ) */
function AdjustmentRow({ a, currency, editable, onChange, onRemove }: {
  a: InvoiceAdjustment; currency: Draft["currency"]; editable: boolean;
  onChange: (patch: Partial<InvoiceAdjustment>) => void; onRemove: () => void;
}) {
  const [minus, setMinus] = useState(true); // chỉ dùng khi chưa có số tiền
  const off = a.amount ? a.amount < 0 : minus;
  const signed = (n: number, neg: boolean) => (n ? (neg ? -n : n) : 0);
  return (
    <div className="grid grid-cols-[6.5rem_1fr_auto] items-center gap-2 @md:grid-cols-[6.5rem_1fr_7rem_auto]">
      <NativeSelect aria-label="Loại khoản" value={off ? "-" : "+"} disabled={!editable} onChange={(e) => { const neg = e.target.value === "-"; setMinus(neg); onChange({ amount: signed(Math.abs(a.amount), neg) }); }}>
        <option value="-">Giảm trừ</option>
        <option value="+">Phụ thu</option>
      </NativeSelect>
      <Input aria-label="Tên khoản" className="col-span-2 @md:col-span-1" value={a.label} disabled={!editable} placeholder="Offered bank fee" onChange={(e) => onChange({ label: e.target.value })} />
      <AmountInput aria-label={`Số tiền ${currency}`} className="col-span-2 @md:col-span-1" currency={currency} value={Math.abs(a.amount)} disabled={!editable} onValue={(n) => onChange({ amount: signed(n ?? 0, off) })} />
      {editable && <Button type="button" variant="ghost" size="icon" className="size-7" aria-label="Xoá khoản" onClick={onRemove}><Trash2 className="size-3.5" /></Button>}
    </div>
  );
}
