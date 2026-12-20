/**
 * Gửi danh sách dài xuống client component dạng cột: tên trường 1 lần, mỗi dòng là mảng giá trị
 * (danh sách vài nghìn dòng × vài chục trường — lặp tên trường chiếm phần lớn dung lượng trang).
 * Client dựng lại đối tượng bằng `unpackRows` — giá trị giữ nguyên (kể cả null / undefined).
 */
export interface PackedRows<T> {
  keys: (keyof T & string)[];
  rows: unknown[][];
}

export function packRows<T extends object>(rows: T[]): PackedRows<T> {
  const keys = [...new Set(rows.flatMap((r) => Object.keys(r)))] as (keyof T & string)[];
  return { keys, rows: rows.map((r) => keys.map((k) => r[k])) };
}

const unpacked = new WeakMap<object, unknown[]>();

/** Dựng lại đối tượng (nhớ theo gói — gọi nhiều lần với cùng gói không tốn thêm) */
export function unpackRows<T>(p: PackedRows<T>): T[] {
  const hit = unpacked.get(p);
  if (hit) return hit as T[];
  const out = p.rows.map((vals) => {
    const o = {} as T;
    p.keys.forEach((k, i) => {
      if (vals[i] !== undefined) o[k] = vals[i] as T[typeof k];
    });
    return o;
  });
  unpacked.set(p, out);
  return out;
}
