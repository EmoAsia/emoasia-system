import "server-only";
import { todayISO } from "../domain/dates";
import { DOC_MODES, changedSinceSent, type CustomerInvoice, type DocMode, type InvoiceDocData, type InvoiceVersion } from "../domain/invoice";
import type { Booking, User } from "../domain/types";
import { bookingInvoiceCalcs, invoiceDocData, type InvoiceView } from "../invoice-view";
import { PayError } from "./pay-guard";
import { audit, computeView, db, type CoreDB } from "./repo";
import { updateRow } from "./rows";
import { sql } from "./sql";

/** Invoice đúng như khách đang thấy ở /i/<token> (trạng thái đợt theo tiền đã nhận, đợt chờ xác nhận) */
export function customerDoc(d: CoreDB, b: Booking, invId: string, today: string, mode?: DocMode): { view: InvoiceView; doc: InvoiceDocData } | undefined {
  const view = bookingInvoiceCalcs(b, d.customerInvoices, d.payments, today).find((x) => x.inv.id === invId);
  return view && { view, doc: invoiceDocData(view, b, today, mode, computeView(d, b, today).finance.dues) };
}

/**
 * Khách vừa nhận invoice (gửi tin, sao chép link): lưu đúng bản đó thành phiên bản v1, v2… Gửi lại y hệt thì giữ phiên bản cũ.
 * Đọc `db()` nên gọi ngoài transaction.
 */
export async function recordInvoiceSent(user: Pick<User, "id">, b: Booking, inv: CustomerInvoice, mode: DocMode): Promise<{ n: number; added: boolean }> {
  const doc = customerDoc(await db(), b, inv.id, todayISO(), mode)!.doc;
  const r = await (await sql()).tx(async (q) => {
    const [row] = await q<{ status: string; versions: InvoiceVersion[] }>("SELECT status, versions FROM app.customer_invoice WHERE id = $1 FOR UPDATE", [inv.id]);
    if (!row || row.status === "VOID") throw new PayError("Invoice đã huỷ");
    const last = row.versions.at(-1);
    if (last && last.mode === mode && last.data.calc.received === doc.calc.received && !changedSinceSent(last.data, doc)) return { n: last.n, added: false };
    const n = (last?.n ?? 0) + 1;
    const version: InvoiceVersion = { n, mode, sentAt: new Date().toISOString(), sentById: user.id, data: doc };
    await updateRow(q, "customer_invoice", inv.id, { status: "SENT", sentAt: new Date(), docMode: mode, versions: JSON.stringify([...row.versions, version]) });
    return { n, added: true };
  });
  if (r.added) await audit(user.id, "booking", b.id, "invoice.sent", { invoiceNo: inv.invoiceNo, mode, n: r.n });
  return r;
}

/** Tin gửi khách từ bất kỳ màn nào có link invoice của booking → invoice đó là đã gửi (link mở ra dạng `mode`, không chỉ định thì giữ dạng đang có) */
export async function recordInvoicesInMessage(user: Pick<User, "id">, b: Booking, text: string, mode?: DocMode) {
  for (const inv of (await db()).customerInvoices) {
    if (inv.bookingId !== b.id || inv.status === "VOID" || !text.includes(`/i/${inv.token}`)) continue;
    await recordInvoiceSent(user, b, inv, mode && DOC_MODES.includes(mode) ? mode : inv.docMode).catch((e) => {
      if (!(e instanceof PayError)) throw e; // vừa bị huỷ: tin đã gửi rồi, không báo lỗi
    });
  }
}
