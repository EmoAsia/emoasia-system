"use client";

import { useState, useTransition } from "react";
import { toast } from "sonner";
import { CalendarPlus, Sparkles, Trash2 } from "lucide-react";
import { addPaymentDue, applySuggestedSchedule, deletePaymentDue } from "@/app/actions/bookings";
import { ActionDialog } from "@/components/action-dialog";
import { Field } from "@/components/form-field";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";

export function AddDueDialog({ bookingId, defaultDate }: { bookingId: string; defaultDate: string }) {
  return (
    <ActionDialog
      trigger={<Button variant="outline" size="sm"><CalendarPlus /> Thêm đợt</Button>}
      title="Thêm đợt thanh toán dự kiến"
      action={addPaymentDue.bind(null, bookingId)}
      successMessage="Đã thêm đợt thanh toán"
      formClassName="grid-cols-2"
    >
      {(e) => (
        <>
          <Field label="Tên đợt" htmlFor="label" error={e.label} className="col-span-2">
            <Input id="label" name="label" placeholder="Cọc / Đợt 2 / Còn lại" />
          </Field>
          <Field label="Hạn" htmlFor="dueDate" error={e.dueDate}><Input id="dueDate" name="dueDate" type="date" defaultValue={defaultDate} /></Field>
          <Field label="Số tiền (VND)" htmlFor="amount" error={e.amount}><Input id="amount" name="amount" inputMode="numeric" /></Field>
        </>
      )}
    </ActionDialog>
  );
}

export function DeleteDueButton({ bookingId, dueId }: { bookingId: string; dueId: string }) {
  const [pending, start] = useTransition();
  return (
    <Button variant="ghost" size="icon" className="size-7" aria-label="Xoá đợt" disabled={pending} onClick={() => confirm("Xoá đợt thanh toán dự kiến này?") && start(() => deletePaymentDue(bookingId, dueId))}>
      <Trash2 className="size-3.5" />
    </Button>
  );
}

export function SuggestScheduleButton({ bookingId, hasDues }: { bookingId: string; hasDues: boolean }) {
  const [pending, start] = useTransition();
  return (
    <Button
      variant="ghost"
      size="sm"
      disabled={pending}
      onClick={() => {
        if (hasDues && !confirm("Thay lịch hiện tại bằng lịch gợi ý (cọc + còn lại)?")) return;
        start(async () => {
          const r = await applySuggestedSchedule(bookingId);
          if (r.error) toast.error(r.error);
          else toast.success("Đã tạo lịch gợi ý");
        });
      }}
    >
      <Sparkles /> Lịch gợi ý
    </Button>
  );
}

export type ActivityKind = "note" | "followup" | "payment" | "ops" | "system";
const FILTERS: { key: ActivityKind | "all"; label: string }[] = [
  { key: "all", label: "Tất cả" },
  { key: "note", label: "Ghi chú" },
  { key: "followup", label: "Liên hệ khách" },
  { key: "payment", label: "Thanh toán" },
  { key: "ops", label: "Điều hành" },
  { key: "system", label: "Hệ thống" },
];

/** Bộ lọc dòng thời gian: các mục con có data-kind. Màn hẹp (< xl): mặc định chỉ hiện 3 mục mới nhất */
export const ACTIVITY_PREVIEW = 3;
export function ActivityFilter({ counts, total, children }: { counts: Record<string, number>; total: number; children: React.ReactNode }) {
  const [f, setF] = useState<ActivityKind | "all">("all");
  const [expanded, setExpanded] = useState(false);
  const collapsed = f === "all" && !expanded && total > ACTIVITY_PREVIEW;
  return (
    <div data-filter={f} data-collapsed={collapsed || undefined} className="space-y-3">
      <div className="-mx-1 flex gap-1.5 overflow-x-auto px-1 pb-0.5 xl:flex-wrap">
        {FILTERS.filter((x) => x.key === "all" || counts[x.key]).map((x) => (
          <button
            key={x.key}
            type="button"
            onClick={() => setF(x.key)}
            className={cn(
              "shrink-0 rounded-full border px-2.5 py-0.5 text-xs whitespace-nowrap transition-colors",
              f === x.key ? "border-primary bg-primary text-primary-foreground" : "hover:bg-muted",
            )}
          >
            {x.label}
            {x.key !== "all" && <span className="ml-1 opacity-70">{counts[x.key]}</span>}
          </button>
        ))}
      </div>
      <style>{`${FILTERS.slice(1).map((x) => `[data-filter="${x.key}"] [data-kind]:not([data-kind="${x.key}"]) { display: none; }`).join("\n")}
        @media (max-width: 79.99rem) { [data-collapsed] [data-kind]:nth-child(n+${ACTIVITY_PREVIEW + 1}) { display: none; } }`}</style>
      {children}
      {collapsed && (
        <Button type="button" variant="outline" size="sm" className="w-full xl:hidden" onClick={() => setExpanded(true)}>
          Xem tất cả ({total})
        </Button>
      )}
    </div>
  );
}
