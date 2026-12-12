import { bookingView, db } from "@/lib/data/repo";
import { handoffChecks } from "@/lib/data/handoff";
import { todayISO } from "@/lib/domain/dates";
import type { Booking, User } from "@/lib/domain/types";
import { canEditBookingSales, isOpsTeam } from "@/lib/rbac";
import { cn } from "@/lib/utils";
import { SendToOpsButton } from "./booking-actions";

const SHORT: Record<string, string> = { deposit: "Cọc", services: "Dịch vụ", travellers: "Danh sách khách", visa: "Visa", flights: "Chuyến bay" };

/**
 * Dải bàn giao trên các trang Booking form (Dịch vụ · Danh sách khách · Rooming) khi chưa gửi điều hành:
 * số mục còn thiếu + nút "Gửi điều hành" (hộp thoại có checklist). Đã gửi / không có quyền gửi → không hiện.
 */
export async function HandoffBar({ user, b }: { user: User; b: Booking }) {
  if (b.opsStatus !== "NOT_SENT" || b.status === "CANCELLED" || !canEditBookingSales(user, b)) return null;
  const d = await db();
  const { finance } = await bookingView(b, todayISO());
  const checks = handoffChecks(d, b, finance.paid);
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-lg border border-primary/25 bg-primary/5 px-3 py-2">
      <div className="flex min-w-0 flex-1 basis-64 flex-wrap items-center gap-x-3 gap-y-1 text-sm">
        <span className="font-medium text-primary">Chưa gửi điều hành</span>
        <ul className="flex flex-wrap gap-x-3 gap-y-1 text-xs" aria-label="Thông tin bàn giao">
          {checks.map((c) => (
            <li key={c.key} title={c.label} className={cn("inline-flex items-center gap-1", c.ok ? "text-muted-foreground" : "text-amber-700 dark:text-amber-300")}>
              <span aria-hidden>{c.ok ? "✓" : "○"}</span>
              {SHORT[c.key] ?? c.label}{c.detail && !c.ok && <span className="text-muted-foreground">({c.detail})</span>}
              <span className="sr-only">{c.ok ? "— đã có" : "— còn thiếu"}</span>
            </li>
          ))}
        </ul>
      </div>
      <SendToOpsButton id={b.id} opsTeam={d.users.filter(isOpsTeam).map((u) => ({ id: u.id, name: u.name }))} defaultOwnerId={b.opsOwnerId} checks={checks} />
    </div>
  );
}
