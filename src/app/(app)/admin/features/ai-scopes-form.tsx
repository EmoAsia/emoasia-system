"use client";

import { saveAiScopes } from "@/app/actions/settings";
import { InlineActionForm } from "@/components/action-dialog";
import { InfoTip } from "@/components/info-tip";

export interface AiScopeCol {
  key: string;
  label: string;
  info: string;
  write: boolean;
}
export interface AiScopeRow {
  role: string;
  label: string;
  /** nhóm → đang cấp / vai trò không làm được (null) */
  cells: Record<string, boolean | null>;
}

/** Quyền AI (MCP) theo vai trò — chỉ Quản trị */
export function AiScopesForm({ cols, rows }: { cols: AiScopeCol[]; rows: AiScopeRow[] }) {
  return (
    <InlineActionForm action={saveAiScopes} submitLabel="Lưu quyền AI" successMessage="Đã lưu quyền AI">
      {() => (
        <div className="col-span-full overflow-x-auto">
          <table className="w-full min-w-[56rem] text-sm">
            <thead>
              <tr className="border-b text-left align-bottom">
                <th className="py-2 pr-3 font-medium">Vai trò</th>
                {cols.map((c) => (
                  <th key={c.key} className="px-2 py-2 text-center font-medium">
                    <span className="inline-flex items-center gap-0.5">
                      {c.label}
                      <InfoTip>{c.info}</InfoTip>
                    </span>
                    {c.write && <span className="block text-xs font-normal text-amber-700 dark:text-amber-400">ghi</span>}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.role} className="border-b last:border-0">
                  <td className="py-2 pr-3 font-medium">{r.label}</td>
                  {cols.map((c) => {
                    const v = r.cells[c.key];
                    return (
                      <td key={c.key} className="px-2 py-2 text-center">
                        {v === null ? (
                          <span className="text-muted-foreground" title="Vai trò này không làm được việc này trong app">—</span>
                        ) : (
                          <input type="checkbox" name={`ai:${r.role}:${c.key}`} defaultChecked={v} aria-label={`${r.label}: ${c.label}`} className="size-4" />
                        )}
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </InlineActionForm>
  );
}
