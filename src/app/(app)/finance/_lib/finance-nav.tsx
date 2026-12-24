import Link from "next/link";
import { cn } from "@/lib/utils";
import type { FinanceTab } from "./context";

const TAB: Record<FinanceTab, { href: string; label: string }> = {
  overview: { href: "/finance", label: "Tổng quan" },
  txns: { href: "/finance/txns", label: "Sổ thu chi" },
  debts: { href: "/finance/debts", label: "Công nợ" },
  tours: { href: "/finance/tours", label: "Lãi tour" },
  monthly: { href: "/finance/monthly", label: "Báo cáo tháng" },
  funds: { href: "/finance/funds", label: "Quỹ & danh mục" },
};

/** Hàng tab của Quản lý › Tài chính (mỗi tab một trang) */
export function FinanceNav({ tabs, active }: { tabs: FinanceTab[]; active: FinanceTab }) {
  if (tabs.length < 2) return null;
  return (
    <nav aria-label="Tài chính" className="-mx-1 flex overflow-x-auto border-b print:hidden">
      {tabs.map((t) => (
        <Link
          key={t}
          href={TAB[t].href}
          aria-current={t === active ? "page" : undefined}
          className={cn(
            "-mb-px inline-flex shrink-0 items-center border-b-2 px-3 py-2 text-sm whitespace-nowrap transition-colors",
            t === active ? "border-primary font-medium text-foreground" : "border-transparent text-muted-foreground hover:text-foreground",
          )}
        >
          {TAB[t].label}
        </Link>
      ))}
    </nav>
  );
}
