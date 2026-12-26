import Link from "next/link";
import { notFound } from "next/navigation";
import { InfoTip } from "@/components/info-tip";
import { MonthPicker } from "@/components/month-picker";
import { PageBody, PageHeader } from "@/components/page-header";
import { ToneBadge } from "@/components/status-badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { db } from "@/lib/data/repo";
import { fmtDate, fmtMonth, todayISO } from "@/lib/domain/dates";
import { workDuringLeave } from "@/lib/domain/open-work";
import { canApproveLeave, canManageHR, isLeaveApprover, leaveScope } from "@/lib/hr/access";
import { dayWork, isSaturday, isSunday, lastDayOf, leaveDaysInMonth, ruleAt } from "@/lib/hr/calendar";
import { DEPARTMENTS, DEPARTMENT_LABEL, LEAVE_LIMIT, LEAVE_STATUS_LABEL, LEAVE_TYPE_LABEL, isEmployed, type Leave } from "@/lib/hr/domain";
import { bookOf, leaveUsable } from "@/lib/hr/leave";
import { hrData } from "@/lib/hr/repo";
import { requireUser } from "@/lib/session";
import { cn } from "@/lib/utils";
import { CancelLeaveButton, LeaveDecisionButtons, LeaveRequestDialog } from "../hr-client";
import { DeleteHolidayWorkButton, HolidayWorkDialog } from "../holiday-work";
import { SaturdayTable } from "../saturday-table";
import { LEAVE_TONE, dayNum, leavePeriod, leavePerson, saturdayPerson, standIns, wholeLeaves } from "../ui";

export const metadata = { title: "Nghỉ phép & lịch làm việc" };

const PAID = "bg-violet-500/80";
const CELL: Record<Leave["type"], string> = { ANNUAL: "bg-emerald-500/80", SICK: "bg-sky-500/80", MATERNITY: "bg-rose-400/80", UNPAID: "bg-amber-500/80", WEDDING: PAID, CHILD_WEDDING: PAID, FUNERAL: PAID, OTHER: PAID };
const LEGEND: [string, string][] = [[CELL.ANNUAL, LEAVE_TYPE_LABEL.ANNUAL], [CELL.UNPAID, LEAVE_TYPE_LABEL.UNPAID], [CELL.SICK, LEAVE_TYPE_LABEL.SICK], [CELL.MATERNITY, LEAVE_TYPE_LABEL.MATERNITY], [PAID, "Việc riêng có lương"]];

export default async function LeavesPage({ searchParams }: { searchParams: Promise<{ m?: string }> }) {
  const user = await requireUser();
  if (!isLeaveApprover(user)) notFound();
  const manage = canManageHR(user);
  const today = todayISO();
  const current = today.slice(0, 7);
  const asked = (await searchParams).m;
  const month = asked && /^\d{4}-(0[1-9]|1[0-2])$/.test(asked) ? asked : current;
  const [h, d] = await Promise.all([hrData(), db()]);
  const { employees, leaves, adjustments, holidays, holidayWork, saturdays, payrolls, cal } = h;
  const name = (id?: string) => d.users.find((u) => u.id === id)?.name ?? "";
  const emp = new Map(employees.map((e) => [e.id, e]));
  // Sales Manager / Ops Manager chỉ thấy phòng mình
  const dept = leaveScope(user);
  const visible = employees.filter((e) => !dept || e.department === dept);
  const visIds = new Set(visible.map((e) => e.id));

  const pending = wholeLeaves(leaves.filter((l) => l.status === "PENDING" && visIds.has(l.employeeId))).sort((a, b) => a.startDate.localeCompare(b.startDate));
  const first = `${month}-01`;
  const last = lastDayOf(month);
  const inMonthAll = leaves.filter((l) => visIds.has(l.employeeId) && l.startDate <= last && l.endDate >= first);
  const touching = wholeLeaves(inMonthAll);
  const inMonth = inMonthAll.filter((l) => l.status === "APPROVED");
  const days = Array.from({ length: Number(last.slice(8)) }, (_, i) => `${month}-${String(i + 1).padStart(2, "0")}`);
  const rows = visible.filter((e) => (isEmployed(e, first) && (!e.startDate || e.startDate <= last)) || inMonth.some((l) => l.employeeId === e.id));
  const onLeave = (eid: string, day: string) => inMonth.find((l) => l.employeeId === eid && l.startDate <= day && l.endDate >= day);
  const holidayName = new Map(days.flatMap((d) => { const x = holidays.find((h) => h.paid && h.dateFrom <= d && h.dateTo >= d); return x ? [[d, x.name] as const] : []; }));
  const worked = new Map(holidayWork.map((w) => [`${w.employeeId}|${w.date}`, w]));
  const monthWork = holidayWork.filter((w) => w.date.startsWith(month) && visIds.has(w.employeeId));
  // Lưới thứ 7 theo phòng: trưởng phòng đổi thứ 7 chưa tới của phòng mình, Quản lý đổi mọi thứ 7 khi lương chưa chốt
  const closed = payrolls.some((p) => p.month === month && p.status !== "DRAFT"), satDates = days.filter((d) => isSaturday(d) && !cal.holidays.has(d));
  const teams = DEPARTMENTS.flatMap((x) => {
    const people = rows.filter((e) => e.department === x).map((e) => saturdayPerson(cal, e, month, { leaves, saturdays, today, closed }, manage ? "ALL" : canApproveLeave(user, e) ? "NEXT" : undefined)).filter((p) => p.dates.length > 0);
    return people.length ? [{ label: DEPARTMENT_LABEL[x], people }] : [];
  });

  /** Dòng chờ duyệt — dùng chung cho bảng (máy tính) và thẻ (điện thoại) */
  const asks = pending.map((l) => {
    const e = emp.get(l.employeeId)!;
    const clash = leaves.filter((o) => o.status === "APPROVED" && emp.get(o.employeeId)?.department === e.department && o.startDate <= l.endDate && o.endDate >= l.startDate);
    const work = e.userId ? workDuringLeave(e.userId, d, l.startDate, l.endDate) : "";
    const limit = LEAVE_LIMIT[l.type];
    return {
      l, e, limit: limit && l.days > limit ? `Luật cho ${limit} ngày hưởng lương` : "",       left: leaveUsable(cal, bookOf(e, leaves.filter((x) => !l.ids.includes(x.id)), adjustments), l.startDate),
      notes: <>
        {clash.length > 0 && <div className="text-xs text-amber-700">Cùng nghỉ: {[...new Set(clash.map((o) => emp.get(o.employeeId)?.fullName))].join(", ")}</div>}
        {work && <div className={cn("text-xs", l.handoverToId ? "text-muted-foreground" : "text-amber-700")}>{work}{!l.handoverToId && ", chưa có người thay"}</div>}
      </>,
      hand: (l.handoverToId || l.handover) && `Bàn giao: ${[name(l.handoverToId), l.handover].filter(Boolean).join(" · ")}`,
      action: canApproveLeave(user, e),
    };
  });
  const canCancel = (l: Leave) => {
    const e = emp.get(l.employeeId)!;
    return l.status === "APPROVED" && e.userId !== user.id && (manage || (canApproveLeave(user, e) && l.startDate > today));
  };
  const cancel = (l: Leave) => canCancel(l) && <CancelLeaveButton leaveId={l.id} name={emp.get(l.employeeId)?.fullName} />;

  return (
    <>
      <PageHeader
        title="Nghỉ phép & lịch làm việc"
        crumbs={[{ href: "/hr", label: "Nhân sự" }]}
        actions={
          <>
            {manage && <LeaveRequestDialog employees={employees.filter((e) => isEmployed(e, today) && e.userId !== user.id).map((e) => leavePerson(e, h))} people={standIns(employees, today)} cal={cal} />}
            <MonthPicker value={month} current={current} />
          </>
        }
      />
      <PageBody>
        <Card>
          <CardHeader>
            <CardTitle>Chờ duyệt ({pending.length}){dept ? ` · Phòng ${DEPARTMENT_LABEL[dept]}` : ""}<InfoTip>Không tự duyệt đơn của chính mình</InfoTip></CardTitle>
          </CardHeader>
          <CardContent>
            {pending.length === 0 && <p className="text-sm text-muted-foreground">Không có đơn chờ duyệt.</p>}
            <ul className="space-y-3 md:hidden">
              {asks.map(({ l, e, left, notes, hand, action, limit }) => (
                <li key={l.id} className="rounded-lg border p-3 text-sm">
                  <div className="flex items-baseline justify-between gap-2"><b className="font-medium">{e.fullName}</b><span className="text-xs text-muted-foreground">{DEPARTMENT_LABEL[e.department]}</span></div>
                  <div className="mt-1">{leavePeriod(l)} · {dayNum(l.days)} ngày · {l.typeText}</div>
                  {limit && <div className="text-xs text-amber-700">{limit}</div>}
                  {notes}
                  <div className="mt-1">{l.reason}</div>
                  {hand && <div className="text-xs text-muted-foreground">{hand}</div>}
                  <div className="mt-1 text-xs text-muted-foreground">Phép dùng được: {dayNum(left)}</div>
                  {action ? <LeaveDecisionButtons leaveId={l.id} className="mt-2 grid grid-cols-2 gap-2" /> : <div className="mt-1 text-xs text-muted-foreground">Người khác duyệt</div>}
                </li>
              ))}
            </ul>
            {pending.length > 0 && (
              <div className="hidden md:block">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Nhân viên</TableHead>
                      <TableHead>Thời gian</TableHead>
                      <TableHead>Loại</TableHead>
                      <TableHead className="text-right">Ngày</TableHead>
                      <TableHead>Lý do · bàn giao</TableHead>
                      <TableHead className="text-right">Phép dùng được<InfoTip>Tại ngày bắt đầu nghỉ, chưa trừ đơn này</InfoTip></TableHead>
                      <TableHead />
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {asks.map(({ l, e, left, notes, hand, action, limit }) => (
                      <TableRow key={l.id}>
                        <TableCell>
                          <div className="font-medium">{e.fullName}</div>
                          <div className="text-xs text-muted-foreground">{DEPARTMENT_LABEL[e.department]}</div>
                        </TableCell>
                        <TableCell><span className="whitespace-nowrap">{leavePeriod(l)}</span>{notes}</TableCell>
                        <TableCell>{l.typeText}{limit && <div className="text-xs text-amber-700">{limit}</div>}</TableCell>
                        <TableCell className="text-right tabular-nums">{dayNum(l.days)}</TableCell>
                        <TableCell className="max-w-72">
                          <div className="truncate" title={l.reason}>{l.reason}</div>
                          {hand && <div className="truncate text-xs text-muted-foreground" title={hand}>{hand}</div>}
                        </TableCell>
                        <TableCell className="text-right tabular-nums">{dayNum(left)}</TableCell>
                        <TableCell>{action ? <LeaveDecisionButtons leaveId={l.id} /> : <span className="text-xs text-muted-foreground">Người khác duyệt</span>}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Lịch tháng {fmtMonth(month)}<InfoTip>Ô xám là ngày không phải đi làm: Chủ nhật, thứ 7 không đăng ký</InfoTip></CardTitle>
            <div className="flex flex-wrap gap-x-3 gap-y-1 text-xs text-muted-foreground">
              {LEGEND.map(([cls, label]) => <span key={label} className="inline-flex items-center gap-1"><span className={cn("size-3 rounded-sm", cls)} /> {label}</span>)}
              <span className="inline-flex items-center gap-1"><span className="size-3 rounded-sm bg-rose-100" /> Ngày lễ{manage && <Link href="/settings?tab=hr" className="ml-1 underline">Sửa</Link>}</span>
            </div>
          </CardHeader>
          <CardContent className="overflow-x-auto">
            <table className="border-separate border-spacing-0 text-xs">
              <thead>
                <tr>
                  <th className="sticky left-0 z-10 bg-card pr-2 text-left font-medium">Nhân viên</th>
                  {days.map((day) => (
                    <th key={day} title={holidayName.get(day)} className={cn("w-6 min-w-6 text-center font-normal", (isSunday(day) || isSaturday(day)) && "text-muted-foreground/50", holidayName.has(day) && "text-rose-700", day === today && "font-bold text-primary")}>{Number(day.slice(8))}</th>
                  ))}
                  <th className="pl-2 text-right font-medium">Ngày</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((e) => {
                  const total = inMonth.filter((l) => l.employeeId === e.id).reduce((t, l) => t + leaveDaysInMonth(cal, e, l, month), 0);
                  return (
                    <tr key={e.id}>
                      <td className="sticky left-0 z-10 max-w-32 truncate bg-card py-0.5 pr-2 md:max-w-40">{e.fullName}</td>
                      {days.map((day) => {
                        const l = dayWork(cal, e, day) ? onLeave(e.id, day) : undefined, w = worked.get(`${e.id}|${day}`);
                        const half = l && ((day === l.startDate && l.startHalf) || (day === l.endDate && l.endHalf));
                        return (
                          <td key={day} className={cn("h-6 border-l border-background p-0 text-center", !dayWork(cal, e, day) && "bg-muted/60", holidayName.has(day) && "bg-rose-100")}>
                            {w && <span title={`${e.fullName} · làm ngày lễ ${fmtDate(day)}`} className="font-semibold text-rose-700">{w.days === 1 ? "L" : "½"}</span>}
                            {l && <div className={cn("h-5 rounded-sm", CELL[l.type], half && "w-1/2")} title={`${e.fullName} · ${LEAVE_TYPE_LABEL[l.type]} · ${fmtDate(day)}${half ? " (nửa ngày)" : ""}`} />}
                          </td>
                        );
                      })}
                      <td className="pl-2 text-right tabular-nums">{total ? dayNum(total) : ""}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </CardContent>
        </Card>

        {teams.length > 0 && satDates.length > 0 && (
          <Card>
            <CardHeader><CardTitle>Thứ 7 đi làm tháng {fmtMonth(month)}<InfoTip>Nhân viên tự đăng ký ở Của tôi tới hết hạn; chưa đăng ký thì app xếp khi vào tháng. {manage ? "Đổi được khi bảng lương tháng chưa chốt." : "Trưởng phòng đổi được các thứ 7 chưa tới."}</InfoTip></CardTitle></CardHeader>
            <CardContent><SaturdayTable key={month} month={month} dates={satDates} groups={teams} /></CardContent>
          </Card>
        )}

        {holidayName.size > 0 && (manage || monthWork.length > 0) && (
          <Card>
            <CardHeader className="flex flex-row items-center justify-between gap-2">
              <CardTitle>Làm ngày lễ ({monthWork.length})<InfoTip>Trả thêm {ruleAt(cal.settings, month).holidayPct}% lương ngày, ngoài lương ngày lễ</InfoTip></CardTitle>
              {manage && <HolidayWorkDialog people={rows.filter((e) => e.userId !== user.id || user.role === "ADMIN").map((e) => ({ id: e.id, name: e.fullName }))} days={[...holidayName].map(([date, name]) => ({ date, name }))} />}
            </CardHeader>
            {monthWork.length > 0 && (
              <CardContent>
                <ul className="divide-y text-sm">
                  {monthWork.map((w) => (
                    <li key={w.id} className="flex items-center gap-3 py-1.5">
                      <span className="w-24 shrink-0 tabular-nums">{fmtDate(w.date)}</span>
                      <span className="min-w-0 flex-1 truncate">{emp.get(w.employeeId)?.fullName}<span className="text-muted-foreground"> · {dayNum(w.days)} công{w.note ? ` · ${w.note}` : ""}</span></span>
                      {manage && <DeleteHolidayWorkButton id={w.id} label={`${emp.get(w.employeeId)?.fullName} ${fmtDate(w.date)}`} />}
                    </li>
                  ))}
                </ul>
              </CardContent>
            )}
          </Card>
        )}

        <Card>
          <CardHeader><CardTitle>Đơn nghỉ trong tháng ({touching.length})</CardTitle></CardHeader>
          <CardContent>
            {touching.length === 0 && <p className="text-sm text-muted-foreground">Không có đơn nghỉ.</p>}
            <ul className="divide-y md:hidden">
              {touching.map((l) => (
                <li key={l.id} className="py-2.5 text-sm first:pt-0">
                  <div className="flex items-center justify-between gap-2"><b className="font-medium">{emp.get(l.employeeId)?.fullName}</b><ToneBadge t={LEAVE_TONE[l.status]}>{LEAVE_STATUS_LABEL[l.status]}</ToneBadge></div>
                  <div className="mt-0.5 flex items-center justify-between gap-2"><span>{leavePeriod(l)} · {dayNum(l.days)} ngày · {l.typeText}</span>{cancel(l)}</div>
                  {l.decisionNote && <div className="text-xs text-muted-foreground">↳ {l.decisionNote}</div>}
                </li>
              ))}
            </ul>
            {touching.length > 0 && (
              <div className="hidden md:block">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Nhân viên</TableHead>
                      <TableHead>Thời gian</TableHead>
                      <TableHead>Loại</TableHead>
                      <TableHead className="text-right">Ngày</TableHead>
                      <TableHead>Lý do</TableHead>
                      <TableHead>Trạng thái</TableHead>
                      <TableHead>Người duyệt</TableHead>
                      <TableHead />
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {touching.map((l) => (
                      <TableRow key={l.id}>
                        <TableCell>{emp.get(l.employeeId)?.fullName}</TableCell>
                        <TableCell className="whitespace-nowrap">{leavePeriod(l)}</TableCell>
                        <TableCell>{l.typeText}</TableCell>
                        <TableCell className="text-right tabular-nums">{dayNum(l.days)}</TableCell>
                        <TableCell className="max-w-64">
                          <div className="truncate" title={l.reason}>{l.reason}</div>
                          {l.decisionNote && <div className="truncate text-xs text-muted-foreground" title={l.decisionNote}>↳ {l.decisionNote}</div>}
                        </TableCell>
                        <TableCell><ToneBadge t={LEAVE_TONE[l.status]}>{LEAVE_STATUS_LABEL[l.status]}</ToneBadge></TableCell>
                        <TableCell className="text-muted-foreground">{name(l.approverId)}</TableCell>
                        <TableCell className="text-right">{cancel(l)}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
            )}
          </CardContent>
        </Card>
      </PageBody>
    </>
  );
}
