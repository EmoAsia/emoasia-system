"use server";

import { revalidatePath } from "next/cache";
import { PayError, txOrError } from "@/lib/data/pay-guard";
import { audit, db } from "@/lib/data/repo";
import { fromRow, updateRow } from "@/lib/data/rows";
import { sql } from "@/lib/data/sql";
import { assertTourMoney, settleView } from "@/lib/data/tour-settle";
import { notifySales } from "@/lib/data/trip-notify";
import { todayISO } from "@/lib/domain/dates";
import { isClosed } from "@/lib/domain/finance/reports";
import { isSettled } from "@/lib/domain/finance/settle";
import type { Booking } from "@/lib/domain/types";
import { canManageFinance } from "@/lib/rbac";
import { requireUser } from "@/lib/session";

const load = async (ids: string[]) => {
  const user = await requireUser();
  if (!canManageFinance(user)) return { user, error: "Chỉ Kế toán / Quản lý được quyết toán tour" };
  const d = await db(), want = new Set(ids.slice(0, 200));
  return { user, d, list: d.bookings.filter((b) => want.has(b.id)) };
};

/** Quyết toán (hoặc quyết toán lại): chụp lại lãi, hoa hồng theo sổ lúc này; hoa hồng đổi thì báo sales. Bảng lương kỳ sau tự bù trừ phần chênh */
export async function settleTours(ids: string[]): Promise<{ error?: string; count?: number }> {
  const { user, d, list, error } = await load(ids);
  if (!d || !list) return { error };
  if (!list.length) return { error: "Không tìm thấy booking" };
  const open = list.find((b) => !isClosed(b));
  if (open) return { error: `${open.bookingNo} chưa Hoàn tất tour — điều hành hoàn tất trước rồi mới quyết toán` };
  const today = todayISO();
  const rows = list.map((b) => ({ b, ...settleView(d, b, today) })).sort((x, y) => x.b.id.localeCompare(y.b.id));
  const res = await txOrError(await sql(), async (q) => {
    for (const { b, finance, close, commission } of rows) {
      // Vừa mở lại tour / người khác vừa quyết toán / vừa ghi thêm tiền → số tính ở trên không còn đúng
      const [row] = await q("SELECT * FROM app.booking WHERE id = $1 FOR UPDATE", [b.id]);
      const now = row && fromRow<Booking>(row);
      if (!now || !isClosed(now) || now.status !== b.status || !!now.settledAt !== !!b.settledAt) throw new PayError(`${b.bookingNo} vừa thay đổi — tải lại trang`);
      await assertTourMoney(q, b.id, finance);
      await updateRow(q, "booking", b.id, { settledAt: new Date(), settledById: user.id, closeSnapshot: JSON.stringify(close), commissionSnapshot: commission });
      const was = b.commissionSnapshot;
      if (was && Math.abs(commission.mainAmount - was.mainAmount) + Math.abs(commission.supportAmount - was.supportAmount) > 0.5)
        await notifySales(q, b, user, `${user.name} quyết toán tour ${b.bookingNo} — hoa hồng cập nhật theo số quyết toán`);
    }
  });
  if ("error" in res) return { error: res.error };
  for (const { b, close } of rows) await audit(user.id, "booking", b.id, "settled", { profit: close.profit, before: b.closeSnapshot?.profit, again: isSettled(b) || undefined });
  revalidatePath("/", "layout");
  return { count: rows.length };
}

/** Bỏ dấu quyết toán (bấm nhầm, còn phải đối chiếu lại); lãi, hoa hồng giữ số đã chụp tới lần quyết toán sau */
export async function unsettleTour(id: string): Promise<{ error?: string }> {
  const { user, list, error } = await load([id]);
  if (!list) return { error };
  const [row] = await (await sql()).query("UPDATE app.booking SET settled_at = NULL, settled_by_id = NULL WHERE id = $1 AND settled_at IS NOT NULL RETURNING id", [list[0]?.id ?? null]);
  if (!row) return { error: "Tour chưa quyết toán — tải lại trang" };
  await audit(user.id, "booking", id, "unsettled");
  revalidatePath("/", "layout");
  return {};
}
