import "server-only";
import { diffDays, fmtDate, fmtMonth } from "../domain/dates";
import { expiryOf, hasChoice, satDeadline, saturdayPlan, shiftDay, shiftMonth } from "./calendar";
import { isEmployed } from "./domain";
import { bookOf, leaveLeft } from "./leave";
import { remindOnce } from "./notify";
import { hrSql, loadAdjustments, loadCalendar, loadEmployees, loadLeaves } from "./repo";
import { fillSaturdays } from "./schedule-data";

/** Nhắc trước hạn bấy nhiêu ngày, rồi nhắc lại đúng hạn */
const REMIND_BEFORE = 3;

/** Việc nhân sự mỗi ngày: nhắc đăng ký thứ 7, xếp cho người chưa đăng ký khi vào tháng, nhắc phép năm cũ sắp hết hạn */
export async function runHrDaily(today: string): Promise<void> {
  await (await hrSql()).tx(async (q) => {
    const month = today.slice(0, 7), next = shiftMonth(month, 1);
    await fillSaturdays(q, month, today);
    const cal = await loadCalendar(q), working = (await loadEmployees(q)).filter((e) => e.userId && isEmployed(e, today));

    const deadline = satDeadline(cal.settings, next);
    if (today === deadline || today === shiftDay(deadline, -REMIND_BEFORE)) for (const e of working) {
      const p = saturdayPlan(cal, e, next);
      if (hasChoice(p) && !p.picked) await remindOnce(q, e.userId, `${today === deadline ? "Hôm nay là hạn" : `Trước ${fmtDate(deadline)}`}: đăng ký ${p.need} thứ 7 đi làm tháng ${fmtMonth(next)}`, "/hr");
    }

    // Phép năm cũ: đầu tháng trước tháng hết hạn, đầu tháng hết hạn, ngày 15 tháng hết hạn
    const year = Number(today.slice(0, 4)), expiry = expiryOf(cal.settings, year), last = expiry.slice(0, 7);
    if ([`${shiftMonth(last, -1)}-01`, `${last}-01`, `${last}-15`].includes(today)) {
      const leaves = await loadLeaves(q), adjustments = await loadAdjustments(q);
      for (const e of working) {
        // Đơn đã duyệt tới hạn cũng tính là đã dùng
        const { old } = leaveLeft(cal, bookOf(e, leaves, adjustments), expiry);
        if (old > 0) await remindOnce(q, e.userId, `Còn ${String(old).replace(".", ",")} ngày phép năm ${year - 1}, hết hạn sau ${diffDays(today, expiry)} ngày (${fmtDate(expiry)})`, "/hr");
      }
    }
  });
}
