import { notFound } from "next/navigation";
import { MonthPicker } from "@/components/month-picker";
import { PageBody, PageHeader } from "@/components/page-header";
import { ToneBadge } from "@/components/status-badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { db } from "@/lib/data/repo";
import { fmtDate, fmtMonth, todayISO } from "@/lib/domain/dates";
import { canApproveLeave, canManageHR, isLeaveApprover } from "@/lib/hr/access";
import { DEPARTMENT_LABEL, LEAVE_STATUS_LABEL, LEAVE_TYPE_LABEL, isWorkday, leaveBalance, leaveDaysInMonth, leaveDaysInYear, type Leave } from "@/lib/hr/domain";
import { hrData } from "@/lib/hr/repo";
import { requireUser } from "@/lib/session";
import { cn } from "@/lib/utils";
import { LeaveDecisionButtons, LeaveRequestDialog } from "../hr-client";
import { LEAVE_TONE, leavePeriod } from "../ui";

export const metadata = { title: "Nghỉ phép" };

const CELL: Record<Leave["type"], string> = {
  ANNUAL: "bg-emerald-500/80",
  SICK: "bg-sky-500/80",
  UNPAID: "bg-amber-500/80",
  OTHER: "bg-violet-500/80",
};

export default async function LeavesPage({ searchParams }: { searchParams: Promise<{ m?: string }> }) {
  const user = await requireUser();
  if (!isLeaveApprover(user)) notFound();
  const manage = canManageHR(user);
  const today = todayISO();
  const current = today.slice(0, 7);
  const month = (await searchParams).m ?? current;
  const { employees, leaves, adjustments } = await hrData();
  const users = (await db()).users;
  const name = (id?: string) => users.find((u) => u.id === id)?.name ?? "";
  const emp = new Map(employees.map((e) => [e.id, e]));
  // Sales Manager / Ops Manager chỉ thấy phòng mình
  const dept = user.role === "OPS_MANAGER" ? "OPERATIONS" : "SALES";
  const visible = employees.filter((e) => manage || e.department === dept);
  const visIds = new Set(visible.map((e) => e.id));

  const pending = leaves.filter((l) => l.status === "PENDING" && visIds.has(l.employeeId)).sort((a, b) => a.startDate.localeCompare(b.startDate));
  const first = `${month}-01`;
  const [y, m] = month.split("-").map(Number);
  const lastDay = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const last = `${month}-${String(lastDay).padStart(2, "0")}`;
  const inMonth = leaves.filter((l) => visIds.has(l.employeeId) && l.status === "APPROVED" && l.startDate <= last && l.endDate >= first);
  const days = Array.from({ length: lastDay }, (_, i) => `${month}-${String(i + 1).padStart(2, "0")}`);
  const rows = visible.filter((e) => e.active || inMonth.some((l) => l.employeeId === e.id));
  const onLeave = (eid: string, d: string) => inMonth.find((l) => l.employeeId === eid && l.startDate <= d && l.endDate >= d);

  return (
    <>
      <PageHeader
        title="Nghỉ phép"
        crumbs={[{ href: "/hr", label: "Nhân sự" }]}
        actions={
          <>
            {manage && <LeaveRequestDialog employees={employees.filter((e) => e.active)} label="Tạo đơn hộ" />}
            <MonthPicker value={month} current={current} />
          </>
        }
      />
      <PageBody>
        <Card>
          <CardHeader>
            <CardTitle>Chờ duyệt ({pending.length})</CardTitle>
            <CardDescription>{manage ? "Toàn công ty" : `Phòng ${DEPARTMENT_LABEL[dept]}`} · không tự duyệt đơn của chính mình</CardDescription>
          </CardHeader>
          <CardContent>
            {pending.length === 0 ? (
              <p className="text-sm text-muted-foreground">Không có đơn chờ duyệt.</p>
            ) : (
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Nhân viên</TableHead>
                    <TableHead>Thời gian</TableHead>
                    <TableHead>Loại</TableHead>
                    <TableHead className="text-right">Ngày</TableHead>
                    <TableHead>Lý do · bàn giao</TableHead>
                    <TableHead className="text-right">Phép còn</TableHead>
                    <TableHead />
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {pending.map((l) => {
                    const e = emp.get(l.employeeId)!;
                    const b = leaveBalance(e, leaves, adjustments, l.startDate);
                    const clash = leaves.filter(
                      (o) => o.id !== l.id && o.status === "APPROVED" && emp.get(o.employeeId)?.department === e.department && o.startDate <= l.endDate && o.endDate >= l.startDate,
                    );
                    return (
                      <TableRow key={l.id}>
                        <TableCell>
                          <div className="font-medium">{e.fullName}</div>
                          <div className="text-xs text-muted-foreground">{DEPARTMENT_LABEL[e.department]}</div>
                        </TableCell>
                        <TableCell className="whitespace-nowrap">
                          {leavePeriod(l)}
                          {clash.length > 0 && (
                            <div className="text-xs text-amber-700">Cùng nghỉ: {clash.map((o) => emp.get(o.employeeId)?.fullName).join(", ")}</div>
                          )}
                        </TableCell>
                        <TableCell>{LEAVE_TYPE_LABEL[l.type]}</TableCell>
                        <TableCell className="text-right tabular-nums">{l.days}</TableCell>
                        <TableCell className="max-w-72">
                          <div className="truncate" title={l.reason}>{l.reason}</div>
                          {l.handover && <div className="truncate text-xs text-muted-foreground" title={l.handover}>Bàn giao: {l.handover}</div>}
                        </TableCell>
                        <TableCell className={cn("text-right tabular-nums", l.type === "ANNUAL" && leaveDaysInYear(l, b.year) > b.yearEnd && "text-rose-700")}>{b.yearEnd}</TableCell>
                        <TableCell>{canApproveLeave(user, e) ? <LeaveDecisionButtons leaveId={l.id} /> : <span className="text-xs text-muted-foreground">Người khác duyệt</span>}</TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Lịch nghỉ tháng {fmtMonth(month)}</CardTitle>
            <CardDescription className="flex flex-wrap gap-3">
              {(Object.keys(CELL) as Leave["type"][]).map((t) => (
                <span key={t} className="inline-flex items-center gap-1">
                  <span className={cn("size-3 rounded-sm", CELL[t])} /> {LEAVE_TYPE_LABEL[t]}
                </span>
              ))}
            </CardDescription>
          </CardHeader>
          <CardContent className="overflow-x-auto">
            <table className="w-full border-separate border-spacing-0 text-xs">
              <thead>
                <tr>
                  <th className="sticky left-0 bg-card pr-2 text-left font-medium">Nhân viên</th>
                  {days.map((d) => (
                    <th key={d} className={cn("w-6 min-w-6 text-center font-normal", !isWorkday(d) && "text-muted-foreground/50", d === today && "font-bold text-primary")}>
                      {Number(d.slice(8))}
                    </th>
                  ))}
                  <th className="pl-2 text-right font-medium">Ngày</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((e) => {
                  const total = inMonth.filter((l) => l.employeeId === e.id).reduce((t, l) => t + leaveDaysInMonth(l, month), 0);
                  return (
                    <tr key={e.id}>
                      <td className="sticky left-0 max-w-40 truncate bg-card py-0.5 pr-2">{e.fullName}</td>
                      {days.map((d) => {
                        const l = onLeave(e.id, d);
                        const half = l && ((d === l.startDate && l.startHalf) || (d === l.endDate && l.endHalf));
                        return (
                          <td key={d} className={cn("h-6 border-l border-background p-0", !isWorkday(d) && "bg-muted/60")}>
                            {l && isWorkday(d) && (
                              <div
                                className={cn("h-5 rounded-sm", CELL[l.type], half && "w-1/2")}
                                title={`${e.fullName} · ${LEAVE_TYPE_LABEL[l.type]} · ${fmtDate(d)}${half ? " (nửa ngày)" : ""}`}
                              />
                            )}
                          </td>
                        );
                      })}
                      <td className="pl-2 text-right tabular-nums">{total || ""}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Đơn nghỉ trong tháng</CardTitle>
          </CardHeader>
          <CardContent>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Nhân viên</TableHead>
                  <TableHead>Thời gian</TableHead>
                  <TableHead>Loại</TableHead>
                  <TableHead className="text-right">Ngày</TableHead>
                  <TableHead>Trạng thái</TableHead>
                  <TableHead>Người duyệt</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {leaves
                  .filter((l) => visIds.has(l.employeeId) && l.startDate <= last && l.endDate >= first)
                  .map((l) => (
                    <TableRow key={l.id}>
                      <TableCell>{emp.get(l.employeeId)?.fullName}</TableCell>
                      <TableCell className="whitespace-nowrap">{leavePeriod(l)}</TableCell>
                      <TableCell>{LEAVE_TYPE_LABEL[l.type]}</TableCell>
                      <TableCell className="text-right tabular-nums">{l.days}</TableCell>
                      <TableCell>
                        <ToneBadge t={LEAVE_TONE[l.status]}>{LEAVE_STATUS_LABEL[l.status]}</ToneBadge>
                      </TableCell>
                      <TableCell className="text-muted-foreground">{name(l.approverId)}</TableCell>
                    </TableRow>
                  ))}
              </TableBody>
            </Table>
          </CardContent>
        </Card>
      </PageBody>
    </>
  );
}
