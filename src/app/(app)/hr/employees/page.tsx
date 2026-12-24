import { notFound } from "next/navigation";
import { PageBody, PageHeader } from "@/components/page-header";
import { ToneBadge } from "@/components/status-badge";
import { Card, CardContent } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { db } from "@/lib/data/repo";
import { fmtDate, todayISO } from "@/lib/domain/dates";
import { money } from "@/lib/format";
import { canManageHR } from "@/lib/hr/access";
import { DEPARTMENT_LABEL, accountOptions, leaveBalance } from "@/lib/hr/domain";
import { hrData } from "@/lib/hr/repo";
import { requireUser } from "@/lib/session";
import { AdjustmentDialog, EmployeeDialog } from "../hr-client";

export const metadata = { title: "Nhân viên" };

export default async function EmployeesPage() {
  const user = await requireUser();
  if (!canManageHR(user)) notFound();
  const today = todayISO();
  const { employees, leaves, adjustments } = await hrData();
  const users = accountOptions((await db()).users, employees).map((u) => ({ id: u.id, name: u.name, email: u.email }));
  const sorted = [...employees].sort((a, b) => Number(b.active) - Number(a.active) || a.department.localeCompare(b.department) || a.fullName.localeCompare(b.fullName));

  return (
    <>
      <PageHeader title="Nhân viên" crumbs={[{ href: "/hr", label: "Nhân sự" }]} actions={<EmployeeDialog users={users} />} />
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
                  <TableHead className="text-right">Mức hưởng</TableHead>
                  <TableHead className="text-right">Lương đóng BH</TableHead>
                  <TableHead className="text-right">Phép còn</TableHead>
                  <TableHead />
                </TableRow>
              </TableHeader>
              <TableBody>
                {sorted.map((e) => {
                  const b = leaveBalance(e, leaves, adjustments, today);
                  const probation = e.probationEnd && e.probationEnd >= today;
                  return (
                    <TableRow key={e.id} className={e.active ? undefined : "opacity-50"}>
                      <TableCell>
                        <div className="font-medium">{e.fullName}</div>
                        <div className="text-xs text-muted-foreground">{e.email}</div>
                      </TableCell>
                      <TableCell>{DEPARTMENT_LABEL[e.department]}</TableCell>
                      <TableCell>
                        {e.title}
                        {probation && (
                          <ToneBadge t="amber" className="ml-1">
                            Thử việc
                          </ToneBadge>
                        )}
                        {e.kpiEligible && (
                          <ToneBadge t="violet" className="ml-1">
                            KPI
                          </ToneBadge>
                        )}
                        {!e.active && (
                          <ToneBadge t="gray" className="ml-1">
                            Đã nghỉ
                          </ToneBadge>
                        )}
                      </TableCell>
                      <TableCell className="whitespace-nowrap">{fmtDate(e.startDate)}</TableCell>
                      <TableCell className="text-right tabular-nums">{money(e.baseSalary)}</TableCell>
                      <TableCell className="text-right tabular-nums">{e.salaryRate}%</TableCell>
                      <TableCell className="text-right tabular-nums">{e.insuranceBase ? money(e.insuranceBase) : "—"}</TableCell>
                      <TableCell className="text-right tabular-nums" title={`Tích luỹ ${b.accrued} · điều chỉnh ${b.adjust} · đã dùng ${b.used} · cuối năm ${b.yearEnd}`}>
                        {b.available}
                      </TableCell>
                      <TableCell className="whitespace-nowrap text-right">
                        <AdjustmentDialog employee={e} year={b.year} />
                        <EmployeeDialog employee={e} users={users} />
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
