import "server-only";
import { updateRow } from "./rows";
import type { Query, Sql } from "./sql";

/** Lỗi nghiệp vụ trong transaction: huỷ cả transaction, action trả câu này cho người dùng (qua `txOrError`) */
export class PayError extends Error {}

/** Chạy transaction; `PayError` → rollback và trả `{ error }`, lỗi khác ném tiếp */
export async function txOrError<T>(s: Sql, fn: (q: Query) => Promise<T>): Promise<{ value: T } | { error: string }> {
  try {
    return { value: await s.tx(fn) };
  } catch (e) {
    if (e instanceof PayError) return { error: e.message };
    throw e;
  }
}

const vnd = (n: number) => `${Math.round(Math.max(0, n)).toLocaleString("vi-VN")}đ`;

/** Khoá booking trước khi ghi tiền khách / tiền guide: hai người cùng bấm thì người sau thấy số của người trước */
export const lockBookings = (q: Query, ids: string[]) => q("SELECT id FROM app.booking WHERE id = ANY($1::uuid[]) ORDER BY id FOR NO KEY UPDATE", [[...new Set(ids)].sort()]);

/**
 * Ghi / huỷ chi, thu khác gắn booking: máy khác vừa bấm Hoàn tất tour thì lãi, hoa hồng đã chụp, đổi thêm là số chụp lệch.
 * Khoá booking nên Hoàn tất tour phải chờ và thấy số mới (sửa dịch vụ: `stillOperating`).
 */
export async function assertTourOpen(q: Query, bookingId: string): Promise<void> {
  await lockBookings(q, [bookingId]);
  const [b] = await q<{ no: string }>("SELECT booking_no AS no FROM app.booking WHERE id = $1 AND close_snapshot IS NOT NULL", [bookingId]);
  if (b) throw new PayError(`Tour ${b.no} đã hoàn tất — mở lại tour trước khi sửa chi phí`);
}

/** Khoá booking rồi tới dịch vụ (theo thứ tự id) — mọi đường ghi tiền, quyết toán guide, huỷ booking, gửi Booking form khoá cùng thứ tự này nên không khoá chéo */
export async function lockServices(q: Query, ids: string[]) {
  const sorted = [...new Set(ids)].sort();
  if (!sorted.length) return [];
  await lockBookings(q, (await q<{ b: string }>("SELECT DISTINCT booking_id AS b FROM app.ops_service WHERE id = ANY($1::uuid[])", [sorted])).map((x) => x.b));
  return q<{ id: string; description: string; status: string; partner_paid: boolean; amount: number; no: string }>(
    "SELECT id, description, status, partner_paid, (unit_price * quantity) AS amount, (SELECT b.booking_no FROM app.booking b WHERE b.id = s.booking_id) AS no FROM app.ops_service s WHERE id = ANY($1::uuid[]) ORDER BY id FOR UPDATE",
    [sorted],
  );
}

/** Đã trả ròng theo dịch vụ: trả NCC + guide chi − NCC hoàn (khoản hoàn còn chờ Kế toán xác nhận chưa trừ) */
const PAID_SQL = `SELECT ops_service_id AS id, sum(CASE WHEN kind = 'SUPPLIER_REFUND' THEN -amount ELSE amount END) AS n FROM app.fin_txn
  WHERE ops_service_id = ANY($1::uuid[]) AND kind IN ('SUPPLIER_PAY', 'GUIDE_SPEND', 'SUPPLIER_REFUND') AND voided_at IS NULL AND NOT needs_confirm GROUP BY 1`;
const REQUESTED_SQL = `SELECT l.ops_service_id AS id, sum(l.amount) AS n FROM app.payment_request_line l JOIN app.payment_request r ON r.id = l.request_id
  WHERE l.ops_service_id = ANY($1::uuid[]) AND r.status IN ('PENDING', 'ORDERED') GROUP BY 1`;
const sums = async (q: Query, text: string, ids: string[]) => new Map((await q<{ id: string; n: number }>(text, [ids])).map((r) => [r.id, Number(r.n)]));

/** Tiền guide đang giữ của 1 booking (âm = công ty còn nợ guide). `withRequested`: cộng tạm ứng đang đề nghị và tiền khách guide thu hộ chờ Kế toán xác nhận (tiền đã ở tay guide) */
export async function guideHeld(q: Query, bookingId: string, resourceId: string, opts: { withRequested?: boolean } = {}): Promise<number> {
  const [r] = await q<{ held: number; req: number }>(
    `SELECT (SELECT coalesce(sum(CASE WHEN kind IN ('GUIDE_ADVANCE', 'CUSTOMER_IN') THEN amount ELSE -amount END), 0) FROM app.fin_txn
              WHERE booking_id = $1 AND resource_id = $2 AND kind IN ('GUIDE_ADVANCE', 'CUSTOMER_IN', 'GUIDE_SPEND', 'GUIDE_RETURN') AND voided_at IS NULL AND NOT needs_confirm) AS held,
            (SELECT coalesce(sum(l.amount), 0) FROM app.payment_request_line l JOIN app.payment_request p ON p.id = l.request_id
              WHERE l.booking_id = $1 AND p.resource_id = $2 AND p.kind IN ('ADVANCE', 'SETTLE') AND p.status IN ('PENDING', 'ORDERED'))
            + (SELECT coalesce(sum(amount), 0) FROM app.fin_txn WHERE booking_id = $1 AND resource_id = $2 AND kind = 'CUSTOMER_IN' AND needs_confirm AND flag_note IS NULL AND voided_at IS NULL) AS req`,
    [bookingId, resourceId],
  );
  return Number(r.held) + (opts.withRequested ? Number(r.req) : 0);
}

/**
 * Khoá các dịch vụ rồi tính lại số còn phải trả ngay trong transaction ghi tiền. Bắt buộc gọi trước mọi lần ghi
 * SUPPLIER_PAY / GUIDE_SPEND / tạo đề nghị: số đọc từ `db()` đầu request có thể đã cũ (hai người cùng bấm,
 * đã trả thẳng khi đề nghị còn mở, dịch vụ vừa bị huỷ / giảm giá).
 * `withRequested`: trừ thêm phần đang nằm trong đề nghị còn mở. `byGuide`: guide chi từ tiền đang giữ (không thì tiền guide
 * đang giữ phải trừ vào các dòng của guide trước — tránh vừa tạm ứng vừa trả thẳng). `evenCancelled`: dịch vụ đã huỷ nhưng tiền đã đi, vẫn cho ghi.
 */
export async function assertPayable(q: Query, items: { serviceId: string; amount: number }[], opts: { withRequested?: boolean; byGuide?: boolean; evenCancelled?: boolean } = {}): Promise<void> {
  const want = new Map<string, number>();
  for (const i of items) want.set(i.serviceId, (want.get(i.serviceId) ?? 0) + i.amount);
  const ids = [...want.keys()].sort();
  if (!ids.length) return;
  const byId = new Map((await lockServices(q, ids)).map((r) => [r.id, r]));
  const paid = await sums(q, PAID_SQL, ids);
  const requested = opts.withRequested ? await sums(q, REQUESTED_SQL, ids) : new Map<string, number>();
  for (const [id, amount] of want) {
    const s = byId.get(id);
    if (!s) throw new PayError("Có dịch vụ đã bị xoá khỏi phiếu điều tour — từ chối đề nghị này hoặc tải lại trang");
    if (s.status === "CANCELLED" && opts.evenCancelled) continue;
    if (s.partner_paid) throw new PayError(`“${s.description}” (${s.no}) đại lý trả thẳng NCC — bỏ đánh dấu Đại lý trả trước`);
    if (s.status === "CANCELLED") throw new PayError(`“${s.description}” (${s.no}) đã huỷ — không trả được (phí huỷ ghi ở dòng Phí huỷ)`);
    const asked = requested.get(id) ?? 0, left = Number(s.amount) - (paid.get(id) ?? 0) - asked;
    // Đề nghị còn mở: Kế toán có thể đã lập lệnh trên ngân hàng — trả / đề nghị thêm lần nữa là chuyển tiền hai lần
    if (amount > left + 0.5 && asked > 0.5) throw new PayError(`“${s.description}” (${s.no}) đang có đề nghị thanh toán ${vnd(asked)} ở Thu chi${left > 0.5 ? `, chỉ còn ${vnd(left)} chưa đề nghị` : ""}`);
    if (amount > left + 0.5) throw new PayError(left > 0.5 ? `“${s.description}” (${s.no}) chỉ còn ${vnd(left)} chưa trả` : `“${s.description}” (${s.no}) đã trả đủ`);
  }
  if (!opts.byGuide) await assertNotHeldByGuide(q, want, opts.withRequested);
}

/** Đã trả ròng (trả NCC + guide chi − NCC hoàn) theo dịch vụ, đọc sau khi khoá dòng */
export async function servicePaid(q: Query, ids: string[]): Promise<Map<string, number>> {
  await lockServices(q, ids);
  return sums(q, PAID_SQL, ids);
}

/**
 * Sửa 1 dòng phiếu điều tour mà không làm lạc tiền của nó: đã trả tiền thì không đổi người nhận (tiền trả NCC cũ thành của NCC mới)
 * và không huỷ trơn (phải ghi phí huỷ — `cancelServiceTx`); đang đề nghị thanh toán thì không đổi người nhận, không giảm xuống dưới số đang đề nghị.
 */
export async function guardedServiceUpdate(q: Query, id: string, patch: Record<string, unknown>): Promise<void> {
  await lockServices(q, [id]);
  const read = async () => (await q<{ description: string; supplier_id: string | null; resource_id: string | null; name: string | null; status: string; amount: number }>(
    "SELECT description, supplier_id, resource_id, supplier_name AS name, status, unit_price * quantity AS amount FROM app.ops_service WHERE id = $1", [id]))[0];
  const old = await read();
  await updateRow(q, "ops_service", id, patch);
  const now = await read();
  if (!old || !now) return;
  const paid = (await sums(q, PAID_SQL, [id])).get(id) ?? 0, asked = (await sums(q, REQUESTED_SQL, [id])).get(id) ?? 0;
  const who = old.name ?? "NCC";
  if ((old.supplier_id || old.resource_id) && (old.supplier_id !== now.supplier_id || old.resource_id !== now.resource_id)) {
    if (paid > 0.5) throw new PayError(`“${old.description}” đã trả ${vnd(paid)} cho ${who} — huỷ dòng này (ghi phí huỷ nếu có) rồi thêm dòng mới cho NCC khác`);
    if (asked > 0.5) throw new PayError(`“${old.description}” đang đề nghị thanh toán ${vnd(asked)} cho ${who} — rút đề nghị trước khi đổi NCC`);
  }
  if (now.status === "CANCELLED") {
    if (old.status !== "CANCELLED" && paid > 0.5) throw new PayError(`“${old.description}” đã trả ${vnd(paid)} cho ${who} — bấm vào tình trạng trên bảng, chọn Huỷ để ghi phí huỷ`);
  } else if (asked > 0.5 && Number(now.amount) < Number(old.amount) - 0.5 && paid + asked > Number(now.amount) + 0.5) {
    throw new PayError(`“${old.description}” đang đề nghị thanh toán ${vnd(asked)} — rút đề nghị trước khi giảm giá`);
  }
}

/** Trả thẳng dòng của guide: phần còn lại sau lần trả này vẫn phải đủ cho số tiền guide đang giữ của tour */
async function assertNotHeldByGuide(q: Query, want: Map<string, number>, withRequested?: boolean) {
  const groups = await q<{ booking_id: string; resource_id: string; guide: string }>(
    `SELECT DISTINCT s.booking_id, s.resource_id, r.name AS guide FROM app.ops_service s JOIN app.resource r ON r.id = s.resource_id
      WHERE s.id = ANY($1::uuid[]) AND s.supplier_id IS NULL`, [[...want.keys()]]);
  for (const g of groups) {
    const held = await guideHeld(q, g.booking_id, g.resource_id, { withRequested });
    if (held <= 0.5) continue;
    const lines = await q<{ id: string; amount: number }>(`SELECT id, (unit_price * quantity) AS amount FROM app.ops_service WHERE booking_id = $1 AND resource_id = $2 AND supplier_id IS NULL AND status <> 'CANCELLED' AND NOT self_booked`, [g.booking_id, g.resource_id]);
    const ids = lines.map((l) => l.id);
    const paid = await sums(q, PAID_SQL, ids), requested = withRequested ? await sums(q, REQUESTED_SQL, ids) : new Map<string, number>();
    const open = lines.reduce((t, l) => t + Math.max(0, Number(l.amount) - (paid.get(l.id) ?? 0) - (requested.get(l.id) ?? 0)), 0);
    const paying = ids.reduce((t, id) => t + (want.get(id) ?? 0), 0);
    if (paying > 0.5 && paying > open - held + 0.5) throw new PayError(`${g.guide} đang giữ ${vnd(held)} của tour này${withRequested ? " (gồm tạm ứng đang đề nghị, thu hộ chờ xác nhận)" : ""} — trừ vào khoản này ở Quyết toán guide`);
  }
}

/** NCC hoàn tiền: không vượt số đã trả cho dịch vụ (kể cả khoản hoàn đang chờ xác nhận) */
export async function assertSupplierRefund(q: Query, serviceId: string, amount: number): Promise<void> {
  const [s] = await lockServices(q, [serviceId]);
  if (!s) throw new PayError("Dịch vụ không còn trên phiếu điều tour");
  const [r] = await q<{ n: number }>(
    `SELECT coalesce(sum(CASE WHEN kind = 'SUPPLIER_REFUND' THEN -amount WHEN needs_confirm THEN 0 ELSE amount END), 0) AS n FROM app.fin_txn
      WHERE ops_service_id = $1 AND kind IN ('SUPPLIER_PAY', 'GUIDE_SPEND', 'SUPPLIER_REFUND') AND voided_at IS NULL`, [serviceId]);
  if (amount > Number(r.n) + 0.5) throw new PayError(Number(r.n) > 0.5 ? `“${s.description}” mới trả ${vnd(Number(r.n))} — không hoàn quá số này` : `“${s.description}” chưa trả NCC đồng nào`);
}

/** Hoàn tiền khách: không vượt số khách đã trả (đã xác nhận), trừ các khoản hoàn và đề nghị hoàn còn mở */
export async function assertRefundable(q: Query, bookingId: string, want: { amount: number; currency: "VND" | "USD"; originalAmount?: number }, exceptRequestId?: string): Promise<void> {
  await lockBookings(q, [bookingId]);
  const rows = await q<{ amount: number; usd: number }>(
    `SELECT CASE WHEN kind = 'CUSTOMER_IN' THEN amount ELSE -amount END AS amount, CASE WHEN currency = 'USD' THEN coalesce(original_amount, 0) ELSE 0 END * CASE WHEN kind = 'CUSTOMER_IN' THEN 1 ELSE -1 END AS usd
       FROM app.fin_txn WHERE booking_id = $1 AND kind IN ('CUSTOMER_IN', 'CUSTOMER_REFUND') AND voided_at IS NULL AND NOT needs_confirm
     UNION ALL SELECT -p.amount, CASE WHEN p.currency = 'USD' THEN -coalesce(p.original_amount, 0) ELSE 0 END FROM app.payment_request p
      WHERE p.kind = 'REFUND' AND p.status IN ('PENDING', 'ORDERED') AND p.id IS DISTINCT FROM $2::uuid AND EXISTS (SELECT 1 FROM app.payment_request_line l WHERE l.request_id = p.id AND l.booking_id = $1)`,
    [bookingId, exceptRequestId ?? null],
  );
  const left = rows.reduce((t, r) => t + Number(r.amount), 0), usd = rows.reduce((t, r) => t + Number(r.usd), 0);
  // Khách trả USD thì hoàn đủ số USD đó được, dù tỷ giá lúc hoàn cao hơn lúc nhận
  if (want.currency === "USD" && (want.originalAmount ?? 0) <= usd + 0.005) return;
  if (want.amount > left + 0.5) throw new PayError(left > 0.5 ? `Khách mới trả ${usd > 0.5 && want.currency === "USD" ? `${usd.toLocaleString("en-US")} USD` : vnd(left)} (trừ phần đã / đang hoàn) — không hoàn quá số này` : "Không còn khoản nào khách đã trả để hoàn");
}

/**
 * Dịch vụ xoá hẳn được không: đã có giao dịch tiền (kể cả đã huỷ — giữ lịch sử quỹ) hoặc nằm trong đề nghị còn mở thì không.
 * Trả về id các dịch vụ phải giữ.
 */
export async function servicesWithMoney(q: Query, ids: string[]): Promise<Set<string>> {
  if (!ids.length) return new Set();
  await q("SELECT id FROM app.ops_service WHERE id = ANY($1::uuid[]) ORDER BY id FOR UPDATE", [ids]);
  const rows = await q<{ id: string }>(
    `SELECT ops_service_id AS id FROM app.fin_txn WHERE ops_service_id = ANY($1::uuid[])
     UNION SELECT l.ops_service_id FROM app.payment_request_line l JOIN app.payment_request r ON r.id = l.request_id
      WHERE l.ops_service_id = ANY($1::uuid[]) AND r.status IN ('PENDING', 'ORDERED')`,
    [ids],
  );
  return new Set(rows.map((r) => r.id));
}
