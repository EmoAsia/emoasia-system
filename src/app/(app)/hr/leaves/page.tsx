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
import { DEPARTMENT_LABEL, LEAVE_LIMIT, LEAVE_STATUS_LABEL, LEAVE_TYPE_LABEL, isEmployed, isWorkday, leaveBalance, leaveDaysInMonth, leaveDaysInYear, leaveTypeText, type Leave } from "@/lib/hr/domain";
import { hrData } from "@/lib/hr/repo";
import { requireUser } from "@/lib/session";
import { cn } from "@/lib/utils";
import { CancelLeaveButton, LeaveDecisionButtons, LeaveRequestDialog } from "../hr-client";
import { LEAVE_TONE, dayNum, leavePeriod, leavePerson, standIns } from "../ui";

export const metadata = { title: "Nghỉ phép" };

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
  const { employees, leaves, adjustments, holidays, holidaySet } = h;
  const name = (id?: string) => d.users.find((u) => u.id === id)?.name ?? "";
  const emp = new Map(employees.map((e) => [e.id, e]));
  // Sales Manager / Ops Manager chỉ thấy phòng mình
  const dept = leaveScope(user);
  const visible = employees.filter((e) => !dept || e.department === dept);
  const visIds = new Set(visible.map((e) => e.id));

  const pending = leaves.filter((l) => l.status === "PENDING" && visIds.has(l.employeeId)).sort((a, b) => a.startDate.localeCompare(b.startDate));
  const first = `${month}-01`;
  const [y, m] = month.split("-").map(Number);
  const lastDay = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const last = `${month}-${String(lastDay).padStart(2, "0")}`;
  const touching = leaves.filter((l) => visIds.has(l.employeeId) && l.startDate <= last && l.endDate >= first);
  const inMonth = touching.filter((l) => l.status === "APPROVED");
  const days = Array.from({ length: lastDay }, (_, i) => `${month}-${String(i + 1).padStart(2, "0")}`);
  const rows = visible.filter((e) => (isEmployed(e, first) && (!e.startDate || e.startDate <= last)) || inMonth.some((l) => l.employeeId === e.id));
  const onLeave = (eid: string, day: string) => inMonth.find((l) => l.employeeId === eid && l.startDate <= day && l.endDate >= day);
  const holidayName = new Map(holidays.map((x) => [x.date, x.name]));
  const off = (day: string) => !isWorkday(day) || holidaySet.has(day);

  /** Dòng chờ duyệt — dùng chung cho bảng (máy tính) và thẻ (điện thoại) */
  const asks = pending.map((l) => {
    const e = emp.get(l.employeeId)!;
    const b = leaveBalance(e, leaves, adjustments, l.startDate, holidaySet);
    const clash = leaves.filter((o) => o.id !== l.id && o.status === "APPROVED" && emp.get(o.employeeId)?.department === e.department && o.startDate <= l.endDate && o.endDate >= l.startDate);
    const work = e.userId ? workDuringLeave(e.userId, d, l.startDate, l.endDate) : "";
    const limit = LEAVE_LIMIT[l.type];
    return {
      l, e, limit: limit && l.days > limit ? `Luật cho ${limit} ngày hưởng lương` : "", left: b.yearEnd, short: l.type === "ANNUAL" && leaveDaysInYear(l, b.year, holidaySet) > b.yearEnd,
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
        title="Nghỉ phép"
        crumbs={[{ href: "/hr", label: "Nhân sự" }]}
        actions={
          <>
            {manage && <LeaveRequestDialog employees={employees.filter((e) => isEmployed(e, today) && e.userId !== user.id).map((e) => leavePerson(e, h, today))} people={standIns(employees, today)} holidays={holidays.map((x) => x.date)} year={Number(current.slice(0, 4))} />}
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
              {asks.map(({ l, e, left, short, notes, hand, action, limit }) => (
                <li key={l.id} className="rounded-lg border p-3 text-sm">
                  <div className="flex items-baseline justify-between gap-2"><b className="font-medium">{e.fullName}</b><span className="text-xs text-muted-foreground">{DEPARTMENT_LABEL[e.department]}</span></div>
                  <div className="mt-1">{leavePeriod(l)} · {dayNum(l.days)} ngày · {LEAVE_TYPE_LABEL[l.type]}</div>
                  {limit && <div className="text-xs text-amber-700">{limit}</div>}
                  {notes}
                  <div className="mt-1">{l.reason}</div>
                  {hand && <div className="text-xs text-muted-foreground">{hand}</div>}
                  <div className={cn("mt-1 text-xs text-muted-foreground", short && "text-rose-700")}>Phép còn tới cuối năm: {dayNum(left)}</div>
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
                      <TableHead className="text-right">Phép còn<InfoTip>Tới cuối năm, chưa trừ đơn này</InfoTip></TableHead>
                      <TableHead />
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {asks.map(({ l, e, left, short, notes, hand, action, limit }) => (
                      <TableRow key={l.id}>
                        <TableCell>
                          <div className="font-medium">{e.fullName}</div>
                          <div className="text-xs text-muted-foreground">{DEPARTMENT_LABEL[e.department]}</div>
                        </TableCell>
                        <TableCell><span className="whitespace-nowrap">{leavePeriod(l)}</span>{notes}</TableCell>
                        <TableCell>{LEAVE_TYPE_LABEL[l.type]}{limit && <div className="text-xs text-amber-700">{limit}</div>}</TableCell>
                        <TableCell className="text-right tabular-nums">{dayNum(l.days)}</TableCell>
                        <TableCell className="max-w-72">
                          <div className="truncate" title={l.reason}>{l.reason}</div>
                          {hand && <div className="truncate text-xs text-muted-foreground" title={hand}>{hand}</div>}
                        </TableCell>
                        <TableCell className={cn("text-right tabular-nums", short && "text-rose-700")}>{dayNum(left)}</TableCell>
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
            <CardTitle>Lịch nghỉ tháng {fmtMonth(month)}</CardTitle>
            <div className="flex flex-wrap gap-x-3 gap-y-1 text-xs text-muted-foreground">
              {LEGEND.map(([cls, label]) => <span key={label} className="inline-flex items-center gap-1"><span className={cn("size-3 rounded-sm", cls)} /> {label}</span>)}
              <span className="inline-flex items-center gap-1"><span className="size-3 rounded-sm bg-rose-100" /> Ngày lễ{manage && <Link href="/settings?tab=lists" className="ml-1 underline">Sửa</Link>}</span>
            </div>
          </CardHeader>
          <CardContent className="overflow-x-auto">
            <table className="w-full border-separate border-spacing-0 text-xs">
              <thead>
                <tr>
                  <th className="sticky left-0 z-10 bg-card pr-2 text-left font-medium">Nhân viên</th>
                  {days.map((day) => (
                    <th key={day} title={holidayName.get(day)} className={cn("w-6 min-w-6 text-center font-normal", off(day) && "text-muted-foreground/50", holidaySet.has(day) && "text-rose-700", day === today && "font-bold text-primary")}>{Number(day.slice(8))}</th>
                  ))}
                  <th className="pl-2 text-right font-medium">Ngày</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((e) => {
                  const total = inMonth.filter((l) => l.employeeId === e.id).reduce((t, l) => t + leaveDaysInMonth(l, month, holidaySet), 0);
                  return (
                    <tr key={e.id}>
                      <td className="sticky left-0 z-10 max-w-32 truncate bg-card py-0.5 pr-2 md:max-w-40">{e.fullName}</td>
                      {days.map((day) => {
                        const l = off(day) ? undefined : onLeave(e.id, day);
                        const half = l && ((day === l.startDate && l.startHalf) || (day === l.endDate && l.endHalf));
                        return (
                          <td key={day} className={cn("h-6 border-l border-background p-0", !isWorkday(day) && "bg-muted/60", holidaySet.has(day) && "bg-rose-100")}>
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

        <Card>
          <CardHeader><CardTitle>Đơn nghỉ trong tháng ({touching.length})</CardTitle></CardHeader>
          <CardContent>
            {touching.length === 0 && <p className="text-sm text-muted-foreground">Không có đơn nghỉ.</p>}
            <ul className="divide-y md:hidden">
              {touching.map((l) => (
                <li key={l.id} className="py-2.5 text-sm first:pt-0">
                  <div className="flex items-center justify-between gap-2"><b className="font-medium">{emp.get(l.employeeId)?.fullName}</b><ToneBadge t={LEAVE_TONE[l.status]}>{LEAVE_STATUS_LABEL[l.status]}</ToneBadge></div>
                  <div className="mt-0.5 flex items-center justify-between gap-2"><span>{leavePeriod(l)} · {dayNum(l.days)} ngày · {LEAVE_TYPE_LABEL[l.type]}</span>{cancel(l)}</div>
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
                        <TableCell>{leaveTypeText(l.type)}</TableCell>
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
