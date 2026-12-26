import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { recordInvoiceView } from "@/app/actions/invoice";
import { InvoiceDocument } from "@/components/invoice-document";
import { PrintButton } from "@/components/program/program-client";
import { isOutsideVisitor } from "@/lib/data/program-views";
import { computeView, db } from "@/lib/data/repo";
import { todayISO } from "@/lib/domain/dates";
import { bookingInvoiceCalcs, invoiceDocData } from "@/lib/invoice-view";

export const dynamic = "force-dynamic";

async function find(token: string) {
  if (!/^[A-Za-z0-9]{24}$/.test(token)) return undefined;
  const d = await db();
  const inv = d.customerInvoices.find((x) => x.token === token);
  const b = inv && d.bookings.find((x) => x.id === inv.bookingId);
  return inv && b ? { d, inv, b } : undefined;
}

export async function generateMetadata({ params }: { params: Promise<{ token: string }> }): Promise<Metadata> {
  const r = await find((await params).token);
  return { title: { absolute: r ? `EmoAsia Travel - ${r.inv.docMode === "RECEIPT" ? "Receipt" : "Invoice"} ${r.inv.invoiceNo}` : "EmoAsia Travel" }, description: "Payment details from EmoAsia Travel", robots: { index: false, follow: false } };
}

/** Invoice thanh toán cho khách (link riêng, không cần đăng nhập) — in / lưu PDF bằng trình duyệt */
export default async function PublicInvoicePage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const r = await find(token);
  if (!r) notFound();
  const { d, inv, b } = r;
  if (await isOutsideVisitor()) await recordInvoiceView(token);
  const today = todayISO();
  // Bản hiện tại (trạng thái các đợt theo tiền đã nhận), dạng Invoice / Receipt theo lần gửi gần nhất
  const view = bookingInvoiceCalcs(b, d.customerInvoices, d.payments, today).find((x) => x.inv.id === inv.id)!;
  return (
    <main lang="en" className="min-h-svh bg-[#f4f1ea] py-6 print:bg-white print:py-0">
      <div className="mx-auto mb-4 flex max-w-3xl justify-end px-4 print:hidden">
        <PrintButton className="inline-flex items-center gap-2 rounded-full bg-[#11656d] px-4 py-2 text-sm font-medium text-white" />
      </div>
      <div className="px-2 sm:px-4 print:px-0">
        <InvoiceDocument data={invoiceDocData(view, b, today, undefined, computeView(d, b, today).finance.dues)} settings={d.settings} />
      </div>
    </main>
  );
}
