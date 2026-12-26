import "server-only";
import type { Query } from "./sql";

/** Ghi một phần thông số, giữ các phần khác; khoá dòng để hai người lưu cùng lúc không đè mất phần của nhau. Trả về giá trị cũ */
export async function patchSettings(q: Query, patch: (old: Record<string, unknown>) => Record<string, unknown>): Promise<Record<string, unknown>> {
  const row = (await q<{ value: Record<string, unknown> }>("SELECT value FROM app.setting WHERE id = 1 FOR UPDATE"))[0];
  const old = row?.value ?? {};
  await q("INSERT INTO app.setting (id, value) VALUES (1, $1) ON CONFLICT (id) DO UPDATE SET value = EXCLUDED.value", [JSON.stringify({ ...old, ...patch(old) })]);
  return old;
}
