import { notFound } from "next/navigation";
import { PageBody, PageHeader } from "@/components/page-header";
import { ToneBadge } from "@/components/status-badge";
import { Card, CardContent } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { db } from "@/lib/data/repo";
import { fmtDate, fmtMonth, todayISO } from "@/lib/domain/dates";
import { money } from "@/lib/format";
import { canEditPay, canManageHR } from "@/lib/hr/access";
import { expiryOf, leaveStartOf, monthRange, ruleAt, shiftMonth } from "@/lib/hr/calendar";
import { DEPARTMENT_LABEL, accountOptions, inProbation, isEmployed, salaryAt } from "@/lib/hr/domain";
import { bookOf, leaveLeft } from "@/lib/hr/leave";
import { hrData } from "@/lib/hr/repo";
import { requireUser } from "@/lib/session";
import { cn } from "@/lib/utils";
import { AdjustmentDialog, EmployeeDialog, SalaryDialog } from "../hr-client";
import { dayNum } from "../ui";

export const metadata = { title: "Nhân viên" };

export default async function EmployeesPage() {
  const user = await requireUser();
  if (!canManageHR(user)) notFound();
  const today = todayISO();
  const { employees, salaries, leaves, adjustments, cal } = await hrData();
  const all = (await db()).users;
  const userName = new Map(all.map((u) => [u.id, u.name]));
  const users = accountOptions(all, employees).map((u) => ({ id: u.id, name: u.name, email: u.email }));
  const month = today.slice(0, 7), y = Number(month.slice(0, 4));
  // Đổi lương: từ đầu năm trước tới 3 tháng tới
  const months = monthRange(`${y - 1}-01`, shiftMonth(month, 3)).reverse();
  // Phép tồn trước khi dùng app ghi vào năm liền trước tháng bắt đầu tính phép
  const years = [y, y - 1].filter((v) => v >= Number(leaveStartOf(cal.settings).slice(0, 4)) - 1).map((year) => ({ year, expiry: expiryOf(cal.settings, year + 1) }));
  const rule = ruleAt(cal.settings, month), probation = { days: rule.probationDays, pct: rule.probationPct };
  const active = (e: (typeof employees)[number]) => isEmployed(e, today);
  const sorted = [...employees].sort((a, b) => Number(active(b)) - Number(active(a)) || a.department.localeCompare(b.department) || a.fullName.localeCompare(b.fullName));

  return (
    <>
      <PageHeader title="Nhân viên" crumbs={[{ href: "/hr", label: "Nhân sự" }]} actions={<EmployeeDialog users={users} probation={probation} />} />
      <PageBody>
        <Card>
          <CardContent>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Họ tên</TableHead>
                  <TableHead>Phòng ban</TableHead>
                  <TableHead>Chức danh</TableHead>
                  <TableHead>Vào làm</TableHead>
                  <TableHead className="text-right">Lương cơ bản</TableHead>
                  <TableHead className="text-right">Phụ cấp</TableHead>
                  <TableHead className="text-right">Lương đóng BH</TableHead>
                  <TableHead className="text-right">Phép còn</TableHead>
                  <TableHead />
                </TableRow>
              </TableHeader>
              <TableBody>
                {sorted.map((e) => {
                  const { left, old } = leaveLeft(cal, bookOf(e, leaves, adjustments), today);
                  const levels = salaries.filter((s) => s.employeeId === e.id), pay = salaryAt(levels, e.id, month), next = levels.filter((s) => s.fromMonth > month && s !== pay).at(-1);
                  return (
                    <TableRow key={e.id} className={cn(!active(e) && "opacity-50")}>
                      <TableCell>
                        <div className="font-medium">{e.fullName}</div>
                        <div className="text-xs text-muted-foreground">{e.email}</div>
                      </TableCell>
                      <TableCell>{DEPARTMENT_LABEL[e.department]}</TableCell>
                      <TableCell>
                        {e.title}
                        {active(e) && inProbation(e, today) && (
                          <ToneBadge t="amber" className="ml-1">
                            Thử việc tới {fmtDate(e.probationEnd)}
                          </ToneBadge>
                        )}
                        {e.kpiEligible && (
                          <ToneBadge t="violet" className="ml-1">
                            KPI
                          </ToneBadge>
                        )}
                        {e.endDate && (
                          <ToneBadge t="gray" className="ml-1">
                            {active(e) ? `Làm tới ${fmtDate(e.endDate)}` : `Đã nghỉ ${fmtDate(e.endDate)}`}
                          </ToneBadge>
                        )}
                      </TableCell>
                      <TableCell className="whitespace-nowrap">{fmtDate(e.startDate)}</TableCell>
                      <TableCell className="text-right tabular-nums">
                        {money(pay?.baseSalary)}
                        {next && <div className="text-xs whitespace-nowrap text-muted-foreground">Từ {fmtMonth(next.fromMonth)}: {money(next.baseSalary)}</div>}
                      </TableCell>
                      <TableCell className="text-right tabular-nums">{pay?.allowance ? money(pay.allowance) : "—"}</TableCell>
                      <TableCell className="text-right tabular-nums">{pay?.insuranceBase ? money(pay.insuranceBase) : "—"}</TableCell>
                      <TableCell className="text-right tabular-nums" >
                        {dayNum(left)}{old > 0 && <div className="text-xs text-amber-700">{dayNum(old)} của {y - 1}</div>}
                      </TableCell>
                      <TableCell>
                        <div className="flex items-center justify-end">
                        {canEditPay(user, e) && <SalaryDialog employee={e} levels={levels} months={months} />}
                        {canEditPay(user, e) && <AdjustmentDialog employee={e} years={years} left={left} rows={adjustments.filter((a) => a.employeeId === e.id && a.year >= y - 1).map((a) => ({ ...a, by: a.createdById && userName.get(a.createdById) }))} />}
                        <EmployeeDialog employee={e} users={users} probation={probation} />
                        </div>
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </CardContent>
        </Card>
      </PageBody>
    </>
  );
}
