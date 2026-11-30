import "server-only";
import { autoBookingStatus } from "../domain/auto-status";
import { todayISO } from "../domain/dates";
import { fromRow, insertRow, updateRow } from "./rows";
import { sql } from "./sql";
import type { Booking } from "../domain/types";

/** Việc chạy mỗi ngày (cron): tự chuyển trạng thái booking. Trả về số dòng đã đổi. */
export async function runDailyJobs(today = todayISO()) {
  const s = await sql();
  const rows = (await s.query("SELECT id, status, end_date FROM app.booking WHERE status = 'RECEIVED' AND end_date < $1::date", [today])).map((r) =>
    fromRow<Pick<Booking, "id" | "status" | "endDate">>(r),
  );
  let changed = 0;
  await s.tx(async (q) => {
    for (const b of rows) {
      const to = autoBookingStatus(b, today);
      if (!to) continue;
      await updateRow(q, "booking", b.id, { status: to });
      await insertRow(q, "audit_log", { entity: "booking", entityId: b.id, action: "status", detail: { from: b.status, to, auto: true } });
      changed++;
    }
  });
  return { bookingsDone: changed };
}
