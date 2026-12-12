import Link from "next/link";
import { cn } from "@/lib/utils";
import type { FinanceTab } from "./context";

const TAB: Record<FinanceTab, { href: string; label: string }> = {
  overview: { href: "/finance", label: "Tổng quan" },
  txns: { href: "/finance/txns", label: "Thu chi" },
  debts: { href: "/finance/debts", label: "Công nợ" },
  tours: { href: "/finance/tours", label: "Lãi tour" },
  monthly: { href: "/finance/monthly", label: "Báo cáo tháng" },
  close: { href: "/finance/close", label: "Chờ chốt" },
  funds: { href: "/finance/funds", label: "Quỹ & danh mục" },
};

/** Hàng tab của Quản lý › Tài chính (mỗi tab một trang) */
export function FinanceNav({ tabs, active, closeCount, confirmCount }: { tabs: FinanceTab[]; active: FinanceTab; closeCount?: number; confirmCount?: number }) {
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
          {t === "txns" && !!confirmCount && <span title="Chờ Kế toán xác nhận" className="ml-1.5 inline-flex min-w-5 justify-center rounded-full bg-amber-100 px-1.5 text-[11px] leading-5 font-medium text-amber-800 tabular-nums dark:bg-amber-900/50 dark:text-amber-200">{confirmCount}</span>}
          {t === "close" && !!closeCount && <span className="ml-1.5 inline-flex min-w-5 justify-center rounded-full bg-amber-100 px-1.5 text-[11px] leading-5 font-medium text-amber-800 tabular-nums dark:bg-amber-900/50 dark:text-amber-200">{closeCount}</span>}
        </Link>
      ))}
    </nav>
  );
}
