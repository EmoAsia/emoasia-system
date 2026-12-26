import { fold } from "@/lib/search-text";
import { diffDays } from "./dates";
import type { ID, ISODate, OpsService, ServiceCategory } from "./types";

/**
 * D24 — Booking form: bản chụp dịch vụ (không có giá) sales soạn cho điều hành.
 * Dòng nháp (`booking_form_item`) sales sửa thoải mái; "Gửi điều hành" / "Gửi cập nhật" chụp lại thành bản v1, v2…
 * (`booking_form_version.items`). Điều hành chỉ làm theo bản đã gửi; Phiếu điều tour nối dòng qua `ops_service.form_item_id`.
 */
export interface FormItem {
  id: ID;
  bookingId: ID;
  category: ServiceCategory;
  date?: ISODate;
  checkOut?: ISODate;
  /** Giờ đón / bắt đầu, "HH:MM" */
  startTime?: string;
  region?: string;
  description: string;
  detail?: string;
  /** Cùng nghĩa với ops_service.quantity (khách sạn = phòng × đêm) */
  quantity: number;
  note?: string;
  quoteLineId?: ID;
  sort: number;
  /** Sales bỏ dòng đã gửi → giữ lại để hiện "BỎ" tới lần gửi sau */
  removed?: boolean;
}

/** 1 dòng trong bản đã gửi */
export type FormSnap = Omit<FormItem, "bookingId" | "removed">;

export interface FormVersion {
  id: ID;
  bookingId: ID;
  version: number;
  items: FormSnap[];
  note?: string;
  /** Số khách lúc gửi (bản trước db/0170 trống) */
  adults?: number;
  children?: number;
  fromQuoteId?: ID;
  sentAt: string;
  sentById?: ID;
}

/** Trường so sánh giữa 2 bản (cũng là trường áp sang Phiếu điều tour) */
export const FORM_FIELDS = ["category", "date", "checkOut", "startTime", "region", "description", "detail", "quantity", "note"] as const;
export type FormField = (typeof FORM_FIELDS)[number];
export type FormValues = Pick<FormSnap, FormField>;

const norm = (k: FormField, v: unknown) => (k === "quantity" ? Number(v) || 0 : v === null || v === undefined ? undefined : String(v).trim() || undefined);

/** Trường khác nhau giữa 2 dòng */
export function changedFields(a: Partial<FormValues>, b: Partial<FormValues>): FormField[] {
  return FORM_FIELDS.filter((k) => norm(k, a[k]) !== norm(k, b[k]));
}
/** So với dòng sinh từ báo giá: báo giá không có giờ, giờ sales ghi thêm ở Booking form không phải là khác */
const changedFromQuote = (a: Partial<FormValues>, b: Partial<FormValues>) => changedFields(a, b).filter((k) => k !== "startTime");

/**
 * Đổi hẳn sang dịch vụ khác (loại hoặc tên): NCC, giá, mã đặt chỗ của dịch vụ cũ không còn đúng.
 * Chỉ sửa hoa thường, dấu, khoảng trắng thì vẫn là dịch vụ đó.
 */
export function otherService(old: Pick<FormValues, "category" | "description">, patch: Partial<FormValues>): boolean {
  const name = (v?: string) => fold(v ?? "").replace(/[^a-z0-9]+/g, " ").trim();
  return ("category" in patch && patch.category !== old.category) || ("description" in patch && name(patch.description) !== name(old.description));
}

/** Dòng nháp → dòng chụp (bỏ dòng đã bỏ), theo thứ tự hiển thị */
export function snapshotOf(items: FormItem[]): FormSnap[] {
  return sortForm(items.filter((x) => !x.removed)).map(({ bookingId: _b, removed: _r, ...x }) => ({ ...x, quantity: Number(x.quantity) || 0 }));
}

/** Thứ tự: ngày (trống cuối) → sort → tên */
export function sortForm<T extends Pick<FormSnap, "date" | "sort" | "description">>(xs: T[]): T[] {
  return [...xs].sort((a, b) => (a.date ?? "9").localeCompare(b.date ?? "9") || a.sort - b.sort || a.description.localeCompare(b.description));
}

export type FormChange = "NEW" | "CHANGED" | "REMOVED" | "SAME";
export interface FormDiffRow {
  kind: FormChange;
  item: FormSnap;
  /** Giá trị ở bản trước (CHANGED / REMOVED) */
  before?: FormSnap;
  fields: FormField[];
}
export interface FormDiff {
  rows: FormDiffRow[];
  counts: { added: number; changed: number; removed: number };
  /** Có thay đổi nào không */
  dirty: boolean;
}

/**
 * So 2 bản (bản trước có thể chưa có = chưa gửi lần nào → mọi dòng SAME, không nhãn).
 * Dòng bỏ nằm đúng chỗ cũ trong danh sách (theo ngày).
 */
export function diffForm(prev: FormSnap[] | undefined, next: FormSnap[]): FormDiff {
  if (!prev) return { rows: sortForm(next).map((item) => ({ kind: "SAME", item, fields: [] })), counts: { added: 0, changed: 0, removed: 0 }, dirty: next.length > 0 };
  const before = new Map(prev.map((x) => [x.id, x]));
  const ids = new Set(next.map((x) => x.id));
  const rows: FormDiffRow[] = next.map((item) => {
    const old = before.get(item.id);
    if (!old) return { kind: "NEW", item, fields: [] };
    const fields = changedFields(old, item);
    return fields.length ? { kind: "CHANGED", item, before: old, fields } : { kind: "SAME", item, fields: [] };
  });
  for (const old of prev) if (!ids.has(old.id)) rows.push({ kind: "REMOVED", item: old, before: old, fields: [] });
  const sorted = sortForm(rows.map((r) => ({ ...r, date: r.item.date, sort: r.item.sort, description: r.item.description }))).map(({ date: _d, sort: _s, description: _x, ...r }) => r as FormDiffRow);
  const counts = {
    added: rows.filter((r) => r.kind === "NEW").length,
    changed: rows.filter((r) => r.kind === "CHANGED").length,
    removed: rows.filter((r) => r.kind === "REMOVED").length,
  };
  return { rows: sorted, counts, dirty: counts.added + counts.changed + counts.removed > 0 };
}

/** "2 đổi · 1 mới · 1 bỏ" */
export function diffSummary(c: FormDiff["counts"]): string {
  return [c.changed && `${c.changed} đổi`, c.added && `${c.added} mới`, c.removed && `${c.removed} bỏ`].filter(Boolean).join(" · ") || "không đổi";
}

/** Dòng của phiếu đổi hẳn sang dịch vụ khác → điều hành chọn lại NCC, giá */
export const CLEARED_PAYEE = {
  supplierId: null, resourceId: null, supplierName: null, contactInfo: null, driverInfo: null, bookingRef: null, productId: null, unitPrice: 0,
  vat: null, holdUntil: null, depositDue: null, supplierNote: null, supplierRequestId: null, reconfirmedAt: null,
} as const;

/** Giá trị chụp lên Phiếu điều tour khi đổi (lưu ở `pending_detail`) */
export type PendingDetail = Partial<FormValues> & { version: number };

export interface OpsSyncPlan {
  /** Dòng chưa đặt (PENDING): cập nhật thẳng */
  update: { id: ID; patch: Partial<FormValues> }[];
  /** Dòng mới → thêm dòng PENDING */
  insert: FormSnap[];
  /** Dòng chưa đặt bị bỏ → xoá khỏi phiếu */
  remove: ID[];
  /** Dòng đã gửi NCC / đặt / trả tiền bị đổi → Cần đổi */
  change: { id: ID; detail: PendingDetail }[];
  /** Đang Cần đổi nhưng bản mới quay về đúng giá trị đã đặt → bỏ nhãn */
  settled: ID[];
  /** Dòng đã gửi NCC / đặt / trả tiền bị bỏ → Cần huỷ */
  cancel: ID[];
}

/**
 * Áp 1 bản đã gửi lên Phiếu điều tour (D24 — bảng "Phiếu điều tour khi nhận bản mới").
 * `prev` = bản gửi trước (nếu có): chỉ áp trường thực sự đổi giữa 2 bản, để không ghi đè chỉnh sửa riêng của điều hành.
 * Chưa có bản trước (gửi lần đầu): so thẳng với dòng phiếu (sinh lúc chốt).
 * `services` = dòng Phiếu điều tour của booking. Dòng có `paid` (đã trả tiền hoặc đang đề nghị thanh toán) coi như đã đặt.
 */
export function planOpsSync(next: FormSnap[], prev: FormSnap[] | undefined, services: OpsService[], version: number, paid: Set<ID> = new Set()): OpsSyncPlan {
  const plan: OpsSyncPlan = { update: [], insert: [], remove: [], change: [], settled: [], cancel: [] };
  const byItem = new Map(services.filter((s) => s.formItemId && s.category !== "CANCELLATION" && s.status !== "CANCELLED").map((s) => [s.formItemId!, s]));
  const before = new Map((prev ?? []).map((x) => [x.id, x]));
  const booked = (s: OpsService) => s.status !== "PENDING" || paid.has(s.id);
  for (const item of next) {
    const s = byItem.get(item.id);
    if (!s) {
      // Điều hành đã huỷ / xoá dòng này: chỉ thêm lại khi sales thực sự đổi nó ở bản mới (không thì mỗi lần gửi lại mọc ra)
      const old = before.get(item.id);
      if (!old || changedFields(old, item).length) plan.insert.push(item);
      continue;
    }
    const base: Partial<FormValues> = before.get(item.id) ?? pick(s);
    const fields = changedFields(base, item);
    if (fields.length === 0) continue;
    const patch = Object.fromEntries(fields.map((k) => [k, item[k]])) as Partial<FormValues>;
    if (booked(s)) {
      // Bản trước còn "Cần đổi" chưa xử lý: gộp thay đổi cũ + mới (không thì mất phần của bản trước); trùng giá trị đang đặt thì bỏ
      const waiting = s.pendingAction === "CHANGE" ? ((s.pendingDetail ?? {}) as Partial<FormValues>) : {};
      const all = { ...pick(s), ...Object.fromEntries(FORM_FIELDS.filter((k) => k in waiting).map((k) => [k, waiting[k]])), ...patch };
      const left = s.pendingAction === "CHANGE" ? changedFields(pick(s), all) : fields;
      if (left.length) plan.change.push({ id: s.id, detail: { ...Object.fromEntries(left.map((k) => [k, all[k]])), version } as PendingDetail });
      else plan.settled.push(s.id);
    }
    else plan.update.push({ id: s.id, patch });
  }
  const ids = new Set(next.map((x) => x.id));
  for (const [itemId, s] of byItem) {
    if (ids.has(itemId)) continue;
    if (booked(s)) plan.cancel.push(s.id);
    else plan.remove.push(s.id);
  }
  return plan;
}

function pick(s: OpsService): FormValues {
  return { category: s.category, date: s.date, checkOut: s.checkOut, startTime: s.startTime, region: s.region, description: s.description, detail: s.detail, quantity: Number(s.quantity) || 0, note: s.note };
}

/** Dòng Phiếu điều tour (sinh từ báo giá) → dòng Booking form tương ứng (không giá) */
export function formItemFromService(s: Pick<OpsService, FormField | "quoteLineId">, sort: number): Omit<FormSnap, "id"> {
  return {
    category: s.category, date: s.date, checkOut: s.checkOut, startTime: s.startTime, region: s.region, description: s.description, detail: s.detail,
    quantity: Number(s.quantity) || 0, note: s.note, quoteLineId: s.quoteLineId, sort,
  };
}

type RowKey = { category: string; description: string; date?: string };
/**
 * Ghép dòng mới ↔ dòng cũ cùng loại + tên: trùng ngày trước, còn lại ghép ngày gần nhất. Thêm / bớt một ngày giữa tour thì các dòng
 * phía sau là "đổi ngày", không phải bỏ một loạt rồi thêm một loạt (điều hành sẽ mất NCC, giá, chỗ đã đặt).
 */
function matchRows<O extends RowKey>(old: O[], next: RowKey[]): (O | undefined)[] {
  const name = (x: RowKey) => `${x.category}|${x.description.trim().toLowerCase()}`;
  const used = new Set<O>();
  const out: (O | undefined)[] = next.map((n) => {
    const hit = old.find((x) => !used.has(x) && name(x) === name(n) && (x.date ?? "") === (n.date ?? ""));
    if (hit) used.add(hit);
    return hit;
  });
  const gap = (x: RowKey, n: RowKey) => (x.date && n.date ? Math.abs(diffDays(x.date, n.date)) : 9999);
  const pairs = next.flatMap((n, i) => (out[i] ? [] : old.filter((x) => !used.has(x) && name(x) === name(n)).map((x) => ({ i, x, gap: gap(x, n) }))));
  for (const p of pairs.sort((a, b) => a.gap - b.gap || a.i - b.i)) {
    if (out[p.i] || used.has(p.x)) continue;
    out[p.i] = p.x;
    used.add(p.x);
  }
  return out;
}

/**
 * Đổi revision chính → Booking form cập nhật theo dịch vụ của revision mới:
 * dòng sinh từ báo giá cũ ghép với dòng mới (`matchRows`, giữ id, đổi ngày / SL / chi tiết…), không ghép được → bỏ;
 * dòng mới không ghép được → thêm. Dòng sales tự thêm (không từ báo giá) giữ nguyên.
 */
export function planFormFromQuote(current: FormItem[], incoming: Omit<FormSnap, "id" | "sort">[]): {
  update: { id: ID; patch: Partial<FormValues> & { quoteLineId?: ID } }[];
  add: Omit<FormSnap, "id" | "sort">[];
  remove: ID[];
} {
  const live = current.filter((x) => !x.removed && x.quoteLineId);
  const hits = matchRows(live, incoming);
  const used = new Set(hits);
  return {
    update: incoming.flatMap((n, i) => {
      const hit = hits[i];
      return hit ? [{ id: hit.id, patch: { ...Object.fromEntries(changedFromQuote(hit, n).map((k) => [k, n[k]])), quoteLineId: n.quoteLineId } }] : [];
    }),
    add: incoming.filter((_, i) => !hits[i]),
    remove: live.filter((x) => !used.has(x)).map((x) => x.id),
  };
}

/**
 * Tính giá của booking: dịch vụ hiện tại (sinh từ báo giá) so với bản Booking form đã gửi điều hành gần nhất —
 * dòng nào mới, đổi, dòng gửi rồi giờ không còn (cần huỷ). Ghép như planFormFromQuote.
 * Chưa gửi lần nào → null.
 */
export function diffQuoteVsSent(sent: FormSnap[] | undefined, incoming: Omit<FormSnap, "id" | "sort">[]): {
  kinds: ("NEW" | "CHANGED" | "SAME")[];
  removed: FormSnap[];
  counts: { added: number; changed: number; removed: number };
} | null {
  if (!sent) return null;
  const hits = matchRows(sent, incoming);
  const used = new Set(hits);
  const kinds = incoming.map((n, i) => (!hits[i] ? ("NEW" as const) : changedFromQuote(hits[i]!, n).length ? ("CHANGED" as const) : ("SAME" as const)));
  const removed = sent.filter((x) => !used.has(x));
  return { kinds, removed, counts: { added: kinds.filter((k) => k === "NEW").length, changed: kinds.filter((k) => k === "CHANGED").length, removed: removed.length } };
}
