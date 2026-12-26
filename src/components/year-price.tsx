"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { setYearCost } from "@/app/actions/rates";
import { NumCell } from "@/components/num-cell";
import { useRun } from "@/components/use-run";
import { fmtDate } from "@/lib/domain/dates";
import { lowPrice } from "@/lib/domain/price-edit";
import { showNum } from "@/lib/num-text";
import { cn } from "@/lib/utils";

/** Chọn năm của bảng giá (`?year=`); `query`: các tham số khác của địa chỉ, vd "tab=tickets" */
export function YearPills({ years, year, query, className }: { years: number[]; year: number; query: string; className?: string }) {
  return (
    <div className={cn("flex flex-wrap gap-1", className)} role="group" aria-label="Năm của giá">
      {[...new Set([...years, year])].sort((a, b) => a - b).map((y) => (
        <Link key={y} href={`?${query}&year=${y}`} scroll={false} aria-current={y === year ? "page" : undefined}
          className={cn("inline-flex h-7 items-center rounded-full border px-3 text-xs tabular-nums", y === year ? "border-primary bg-primary text-primary-foreground" : "bg-card text-muted-foreground hover:bg-muted")}>
          {y}
        </Link>
      ))}
    </div>
  );
}

/** Ô giá Thường của một năm, sửa ngay trên bảng (Vé / Tour ghép / Guide, hồ sơ NCC). Lưu xong báo rõ giá áp dụng từ ngày nào tới ngày nào. */
export function YearPriceCell({ productId, supplierId, year, cost, currency = "VND", old, label, className }: {
  productId: string;
  /** Hồ sơ NCC: giá của NCC này */
  supplierId?: string;
  year: number;
  cost?: number | null;
  currency?: "VND" | "USD";
  /** Giá cũ mà báo giá đang tạm lấy khi năm này chưa có giá (hiện mờ trong ô) */
  old?: number | null;
  label: string;
  className?: string;
}) {
  const router = useRouter();
  const [pending, start] = useRun();
  return (
    <span className="inline-flex items-center gap-1">
      <NumCell value={cost} kind={currency} label={`Giá ${label} năm ${year}`} disabled={pending} placeholder={old ? showNum(old, currency) : "—"} check={(v) => lowPrice(v, currency)}
        className={cn((cost === null || cost === undefined) && "border-dashed", className)}
        onSave={(v) => start(async () => {
          const r = await setYearCost({ productId, supplierId, year, cost: v! });
          if (r.error) toast.error(r.error);
          else toast.success(`Đã lưu ${showNum(v, currency)}${currency === "USD" ? " USD" : "đ"}, áp dụng ${fmtDate(r.from)} – ${fmtDate(r.to)}`);
          router.refresh();
        })} />
      {currency === "USD" && <span className="text-xs text-muted-foreground">USD</span>}
    </span>
  );
}
