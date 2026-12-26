"use client";

import { useTransition } from "react";
import { toast } from "sonner";
import { RefreshCw } from "lucide-react";
import { mapPancakeStaff, syncPancakeStaff } from "@/app/actions/integrations";
import { NativeSelect } from "@/components/form-field";
import { ToneBadge } from "@/components/status-badge";
import { Button } from "@/components/ui/button";
import type { PancakeStaffRow } from "@/lib/integrations/staff";

const fmt = (iso?: string) => (iso ? new Date(iso).toLocaleString("vi-VN", { timeZone: "Asia/Ho_Chi_Minh" }) : "—");

export function SyncStaffButton({ disabled }: { disabled?: boolean }) {
  const [pending, start] = useTransition();
  return (
    <Button
      size="sm"
      variant="outline"
      disabled={disabled || pending}
      onClick={() =>
        start(async () => {
          const r = await syncPancakeStaff();
          if (r.error) return void toast.error(r.error);
          toast.success(`Đã tải ${r.count} nhân viên${r.matched ? ` · tự ghép ${r.matched} người theo tên` : ""}`, {
            description: r.failed?.join("\n"),
          });
        })
      }
    >
      <RefreshCw className={pending ? "animate-spin" : undefined} /> {pending ? "Đang tải…" : "Tải nhân viên từ Pancake"}
    </Button>
  );
}

function UserPicker({ s, users }: { s: PancakeStaffRow; users: { id: string; name: string }[] }) {
  const [pending, start] = useTransition();
  return (
    <NativeSelect
      aria-label={`Người dùng app của ${s.name}`}
      className="h-8 w-full sm:w-56"
      defaultValue={s.userId ?? ""}
      disabled={pending}
      onChange={(e) => {
        const v = e.currentTarget.value || null;
        start(async () => {
          const r = await mapPancakeStaff(s.id, v);
          if (r.error) toast.error(r.error);
          else toast.success(v ? `Đã ghép ${s.name}` : `Đã bỏ ghép ${s.name}`);
        });
      }}
    >
      <option value="">— Chưa ghép —</option>
      {users.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
    </NativeSelect>
  );
}

export function PancakeStaffPanel({ staff, unknownIds, users, missing }: { staff: PancakeStaffRow[]; unknownIds: number; users: { id: string; name: string }[]; /** Sales chưa ghép với nhân viên Pancake nào */ missing: string[] }) {
  const unmapped = staff.filter((s) => !s.userId && !s.disabled && s.assigned > 0).length;
  return (
    <div className="space-y-3 text-sm">
      {staff.length === 0 && <p className="text-muted-foreground">Chưa tải danh sách nhân viên.</p>}
      {unknownIds > 0 && (
        <p className="text-amber-700 dark:text-amber-400">{unknownIds} người được gán hội thoại chưa có trong danh sách — bấm Tải nhân viên từ Pancake.</p>
      )}
      {unmapped > 0 && <p className="text-amber-700 dark:text-amber-400">{unmapped} nhân viên đang được gán hội thoại nhưng chưa ghép với người dùng app.</p>}
      {staff.length > 0 && missing.length > 0 && <p className="text-amber-700 dark:text-amber-400">Sales chưa ghép, không thấy hội thoại được gán: {missing.join(", ")}.</p>}
      {staff.length > 0 && (
        <ul className="divide-y rounded-lg border">
          {staff.map((s) => (
            <li key={s.id} className="flex flex-col gap-2 px-3 py-2 sm:flex-row sm:items-center">
              <div className="min-w-0 flex-1">
                <span className="font-medium">{s.name}</span>{" "}
                {s.disabled && <ToneBadge t="gray">Đã tắt trên Pancake</ToneBadge>}
                <div className="text-xs text-muted-foreground">{s.assigned} hội thoại đang gán</div>
              </div>
              <UserPicker s={s} users={users} />
            </li>
          ))}
        </ul>
      )}
      {staff[0]?.syncedAt && <p className="text-xs text-muted-foreground">Tải lần cuối: {fmt(staff.map((s) => s.syncedAt ?? "").sort().at(-1))}</p>}
    </div>
  );
}
