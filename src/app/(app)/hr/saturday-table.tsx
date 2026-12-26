"use client";

import { Fragment, useState } from "react";
import { saveSaturdays } from "@/app/actions/hr-schedule";
import { Button } from "@/components/ui/button";
import { fmtDate } from "@/lib/domain/dates";
import { cn } from "@/lib/utils";
import { useRun } from "./hr-client";

export interface SaturdayPerson {
  id: string;
  name: string;
  /** Thứ 7 chọn được (trong thời gian làm việc, không trùng lễ) và số phải làm */
  dates: string[];
  need: number;
  /** null = chưa đăng ký */
  picked: string[] | null;
  /** App tự xếp vì chưa đăng ký */
  auto?: boolean;
  /** Thứ 7 đang nằm trong đơn nghỉ */
  leave: string[];
  /** Các thứ 7 người xem tick được; trống = chỉ xem */
  editable: string[];
}

/** Lưới thứ 7 đi làm: mỗi phòng một nhóm, dòng nhóm đếm số người trực để thấy thứ 7 nào trống */
export function SaturdayTable({ month, dates, groups }: { month: string; dates: string[]; groups: { label: string; people: SaturdayPerson[] }[] }) {
  const { pending, run } = useRun();
  const [draft, setDraft] = useState<Record<string, string[]>>({});
  const pickOf = (p: SaturdayPerson) => draft[p.id] ?? p.picked ?? [];
  const toggle = (p: SaturdayPerson, d: string) => setDraft((x) => { const cur = x[p.id] ?? p.picked ?? []; return { ...x, [p.id]: cur.includes(d) ? cur.filter((y) => y !== d) : [...cur, d].sort() }; });
  const drop = (id: string) => setDraft((x) => Object.fromEntries(Object.entries(x).filter(([k]) => k !== id)));
  // Trang của nhân viên chỉ sửa được dòng mình: hiện sẵn "Đã chọn 0 / 3"; lưới của quản lý thì chỉ hiện khi vừa tick
  const alone = groups.flatMap((g) => g.people).filter((p) => p.editable.length).length === 1;
  const dm = (d: string) => fmtDate(d).slice(0, 5);
  return (
    <div className="relative overflow-x-auto rounded-xl border bg-card">
      <table className="w-full text-sm">
        <thead className="bg-muted/50 text-xs text-muted-foreground">
          <tr><th className="px-2 py-2 text-left font-medium sm:px-3">Nhân viên</th>{dates.map((d) => <th key={d} className="px-0.5 py-2 text-center font-medium tabular-nums sm:px-1">{dm(d)}</th>)}</tr>
        </thead>
        <tbody>
          {groups.map((g) => (
            <Fragment key={g.label}>
              <tr className="border-t bg-muted/30 text-xs">
                <td className="px-2 py-1.5 sm:px-3"><span className="font-medium">{g.label}</span><span className="text-muted-foreground max-sm:hidden"> · người trực</span></td>
                {dates.map((d) => { const n = g.people.filter((p) => pickOf(p).includes(d)).length; return <td key={d} className={cn("px-1 py-1.5 text-center tabular-nums", n ? "text-muted-foreground" : "font-semibold text-rose-700")}>{n}</td>; })}
              </tr>
              {g.people.map((p) => {
                const pick = pickOf(p), edit = p.editable.length > 0;
                const dirty = !!draft[p.id] && draft[p.id].join() !== (p.picked ?? []).join();
                return (
                  <Fragment key={p.id}>
                    <tr className="border-t">
                      <td className="max-w-28 px-2 py-1.5 sm:max-w-40 sm:px-3">
                        <div className="truncate">{p.name}</div>
                        {!p.picked && p.need > 0 && !dirty && <div className="text-xs text-amber-700">Chưa đăng ký</div>}
                        {p.auto && <div className="text-xs text-muted-foreground">App xếp</div>}
                      </td>
                      {dates.map((d) => (
                        <td key={d} className="px-0.5 py-1.5 text-center sm:px-1">
                          {p.dates.includes(d) && (edit
                            ? <input type="checkbox" className="size-4 align-middle" aria-label={`${p.name} đi làm thứ 7 ${dm(d)}`} checked={pick.includes(d)} disabled={pending || !p.editable.includes(d)} onChange={() => toggle(p, d)} />
                            : pick.includes(d) && <span aria-label="Đi làm">✓</span>)}
                          {p.leave.includes(d) && <div className="text-[11px] text-muted-foreground">nghỉ</div>}
                        </td>
                      ))}
                    </tr>
                    {edit && (dirty || (alone && !p.picked)) && (
                      <tr>
                        <td colSpan={dates.length + 1} className="px-3 pb-2">
                          <div className="flex items-center justify-end gap-2">
                            <span className="text-xs text-muted-foreground">Đã chọn {pick.length} / {p.need}</span>
                            {dirty && <Button size="sm" variant="ghost" disabled={pending} onClick={() => drop(p.id)}>Bỏ</Button>}
                            <Button size="sm" disabled={pending || pick.length !== p.need} onClick={() => run(() => saveSaturdays(p.id, month, pick), "Đã lưu thứ 7 đi làm", () => drop(p.id))}>Lưu</Button>
                          </div>
                        </td>
                      </tr>
                    )}
                  </Fragment>
                );
              })}
            </Fragment>
          ))}
        </tbody>
      </table>
    </div>
  );
}
