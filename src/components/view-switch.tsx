import Link from "next/link";
import { CalendarRange, Columns3, List } from "lucide-react";
import type { ListView } from "@/lib/list-view";
import { cn } from "@/lib/utils";

const VIEW = { list: { label: "List", icon: List }, calendar: { label: "Calendar", icon: CalendarRange }, board: { label: "Board", icon: Columns3 } } as const;

/** Nút chuyển kiểu xem: hàng ngay trên bảng / Board / Calendar (Bookings: List · Calendar · Board; Requests: List · Board) */
export function ViewSwitch({ path, views, value, keep = {} }: {
  path: string;
  views: readonly ListView[];
  value: ListView;
  /** Bộ lọc giữ lại khi chuyển giữa Calendar và Board */
  keep?: Record<string, string>;
}) {
  const href = (v: ListView) => (v === "list" ? path : `${path}?${new URLSearchParams({ view: v, ...Object.fromEntries(Object.entries(keep).filter(([, x]) => x)) })}`);
  return (
    <nav aria-label="Kiểu xem" className="inline-flex rounded-lg bg-muted p-0.5">
      {views.map((v) => {
        const { label, icon: Icon } = VIEW[v];
        return (
          <Link key={v} href={href(v)} aria-current={v === value ? "page" : undefined}
            className={cn("inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-sm font-medium whitespace-nowrap transition-colors", v === value ? "bg-card text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground")}>
            <Icon className="size-3.5" /><span className={cn(v !== value && "max-sm:sr-only")}>{label}</span>
          </Link>
        );
      })}
    </nav>
  );
}
