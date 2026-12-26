import "server-only";
import { saleLock } from "../domain/booking-state";
import type { Booking } from "../domain/types";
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

/** Khoá booking rồi kiểm lại còn được đổi giá bán / chương trình chính không (điều hành vừa Hoàn tất tour, ai đó vừa huỷ). Gọi trước mọi lần ghi giá bán */
export async function assertSaleOpen(q: Query, bookingId: string): Promise<void> {
  const [b] = await q<Pick<Booking, "status" | "opsStatus">>(`SELECT status, ops_status AS "opsStatus" FROM app.booking WHERE id = $1 FOR UPDATE`, [bookingId]);
  const lock = b ? saleLock(b) : "Không tìm thấy booking";
  if (lock) throw new PayError(lock);
}

const vnd = (n: number) => `${Math.round(Math.max(0, n)).toLocaleString("vi-VN")}đ`;

/**
 * Khoá các dịch vụ rồi tính lại số còn phải trả ngay trong transaction ghi tiền. Bắt buộc gọi trước mọi lần ghi
 * SUPPLIER_PAY / GUIDE_SPEND / tạo đề nghị: số đọc từ `db()` đầu request có thể đã cũ (hai người cùng bấm,
 * đã trả thẳng khi đề nghị còn mở, dịch vụ vừa bị huỷ / giảm giá).
 * `withRequested`: trừ thêm phần đang nằm trong đề nghị còn mở. `evenCancelled`: dịch vụ đã huỷ nhưng tiền đã đi, vẫn cho ghi.
 */
export async function assertPayable(q: Query, items: { serviceId: string; amount: number }[], opts: { withRequested?: boolean; evenCancelled?: boolean } = {}): Promise<void> {
  const want = new Map<string, number>();
  for (const i of items) want.set(i.serviceId, (want.get(i.serviceId) ?? 0) + i.amount);
  const ids = [...want.keys()].sort();
  if (!ids.length) return;
  const rows = await q<{ id: string; description: string; status: string; amount: number }>(
    "SELECT id, description, status, (unit_price * quantity) AS amount FROM app.ops_service WHERE id = ANY($1::uuid[]) ORDER BY id FOR UPDATE",
    [ids],
  );
  const byId = new Map(rows.map((r) => [r.id, r]));
  const sum = async (text: string) => new Map((await q<{ id: string; n: number }>(text, [ids])).map((r) => [r.id, Number(r.n)]));
  const paid = await sum("SELECT ops_service_id AS id, sum(amount) AS n FROM app.fin_txn WHERE ops_service_id = ANY($1::uuid[]) AND kind IN ('SUPPLIER_PAY', 'GUIDE_SPEND') AND voided_at IS NULL GROUP BY 1");
  const requested = opts.withRequested
    ? await sum("SELECT l.ops_service_id AS id, sum(l.amount) AS n FROM app.payment_request_line l JOIN app.payment_request r ON r.id = l.request_id WHERE l.ops_service_id = ANY($1::uuid[]) AND r.status IN ('PENDING', 'ORDERED') GROUP BY 1")
    : new Map<string, number>();
  for (const [id, amount] of want) {
    const s = byId.get(id);
    if (!s) throw new PayError("Có dịch vụ đã bị xoá khỏi phiếu điều tour — từ chối đề nghị này hoặc tải lại trang");
    if (s.status === "CANCELLED" && opts.evenCancelled) continue;
    if (s.status === "CANCELLED") throw new PayError(`“${s.description}” đã huỷ — không trả được (phí huỷ ghi ở dòng Phí huỷ)`);
    const left = Number(s.amount) - (paid.get(id) ?? 0) - (requested.get(id) ?? 0);
    if (amount > left + 0.5) throw new PayError(left > 0.5 ? `“${s.description}” chỉ còn ${vnd(left)} ${opts.withRequested ? "chưa đề nghị" : "chưa trả"}` : `“${s.description}” ${opts.withRequested && (requested.get(id) ?? 0) > 0 ? "đã có đề nghị thanh toán đủ" : "đã trả đủ"}`);
  }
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
