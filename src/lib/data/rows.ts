import type { Query, Row } from "./sql";

/** Bảng và tên cột: camelCase (domain) ↔ snake_case (DB) */
export type Table =
  | "app_user" | "request" | "follow_up" | "document_link" | "booking" | "traveller" | "booking_flight"
  | "ops_service" | "payment_request" | "payment_request_line" | "booking_form_item" | "booking_form_version" | "ops_log" | "kpi_tier" | "audit_log" | "internal_note" | "customer" | "notification" | "message_template" | "message_log" | "email_log" | "supplier" | "product" | "product_price" | "quote" | "quote_day" | "quote_line" | "content_block" | "quote_block" | "supplier_request" | "resource" | "resource_assignment"
  | "customer_invoice" | "fin_account" | "fin_category" | "fin_txn"
  | "supplier_product" | "supplier_contact" | "supplier_bank_account" | "supplier_contract"
  | "tour_product" | "tour_product_day" | "tour_product_line" | "tour_product_block" | "city"
  | "transport_route" | "transport_tariff" | "toll_segment" | "transport_holiday"
  | "import_batch" | "integration_channel" | "chat_event" | "chat_conversation" | "chat_message";

const TO_SNAKE: Record<string, string> = { landTourVN: "land_tour_vn" };
const TO_CAMEL: Record<string, string> = { land_tour_vn: "landTourVN" };

/** Tên cột đưa thẳng vào câu SQL → chỉ nhận chữ / số / gạch dưới (chặn khoá lạ khi object lỡ đến từ client) */
export const snake = (k: string) => {
  if (!/^[A-Za-z][A-Za-z0-9_]*$/.test(k)) throw new Error("Tên cột không hợp lệ");
  return TO_SNAKE[k] ?? k.replace(/[A-Z]/g, (m) => `_${m.toLowerCase()}`);
};
/** Nhớ kết quả: mỗi trang đổi tên cột cho vài trăm nghìn ô, tên cột chỉ vài trăm */
const camelOf = new Map<string, string>(Object.entries(TO_CAMEL));
export const camel = (k: string) => {
  let v = camelOf.get(k);
  if (v === undefined) camelOf.set(k, (v = k.replace(/_([a-z0-9])/g, (_, c: string) => c.toUpperCase())));
  return v;
};

/** Dòng DB → object domain: đổi tên cột, null → undefined */
export function fromRow<T>(r: Row): T {
  const o: Row = {};
  for (const [k, v] of Object.entries(r)) if (v !== null && v !== undefined) o[camel(k)] = v;
  return o as T;
}

const isObj = (v: unknown) => !!v && typeof v === "object" && !(v instanceof Date);
/** Object, mảng chứa object → jsonb. Mảng chữ / số giữ nguyên (cột text[]); mảng chữ cho cột jsonb thì nơi gọi tự JSON.stringify */
function toParam(v: unknown) {
  return isObj(v) && (!Array.isArray(v) || v.some(isObj)) ? JSON.stringify(v) : v;
}

/** INSERT 1 dòng, trả về id. Bỏ qua trường undefined. */
export async function insertRow(q: Query, table: Table, obj: Record<string, unknown>): Promise<string> {
  const entries = Object.entries(obj).filter(([, v]) => v !== undefined);
  const cols = entries.map(([k]) => `"${snake(k)}"`).join(", ");
  const ph = entries.map((_, i) => `$${i + 1}`).join(", ");
  const rows = await q<{ id: string }>(`INSERT INTO app.${table} (${cols}) VALUES (${ph}) RETURNING id`, entries.map(([, v]) => toParam(v)));
  return rows[0].id;
}

/** INSERT nhiều dòng (cùng tập cột) */
export async function insertMany(q: Query, table: Table, objs: Record<string, unknown>[]) {
  if (objs.length === 0) return;
  const keys = [...new Set(objs.flatMap((o) => Object.keys(o).filter((k) => o[k] !== undefined)))];
  for (let i = 0; i < objs.length; i += 200) {
    const chunk = objs.slice(i, i + 200);
    const params: unknown[] = [];
    const values = chunk.map((o) => `(${keys.map((k) => { params.push(o[k] === undefined ? null : toParam(o[k])); return `$${params.length}`; }).join(", ")})`);
    await q(`INSERT INTO app.${table} (${keys.map((k) => `"${snake(k)}"`).join(", ")}) VALUES ${values.join(", ")}`, params);
  }
}

/** UPDATE theo id. Giá trị undefined → bỏ qua; null → set NULL. */
export async function updateRow(q: Query, table: Table, id: string, patch: Record<string, unknown>) {
  const entries = Object.entries(patch).filter(([, v]) => v !== undefined);
  if (entries.length === 0) return;
  const sets = entries.map(([k], i) => `"${snake(k)}" = $${i + 2}`).join(", ");
  await q(`UPDATE app.${table} SET ${sets} WHERE id = $1`, [id, ...entries.map(([, v]) => toParam(v))]);
}

/** Chuyển các trường optional rỗng thành null để UPDATE xoá được giá trị cũ */
export function nullify<T extends Record<string, unknown>>(o: T, keys: (keyof T)[]): T {
  const r = { ...o } as Record<string, unknown>;
  for (const k of keys) if (r[k as string] === undefined) r[k as string] = null;
  return r as T;
}
