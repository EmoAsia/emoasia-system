import { Download } from "lucide-react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { InfoTip } from "@/components/info-tip";
import { Metric, MetricRow } from "@/components/lean";
import { PageBody, PageHeader } from "@/components/page-header";
import { ToneBadge } from "@/components/status-badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableFooter, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { fundOptionsOf } from "@/lib/data/funds";
import { db } from "@/lib/data/repo";
import { sql } from "@/lib/data/sql";
import { fmtDate, fmtMonth, todayISO, vnDay } from "@/lib/domain/dates";
import { financeEnabled } from "@/lib/features";
import { money, moneyShort } from "@/lib/format";
import { canEditPay, canManageHR } from "@/lib/hr/access";
import { DEPARTMENT_LABEL, type Department } from "@/lib/hr/domain";
import { AUTO_KEYS, isEdited, type AutoKey, type Payslip } from "@/lib/hr/payroll";
import { payrollWarnings } from "@/lib/hr/payroll-check";
import { buildPayroll, payrollDiff, payrollSales } from "@/lib/hr/payroll-data";
import { hrData } from "@/lib/hr/repo";
import { requireUser } from "@/lib/session";
import { PayrollStatusButtons, PayslipEditDialog, RecalcButton } from "../payroll-client";
import { PAYROLL_STATUS } from "../status";

export const metadata = { title: "Bảng lương tháng" };

const AUTO_LABEL: Record<AutoKey, string> = { unpaidDays: "nghỉ trừ lương", allowance: "phụ cấp", kpiBonus: "KPI", commission: "hoa hồng", holidayPay: "làm ngày lễ", leaveAdjust: "bù trừ công", leavePayout: "phép chưa nghỉ", insurance: "bảo hiểm", pit: "thuế" };

export default async function PayrollPage({ params }: { params: Promise<{ id: string }> }) {
  const user = await requireUser();
  if (!canManageHR(user)) notFound();
  const { id } = await params;
  const [h, d] = await Promise.all([hrData(), db()]);
  const pr = h.payrolls.find((p) => p.id === id);
  if (!pr) notFound();
  const today = todayISO(), draft = pr.status === "DRAFT";
  const rows = h.payslips.filter((s) => s.payrollId === pr.id).sort((a, b) => a.department.localeCompare(b.department) || a.fullName.localeCompare(b.fullName));
  const emp = new Map(h.employees.map((e) => [e.id, e]));
  const t = (f: (s: Payslip) => number) => rows.reduce((a, s) => a + f(s), 0);
  const other = (s: Payslip) => s.allowance + s.kpiBonus + s.holidayPay + s.leaveAdjust + s.leavePayout + s.socialReview + s.yearEndBonus + s.otherTaxable + s.otherNontaxable;
  const paidOut = t((s) => Math.max(0, s.net));
  const st = PAYROLL_STATUS[pr.status];
  const title = `Lương ${fmtMonth(pr.month)}`;

  let warnings: ReturnType<typeof payrollWarnings> = [];
  if (draft) {
    const sales = await payrollSales(today);
    const diff = payrollDiff(rows, await buildPayroll((await sql()).query, pr.month, sales, rows));
    warnings = payrollWarnings({ ...h, month: pr.month, today, slips: rows, diff, commissions: sales.commissions, userName: (uid) => d.users.find((u) => u.id === uid)?.name ?? "?" });
  }

  return (
    <>
      <PageHeader
        title={title}
        info={draft ? "Tự tính: công theo ngày vào làm, nghỉ việc và đơn nghỉ; hoa hồng của tour đã Hoàn tất và đã kết thúc, mỗi tour trả một lần, số đổi sau khi trả thì bù trừ kỳ sau; thưởng KPI; bảo hiểm; thuế TNCN. Tour kết thúc trước bảng lương đầu tiên trong app coi như đã trả." : undefined}
        crumbs={[{ href: "/hr", label: "Nhân sự" }, { href: "/hr/payroll", label: "Bảng lương" }]}
        actions={
          <>
            <ToneBadge t={st.tone}>{st.label}{pr.status === "PAID" && pr.paidAt ? ` ${fmtDate(vnDay(pr.paidAt))}` : ""}</ToneBadge>
            <Button asChild size="sm" variant="outline"><a href={`/api/hr/payroll/${pr.id}`}><Download /> Excel</a></Button>
            {draft && <RecalcButton id={pr.id} />}
            <PayrollStatusButtons
              id={pr.id} status={pr.status} title={title.toLowerCase()} people={rows.length} net={paidOut} warnings={warnings.map((w) => w.text)} today={today}
              book={financeEnabled(d.settings)} funds={fundOptionsOf(d)?.filter((f) => f.currency === "VND")}
            />
          </>
        }
      />
      <PageBody>
        {warnings.length > 0 && (
          <section aria-label="Cần xem" className="rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-900">
            <h3 className="font-semibold">Cần xem ({warnings.length})</h3>
            <ul className="mt-1 list-disc space-y-0.5 pl-4">
              {warnings.map((w) => <li key={w.text}>{w.text}{w.href && <> · <Link href={w.href} className="font-medium underline">Mở</Link></>}</li>)}
            </ul>
          </section>
        )}
        <MetricRow>
          <Metric label="Thực lĩnh" value={moneyShort(paidOut)} hint={`${rows.length} nhân viên · công định mức ${pr.normDays}`} />
          <Metric label="Gross" value={moneyShort(t((s) => s.gross))} hint={`Lương thực tế ${moneyShort(t((s) => s.actualPay))}`} />
          <Metric label="Hoa hồng + KPI" value={moneyShort(t((s) => s.commission + s.kpiBonus))} />
          <Metric label="Bảo hiểm + thuế" value={moneyShort(t((s) => s.totalDeductions))} hint="Trừ vào lương" />
          <Metric label="Chi phí công ty" value={moneyShort(t((s) => s.gross + s.employerInsurance))} hint={`Gross + BH công ty đóng ${moneyShort(t((s) => s.employerInsurance))}`} info="BH công ty đóng 21,5% lương đóng BH (BHXH 17,5 · BHYT 3 · BHTN 1), chưa gồm kinh phí công đoàn. Vào Báo cáo tháng." />
        </MetricRow>
        <Card>
          <CardContent className="overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Nhân viên</TableHead>
                  <TableHead className="text-right">Công</TableHead>
                  <TableHead className="text-right">Lương thực tế</TableHead>
                  <TableHead className="text-right">Phụ cấp, thưởng<InfoTip>Phụ cấp, KPI, làm ngày lễ, review MXH, thưởng cuối năm, phép chưa nghỉ, bù trừ công, điều chỉnh khác</InfoTip></TableHead>
                  <TableHead className="text-right">Hoa hồng</TableHead>
                  <TableHead className="text-right">Gross</TableHead>
                  <TableHead className="text-right">BH</TableHead>
                  <TableHead className="text-right">Thuế</TableHead>
                  <TableHead className="text-right">Thực lĩnh</TableHead>
                  <TableHead className="text-right">BH cty đóng</TableHead>
                  <TableHead />
                </TableRow>
              </TableHeader>
              <TableBody>
                {rows.map((s) => {
                  const e = emp.get(s.employeeId);
                  const edited = AUTO_KEYS.filter((k) => isEdited(s, k));
                  const days = [
                    e?.startDate?.startsWith(pr.month) && s.notEmployedDays > 0 && `Vào làm ${fmtDate(e.startDate)}`,
                    e?.endDate?.startsWith(pr.month) && `Làm tới ${fmtDate(e.endDate)}`,
                    s.unpaidDays > 0 && `Nghỉ trừ lương ${s.unpaidDays}`,
                    s.probationDays > 0 && `Thử việc ${s.probationDays} công × ${s.probationRate}%`,
                  ].filter(Boolean) as string[];
                  return (
                    <TableRow key={s.id}>
                      <TableCell>
                        <Link href={`/hr/payslips/${s.id}`} className="font-medium underline-offset-4 hover:underline">{s.fullName}</Link>
                        <div className="text-xs text-muted-foreground">{DEPARTMENT_LABEL[s.department as Department] ?? s.department}{s.note ? ` · ${s.note}` : ""}</div>
                        {edited.length > 0 && <div className="text-xs text-violet-700">Sửa tay: {edited.map((k) => AUTO_LABEL[k]).join(", ")}</div>}
                      </TableCell>
                      <TableCell className="text-right tabular-nums" title={`Phép năm dùng ${s.annualLeaveUsed} · còn ${s.annualLeaveBalance}`}>
                        {s.actualDays}/{s.normDays}
                        {days.map((x) => <div key={x} className="text-xs whitespace-nowrap text-amber-700">{x}</div>)}
                      </TableCell>
                      <TableCell className="text-right tabular-nums">{money(s.actualPay)}</TableCell>
                      <TableCell className="text-right tabular-nums">{money(other(s))}</TableCell>
                      <TableCell className="text-right tabular-nums">{money(s.commission)}</TableCell>
                      <TableCell className="text-right tabular-nums">{money(s.gross)}</TableCell>
                      <TableCell className="text-right tabular-nums">{money(s.insurance)}</TableCell>
                      <TableCell className="text-right tabular-nums">{money(s.pit)}</TableCell>
                      <TableCell className={`text-right font-medium tabular-nums${s.net < 0 ? " text-rose-700" : ""}`}>{money(s.net)}</TableCell>
                      <TableCell className="text-right tabular-nums text-muted-foreground">{money(s.employerInsurance)}</TableCell>
                      <TableCell className="text-right">{draft && canEditPay(user, e) && <PayslipEditDialog p={s} />}</TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
              <TableFooter>
                <TableRow>
                  <TableCell colSpan={2}>Tổng</TableCell>
                  {[(s: Payslip) => s.actualPay, other, (s: Payslip) => s.commission, (s: Payslip) => s.gross, (s: Payslip) => s.insurance, (s: Payslip) => s.pit, (s: Payslip) => s.net, (s: Payslip) => s.employerInsurance].map((f, i) => (
                    <TableCell key={i} className="text-right tabular-nums">{money(t(f))}</TableCell>
                  ))}
                  <TableCell />
                </TableRow>
              </TableFooter>
            </Table>
          </CardContent>
        </Card>
      </PageBody>
    </>
  );
}
