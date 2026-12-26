import Link from "next/link";
import { InfoTip } from "@/components/info-tip";
import { notFound } from "next/navigation";
import { Metric, MetricRow } from "@/components/lean";
import { PageBody, PageHeader } from "@/components/page-header";
import { ToneBadge } from "@/components/status-badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableFooter, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { fmtDate, fmtMonth, todayISO, vnDay } from "@/lib/domain/dates";
import { money, moneyShort } from "@/lib/format";
import { canManageHR, canPayPayroll } from "@/lib/hr/access";
import { DEPARTMENT_LABEL, DEPARTMENTS } from "@/lib/hr/domain";
import { accountingSaturday, monthRange, paySchedule } from "@/lib/hr/calendar";
import { hrData } from "@/lib/hr/repo";
import { requireUser } from "@/lib/session";
import { CreatePayrollButton } from "./payroll-client";
import { PAYROLL_STATUS } from "./status";

export const metadata = { title: "Bảng lương" };

export default async function PayrollListPage({ searchParams }: { searchParams: Promise<{ y?: string }> }) {
  const user = await requireUser();
  if (!canPayPayroll(user)) notFound();
  const today = todayISO();
  const current = today.slice(0, 7);
  const prev = new Date(Date.UTC(Number(current.slice(0, 4)), Number(current.slice(5, 7)) - 2, 1)).toISOString().slice(0, 7);
  const { payrolls, payslips, employees, cal } = await hrData();
  const year = (await searchParams).y ?? current.slice(0, 4);
  const years = [...new Set([current.slice(0, 4), ...payrolls.map((p) => p.month.slice(0, 4))])].sort().reverse();
  const inYear = payrolls.filter((p) => p.month.startsWith(year)).sort((a, b) => a.month.localeCompare(b.month));
  const slips = (pid: string) => payslips.filter((s) => s.payrollId === pid);
  const sum = (xs: { net: number }[]) => xs.reduce((t, x) => t + x.net, 0);
  // Mọi tháng còn thiếu từ bảng lương đầu tiên tới nay (chưa có bảng nào: tháng trước + tháng này)
  const missing = monthRange([prev, ...payrolls.map((p) => p.month)].sort()[0], current).filter((m) => !payrolls.some((p) => p.month === m)).slice(-3);

  const byDept = DEPARTMENTS.map((d) => ({
    d,
    months: inYear.map((p) => sum(slips(p.id).filter((s) => s.department === d))),
  })).filter((r) => r.months.some((v) => v > 0));
  const yearTotal = inYear.reduce((t, p) => t + sum(slips(p.id)), 0);
  const yearGross = inYear.reduce((t, p) => t + slips(p.id).reduce((a, s) => a + s.gross, 0), 0);
  const yearIns = inYear.reduce((t, p) => t + slips(p.id).reduce((a, s) => a + s.insurance, 0), 0);
  const yearEmpIns = inYear.reduce((t, p) => t + slips(p.id).reduce((a, s) => a + s.employerInsurance, 0), 0);

  return (
    <>
      <PageHeader
        title="Bảng lương"
        crumbs={[{ href: "/hr", label: "Nhân sự" }]}
        actions={canManageHR(user) && missing.map((m) => (
          <CreatePayrollButton key={m} month={m} label={`Tạo lương ${fmtMonth(m)}`} />
        ))}
      />
      <PageBody>
        <div className="flex gap-2 text-sm">
          {years.map((y) => (
            <Link key={y} href={`/hr/payroll?y=${y}`} className={y === year ? "font-semibold underline" : "text-muted-foreground"}>
              {y}
            </Link>
          ))}
        </div>
        <MetricRow>
          <Metric label={`Thực lĩnh năm ${year}`} value={moneyShort(yearTotal)} hint={`${inYear.length} tháng`} />
          <Metric label="Tổng thu nhập (gross)" value={moneyShort(yearGross)} />
          <Metric label="Bảo hiểm người lao động" value={moneyShort(yearIns)} info="10,5% lương đóng BH, tới mức trần luật định" />
          <Metric label="BH công ty đóng" value={moneyShort(yearEmpIns)} info="21,5% lương đóng BH (BHXH 17,5 · BHYT 3 · BHTN 1), chưa gồm kinh phí công đoàn. Chi phí công ty, vào Báo cáo tháng" />
        </MetricRow>

        <Card>
          <CardHeader>
            <CardTitle>Các tháng<InfoTip>Ngày 1 app tự lập bảng nháp của tháng trước: công, phép, hoa hồng tour đã Hoàn tất, thưởng KPI, bảo hiểm, thuế TNCN; còn nháp thì tính lại mỗi đêm. Quản lý chốt, Kế toán đánh dấu đã trả.</InfoTip></CardTitle>
          </CardHeader>
          <CardContent>
            {inYear.length === 0 ? (
              <p className="text-sm text-muted-foreground">Chưa có bảng lương năm {year}.</p>
            ) : (
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Tháng</TableHead>
                    <TableHead className="text-right">Nhân viên</TableHead>
                    <TableHead className="text-right">Công định mức</TableHead>
                    <TableHead className="text-right">Gross</TableHead>
                    <TableHead className="text-right">Thực lĩnh</TableHead>
                    <TableHead>Ngày trả</TableHead>
                    <TableHead>Trạng thái</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {[...inYear].reverse().map((p) => {
                    const st = PAYROLL_STATUS[p.status];
                    return (
                      <TableRow key={p.id}>
                        <TableCell>
                          <Link href={`/hr/payroll/${p.id}`} className="font-medium underline-offset-4 hover:underline">
                            Lương {fmtMonth(p.month)}
                          </Link>
                        </TableCell>
                        <TableCell className="text-right tabular-nums">{slips(p.id).length}</TableCell>
                        <TableCell className="text-right tabular-nums">{p.normDays}</TableCell>
                        <TableCell className="text-right tabular-nums">{money(slips(p.id).reduce((a, s) => a + s.gross, 0))}</TableCell>
                        <TableCell className="text-right font-medium tabular-nums">{money(sum(slips(p.id)))}</TableCell>
                        <TableCell className="whitespace-nowrap">{fmtDate(p.paidAt ? vnDay(p.paidAt) : paySchedule(cal, p.month, accountingSaturday(cal, employees)).pay)}</TableCell>
                        <TableCell>
                          <ToneBadge t={st.tone}>{st.label}</ToneBadge>
                        </TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
            )}
          </CardContent>
        </Card>

        {byDept.length > 0 && (
          <Card>
            <CardHeader>
              <CardTitle>Thực lĩnh theo phòng ban · {year}</CardTitle>
            </CardHeader>
            <CardContent className="overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Phòng ban</TableHead>
                    {inYear.map((p) => (
                      <TableHead key={p.id} className="text-right">
                        {p.month.slice(5)}
                      </TableHead>
                    ))}
                    <TableHead className="text-right">Cả năm</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {byDept.map((r) => (
                    <TableRow key={r.d}>
                      <TableCell>{DEPARTMENT_LABEL[r.d]}</TableCell>
                      {r.months.map((v, i) => (
                        <TableCell key={i} className="text-right tabular-nums">
                          {moneyShort(v)}
                        </TableCell>
                      ))}
                      <TableCell className="text-right font-medium tabular-nums">{moneyShort(r.months.reduce((a, b) => a + b, 0))}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
                <TableFooter>
                  <TableRow>
                    <TableCell>Tổng</TableCell>
                    {inYear.map((p) => (
                      <TableCell key={p.id} className="text-right tabular-nums">
                        {moneyShort(sum(slips(p.id)))}
                      </TableCell>
                    ))}
                    <TableCell className="text-right tabular-nums">{moneyShort(yearTotal)}</TableCell>
                  </TableRow>
                </TableFooter>
              </Table>
            </CardContent>
          </Card>
        )}
      </PageBody>
    </>
  );
}
