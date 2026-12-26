const indexes = new WeakMap<object, Map<string, Map<unknown, unknown[]>>>();
/** Gom dòng theo 1 cột, nhớ theo chính mảng đó: tra theo booking không phải quét lại cả bảng cho từng booking */
export function indexBy<T extends object, K extends keyof T & string>(rows: readonly T[], key: K): Map<T[K], T[]> {
  let byKey = indexes.get(rows);
  if (!byKey) indexes.set(rows, (byKey = new Map()));
  let m = byKey.get(key) as Map<T[K], T[]> | undefined;
  if (!m) {
    m = new Map();
    for (const r of rows) {
      const xs = m.get(r[key]);
      if (xs) xs.push(r);
      else m.set(r[key], [r]);
    }
    byKey.set(key, m as Map<unknown, unknown[]>);
  }
  return m;
}
/** Các dòng của 1 khoá (không có → mảng rỗng). Không sửa mảng trả về. */
export const rowsOf = <T extends object, K extends keyof T & string>(rows: readonly T[], key: K, id: T[K]): T[] => indexBy(rows, key).get(id) ?? [];
