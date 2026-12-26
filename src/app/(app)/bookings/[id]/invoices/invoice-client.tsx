"use client";

import { confirmDialog } from "@/components/confirm-dialog";
import { InfoTip } from "@/components/info-tip";
import { gapMoney } from "@/lib/booking-money";
import { useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Ban, ChevronDown, Copy, ExternalLink, FilePlus2, MoreHorizontal, Plus, RotateCcw, Save, Send, Trash2, TriangleAlert } from "lucide-react";
import { createInvoice, deleteInvoice, markInvoiceSent, saveInvoice, voidInvoice } from "@/app/actions/invoice";
import { InvoiceDocument } from "@/components/invoice-document";
import { Seg } from "@/components/lean";
import { openInvoiceSheet } from "@/components/invoice-sheet-event";
import { SendMessageDialog } from "@/components/send-message-dialog";
import { ToneBadge } from "@/components/status-badge";
import { useLeaveGuard } from "@/components/use-leave-guard";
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
  DOC_MODES, DOC_MODE_LABEL, FEE_PARTS, FEE_PART_LABEL, INSTALLMENT_PART_LABEL, INVOICE_CURRENCIES, INVOICE_GROUPS, INVOICE_GROUP_LABEL,
  changedSinceSent, computeInvoice, feeLabel, feeLine, fmtInv, goodsTotal, invoiceInCurrency, lineTotal, newInstallmentId, priceGap,
  type CustomerInvoice, type DocMode, type FeePart, type Installment, type InstallmentPart, type InvoiceAdjustment, type InvoiceDocData, type InvoiceFee, type InvoiceLine,
} from "@/lib/domain/invoice";
import { DUE_TONE, installmentBadge } from "@/lib/invoice-labels";
import { vndPerUnit } from "@/lib/domain/receivable";
import type { Booking, ISODate, Payment, PaymentFee, Settings } from "@/lib/domain/types";
import { invoiceDocData } from "@/lib/invoice-view";
import { cn } from "@/lib/utils";

const money = (n: number) => Math.round(n).toLocaleString("vi-VN");

/** Tạo invoice mới rồi mở trình soạn: bấm nút = theo tiền tệ booking, tiền tệ khác nằm trong menu */
export function NewInvoiceButton({ bookingId, currency, label = "Tạo invoice", size = "sm", variant = "outline" }: {
  bookingId: string;
  /** Tiền tệ booking */
  currency: "USD" | "VND";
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
    </span>
  );
}

type Draft = Pick<CustomerInvoice, "title" | "issuedDate" | "currency" | "fxRate" | "billTo" | "lines" | "depositLandPct" | "depositOtherPct" | "adjustments" | "installments" | "notes">;

const draftOf = (inv: CustomerInvoice, arrival: ISODate, today: ISODate): Draft => ({
  title: inv.title ?? "", issuedDate: inv.issuedDate, currency: inv.currency, fxRate: inv.fxRate, billTo: inv.billTo,
  lines: inv.lines, depositLandPct: inv.depositLandPct, depositOtherPct: inv.depositOtherPct, adjustments: inv.adjustments,
  installments: inv.installments.length ? inv.installments : computeInvoice(inv, { payments: [], arrival, today }).installments.map((x) => ({
    id: x.id, part: x.part, label: x.label, dueDate: x.dueDate === arrival ? null : x.dueDate, amount: null,
  })),
  notes: inv.notes ?? "",
});

const MODE_OPTIONS = DOC_MODES.map((id) => ({ id, label: DOC_MODE_LABEL[id] }));

/** Props từ invoiceEditorData (src/lib/data/invoice-editor.ts) */
export interface InvoiceEditorProps {
  inv: CustomerInvoice;
  /** `price`: giá bán booking (VND) */
  booking: Pick<Booking, "id" | "bookingNo" | "customerName" | "email" | "phone" | "nationality" | "startDate" | "currency" | "fxRate"> & { price: number };
  /** Tổng (VND) các invoice khác còn hiệu lực của booking — để so với giá bán */
  otherInvoicesVnd: number;
  /** Các khoản khách trả tính cho invoice này */
  payments: Pick<Payment, "date" | "kind" | "amount" | "currency" | "originalAmount">[];
  /** Đợt khách đã báo trả, chờ Kế toán xác nhận (`<invoice>:<đợt>`) */
  waiting: string[];
  /** Chưa gửi, chưa có tiền → xoá được; còn lại chỉ huỷ */
  deletable: boolean;
  settings: Pick<Settings, "companyName" | "companyAddress" | "companyBranch" | "companyPhone" | "companyEmail" | "companyWebsite" | "invoicePaymentInfo" | "paymentFees">;
  today: ISODate;
  firstName: string;
  sales: string;
  canEdit: boolean;
  /** Về mục Thanh toán (sau khi xoá) */
  backHref: string;
}

export function InvoiceEditor({
  inv, booking, otherInvoicesVnd, payments, waiting, deletable, settings, today, firstName, sales, canEdit, backHref, onChanged, onDeleted, onDirtyChange,
}: InvoiceEditorProps & {
  /** Mở trong ngăn: tải lại dữ liệu ngăn sau khi lưu / gửi / huỷ */
  onChanged?: () => void;
  /** Mở trong ngăn: xoá xong thì đóng ngăn thay vì chuyển trang */
  onDeleted?: () => void;
  /** Mở trong ngăn: ngăn hỏi trước khi đóng khi còn thay đổi chưa lưu */
  onDirtyChange?: (dirty: boolean) => void;
}) {
  const router = useRouter();
  const refresh = () => { router.refresh(); onChanged?.(); };
  const [d, setD] = useState<Draft>(() => draftOf(inv, booking.startDate, today));
  const [dirty, setDirty] = useState(false);
  const edits = useRef(0);
  /** Dạng đang xem và sẽ gửi — khách chỉ thấy đổi khi bấm Gửi / Sao chép link */
  const [mode, setMode] = useState<DocMode>(inv.docMode);
  const [sending, setSending] = useState(false);
  const [pending, start] = useRun();
  // Bản đang sửa dựa trên lần lưu nào (chống lưu đè). Trang tải lại có bản mới hơn mà chưa sửa gì thì lấy theo bản đó;
  // bản cũ hơn (lần tải lại của lần lưu trước về muộn) thì bỏ qua
  const [seen, setSeen] = useState(inv.updatedAt);
  const [loaded, setLoaded] = useState(inv.updatedAt);
  if (inv.updatedAt !== loaded) {
    setLoaded(inv.updatedAt);
    if (!dirty && (inv.updatedAt ?? "") > (seen ?? "")) {
      setSeen(inv.updatedAt);
      setD(draftOf(inv, booking.startDate, today));
    }
  }
  useLeaveGuard(dirty);
  useEffect(() => onDirtyChange?.(dirty), [dirty, onDirtyChange]);

  const editable = canEdit && inv.status !== "VOID", fees = settings.paymentFees ?? [];
  const calc = useMemo(() => computeInvoice(d, { payments, arrival: booking.startDate, today }), [d, payments, booking.startDate, today]);
  const byId = new Map(calc.installments.map((x) => [x.id, x]));
  const f = (n: number) => fmtInv(d.currency, n);
  const set = (patch: Partial<Draft>) => {
    edits.current++;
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
  const changeCurrency = async (to: Draft["currency"]) => {
    if (to === d.currency) return;
    if (!(d.fxRate > 0)) return void toast.error("Nhập tỷ giá trước khi đổi tiền tệ");
    if (payments.length && !(await confirmDialog(`Khách đã trả ${f(calc.received)} cho invoice này. Vẫn đổi sang ${to}?`, "Đổi tiền tệ"))) return;
    const before = d, wasDirty = dirty;
    set(invoiceInCurrency(d, to));
    toast.success(`Đã quy đổi theo tỷ giá ${money(d.fxRate)}`, { action: { label: "Hoàn tác", onClick: () => { setD(before); setDirty(wasDirty); } } });
  };
  const url = `${typeof window === "undefined" ? "" : window.location.origin}/i/${inv.token}`;
  const docData: InvoiceDocData = invoiceDocData(
    { inv: { ...inv, ...d, title: d.title || undefined, billTo: d.billTo?.name ? d.billTo : undefined }, calc }, booking, today, mode, waiting.map((id) => ({ id, waiting: true })),
  );
  const last = inv.versions.at(-1);
  const updated = !!last && changedSinceSent(last.data, docData);
  const thisVnd = inv.status === "VOID" ? 0 : goodsTotal(calc) * vndPerUnit(booking, d);
  const gap = priceGap(otherInvoicesVnd + thisVnd, booking.price);
  const schedGap = Math.abs(calc.scheduled - calc.total) > 0.5;

  /** Lưu nếu còn thay đổi. Trả false khi chưa lưu được */
  const persist = async () => {
    if (!dirty) return true;
    const at = edits.current;
    const r = await saveInvoice(inv.id, {
      ...d,
      title: d.title || undefined,
      billTo: d.billTo?.name ? d.billTo : null,
      notes: d.notes || undefined,
      installments: d.installments.map((x) => ({ ...x, dueDate: x.dueDate || null, amount: x.amount ?? null })),
    }, seen);
    if (r.error) { toast.error(r.error); return false; }
    setSeen(r.updatedAt);
    if (edits.current === at) setDirty(false);
    refresh();
    return true;
  };
  const save = () => start(async () => { if (await persist()) toast.success("Đã lưu invoice"); });
  /** Khách nhận bản này → lưu phiên bản (gửi lại y hệt thì không thêm) */
  const sent = async () => {
    const r = await markInvoiceSent(inv.id, mode);
    if (r.error) return void toast.error(r.error);
    if (r.added) toast.success(`Đã lưu bản gửi v${r.n}`);
    refresh();
  };
  const copyLink = () => {
    void navigator.clipboard?.writeText(url).then(() => toast.success("Đã sao chép link"), () => toast.error("Trình duyệt chặn sao chép — mở như khách rồi chép địa chỉ"));
    if (canEdit && inv.status !== "VOID") start(async () => { if (await persist()) await sent(); });
  };
  const doVoid = (cancel: boolean) => start(async () => {
    const r = await voidInvoice(inv.id, cancel);
    if (r.error) return void toast.error(r.error);
    refresh();
  });
  const remove = () => start(async () => {
    const r = await deleteInvoice(inv.id);
    if (r.error) return void toast.error(r.error);
    setDirty(false);
    if (onDeleted) { router.refresh(); onDeleted(); } else router.push(backHref);
  });

  const template = useMemo(() => {
    const next = calc.installments.find((x) => x.state !== "PAID" && x.amount > 0 && !waiting.includes(`${inv.id}:${x.id}`));
    const receipt = mode === "RECEIPT";
    const lines = [
      `Dear ${firstName},`,
      "",
      receipt
        ? `Thank you for your payment. Please find your receipt for booking ${booking.bookingNo} (${inv.invoiceNo}):`
        : `Please find below your ${updated ? "updated " : ""}invoice ${inv.invoiceNo} for booking ${booking.bookingNo}:`,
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
    return { id: `inv-${mode}`, name: receipt ? "Gửi receipt" : "Gửi invoice", subject: `${updated && !receipt ? "Updated invoice" : receipt ? "Receipt" : "Invoice"} ${inv.invoiceNo} - ${booking.bookingNo}`, body: lines.join("\n"), stage: "BOOKING", sort: 0, active: true } as never;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [firstName, inv.invoiceNo, booking.bookingNo, url, calc, mode, updated, waiting, d.currency, settings.invoicePaymentInfo, settings.companyName, sales]);

  // Điện thoại: mô tả trọn một hàng, số khách · FOC · đơn giá · thành tiền ở hàng dưới
  const lineGrid = cn("grid grid-cols-[3.25rem_3.25rem_minmax(0,1fr)_auto] items-end gap-2 @lg:items-center", d.currency === "VND" ? "@lg:grid-cols-[minmax(0,1fr)_3.25rem_3.25rem_7rem_9.5rem]" : "@lg:grid-cols-[minmax(0,1fr)_3.25rem_3.25rem_6rem_7.5rem]");

  return (
    <div className="@container space-y-4">
      <div className="grid items-start gap-4 @5xl:grid-cols-[minmax(0,36rem)_minmax(0,1fr)]">
        <div className="min-w-0 space-y-4">
          <Card>
            <CardHeader>
              <CardTitle className="text-base">Nội dung<InfoTip>Mỗi invoice cho 1 người trả hoặc 1 phần dịch vụ. Giá theo tiền tệ của invoice; tiền khách trả (USD / VND) tự quy đổi.</InfoTip></CardTitle>
            </CardHeader>
            <CardContent className="@container space-y-4">
              <div className="grid gap-1.5"><Label htmlFor="inv-title">Tiêu đề</Label><Input id="inv-title" value={d.title ?? ""} disabled={!editable} placeholder="Land tour / Airfare – Mr. B…" onChange={(e) => set({ title: e.target.value })} /></div>
              <div className="grid grid-cols-2 gap-3 @md:grid-cols-3">
                <div className="grid gap-1.5"><Label htmlFor="inv-date">Ngày xuất</Label><Input id="inv-date" type="date" value={d.issuedDate} disabled={!editable} onChange={(e) => set({ issuedDate: e.target.value })} /></div>
                <div className="grid gap-1.5">
                  <Label htmlFor="inv-cur">Tiền tệ</Label>
                  <NativeSelect id="inv-cur" className="h-8" value={d.currency} disabled={!editable} onChange={(e) => changeCurrency(e.target.value as Draft["currency"])}>
                    {INVOICE_CURRENCIES.map((c) => <option key={c}>{c}</option>)}
                  </NativeSelect>
                </div>
                <div className="grid gap-1.5"><Label htmlFor="inv-fx">Tỷ giá (VND/USD)</Label><AmountInput id="inv-fx" value={d.fxRate} disabled={!editable} onValue={(n) => set({ fxRate: n ?? 0 })} /></div>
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
                <div key={g} className="space-y-3 @lg:space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="text-sm font-medium">{INVOICE_GROUP_LABEL[g]}</span>
                    {editable && (
                      <Button type="button" variant="ghost" size="sm" onClick={() => set({ lines: [...d.lines, { group: g, description: "", pax: d.lines[0]?.pax ?? 1, unitPrice: 0 }] })}>
                        <Plus /> Thêm dòng
                      </Button>
                    )}
                  </div>
                  {d.lines.some((l) => l.group === g) && (
                    <div className={cn(lineGrid, "text-[11px] text-muted-foreground @max-lg:hidden")}><span>Dịch vụ</span><span>Khách</span><span>FOC</span><span>Đơn giá</span><span className="text-right">Thành tiền</span></div>
                  )}
                  {d.lines.map((l, i) =>
                    l.group !== g ? null : (
                      <div key={i} className={lineGrid}>
                        <Input className="col-span-full @lg:col-span-1" aria-label="Dịch vụ" value={l.description} disabled={!editable} placeholder="6-day tour Vietnam / Flights…" onChange={(e) => setLine(i, { description: e.target.value })} />
                        <LineCell label="Khách"><AmountInput aria-label="Số khách" className="px-2" value={l.pax} disabled={!editable} onValue={(n) => setLine(i, { pax: n ?? 0 })} /></LineCell>
                        <LineCell label="FOC"><AmountInput aria-label="Khách FOC" className="px-2" value={l.foc} placeholder="0" disabled={!editable} onValue={(n) => setLine(i, { foc: n || undefined })} /></LineCell>
                        <LineCell label="Đơn giá"><AmountInput aria-label={`Đơn giá ${d.currency}`} className="px-2" currency={d.currency} value={l.unitPrice} disabled={!editable} onValue={(n) => setLine(i, { unitPrice: n ?? 0 })} /></LineCell>
                        <div className="flex h-8 items-center justify-end gap-1">
                          <span className="text-right text-xs whitespace-nowrap tabular-nums text-muted-foreground">{f(lineTotal(l, d.currency))}</span>
                          {editable && <Button type="button" variant="ghost" size="icon" className="size-7 shrink-0" aria-label="Xoá dòng" onClick={() => set({ lines: d.lines.filter((_, j) => j !== i) })}><Trash2 className="size-3.5" /></Button>}
                        </div>
                      </div>
                    ),
                  )}
                </div>
              ))}

              <div className="grid grid-cols-2 gap-3">
                <div className="grid content-end gap-1.5"><Label htmlFor="inv-dl">Cọc land tour (%)</Label><AmountInput id="inv-dl" currency="USD" value={d.depositLandPct} disabled={!editable} onValue={(n) => set({ depositLandPct: Math.min(100, n ?? 0) })} /></div>
                <div className="grid content-end gap-1.5"><Label htmlFor="inv-do">Cọc dịch vụ khác / vé (%)</Label><AmountInput id="inv-do" currency="USD" value={d.depositOtherPct} disabled={!editable} onValue={(n) => set({ depositOtherPct: Math.min(100, n ?? 0) })} /></div>
              </div>

              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <span className="flex items-center gap-1 text-sm font-medium">Giảm trừ / phụ thu<InfoTip>Tính sau Remaining balance. Phí thanh toán: khách trả thêm khi dùng phương thức mất phí (mức ở Thông số kinh doanh), tự tính lại khi giá đổi; phí của phần cọc thu cùng đợt cọc.</InfoTip></span>
                  {editable && !d.adjustments.some((a) => a.fee) && !!fees.length && <Button type="button" variant="ghost" size="sm" className="ml-auto" onClick={() => set({ adjustments: [...d.adjustments, feeLine(fees, fees[0].method)!] })}><Plus /> Phí thanh toán</Button>}
                  {editable && <Button type="button" variant="ghost" size="sm" onClick={() => set({ adjustments: [...d.adjustments, { label: "", amount: 0 }] })}><Plus /> Thêm</Button>}
                </div>
                {d.adjustments.map((a, i) => a.fee ? (
                  <FeeRow key={i} fee={a.fee} amount={calc.fee} fees={fees} currency={d.currency} editable={editable}
                    onChange={(x) => set({ adjustments: d.adjustments.map((y, j) => (j === i ? x : y)) })}
                    onRemove={() => set({ adjustments: d.adjustments.filter((_, j) => j !== i) })} />
                ) : (
                  <AdjustmentRow key={i} a={a} currency={d.currency} editable={editable}
                    onChange={(patch) => set({ adjustments: d.adjustments.map((x, j) => (j === i ? { ...x, ...patch } : x)) })}
                    onRemove={() => set({ adjustments: d.adjustments.filter((_, j) => j !== i) })} />
                ))}
              </div>

              <div className="rounded-md bg-muted/50 p-3 text-sm tabular-nums">
                Tổng {f(calc.total)} · Cọc {f(calc.totalDeposit)} · Còn lại {f(calc.totalRemaining)}
                {d.currency === "USD" && <span className="block text-xs text-muted-foreground">≈ {money(calc.total * d.fxRate)}đ theo tỷ giá {money(d.fxRate)}</span>}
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
                            {s && s.amount > 0 && (waiting.includes(`${inv.id}:${x.id}`) ? <ToneBadge t="amber">Chờ kế toán xác nhận</ToneBadge> : <ToneBadge t={DUE_TONE[s.state]}>{installmentBadge(s, f)}</ToneBadge>)}
                            {editable && d.installments.length > 1 && <Button type="button" variant="ghost" size="icon" className="size-7" aria-label="Xoá đợt" onClick={() => set({ installments: d.installments.filter((y) => y.id !== x.id) })}><Trash2 className="size-3.5" /></Button>}
                          </div>
                        </div>
                        <div className="grid grid-cols-2 gap-2">
                          <div className="grid content-start gap-1">
                            <span className="text-[11px] text-muted-foreground">Hạn</span>
                            {x.dueDate
                              ? <Input aria-label="Hạn thanh toán" type="date" value={x.dueDate} disabled={!editable} onChange={(e) => setInst(x.id, { dueDate: e.target.value || null })} />
                              : <span className="flex h-8 items-center text-sm">Ngày đến ({fmtDate(booking.startDate)})</span>}
                            {editable && (
                              <label className="flex items-center gap-1.5 text-xs text-muted-foreground">
                                <input type="checkbox" checked={!x.dueDate} onChange={(e) => setInst(x.id, { dueDate: e.target.checked ? null : booking.startDate })} /> Theo ngày đến
                              </label>
                            )}
                          </div>
                          <div className="grid content-start gap-1">
                            <span className="text-[11px] text-muted-foreground">Số tiền ({d.currency})</span>
                            <AmountInput aria-label="Số tiền đợt" currency={d.currency} value={x.amount} placeholder={`Tự tính: ${s ? f(s.amount) : ""}`} disabled={!editable} onValue={(n) => setInst(x.id, { amount: n })} />
                            {s?.settled && <span className="text-xs text-muted-foreground">Chốt theo số đã nhận: {f(s.amount)}</span>}
                            {editable && (!auto || x.settle || (!!s && s.covered > 0.5 && s.remaining > 0.5)) && (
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
            <CardContent className="space-y-3">
              <div className="grid gap-1.5"><Label htmlFor="inv-notes">Notes (tiếng Anh)</Label><Textarea id="inv-notes" rows={3} value={d.notes ?? ""} disabled={!editable} onChange={(e) => set({ notes: e.target.value })} /></div>
              {gap !== undefined && (
                <p className="flex items-start gap-1.5 text-xs text-amber-700">
                  <TriangleAlert className="mt-0.5 size-3.5 shrink-0" />
                  {gapMoney(booking, gap, booking.price).text}
                </p>
              )}
            </CardContent>
          </Card>
        </div>
        <div className="min-w-0 overflow-hidden rounded-xl border bg-white shadow-sm">
          <InvoiceDocument data={docData} settings={settings} />
        </div>
      </div>

      {canEdit && (
        <div className="sticky bottom-3 z-10 flex items-center gap-2 rounded-xl border bg-card p-2 shadow-[0_12px_30px_-10px_rgb(0_0_0/0.3)]">
          {editable ? (
            <>
              <Seg label="Dạng gửi khách" value={mode} onChange={setMode} options={MODE_OPTIONS} className="[&>button]:px-2 @md:[&>button]:px-3" />
              {dirty && <span className="text-xs text-amber-700 @max-2xl:hidden">Chưa lưu</span>}
              <Button variant="outline" className="ml-auto" disabled={pending || !dirty} onClick={save}><Save className="@max-md:hidden" /> Lưu</Button>
              <Button disabled={pending} onClick={() => start(async () => { if (await persist()) setSending(true); })}><Send className="@max-md:hidden" /> Gửi<span className="@max-md:hidden">{DOC_MODE_LABEL[mode].toLowerCase()}</span></Button>
              <SendMessageDialog
                open={sending} onOpenChange={setSending}
                templates={[template]}
                vars={{}}
                stage="BOOKING"
                phone={d.billTo?.phone || booking.phone}
                email={d.billTo?.email || booking.email}
                target={{ bookingId: booking.id, docMode: mode }}
                onSent={() => start(sent)}
              />
            </>
          ) : (
            <Button variant="outline" disabled={pending} onClick={() => doVoid(false)}><RotateCcw /> Khôi phục</Button>
          )}
          <DropdownMenu>
            <DropdownMenuTrigger asChild><Button variant="ghost" size="icon" className="shrink-0" aria-label="Thao tác khác" disabled={pending}><MoreHorizontal /></Button></DropdownMenuTrigger>
            <DropdownMenuContent align="end" side="top" className="w-52">
              <DropdownMenuItem onSelect={copyLink}><Copy /> Sao chép link khách</DropdownMenuItem>
              <DropdownMenuItem asChild><a href={`/i/${inv.token}`} target="_blank" rel="noreferrer"><ExternalLink /> Mở như khách</a></DropdownMenuItem>
              {editable && (deletable
                ? <DropdownMenuItem variant="destructive" onSelect={() => confirmDialog("Xoá invoice nháp này?", "Xoá invoice").then((ok) => { if (ok) remove(); })}><Trash2 /> Xoá invoice</DropdownMenuItem>
                : <DropdownMenuItem variant="destructive" onSelect={() => confirmDialog("Huỷ invoice này? Invoice vẫn được giữ để tra cứu, link khách hiện “Cancelled”, không còn tính vào lịch thu. Tiền khách đã gán cho invoice này chuyển về “chưa gán” (khôi phục thì gán lại).", "Huỷ invoice").then((ok) => { if (ok) doVoid(true); })}><Ban /> Huỷ invoice</DropdownMenuItem>)}
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      )}
    </div>
  );
}

/** Ô số của 1 dòng dịch vụ: khung hẹp thì có nhãn riêng (hàng tiêu đề cột ẩn) */
function LineCell({ label, children }: { label: string; children: React.ReactNode }) {
  return <div className="grid min-w-0 gap-0.5"><span aria-hidden className="text-[11px] text-muted-foreground @lg:hidden">{label}</span>{children}</div>;
}

/** Phí thanh toán theo phương thức: % sửa được, ghi thẳng số tiền thì thôi tính theo % */
function FeeRow({ fee, amount, fees, currency, editable, onChange, onRemove }: {
  fee: InvoiceFee; amount: number; fees: PaymentFee[]; currency: Draft["currency"]; editable: boolean;
  onChange: (a: InvoiceAdjustment) => void; onRemove: () => void;
}) {
  const put = (patch: Partial<InvoiceFee>, n = amount) => { const next = { ...fee, ...patch }; onChange({ label: feeLabel(next), amount: n, fee: next }); };
  const methods = [...new Set([...fees.map((x) => x.method), fee.method])];
  return (
    <div className="grid grid-cols-[4.5rem_minmax(0,1fr)_auto] items-end gap-2 rounded-lg border p-2 @md:grid-cols-[minmax(0,1fr)_4.5rem_7.5rem_7rem_auto]">
      <label className="col-span-2 grid min-w-0 gap-0.5 text-[11px] text-muted-foreground @md:col-span-1">Phí thanh toán
        <NativeSelect className="h-8 px-2" value={fee.method} disabled={!editable} onChange={(e) => onChange(feeLine(fees, e.target.value, fee.on) ?? { label: feeLabel({ method: e.target.value }), amount, fee: { method: e.target.value, on: fee.on } })}>
          {methods.map((m) => <option key={m}>{m}</option>)}
        </NativeSelect>
      </label>
      <label className="grid gap-0.5 text-[11px] text-muted-foreground">%
        <AmountInput className="px-2" currency="USD" value={fee.pct ?? undefined} placeholder="—" disabled={!editable} onValue={(n) => put(n == null ? { pct: null } : { pct: Math.min(20, n) })} />
      </label>
      {editable && <Button type="button" variant="ghost" size="icon" className="size-8 @max-md:col-start-3 @max-md:row-start-1 @md:order-last" aria-label="Bỏ phí thanh toán" onClick={onRemove}><Trash2 className="size-3.5" /></Button>}
      <label className="col-span-2 grid gap-0.5 text-[11px] text-muted-foreground @md:col-span-1">Tính trên
        <NativeSelect className="h-8 px-2" value={fee.on} disabled={!editable} onChange={(e) => put({ on: e.target.value as FeePart })}>
          {FEE_PARTS.map((k) => <option key={k} value={k}>{FEE_PART_LABEL[k]}</option>)}
        </NativeSelect>
      </label>
      <label className="col-span-3 grid gap-0.5 text-[11px] text-muted-foreground @md:col-span-1">Số tiền ({currency})
        <AmountInput className="px-2" currency={currency} value={amount} disabled={!editable} onValue={(n) => { if ((n ?? 0) !== amount) put({ pct: null, fixed: undefined }, n ?? 0); }} />
      </label>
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
      <NativeSelect aria-label="Loại khoản" className="h-8 px-2" value={off ? "-" : "+"} disabled={!editable} onChange={(e) => { const neg = e.target.value === "-"; setMinus(neg); onChange({ amount: signed(Math.abs(a.amount), neg) }); }}>
        <option value="-">Giảm trừ</option>
        <option value="+">Phụ thu</option>
      </NativeSelect>
      <Input aria-label="Tên khoản" className="col-span-2 @md:col-span-1" value={a.label} disabled={!editable} placeholder="Offered bank fee" onChange={(e) => onChange({ label: e.target.value })} />
      <AmountInput aria-label={`Số tiền ${currency}`} className="col-span-2 @md:col-span-1" currency={currency} value={Math.abs(a.amount)} disabled={!editable} onValue={(n) => onChange({ amount: signed(n ?? 0, off) })} />
      {editable && <Button type="button" variant="ghost" size="icon" className="size-7" aria-label="Xoá khoản" onClick={onRemove}><Trash2 className="size-3.5" /></Button>}
    </div>
  );
}
