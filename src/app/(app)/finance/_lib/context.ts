import "server-only";
import { notFound } from "next/navigation";
import { db } from "@/lib/data/repo";
import { todayISO } from "@/lib/domain/dates";
import { financeEnabled } from "@/lib/features";
import { can, canManageFinance, canManageFunds } from "@/lib/rbac";
import { requireUser } from "@/lib/session";
import type { User } from "@/lib/domain/types";

export type FinanceTab = "overview" | "txns" | "debts" | "tours" | "monthly" | "funds";

/** Ai thấy tab nào của Quản lý › Tài chính */
export function financeTabs(user: User, flag: boolean): FinanceTab[] {
  const tabs: FinanceTab[] = ["overview"];
  if (!flag) return tabs;
  if (canManageFinance(user)) tabs.push("txns");
  tabs.push("debts", "tours");
  if (can(user, "dashboard.company")) tabs.push("monthly");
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
  return { user, d, flag, tabs, today };
}
