import { notFound } from "next/navigation";
import { PageBody, PageHeader } from "@/components/page-header";
import { fmtMonth } from "@/lib/domain/dates";
import { money } from "@/lib/format";
import { canManageHR } from "@/lib/hr/access";
import { DEPARTMENT_LABEL, type Department } from "@/lib/hr/domain";
import { hrData } from "@/lib/hr/repo";
import { requireUser } from "@/lib/session";
import { PrintButton } from "../../hr-client";

export const metadata = { title: "Phiếu lương" };

/** Phiếu lương song ngữ theo mẫu Payslip hiện dùng (A–D) — in / lưu PDF */
export default async function PayslipPage({ params }: { params: Promise<{ id: string }> }) {
  const user = await requireUser();
  const { id } = await params;
  const { payslips, payrolls, employees } = await hrData();
  const p = payslips.find((x) => x.id === id);
  const pr = p && payrolls.find((x) => x.id === p.payrollId);
  if (!p || !pr) notFound();
  const own = employees.find((e) => e.id === p.employeeId)?.userId === user.id;
  // Nhân viên chỉ xem phiếu của mình và chỉ khi bảng lương đã chốt
  if (!canManageHR(user) && !(own && pr.status !== "DRAFT")) notFound();

  const Row = ({ vi, en, v, bold }: { vi: string; en: string; v: React.ReactNode; bold?: boolean }) => (
    <tr className={bold ? "font-semibold" : undefined}>
      <td className="border px-3 py-1.5">
        {vi} <span className="text-muted-foreground">/ {en}</span>
      </td>
      <td className="border px-3 py-1.5 text-right tabular-nums">{v}</td>
    </tr>
  );
  const Section = ({ title }: { title: string }) => (
    <tr>
      <td colSpan={2} className="border bg-muted px-3 py-1.5 font-semibold">
        {title}
      </td>
    </tr>
  );

  return (
    <>
      {/* In: chỉ in phiếu, ẩn sidebar */}
      <style>{"@media print{[data-slot=sidebar],[data-slot=sidebar-gap],[data-sidebar=sidebar]{display:none!important}}"}</style>
      <div className="print:hidden">
        <PageHeader
          title={`Phiếu lương ${fmtMonth(pr.month)} · ${p.fullName}`}
          crumbs={canManageHR(user) ? [{ href: "/hr/payroll", label: "Bảng lương" }, { href: `/hr/payroll/${pr.id}`, label: `Lương ${fmtMonth(pr.month)}` }] : [{ href: "/hr", label: "Nhân sự" }]}
          actions={<PrintButton />}
        />
      </div>
      <PageBody>
        <div className="mx-auto w-full max-w-2xl rounded-lg border bg-card p-6 text-sm print:border-0 print:p-0">
          <div className="mb-4 text-center">
            <div className="text-lg font-bold tracking-wide">PHIẾU LƯƠNG / PAYSLIP</div>
            <div className="text-muted-foreground">Tháng / Month: {fmtMonth(pr.month)}</div>
          </div>
          <table className="w-full border-collapse">
            <tbody>
              <Section title="A. Thông tin nhân viên / Employee information" />
              <Row vi="Họ tên" en="Full name" v={p.fullName} />
              <Row vi="Chức danh" en="Title" v={p.title ?? ""} />
              <Row vi="Phòng ban" en="Department" v={DEPARTMENT_LABEL[p.department as Department] ?? p.department} />
              {p.grade && <Row vi="Bậc" en="Grade" v={p.grade} />}

              <Section title="B. Chấm công / Timesheet" />
              <Row vi="Công định mức" en="Standard working days" v={p.normDays} />
              <Row vi="Công thực tế" en="Actual working days" v={p.actualDays} />
              <Row vi="Phép năm đã dùng" en="Annual leave used" v={p.annualLeaveUsed} />
              <Row vi="Phép năm còn lại" en="Annual leave balance" v={p.annualLeaveBalance} />
              <Row vi="Nghỉ không lương / ốm" en="Unpaid / sick leave" v={p.unpaidDays} />

              <Section title="C. Thông tin lương / Salary information" />
              <Row vi="Lương cơ bản" en="Base pay" v={money(p.baseSalary)} />
              <Row vi="Mức hưởng" en="Salary rate" v={`${p.salaryRate}%`} />

              <Section title="D. Thu nhập / Earnings" />
              <Row vi="Lương thực tế" en="Actual pay" v={money(p.actualPay)} />
              <Row vi="Phụ cấp" en="Allowances" v={money(p.allowance)} />
              <Row vi="Thưởng KPI" en="KPI bonus" v={money(p.kpiBonus)} />
              <Row vi="Hoa hồng" en="Commission" v={money(p.commission)} />
              <Row vi="Thưởng review MXH" en="Social media review" v={money(p.socialReview)} />
              <Row vi="Thưởng cuối năm" en="Year-end bonus" v={money(p.yearEndBonus)} />
              <Row vi="Điều chỉnh khác (chịu thuế)" en="Other taxable adjustments" v={money(p.otherTaxable)} />
              <Row vi="Điều chỉnh khác (không chịu thuế)" en="Other non-taxable adjustments" v={money(p.otherNontaxable)} />
              <Row vi="Tổng thu nhập" en="Gross income" v={money(p.gross)} bold />

              <Section title="Khấu trừ / Deductions" />
              <Row vi="Bảo hiểm (10,5%)" en="Insurance" v={money(p.insurance)} />
              <Row vi="Thuế TNCN" en="Personal income tax" v={money(p.pit)} />
              <Row vi="Số người phụ thuộc" en="Dependents" v={p.dependents} />
              <Row vi="Tổng khấu trừ" en="Total deductions" v={money(p.totalDeductions)} bold />

              <tr className="text-base font-bold">
                <td className="border bg-muted px-3 py-2">
                  THỰC LĨNH <span className="font-normal text-muted-foreground">/ NET PAY</span>
                </td>
                <td className="border bg-muted px-3 py-2 text-right tabular-nums">{money(p.net)}</td>
              </tr>
            </tbody>
          </table>
          {p.note && <p className="mt-3 text-muted-foreground">Ghi chú / Note: {p.note}</p>}
          <p className="mt-6 text-xs text-muted-foreground">Phiếu lương là thông tin bảo mật. / This payslip is confidential.</p>
        </div>
      </PageBody>
    </>
  );
}
