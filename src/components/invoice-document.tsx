import { INVOICE_GROUPS, INVOICE_GROUP_LABEL, fmtUsd, invoiceTotals, lineTotal, type CustomerInvoice } from "@/lib/domain/invoice";
import type { Settings } from "@/lib/domain/types";

export interface InvoiceParty {
  name: string;
  email?: string;
  phone?: string;
  address?: string;
}

const enDate = (iso: string) => new Intl.DateTimeFormat("en-US", { timeZone: "UTC", month: "long", day: "numeric", year: "numeric" }).format(new Date(`${iso}T00:00:00Z`));

/**
 * Invoice thanh toán (tiếng Anh) theo mẫu của sales: thông tin công ty, Supplier / Customer,
 * Package Rate (1) + Other Service (2), tổng, cọc, còn lại (+ đã nhận / còn phải trả nếu bật).
 */
export function InvoiceDocument({
  inv, settings, customer, code, received = 0,
}: {
  inv: Pick<CustomerInvoice, "invoiceNo" | "issuedDate" | "lines" | "depositLandPct" | "depositOtherPct" | "showReceived" | "notes">;
  settings: Pick<Settings, "companyName" | "companyAddress" | "companyBranch" | "companyPhone" | "companyEmail" | "companyWebsite" | "invoicePaymentInfo">;
  customer: InvoiceParty;
  code: string;
  received?: number;
}) {
  const t = invoiceTotals(inv, received);
  const company = settings.companyName || "EMOASIA TRAVEL";
  // Điện thoại: cột hẹp hơn để không tràn ngang (khách thường mở invoice trên điện thoại)
  const row = "grid grid-cols-[minmax(0,1fr)_2.5rem_4.5rem_5rem] gap-1.5 sm:grid-cols-[1fr_5rem_7rem_8rem] sm:gap-2";
  return (
    <article className="mx-auto w-full max-w-3xl space-y-6 bg-white p-6 text-[13px] text-[#1d2a2b] sm:p-10 print:p-0">
      <header className="space-y-0.5">
        <h1 className="text-2xl font-bold tracking-wide text-[#11656d]">{company}</h1>
        {settings.companyAddress && <p>Head office: {settings.companyAddress}</p>}
        {settings.companyBranch && <p>Branch office: {settings.companyBranch}</p>}
        {settings.companyPhone && <p>Tel: {settings.companyPhone}</p>}
        {settings.companyWebsite && <p>Website: {settings.companyWebsite}</p>}
      </header>

      <div className="flex flex-wrap items-end justify-between gap-2 border-b-2 border-[#11656d] pb-2">
        <h2 className="text-3xl font-semibold">Invoice</h2>
        <div className="text-right">
          <div><span className="text-[#5b6b6c]">Issued date:</span> <b>{enDate(inv.issuedDate)}</b></div>
          <div><span className="text-[#5b6b6c]">Invoice no.:</span> <b className="font-mono">{inv.invoiceNo}</b></div>
          <div><span className="text-[#5b6b6c]">Booking:</span> <span className="font-mono">{code}</span></div>
        </div>
      </div>

      <div className="grid gap-6 sm:grid-cols-2">
        {[
          { title: "SUPPLIER", p: { name: company, email: settings.companyEmail, phone: settings.companyPhone, address: settings.companyAddress } },
          { title: "CUSTOMER", p: customer },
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
          <span>Service</span><span className="text-right"><span className="sm:hidden">Pax</span><span className="hidden sm:inline">No. of Pax</span></span><span className="text-right"><span className="sm:hidden">Unit</span><span className="hidden sm:inline">Unit Price (USD)</span></span><span className="text-right"><span className="sm:hidden">Total</span><span className="hidden sm:inline">Total Amount (USD)</span></span>
        </div>
        {INVOICE_GROUPS.map((g) => {
          const lines = inv.lines.filter((l) => l.group === g);
          if (!lines.length) return null;
          return (
            <div key={g}>
              <div className="border-b px-2 py-1 font-semibold">{INVOICE_GROUP_LABEL[g]}</div>
              {lines.map((l, i) => (
                <div key={i} className={`${row} border-b px-2 py-1`}>
                  <span className="min-w-0 break-words">{l.description}</span>
                  <span className="text-right tabular-nums">{l.pax}</span>
                  <span className="text-right tabular-nums">{fmtUsd(l.unitPrice)}</span>
                  <span className="text-right tabular-nums">{fmtUsd(lineTotal(l))}</span>
                </div>
              ))}
            </div>
          );
        })}
      </section>

      <div className="grid gap-6 sm:grid-cols-[1fr_20rem]">
        <div className="space-y-3">
          <div>
            <h3 className="text-xs font-semibold tracking-[0.2em] text-[#11656d]">NOTES</h3>
            <p className="whitespace-pre-line">{inv.notes || "—"}</p>
          </div>
          {settings.invoicePaymentInfo && (
            <div>
              <h3 className="text-xs font-semibold tracking-[0.2em] text-[#11656d]">PAYMENT</h3>
              <p className="whitespace-pre-line">{settings.invoicePaymentInfo}</p>
            </div>
          )}
        </div>
        <dl className="space-y-1">
          {(
            [
              ["Total Cost (1) + (2)", t.total, false],
              [`Deposit: ${inv.depositLandPct}% amount of land tour`, t.depositLand, false],
              ...(t.other ? ([[`Deposit: ${inv.depositOtherPct}% payment for other services (airfare…)`, t.depositOther, false]] as const) : []),
              ["TOTAL DEPOSIT", t.totalDeposit, true],
              ["REMAINING BALANCE", t.remaining, true],
              ...(inv.showReceived ? ([["Amount received", t.received, false], ["BALANCE DUE", t.balanceDue, true]] as const) : []),
            ] as [string, number, boolean][]
          ).map(([k, v, strong]) => (
            <div key={k} className={`flex justify-between gap-3 ${strong ? "border-t pt-1 font-bold" : ""}`}>
              <dt className={strong ? "" : "text-[#5b6b6c]"}>{k}</dt>
              <dd className="tabular-nums">{fmtUsd(v)}</dd>
            </div>
          ))}
        </dl>
      </div>
    </article>
  );
}
