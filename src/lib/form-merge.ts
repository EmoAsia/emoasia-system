import type { z } from "zod";

/** Ô `ActionDialog` gửi kèm mọi form: giá trị các ô lúc mở hộp thoại (JSON) */
export const OPENED = "__opened";

const text = (x: unknown) => (x === true ? "on" : x === false || x == null ? "" : String(x).trim().replace(/\s+/g, " "));
const same = (a: unknown, b: unknown) => text(a) === text(b);
const show = (x: unknown) => {
  const s = text(x).replace(/^(\d{4})-(\d{2})-(\d{2})$/, "$3/$2/$1");
  return s ? `thành “${s.length > 60 ? `${s.slice(0, 60)}…` : s}”` : "thành trống";
};

/**
 * Form mở từ trước rồi mới Lưu không được xoá thay đổi của người khác. `now` = giá trị mới nhất trong DB, cùng tên trường với form:
 * ô người dùng không sửa → lấy theo `now` (sửa `v` tại chỗ); ô mình sửa mà người khác cũng vừa sửa → trả lỗi ở ô đó, không đè.
 * Form không gửi kèm giá trị lúc mở (kết nối AI, test) → không đụng gì.
 */
export function keepNewer<T extends object>(form: FormData, schema: z.ZodTypeAny, v: T, now: Partial<Record<keyof T, unknown>>): { error: string; fieldErrors: Record<string, string> } | undefined {
  const sent = form.get(OPENED);
  if (typeof sent !== "string") return undefined;
  let raw: Record<string, unknown>;
  try { raw = JSON.parse(sent); } catch { return undefined; }
  // Ô cũ sai định dạng (dữ liệu import) → coi như ô người dùng đang sửa
  let was = schema.safeParse(raw);
  if (!was.success) was = schema.safeParse({ ...raw, ...Object.fromEntries(was.error.issues.map((i) => [i.path[0], form.get(String(i.path[0])) ?? undefined])) });
  if (!was.success) return undefined;
  const before = was.data as Record<string, unknown>;
  const errors: Record<string, string> = {};
  for (const k of Object.keys(now) as (keyof T & string)[]) {
    const theirs = !same(now[k], before[k]) && !same(now[k], raw[k]);
    if (!theirs || same(now[k], v[k])) continue;
    if (same(v[k], before[k])) v[k] = now[k] as T[typeof k];
    else errors[k] = `Người khác vừa đổi ${show(now[k])}`;
  }
  const said = Object.values(errors);
  // Nói luôn giá trị mới trong câu báo chung: nhiều form không có chỗ hiện lỗi từng ô
  return said.length ? { error: `Chưa lưu. ${said.join(". ")}. Đóng và mở lại form để sửa trên bản mới`, fieldErrors: errors } : undefined;
}

/** Lấy các trường của `row` cho `keepNewer` */
export const pickOf = <R extends object, K extends keyof R>(row: R, keys: readonly K[]) => Object.fromEntries(keys.map((k) => [k, row[k]])) as Pick<R, K>;
