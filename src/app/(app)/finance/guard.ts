import "server-only";
import { notFound } from "next/navigation";
import { db } from "@/lib/data/repo";
import { todayISO } from "@/lib/domain/dates";
import { settlementEnabled } from "@/lib/features";
import { can, canManageFinance } from "@/lib/rbac";
import { requireUser } from "@/lib/session";

/** Trang Kế toán: cần bật features.settlement + quyền xem tài chính */
export async function requireFinancePage() {
  const user = await requireUser();
  const d = await db();
  if (!settlementEnabled(d.settings) || !can(user, "finance.view_all")) notFound();
  return { user, d, today: todayISO(), manage: canManageFinance(user) };
}

/** ?m=YYYY-MM, mặc định tháng trước (tháng thường cần khoá sổ) hoặc tháng hiện tại */
export function monthParam(m: string | undefined, today: string, fallback: "current" | "previous" = "current"): string {
  if (m && /^\d{4}-\d{2}$/.test(m)) return m;
  if (fallback === "current") return today.slice(0, 7);
  const [y, mo] = today.split("-").map(Number);
  const dt = new Date(y, mo - 2, 1);
  return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, "0")}`;
}

export const lastDay = (m: string) => {
  const [y, mo] = m.split("-").map(Number);
  return `${m}-${String(new Date(y, mo, 0).getDate()).padStart(2, "0")}`;
};
