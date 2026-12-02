import Link from "next/link";
import { fmtDate } from "@/lib/domain/dates";
import type { TripNavItem, TripNavKey } from "@/lib/trip-nav";
import { cn } from "@/lib/utils";

/**
 * Thanh chuyến đi dùng chung (trang Chuyến đi + trang con của booking): ai, khi nào, trạng thái + các mục.
 * Ẩn khi in.
 */
export function TripBar({
  code, customerName, startDate, endDate, pax, badges, people, items, active,
}: {
  code?: string;
  customerName: string;
  startDate?: string;
  endDate?: string;
  pax?: number;
  badges?: React.ReactNode;
  people?: string;
  items: TripNavItem[];
  active: TripNavKey;
}) {
  return (
    <div className="space-y-2 print:hidden">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        {code && <span className="font-mono text-sm font-medium">{code}</span>}
        <span className="font-medium">{customerName}</span>
        {startDate && (
          <span className="text-sm text-muted-foreground tabular-nums">
            {fmtDate(startDate)}{endDate && endDate !== startDate ? ` → ${fmtDate(endDate)}` : ""}
            {pax ? ` · ${pax} khách` : ""}
          </span>
        )}
        {badges}
        {people && <span className="text-xs text-muted-foreground">{people}</span>}
      </div>
      <nav aria-label="Mục của chuyến đi" className="-mx-1 flex gap-1 overflow-x-auto border-b px-1">
        {items.map((it) => (
          <Link
            key={it.key}
            href={it.href}
            aria-current={it.key === active ? "page" : undefined}
            className={cn(
              "-mb-px shrink-0 border-b-2 px-3 py-2 text-sm whitespace-nowrap transition-colors",
              it.key === active ? "border-primary font-medium text-foreground" : "border-transparent text-muted-foreground hover:text-foreground",
            )}
          >
            {it.label}
          </Link>
        ))}
      </nav>
    </div>
  );
}
