/**
 * Gửi danh sách dài xuống client component dạng cột (vài nghìn dòng × vài chục trường): tên trường 1 lần, cột mọi dòng giống nhau
 * gửi 1 giá trị, cột ít giá trị lặp lại (trạng thái, tên sales, nguồn…) gửi bảng tra + chỉ số.
 * Client dựng lại đối tượng bằng `unpackRows` — giá trị giữ nguyên (kể cả null / undefined).
 */
type Col = { c: unknown } | { d: unknown[]; i: number[] } | { v: unknown[] };
export interface PackedRows<T> {
  n: number;
  keys: (keyof T & string)[];
  cols: Col[];
}

function packCol(vals: unknown[]): Col {
  const seen = new Map<unknown, number>();
  let long = 0;
  for (const v of vals) {
    // Mảng / đối tượng: gửi thẳng (so theo tham chiếu không gom được)
    if (v !== null && typeof v === "object") return { v: vals };
    if (!seen.has(v)) seen.set(v, seen.size);
    if (typeof v === "string" && v.length > 3) long++;
  }
  if (seen.size === 1) return { c: vals[0] };
  // Bảng tra chỉ có lợi với chữ dài lặp nhiều; số / cờ gửi thẳng đã ngắn
  if (long * 2 > vals.length && seen.size * 4 <= vals.length) return { d: [...seen.keys()], i: vals.map((v) => seen.get(v)!) };
  return { v: vals };
}

export function packRows<T extends object>(rows: T[]): PackedRows<T> {
  const keys = [...new Set(rows.flatMap((r) => Object.keys(r)))] as (keyof T & string)[];
  return { n: rows.length, keys, cols: keys.map((k) => packCol(rows.map((r) => r[k]))) };
}

const unpacked = new WeakMap<object, unknown[]>();

/** Dựng lại đối tượng (nhớ theo gói — gọi nhiều lần với cùng gói không tốn thêm) */
export function unpackRows<T>(p: PackedRows<T>): T[] {
  const hit = unpacked.get(p);
  if (hit) return hit as T[];
  const out = Array.from({ length: p.n }, () => ({}) as T);
  p.keys.forEach((k, ci) => {
    const col = p.cols[ci];
    for (let r = 0; r < p.n; r++) {
      const v = "v" in col ? col.v[r] : "d" in col ? col.d[col.i[r]] : col.c;
      if (v !== undefined) out[r][k] = v as T[typeof k];
    }
  });
  unpacked.set(p, out);
  return out;
}
