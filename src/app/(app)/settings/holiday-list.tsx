import { InfoTip } from "@/components/info-tip";
import { Pill } from "@/components/lean";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { fmtDate, todayISO } from "@/lib/domain/dates";
import { HOLIDAY_KIND_LABEL } from "@/lib/domain/transport";
import { hrSql, loadHolidays } from "@/lib/hr/repo";
import { DeleteHolidayButton, HolidayDialog, StateHolidayDialog } from "./hr-settings";

const DOW = ["CN", "T2", "T3", "T4", "T5", "T6", "T7"];
const day = (d: string) => `${DOW[new Date(`${d}T00:00:00Z`).getUTCDay()]} ${fmtDate(d)}`;

/** Lịch lễ dùng chung cho nghỉ có lương, đếm phép và giá xe. Sửa ở Thông số kinh doanh › Nhân sự; Nhà cung cấp › Nhà xe chỉ xem */
export async function HolidayList({ edit = false }: { edit?: boolean }) {
  const holidays = await loadHolidays((await hrSql()).query), year = Number(todayISO().slice(0, 4));
  const rows = holidays.filter((h) => h.dateTo >= `${year}-01-01`), years = [...new Set(rows.map((h) => h.dateFrom.slice(0, 4)))];
  return (
    <Card>
      <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2">
        <CardTitle>Ngày lễ ({rows.length})<InfoTip>Nghỉ có lương: đơn nghỉ phép không tính các ngày này, thứ 7 trùng lễ không phải làm. Phụ thu xe: nhà xe có % lễ tết thì giá xe các ngày này cộng %, báo giá nhắc sales kèm nút cộng.</InfoTip></CardTitle>
        {edit && <div className="flex gap-2"><StateHolidayDialog years={[year, year + 1, year + 2]} existing={holidays} /><HolidayDialog /></div>}
      </CardHeader>
      <CardContent className="space-y-4">
        {years.map((y) => (
          <div key={y}>
            <h4 className="mb-1 text-xs font-medium text-muted-foreground">{y}</h4>
            <ul className="divide-y text-sm">
              {rows.filter((h) => h.dateFrom.startsWith(y)).map((h) => (
                <li key={h.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-1.5">
                  <span className="w-60 shrink-0 tabular-nums">{day(h.dateFrom)}{h.dateTo > h.dateFrom && ` – ${day(h.dateTo)}`}</span>
                  <span className="min-w-32 flex-1">{h.name}</span>
                  {h.paid && <Pill tone="green">Nghỉ có lương</Pill>}
                  {h.surcharge && <Pill tone="amber">Phụ thu xe: {HOLIDAY_KIND_LABEL[h.surcharge]}</Pill>}
                  {edit && <span className="ml-auto flex"><HolidayDialog h={h} /><DeleteHolidayButton id={h.id} label={`${h.name} ${fmtDate(h.dateFrom)}`} /></span>}
                </li>
              ))}
            </ul>
          </div>
        ))}
        {rows.length === 0 && <p className="text-sm text-muted-foreground">Chưa có ngày lễ.</p>}
      </CardContent>
    </Card>
  );
}
