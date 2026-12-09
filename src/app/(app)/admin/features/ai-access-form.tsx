"use client";

import { saveAiAccess } from "@/app/actions/settings";
import { InlineActionForm } from "@/components/action-dialog";
import { InfoTip } from "@/components/info-tip";

export interface AiAccessRow {
  role: string;
  label: string;
  read: boolean;
  write: boolean;
}

/** AI (MCP) theo vai trò: Đọc / Ghi — chỉ Quản trị */
export function AiAccessForm({ rows }: { rows: AiAccessRow[] }) {
  return (
    <InlineActionForm action={saveAiAccess} submitLabel="Lưu quyền AI" successMessage="Đã lưu quyền AI">
      {() => (
        <div className="col-span-full overflow-x-auto">
          <table className="w-full max-w-md text-sm">
            <thead>
              <tr className="border-b text-left">
                <th className="py-2 pr-3 font-medium">Vai trò</th>
                <th className="px-3 py-2 text-center font-medium">
                  <span className="inline-flex items-center gap-0.5">Đọc<InfoTip>AI xem được những gì người dùng xem được trong app.</InfoTip></span>
                </th>
                <th className="px-3 py-2 text-center font-medium">
                  <span className="inline-flex items-center gap-0.5">Ghi<InfoTip>AI ghi được những gì người dùng ghi được trong app (request, booking, báo giá, tour mẫu, điều hành, danh mục, NCC…), trừ quản trị hệ thống, tiền, xoá / huỷ, nhân sự & lương. Cần bật Đọc.</InfoTip></span>
                </th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.role} className="border-b last:border-0">
                  <td className="py-2 pr-3 font-medium">{r.label}</td>
                  <td className="px-3 py-2 text-center">
                    <input type="checkbox" name={`ai:${r.role}:read`} defaultChecked={r.read} aria-label={`${r.label}: AI đọc`} className="size-4" />
                  </td>
                  <td className="px-3 py-2 text-center">
                    <input type="checkbox" name={`ai:${r.role}:write`} defaultChecked={r.write} aria-label={`${r.label}: AI ghi`} className="size-4" />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </InlineActionForm>
  );
}
