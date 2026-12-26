import { monthPeriodKey } from "./domain/period";

/** Kiểu xem của trang danh sách, nằm trên địa chỉ (?view=board | calendar; không có = List) */
export type ListView = "list" | "board" | "calendar";

export const pickView = (v: string | string[] | undefined, allowed: readonly ListView[]): ListView =>
  allowed.find((x) => x === v) ?? "list";

/** Số thẻ tối đa mỗi cột Board gửi xuống trình duyệt — cột dài xem đủ ở List; số đếm / tổng lấy từ `totals` */
export const BOARD_LIMIT = 60;

/** Chia thẻ theo cột: 60 thẻ đầu mỗi cột + số đếm / tổng tiền của cả cột */
export function boardCols<T, C extends string>(rows: T[], ids: readonly C[], colOf: (r: T) => C | null, sort: (a: T, b: T, col: C) => number, value: (r: T) => number = () => 0) {
  const by = new Map<C, T[]>(ids.map((id) => [id, []]));
  for (const r of rows) {
    const c = colOf(r);
    if (c) by.get(c)?.push(r);
  }
  const cols = {} as Record<C, T[]>;
  const totals = {} as Record<C, { n: number; value: number }>;
  for (const [id, xs] of by) {
    totals[id] = { n: xs.length, value: xs.reduce((t, r) => t + value(r), 0) };
    cols[id] = xs.sort((a, b) => sort(a, b, id)).slice(0, BOARD_LIMIT);
  }
  return { cols, totals };
}

/** Đổi dòng thành thẻ — chỉ dựng cho các dòng sẽ gửi */
export const mapCols = <T, K, C extends string>(cols: Record<C, T[]>, card: (r: T) => K) =>
  Object.fromEntries(Object.entries<T[]>(cols).map(([id, xs]) => [id, xs.map(card)])) as Record<C, K[]>;

/**
 * Link sang danh sách lọc sẵn (DataTable đọc ?quick=&per=&pf=&f.<cột>=). Không nói tab thì mở Tất cả: tab mặc định của danh sách
 * bỏ sót booking đã về, request đã đóng nên số bấm vào sẽ không khớp.
 */
export function listHref(path: string, q: Record<string, string | undefined> = {}): string {
  return `${path}?${Object.entries({ tab: "all", ...q }).filter(([, v]) => v).map(([k, v]) => `${k}=${encodeURIComponent(v!)}`).join("&")}`;
}
/** Như `listHref`, chỉ các dòng có ngày `field` trong tháng */
export const monthHref = (path: string, month: string, field: string, q: Record<string, string | undefined> = {}) => listHref(path, { per: monthPeriodKey(month), pf: field, ...q });
