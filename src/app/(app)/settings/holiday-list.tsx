import { InfoTip } from "@/components/info-tip";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { fmtDate, todayISO } from "@/lib/domain/dates";
import { hrData } from "@/lib/hr/repo";
import { DeleteHolidayButton, HolidayDialog } from "../hr/hr-client";

const DOW = ["CN", "T2", "T3", "T4", "T5", "T6", "T7"];

/** Ngày lễ công ty nghỉ hưởng lương — đơn nghỉ phép không tính các ngày này */
export async function HolidayList() {
  const year = todayISO().slice(0, 4);
  const rows = (await hrData()).holidays.filter((h) => h.date >= `${year}-01-01`);
  return (
    <Card>
      <CardHeader className="flex flex-row items-center justify-between gap-2">
        <CardTitle>Ngày lễ ({rows.length})<InfoTip>Công ty nghỉ hưởng lương: đơn nghỉ phép bỏ qua các ngày này. Đã điền theo lịch nhà nước, sửa theo phương án nghỉ Tết của công ty.</InfoTip></CardTitle>
        <HolidayDialog />
      </CardHeader>
      <CardContent className="max-h-80 overflow-auto">
        <ul className="grid gap-x-8 text-sm sm:grid-cols-2">
          {rows.map((h) => (
            <li key={h.date} className="flex items-center gap-3 border-b py-1">
              <span className="w-28 shrink-0 tabular-nums">{DOW[new Date(`${h.date}T00:00:00Z`).getUTCDay()]} {fmtDate(h.date)}</span>
              <span className="min-w-0 flex-1 truncate">{h.name}</span>
              <DeleteHolidayButton date={h.date} name={h.name} />
            </li>
          ))}
        </ul>
      </CardContent>
    </Card>
  );
}
