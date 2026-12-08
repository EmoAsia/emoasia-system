import Link from "next/link";
import { notFound } from "next/navigation";
import { ExportCsvButton } from "@/app/(app)/reports/commission/export-button";
import { PageBody, PageHeader } from "@/components/page-header";
import { StatCard } from "@/components/stat-card";
import { ToneBadge } from "@/components/status-badge";
import { Card, CardContent } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableFooter, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { fmtDate, fmtMonth, todayISO } from "@/lib/domain/dates";
import { db } from "@/lib/data/repo";
import { settlementEnabled } from "@/lib/features";
import { money, moneyShort } from "@/lib/format";
import { canManageHR } from "@/lib/hr/access";
import { DEPARTMENT_LABEL, type Department } from "@/lib/hr/domain";
import { hrData } from "@/lib/hr/repo";
import { requireUser } from "@/lib/session";
import { PayrollStatusButtons, PayslipEditDialog } from "../../hr-client";
import { PAYROLL_STATUS } from "../status";

export const metadata = { title: "Bảng lương tháng" };

export default async function PayrollPage({ params }: { params: Promise<{ id: string }> }) {
  const user = await requireUser();
  if (!canManageHR(user)) notFound();
  const { id } = await params;
  const { payrolls, payslips } = await hrData();
  const pr = payrolls.find((p) => p.id === id);
  if (!pr) notFound();
  const rows = payslips
    .filter((s) => s.payrollId === pr.id)
    .sort((a, b) => a.department.localeCompare(b.department) || a.fullName.localeCompare(b.fullName));
  const t = (k: "gross" | "net" | "insurance" | "employerInsurance" | "pit" | "commission" | "kpiBonus" | "actualPay") => rows.reduce((a, s) => a + s[k], 0);
  const st = PAYROLL_STATUS[pr.status];
  // Kế toán bật: "Đã trả lương" chọn quỹ chi → sinh phiếu chi trong Sổ quỹ
  const d = await db();
  const fin = settlementEnabled(d.settings);
  const paidEntry = d.finEntries.find((e) => e.payrollId === pr.id);
  const pay = fin ? { accounts: d.finAccounts.filter((a) => a.active).map((a) => ({ id: a.id, name: a.name })), today: todayISO(), net: t("net"), hasEntry: !!paidEntry } : undefined;
  const draft = pr.status === "DRAFT";

  const csv = [
    ["Họ tên", "Phòng ban", "Chức danh", "Lương cơ bản", "Mức hưởng %", "Công định mức", "Công thực tế", "Phép năm dùng", "Phép còn", "Nghỉ trừ lương",
      "Lương thực tế", "Phụ cấp", "Thưởng KPI", "Hoa hồng", "Review MXH", "Thưởng cuối năm", "Khác chịu thuế", "Khác không chịu thuế", "Gross",
      "Bảo hiểm", "Thuế TNCN", "Người phụ thuộc", "Tổng khấu trừ", "Thực lĩnh", "BH công ty đóng", "Ghi chú"],
    ...rows.map((s) => [
      s.fullName, DEPARTMENT_LABEL[s.department as Department] ?? s.department, s.title ?? "", s.baseSalary, s.salaryRate, s.normDays, s.actualDays,
      s.annualLeaveUsed, s.annualLeaveBalance, s.unpaidDays, s.actualPay, s.allowance, s.kpiBonus, s.commission, s.socialReview, s.yearEndBonus,
      s.otherTaxable, s.otherNontaxable, s.gross, s.insurance, s.pit, s.dependents, s.totalDeductions, s.net, s.employerInsurance, s.note ?? "",
    ]),
  ];

  return (
    <>
      <PageHeader info={draft ? <>Bản nháp: sửa từng dòng (thuế TNCN, phụ cấp, thưởng…), rồi bấm <b>Chốt bảng lương</b> để nhân viên xem được phiếu lương. Nếu đơn nghỉ / hoa hồng thay đổi, xoá nháp và tạo lại.</> : undefined}
        title={`Lương ${fmtMonth(pr.month)}`}
        crumbs={[
          { href: "/hr", label: "Nhân sự" },
          { href: "/hr/payroll", label: "Bảng lương" },
        ]}
        actions={
          <>
            <ToneBadge t={st.tone}>{st.label}</ToneBadge>
            <ExportCsvButton rows={csv} filename={`luong-${pr.month}.csv`} />
            <PayrollStatusButtons id={pr.id} status={pr.status} pay={pay} />
          </>
        }
      />
      <PageBody>
        {paidEntry && (
          <p className="text-sm text-muted-foreground">
            Đã chi {money(-paidEntry.amount)} ngày {fmtDate(paidEntry.date)} từ {d.finAccounts.find((a) => a.id === paidEntry.accountId)?.name ?? "?"}
            {" · "}<Link href={`/finance/cashbook?m=${paidEntry.date.slice(0, 7)}&a=${paidEntry.accountId}`} className="underline">Sổ quỹ</Link>
          </p>
        )}
        {fin && pr.status === "PAID" && !paidEntry && <p className="text-sm text-amber-700">⚠ Đã trả nhưng chưa có phiếu chi trong Sổ quỹ (đánh dấu trước khi nối sổ quỹ) — bỏ đánh dấu rồi bấm Đã trả lương lại để ghi</p>}
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-5">
          <StatCard label="Thực lĩnh" value={moneyShort(t("net"))} hint={`${rows.length} nhân viên · công định mức ${pr.normDays}`} />
          <StatCard label="Gross" value={moneyShort(t("gross"))} hint={`Lương thực tế ${moneyShort(t("actualPay"))}`} />
          <StatCard label="Hoa hồng + KPI" value={moneyShort(t("commission") + t("kpiBonus"))} info="Lấy từ Hoa hồng & KPI khi tạo" />
          <StatCard label="Bảo hiểm + thuế" value={moneyShort(t("insurance") + t("pit"))} hint="Trừ vào lương" />
          <StatCard label="Chi phí công ty" value={moneyShort(t("gross") + t("employerInsurance"))} hint={`Gross + BH công ty đóng ${moneyShort(t("employerInsurance"))}`} info="BH công ty đóng = 21,5% lương đóng BH (BHXH 17,5 · BHYT 3 · BHTN 1), chốt khi tạo bảng lương. Vào báo cáo Kết quả kinh doanh." />
        </div>
                <Card>
          <CardContent className="overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Nhân viên</TableHead>
                  <TableHead className="text-right">Công</TableHead>
                  <TableHead className="text-right">Lương thực tế</TableHead>
                  <TableHead className="text-right">Phụ cấp + thưởng</TableHead>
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
                {rows.map((s) => (
                  <TableRow key={s.id}>
                    <TableCell>
                      <Link href={`/hr/payslips/${s.id}`} className="font-medium underline-offset-4 hover:underline">
                        {s.fullName}
                      </Link>
                      <div className="text-xs text-muted-foreground">
                        {DEPARTMENT_LABEL[s.department as Department] ?? s.department} · {s.salaryRate}%{s.note ? ` · ${s.note}` : ""}
                      </div>
                    </TableCell>
                    <TableCell className="text-right tabular-nums" title={`Phép năm dùng ${s.annualLeaveUsed} · còn ${s.annualLeaveBalance}`}>
                      {s.actualDays}/{s.normDays}
                      {s.unpaidDays > 0 && <div className="text-xs text-amber-600">−{s.unpaidDays} ngày</div>}
                    </TableCell>
                    <TableCell className="text-right tabular-nums">{money(s.actualPay)}</TableCell>
                    <TableCell className="text-right tabular-nums">{money(s.allowance + s.kpiBonus + s.socialReview + s.yearEndBonus + s.otherTaxable + s.otherNontaxable)}</TableCell>
                    <TableCell className="text-right tabular-nums">{money(s.commission)}</TableCell>
                    <TableCell className="text-right tabular-nums">{money(s.gross)}</TableCell>
                    <TableCell className="text-right tabular-nums">{money(s.insurance)}</TableCell>
                    <TableCell className="text-right tabular-nums">{money(s.pit)}</TableCell>
                    <TableCell className="text-right font-medium tabular-nums">{money(s.net)}</TableCell>
                    <TableCell className="text-right tabular-nums text-muted-foreground">{money(s.employerInsurance)}</TableCell>
                    <TableCell className="text-right">{draft && <PayslipEditDialog p={s} />}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
              <TableFooter>
                <TableRow>
                  <TableCell colSpan={2}>Tổng</TableCell>
                  <TableCell className="text-right tabular-nums">{money(t("actualPay"))}</TableCell>
                  <TableCell />
                  <TableCell className="text-right tabular-nums">{money(t("commission"))}</TableCell>
                  <TableCell className="text-right tabular-nums">{money(t("gross"))}</TableCell>
                  <TableCell className="text-right tabular-nums">{money(t("insurance"))}</TableCell>
                  <TableCell className="text-right tabular-nums">{money(t("pit"))}</TableCell>
                  <TableCell className="text-right tabular-nums">{money(t("net"))}</TableCell>
                  <TableCell className="text-right tabular-nums">{money(t("employerInsurance"))}</TableCell>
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
