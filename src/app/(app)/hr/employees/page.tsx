import { notFound } from "next/navigation";
import { PageBody, PageHeader } from "@/components/page-header";
import { ToneBadge } from "@/components/status-badge";
import { Card, CardContent } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { db } from "@/lib/data/repo";
import { fmtDate, fmtMonth, todayISO } from "@/lib/domain/dates";
import { money } from "@/lib/format";
import { canEditPay, canManageHR } from "@/lib/hr/access";
import { DEPARTMENT_LABEL, accountOptions, inProbation, isEmployed, leaveBalance, salaryAt } from "@/lib/hr/domain";
import { monthRange } from "@/lib/hr/payroll";
import { hrData } from "@/lib/hr/repo";
import { requireUser } from "@/lib/session";
import { cn } from "@/lib/utils";
import { AdjustmentDialog, CarryOverDialog, EmployeeDialog, SalaryDialog } from "../hr-client";
import { dayNum } from "../ui";

export const metadata = { title: "Nhân viên" };

export default async function EmployeesPage() {
  const user = await requireUser();
  if (!canManageHR(user)) notFound();
  const today = todayISO();
  const { employees, salaries, leaves, adjustments, holidaySet } = await hrData();
  const all = (await db()).users;
  const userName = new Map(all.map((u) => [u.id, u.name]));
  const users = accountOptions(all, employees).map((u) => ({ id: u.id, name: u.name, email: u.email }));
  const month = today.slice(0, 7), y = Number(month.slice(0, 4));
  // Đổi lương: từ đầu năm trước tới 3 tháng tới
  const months = monthRange(`${y - 1}-01`, new Date(Date.UTC(y, Number(month.slice(5)) + 2, 1)).toISOString().slice(0, 7)).reverse();
  // Cuối năm (từ tháng 11) chuyển phép năm nay; đầu năm chuyển phép năm trước
  const carry = Number(month.slice(5)) >= 11 ? y : y - 1;
  const working = employees.filter((e) => isEmployed(e, today));
  const active = (e: (typeof employees)[number]) => isEmployed(e, today);
  const sorted = [...employees].sort((a, b) => Number(active(b)) - Number(active(a)) || a.department.localeCompare(b.department) || a.fullName.localeCompare(b.fullName));

  return (
    <>
      <PageHeader title="Nhân viên" crumbs={[{ href: "/hr", label: "Nhân sự" }]} actions={
        <>
          <CarryOverDialog year={carry} rows={working.filter((e) => canEditPay(user, e) && (!e.startDate || e.startDate <= `${carry}-12-31`)).map((e) => ({ id: e.id, fullName: e.fullName, left: leaveBalance(e, leaves, adjustments, `${carry}-12-31`, holidaySet).available, carried: adjustments.find((a) => a.employeeId === e.id && a.year === carry + 1 && a.kind === "CARRY")?.days }))} />
          <EmployeeDialog users={users} />
        </>
      } />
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
                  const b = leaveBalance(e, leaves, adjustments, today, holidaySet);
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
                      <TableCell className="text-right tabular-nums" title={`Tích luỹ ${b.accrued} · điều chỉnh ${b.adjust} · đã dùng ${b.used} · cuối năm ${b.yearEnd}`}>
                        {dayNum(b.available)}
                      </TableCell>
                      <TableCell>
                        <div className="flex items-center justify-end">
                        {canEditPay(user, e) && <SalaryDialog employee={e} levels={levels} months={months} />}
                        {canEditPay(user, e) && <AdjustmentDialog employee={e} year={b.year} rows={adjustments.filter((a) => a.employeeId === e.id && a.year >= b.year).map((a) => ({ ...a, by: a.createdById && userName.get(a.createdById) }))} />}
                        <EmployeeDialog employee={e} users={users} />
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
