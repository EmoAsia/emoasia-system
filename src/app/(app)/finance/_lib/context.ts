import "server-only";
import { notFound } from "next/navigation";
import { db } from "@/lib/data/repo";
import { todayISO } from "@/lib/domain/dates";
import { isAwaitingClose } from "@/lib/domain/finance/reports";
import { financeEnabled } from "@/lib/features";
import { can, canManageFinance, canManageFunds, canSeeBooking } from "@/lib/rbac";
import { requireUser } from "@/lib/session";
import type { User } from "@/lib/domain/types";

export type FinanceTab = "overview" | "txns" | "debts" | "tours" | "monthly" | "close" | "funds";

/** Ai thấy tab nào của Quản lý › Tài chính */
export function financeTabs(user: User, flag: boolean): FinanceTab[] {
  const tabs: FinanceTab[] = ["overview"];
  if (!flag) return tabs;
  if (canManageFinance(user)) tabs.push("txns");
  tabs.push("debts", "tours");
  if (can(user, "dashboard.company")) tabs.push("monthly");
  tabs.push("close");
  if (canManageFunds(user)) tabs.push("funds");
  return tabs;
}

/** Mở một tab Tài chính: kiểm tra quyền + cờ `finance` */
export async function financePage(tab: FinanceTab) {
  const user = await requireUser();
  if (!can(user, "finance.view_all")) notFound();
  const d = await db();
  const flag = financeEnabled(d.settings);
  const tabs = financeTabs(user, flag);
  if (!tabs.includes(tab)) notFound();
  const today = todayISO();
  const closeCount = d.bookings.filter((b) => canSeeBooking(user, b) && isAwaitingClose(b, today)).length;
  // Khoản chờ Kế toán xác nhận (badge ở tab Thu chi)
  const confirmCount = tabs.includes("txns") ? d.finTxns.filter((t) => !t.voidedAt && t.needsConfirm).length : 0;
  return { user, d, flag, tabs, today, closeCount, confirmCount };
}
