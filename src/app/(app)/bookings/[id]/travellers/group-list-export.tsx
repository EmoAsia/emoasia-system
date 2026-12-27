"use client";

import { useState } from "react";
import { Columns3, FileSpreadsheet } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { fmtDate } from "@/lib/domain/dates";
import { GROUP_LIST_COLS, GROUP_LIST_DEFAULT, groupListCols } from "@/lib/domain/ops-docs";
import type { Traveller } from "@/lib/domain/types";
import { PrintButton } from "../ops/ops-actions";

type Guest = Pick<Traveller, "id" | "name" | "sex" | "dob" | "nationality" | "passportNo" | "passportIssued" | "passportExpiry" | "visaStatus" | "room" | "note">;

/** Xuất Excel + In / PDF danh sách đoàn theo cột đã chọn. Lựa chọn không nhớ: mở lại trang là về mặc định, khỏi gửi nhầm cột cho NCC */
export function GroupListExport({ bookingId, file, title, travellers }: { bookingId: string; file: string; title: string; travellers: Guest[] }) {
  const [on, setOn] = useState<string[]>(GROUP_LIST_DEFAULT);
  const cols = groupListCols(["name", ...on]);
  return (
    <>
      <div className="flex flex-wrap items-center justify-end gap-2 print:hidden">
        <Popover>
          <PopoverTrigger asChild><Button variant="outline" size="sm"><Columns3 /> Cột ({cols.length})</Button></PopoverTrigger>
          <PopoverContent align="end" className="w-52 p-2">
            {GROUP_LIST_COLS.map((c) => (
              <label key={c.id} className="flex items-center gap-2 rounded px-2 py-1.5 text-sm hover:bg-muted has-disabled:opacity-60">
                <input type="checkbox" className="size-4" disabled={c.id === "name"} checked={cols.includes(c)} onChange={(e) => setOn((xs) => (e.target.checked ? [...xs, c.id] : xs.filter((x) => x !== c.id)))} />
                {c.label}
              </label>
            ))}
          </PopoverContent>
        </Popover>
        <Button asChild variant="outline" size="sm"><a href={`/api/bookings/${bookingId}/travellers?cols=${cols.map((c) => c.id).join(",")}`} download><FileSpreadsheet /> Xuất Excel</a></Button>
        <PrintButton label="In / PDF" file={file} />
      </div>
      {/* Bản in riêng: chỉ danh sách đoàn, không có chuyến bay, lưu ý nội bộ */}
      <section className="hidden print:block">
        <style>{"@page { size: A4 landscape; margin: 12mm; }"}</style>
        <h1 className="text-lg font-semibold">DANH SÁCH ĐOÀN</h1>
        <p className="mb-3 text-sm">{title}</p>
        <table className="w-full border-collapse text-xs [&_td]:border [&_td]:px-1.5 [&_td]:py-1 [&_th]:border [&_th]:px-1.5 [&_th]:py-1 [&_th]:text-left [&_tr]:break-inside-avoid">
          <thead><tr>{cols.map((c) => <th key={c.id}>{c.label}</th>)}</tr></thead>
          <tbody>
            {travellers.map((t, i) => (
              <tr key={t.id}>
                {cols.map((c) => {
                  const v = c.value(t, i);
                  return <td key={c.id} className={c.date ? "whitespace-nowrap" : c.id === "name" ? "font-medium" : c.id === "passport" ? "font-mono" : undefined}>{c.date ? fmtDate(v as string | undefined) : v}</td>;
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </section>
    </>
  );
}
