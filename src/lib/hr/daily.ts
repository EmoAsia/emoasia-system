import "server-only";
import { diffDays, fmtDate, fmtMonth } from "../domain/dates";
import { expiryOf, hasChoice, satDeadline, saturdayPlan, shiftDay, shiftMonth } from "./calendar";
import { MAX_FIXED_TERMS, contractAlert, fixedTerms, lastLabor, type ContractSettings } from "./contract";
import { loadContracts } from "./contract-data";
import { isEmployed } from "./domain";
import { bookOf, leaveLeft } from "./leave";
import { remindOnce } from "./notify";
import { encryptOldAccounts } from "./private";
import { payrollTeam } from "./payroll-daily";
import { hrSql, loadAdjustments, loadCalendar, loadEmployees, loadLeaves } from "./repo";
import { fillSaturdays } from "./schedule-data";

/** Nhắc trước hạn bấy nhiêu ngày, rồi nhắc lại đúng hạn */
const REMIND_BEFORE = 3;

/** Nhắc Quản lý: sắp hết thử việc mà chưa ký hợp đồng lao động, hợp đồng sắp hết hạn. Mỗi mốc một lần, cron lỡ thì hôm sau nhắc bù */
export async function runContractDaily(today: string): Promise<void> {
  await (await hrSql()).tx(async (q) => {
    await encryptOldAccounts(q);
    const contracts = await loadContracts(q), { managers } = await payrollTeam(q);
    const [s] = await q<{ c: ContractSettings | null }>("SELECT value -> 'contract' AS c FROM app.setting WHERE id = 1");
    for (const e of await loadEmployees(q)) {
      const alert = contractAlert(e, contracts, today, s?.c ?? {}), last = lastLabor(contracts, e.id);
      if (!alert) continue;
      const text = !last ? `${e.fullName} hết thử việc ${fmtDate(e.probationEnd)}: báo kết quả và ký hợp đồng lao động`
        : `Hợp đồng ${last.number} của ${e.fullName} hết hạn ${fmtDate(last.endDate)}${fixedTerms(contracts, e.id) >= MAX_FIXED_TERMS ? `. Đã ký ${fixedTerms(contracts, e.id)} lần xác định thời hạn, ký tiếp phải là không xác định thời hạn` : ""}`;
      for (const m of managers) await remindOnce(q, m, text, `/hr/employees?hd=${e.id}`);
    }
  });
}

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
