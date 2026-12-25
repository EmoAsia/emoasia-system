import "server-only";
import type { Query, Sql } from "./sql";

/**
 * Giữ từng bảng dữ liệu vận hành trong bộ nhớ server, chỉ đọc lại bảng có thay đổi (trigger ghi app.data_change — db/0165).
 * Mỗi lần gọi tốn 1 truy vấn nhỏ hỏi phiên bản, nên vẫn luôn thấy dữ liệu vừa ghi (kể cả ghi từ server khác, từ SQL tay).
 * Phiên bản đọc TRƯỚC dữ liệu: có người ghi chen giữa thì dữ liệu mới hơn phiên bản, lần sau đọc lại thôi, không bao giờ cũ.
 */
interface Entry { v: string; data: Promise<unknown> }
const caches = new WeakMap<Sql, Map<string, Entry>>();

/** Phiên bản từng bảng; undefined = chưa có bảng data_change (migration chưa chạy) → không cache */
export async function tableVersions(q: Query): Promise<Map<string, string> | undefined> {
  try {
    const rows = await q<{ tbl: string; v: string }>("SELECT tbl, count(*) || '.' || sum(id) AS v FROM app.data_change GROUP BY tbl");
    return new Map(rows.map((r) => [r.tbl, r.v]));
  } catch {
    return undefined;
  }
}

/** Đọc 1 bảng qua bộ nhớ. `versions` undefined → đọc thẳng */
export function cachedTable<T>(s: Sql, versions: Map<string, string> | undefined, table: string, load: () => Promise<T>): Promise<T> {
  if (!versions) return load();
  let m = caches.get(s);
  if (!m) caches.set(s, (m = new Map()));
  const v = versions.get(table) ?? "0", hit = m.get(table);
  if (hit?.v === v) return hit.data as Promise<T>;
  const data = load().then(freezeInDev(s));
  const e: Entry = { v, data };
  m.set(table, e);
  data.catch(() => { if (m.get(table) === e) m.delete(table); });
  return data;
}

/** Dữ liệu dùng chung giữa các request: local / test đóng băng để lộ ngay chỗ lỡ sửa trực tiếp */
export const freezeInDev = (s: Sql) => <T,>(x: T): T => (process.env.NODE_ENV !== "production" || s.kind === "pglite" ? deepFreeze(x) : x);

function deepFreeze<T>(x: T): T {
  if (x && typeof x === "object" && !Object.isFrozen(x) && !(x instanceof Date)) {
    Object.freeze(x);
    for (const v of Object.values(x)) deepFreeze(v);
  }
  return x;
}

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
