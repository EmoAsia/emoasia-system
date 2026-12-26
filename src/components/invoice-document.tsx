import { INVOICE_GROUPS, INVOICE_GROUP_LABEL, fmtInv, lineCharged, lineTotal, type InstallmentStatus, type InvoiceDocData, type InvoiceParty } from "@/lib/domain/invoice";
import type { Settings } from "@/lib/domain/types";

export type { InvoiceParty };

const enDate = (iso: string) => new Intl.DateTimeFormat("en-US", { timeZone: "UTC", month: "long", day: "numeric", year: "numeric" }).format(new Date(`${iso}T00:00:00Z`));
const shortDate = (iso: string) => new Intl.DateTimeFormat("en-US", { timeZone: "UTC", month: "short", day: "numeric", year: "numeric" }).format(new Date(`${iso}T00:00:00Z`));

function statusText(x: InstallmentStatus, f: (n: number) => string): { text: string; tone: string } {
  if (x.verifying && x.state !== "PAID") return { text: "Payment being verified", tone: "text-[#5b6b6c]" };
  switch (x.state) {
    case "PAID": return { text: x.paidOn ? `Paid on ${shortDate(x.paidOn)}` : "Paid", tone: "text-[#11656d]" };
    case "PARTIAL": return { text: `Partly paid ${f(x.covered)} · ${f(x.remaining)} due`, tone: "text-[#a15c07]" };
    case "OVERDUE": return { text: `${x.covered > 0 ? `${f(x.remaining)} past due` : "Past due"} — please contact us`, tone: "text-[#a15c07]" };
    default: return { text: "Due", tone: "text-[#5b6b6c]" };
  }
}

/**
 * Invoice / Receipt (tiếng Anh) theo mẫu của sales: thông tin công ty, Supplier / Customer,
 * Package Rate (1) + Other Service (2) (FOC), tổng, cọc, còn lại, giảm trừ, lịch thanh toán + trạng thái từng đợt,
 * Receipt: thêm các khoản đã nhận. Dữ liệu là bản hiện tại hoặc bản đã gửi (phiên bản).
 */
export function InvoiceDocument({
  data, settings,
}: {
  data: InvoiceDocData;
  settings: Pick<Settings, "companyName" | "companyAddress" | "companyBranch" | "companyPhone" | "companyEmail" | "companyWebsite" | "invoicePaymentInfo">;
}) {
  const t = data.calc;
  const f = (n: number) => fmtInv(data.currency, n);
  const company = settings.companyName || "EMOASIA TRAVEL";
  const receipt = data.mode === "RECEIPT";
  const cur = data.currency;
  // Điện thoại: cột hẹp hơn để không tràn ngang (khách thường mở invoice trên điện thoại)
  const row = cur === "VND"
    ? "grid grid-cols-[minmax(0,1fr)_2.5rem_5.5rem_6.5rem] gap-1.5 @2xl:grid-cols-[1fr_5rem_8rem_9rem] @2xl:gap-2"
    : "grid grid-cols-[minmax(0,1fr)_2.5rem_4.5rem_5rem] gap-1.5 @2xl:grid-cols-[1fr_5rem_7rem_8rem] @2xl:gap-2";
  // Invoice đã huỷ: không mời khách trả tiền (hạn, "Overdue", số còn phải trả, thông tin chuyển khoản)
  const voidInvoice = data.status === "VOID";
  // Booking đã huỷ: cũng không mời trả nữa, chỉ còn các khoản đã nhận / đã hoàn
  const isVoid = voidInvoice || !!data.bookingCancelled;
  const schedule = isVoid ? [] : t.installments.filter((x) => x.amount > 0);
  const totals: [string, number, boolean][] = [["Total Cost (1) + (2)", t.subtotal, false]];
  const depositPct = () => {
    // Số tiền cọc sales tự ghi khác % cọc → chỉ in tổng cọc, khớp lịch thanh toán bên dưới
    if (Math.abs(t.totalDeposit - (t.depositFee ?? 0) - t.depositLand - t.depositOther) > 0.5) return;
    totals.push([`Deposit: ${data.depositLandPct}% amount of land tour`, t.depositLand, false]);
    if (t.other) totals.push([`Deposit: ${data.depositOtherPct}% payment for other services (airfare…)`, t.depositOther, false]);
    if (t.depositFee) totals.push(["Payment fee on deposit", t.depositFee, false]);
  };
  if (data.bookingCancelled) {
    // Không mời trả nữa
  } else if (t.fee) {
    // Có phí thanh toán: cộng ra tổng phải trả trước rồi mới chia cọc / còn lại, vì cọc đã gồm phí của phần cọc
    totals.push(...data.adjustments.map((a) => [a.label, a.amount, false] as [string, number, boolean]), ["TOTAL AMOUNT", t.total, true]);
    if (t.totalDeposit > 0) { depositPct(); totals.push(["TOTAL DEPOSIT", t.totalDeposit, true], ["REMAINING BALANCE", t.totalRemaining, true]); }
  } else {
    const deposit = t.totalDeposit > 0;
    if (deposit) depositPct();
    if (deposit) totals.push(["TOTAL DEPOSIT", t.totalDeposit, true], ["REMAINING BALANCE", t.remaining, true]);
    totals.push(...data.adjustments.map((a) => [a.label, a.amount, false] as [string, number, boolean]));
    if (data.adjustments.length) totals.push([deposit ? "TOTAL REMAINING BALANCE" : "TOTAL AMOUNT", t.totalRemaining, true]);
  }
  // Thiếu số lẻ vẫn là đã trả đủ; bản gửi lưu trước 12/2026 chưa có paidInFull
  const paid = t.paidInFull ?? t.balanceDue <= 0.5;
  return (
    <div className="@container">
    <article className="relative mx-auto [overflow-wrap:anywhere] [print-color-adjust:exact] w-full max-w-3xl space-y-6 bg-white p-6 text-[13px] text-[#1d2a2b] @2xl:p-10 print:p-0">
      {isVoid && (
        <p className="rounded-md border border-[#b42318] px-3 py-2 text-center font-semibold tracking-widest text-[#b42318]">{voidInvoice ? "CANCELLED — this invoice is no longer valid" : "BOOKING CANCELLED — no further payment is due"}</p>
      )}
      <header className="space-y-0.5">
        <h1 className="text-2xl font-bold tracking-wide text-[#11656d]">{company}</h1>
        {settings.companyAddress && <p>Head office: {settings.companyAddress}</p>}
        {settings.companyBranch && <p>Branch office: {settings.companyBranch}</p>}
        {settings.companyPhone && <p>Tel: {settings.companyPhone}</p>}
        {settings.companyWebsite && <p>Website: {settings.companyWebsite}</p>}
      </header>

      <div className="flex flex-wrap items-end justify-between gap-2 border-b-2 border-[#11656d] pb-2">
        <div>
          <h2 className="text-3xl font-semibold">{receipt ? "Receipt" : "Invoice"}</h2>
          {data.title && <p className="text-[#5b6b6c]">{data.title}</p>}
        </div>
        <div className="text-right">
          <div><span className="text-[#5b6b6c]">{receipt ? "Date:" : "Issued date:"}</span> <b>{enDate(receipt ? data.asOf : data.issuedDate)}</b></div>
          <div><span className="text-[#5b6b6c]">Invoice no.:</span> <b className="font-mono">{data.invoiceNo}</b></div>
          <div><span className="text-[#5b6b6c]">Booking No.:</span> <span className="font-mono">{data.code}</span></div>
        </div>
      </div>

      <div className="grid gap-6 @lg:grid-cols-2">
        {[
          { title: "SUPPLIER", p: { name: company, email: settings.companyEmail, phone: settings.companyPhone, address: settings.companyAddress } },
          { title: "CUSTOMER", p: data.customer },
        ].map(({ title, p }) => (
          <div key={title} className="min-w-0">
            <h3 className="mb-1 text-xs font-semibold tracking-[0.2em] text-[#11656d]">{title}</h3>
            <dl className="grid grid-cols-[4.5rem_minmax(0,1fr)] gap-x-2 gap-y-0.5 [&_dd]:break-words">
              <dt className="text-[#5b6b6c]">Name:</dt><dd className="font-medium">{p.name}</dd>
              <dt className="text-[#5b6b6c]">Email:</dt><dd>{p.email || ""}</dd>
              <dt className="text-[#5b6b6c]">Tel:</dt><dd>{p.phone || ""}</dd>
              <dt className="text-[#5b6b6c]">Address:</dt><dd>{p.address || ""}</dd>
            </dl>
          </div>
        ))}
      </div>

      <section>
        <div className={`${row} border-b bg-[#11656d] px-2 py-1.5 text-xs font-semibold text-white`}>
          <span>Service</span>
          <span className="text-right"><span className="@2xl:hidden">Pax</span><span className="hidden @2xl:inline">No. of Pax</span></span>
          <span className="text-right"><span className="@2xl:hidden">Unit</span><span className="hidden @2xl:inline">Unit Price ({cur})</span></span>
          <span className="text-right"><span className="@2xl:hidden">Total</span><span className="hidden @2xl:inline">Total Amount ({cur})</span></span>
        </div>
        {INVOICE_GROUPS.map((g) => {
          const lines = data.lines.filter((l) => l.group === g);
          if (!lines.length) return null;
          return (
            <div key={g}>
              <div className="border-b px-2 py-1 font-semibold">{INVOICE_GROUP_LABEL[g]}</div>
              {lines.map((l, i) => (
                <div key={i} className={`${row} border-b px-2 py-1`}>
                  <span className="min-w-0 break-words">
                    {l.description}
                    {!!l.foc && <span className="text-[#5b6b6c]"> – {l.foc} FOC ({l.pax} pax)</span>}
                  </span>
                  <span className="text-right tabular-nums">{lineCharged(l)}</span>
                  <span className="text-right tabular-nums">{f(l.unitPrice)}</span>
                  <span className="text-right tabular-nums">{f(lineTotal(l, cur))}</span>
                </div>
              ))}
            </div>
          );
        })}
      </section>

      <div className="grid gap-6 @2xl:grid-cols-[1fr_20rem]">
        <div className="min-w-0 space-y-3">
          {data.notes && (
            <div>
              <h3 className="text-xs font-semibold tracking-[0.2em] text-[#11656d]">NOTES</h3>
              <p className="whitespace-pre-line">{data.notes}</p>
            </div>
          )}
          {!isVoid && settings.invoicePaymentInfo && (
            <div>
              <h3 className="text-xs font-semibold tracking-[0.2em] text-[#11656d]">PAYMENT</h3>
              <p className="whitespace-pre-line">{settings.invoicePaymentInfo}</p>
            </div>
          )}
        </div>
        <dl className="space-y-1">
          {totals.map(([k, v, strong], i) => (
            <div key={i} className={`flex justify-between gap-3 ${strong ? "border-t pt-1 font-bold" : ""}`}>
              <dt className={strong ? "" : "text-[#5b6b6c]"}>{k}</dt>
              <dd className="shrink-0 whitespace-nowrap tabular-nums">{f(v)}</dd>
            </div>
          ))}
        </dl>
      </div>

      {schedule.length > 0 && (
        <section className="space-y-1">
          <h3 className="text-xs font-semibold tracking-[0.2em] text-[#11656d]">PAYMENT SCHEDULE</h3>
          <div className="divide-y border-y">
            {schedule.map((x) => {
              const st = statusText(x, f);
              return (
                <div key={x.id} className="flex items-start justify-between gap-3 py-1.5">
                  <div className="min-w-0">
                    <div className="font-medium break-words">{x.label}</div>
                    <div className="text-xs text-[#5b6b6c]">Due {shortDate(x.dueDate)}</div>
                  </div>
                  <div className="shrink-0 text-right">
                    <div className="tabular-nums">{f(x.amount)}</div>
                    <div className={`text-xs ${st.tone}`}>{st.text}</div>
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      )}

      {(receipt || t.received !== 0) && (
        <section className="space-y-1">
          {(receipt || data.bookingCancelled) && t.receipts.length > 0 && (
            <>
              <h3 className="text-xs font-semibold tracking-[0.2em] text-[#11656d]">PAYMENTS RECEIVED</h3>
              <div className="divide-y border-y">
                {t.receipts.map((r, i) => (
                  <div key={i} className="flex justify-between gap-3 py-1">
                    <span>{r.refund ? "Refund on" : "Payment received on"} {enDate(r.date)}</span>
                    <span className="tabular-nums">{r.refund ? "-" : ""}{f(r.amount)}</span>
                  </div>
                ))}
              </div>
            </>
          )}
          <dl className="ml-auto max-w-80 space-y-1 pt-2">
            <div className="flex justify-between gap-3"><dt className="text-[#5b6b6c]">Amount received</dt><dd className="tabular-nums">{f(t.received)}</dd></div>
            {!isVoid && <div className="flex justify-between gap-3 border-t pt-1 font-bold">
              <dt>{paid ? "PAID IN FULL" : "BALANCE DUE"}</dt>
              <dd className="tabular-nums">{f(paid ? 0 : t.balanceDue)}</dd>
            </div>}
            {!data.bookingCancelled && t.overpaid > 0.5 && <div className="flex justify-between gap-3 text-[#5b6b6c]"><dt>Credit</dt><dd className="tabular-nums">{f(t.overpaid)}</dd></div>}
          </dl>
          {receipt && !data.bookingCancelled && t.received > 0 && <p className="pt-2 text-center text-[#5b6b6c]">Thank you for your payment.</p>}
        </section>
      )}
    </article>
    </div>
  );
}
