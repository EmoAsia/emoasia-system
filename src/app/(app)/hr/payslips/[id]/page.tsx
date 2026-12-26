import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { PageBody, PageHeader } from "@/components/page-header";
import { db } from "@/lib/data/repo";
import { fmtDate, fmtMonth, vnDay } from "@/lib/domain/dates";
import { money } from "@/lib/format";
import { canEditPay, canPayPayroll } from "@/lib/hr/access";
import { DEPARTMENT_LABEL, leaveTypeText, type Department } from "@/lib/hr/domain";
import { hrData, payslipLines, type PayslipLineView } from "@/lib/hr/repo";
import { isCommission } from "@/lib/hr/payroll";
import { TAX_METHOD_LABEL } from "@/lib/hr/statutory";
import { requireUser } from "@/lib/session";
import { cn } from "@/lib/utils";
import { CommissionDialog, PrintButton } from "../../payroll/payroll-client";

/** Phiếu xem được: Quản lý / Quản trị / Kế toán mọi phiếu; nhân viên chỉ phiếu của mình và chỉ khi bảng lương đã chốt */
async function visibleSlip(id: string) {
  const user = await requireUser();
  const { payslips, payrolls, employees } = await hrData();
  const p = payslips.find((x) => x.id === id);
  const pr = p && payrolls.find((x) => x.id === p.payrollId);
  const e = p && employees.find((x) => x.id === p.employeeId), own = e?.userId === user.id;
  if (!p || !pr || (!canPayPayroll(user) && !(own && pr.status !== "DRAFT"))) return undefined;
  return { user, p, pr, edit: pr.status === "DRAFT" && canEditPay(user, e) };
}

/** Tên tab cũng là tên file khi lưu PDF */
export async function generateMetadata({ params }: { params: Promise<{ id: string }> }): Promise<Metadata> {
  const x = await visibleSlip((await params).id);
  return { title: x ? `Phiếu lương ${fmtMonth(x.pr.month).replace("/", "-")} - ${x.p.fullName}` : "Phiếu lương" };
}

const lineText = (l: PayslipLineView) =>
  l.kind === "COMMISSION" ? `${l.bookingNo ?? ""} ${l.customerName ?? ""}`
    : l.kind === "COMMISSION_SUPPORT" ? `${l.bookingNo ?? ""} ${l.customerName ?? ""} (hỗ trợ / support)`
    : l.kind === "KPI" ? `Booking chốt ${fmtMonth(l.month)}`
    : l.kind === "HOLIDAY" ? `Ngày lễ ${fmtMonth(l.month)}: ${String(l.days).replace(".", ",")} công`
    : `${l.leaveType ? leaveTypeText(l.leaveType) : "Nghỉ"} ${fmtMonth(l.month)}: ${String(l.days).replace(".", ",")} ngày`;

/** Phiếu lương song ngữ theo mẫu Payslip hiện dùng (A–D) — in / lưu PDF vừa 1 trang A4 */
export default async function PayslipPage({ params }: { params: Promise<{ id: string }> }) {
  const x = await visibleSlip((await params).id);
  if (!x) notFound();
  const { user, p, pr, edit } = x;
  const [lines, { settings }] = await Promise.all([payslipLines({ payslipId: p.id }), db()]);
  const of = (...kinds: PayslipLineView["kind"][]) => lines.filter((l) => kinds.includes(l.kind) && l.amount !== 0);

  const tour = lines.filter((l) => isCommission(l.kind));
  const num = (n: number) => String(n).replace(".", ",");
  /** Công thực tế gồm những gì: đi làm, ngày lễ, nghỉ có lương */
  const worked = Math.max(0, p.actualDays - p.holidayDays - p.annualLeaveUsed - p.personalLeaveDays);
  const parts = [`đi làm / worked ${num(worked)}`, p.holidayDays > 0 && `ngày lễ / holidays ${num(p.holidayDays)}`, p.annualLeaveUsed > 0 && `phép năm / annual leave ${num(p.annualLeaveUsed)}`, p.personalLeaveDays > 0 && `việc riêng có lương / personal leave ${num(p.personalLeaveDays)}`].filter(Boolean);

  const Row = ({ vi, en, v, bold, zero, sub, hint }: { vi: string; en: string; v: React.ReactNode; bold?: boolean; zero?: boolean; sub?: { text: string; amount: number; reason?: string }[]; hint?: string }) => (
    <tr className={cn(bold && "font-semibold", zero && "print:hidden")}>
      <td className="border px-3 py-1.5 print:py-0.5">
        {vi} <span className="text-muted-foreground">/ {en}</span>
        {hint && <div className="text-xs text-muted-foreground">{hint}</div>}
        {!!sub?.length && (
          <ul className="mt-0.5 text-xs text-muted-foreground">
            {sub.map((l, i) => <li key={i} className="flex justify-between gap-3"><span>{l.text}{l.reason && <span className="block">Điều chỉnh / Adjusted: {l.reason}</span>}</span><span className="tabular-nums">{money(l.amount)}</span></li>)}
          </ul>
        )}
      </td>
      <td className="border px-3 py-1.5 text-right align-top tabular-nums print:py-0.5">{v}</td>
    </tr>
  );
  const Section = ({ title }: { title: string }) => <tr><td colSpan={2} className="border bg-muted px-3 py-1.5 font-semibold print:py-0.5">{title}</td></tr>;
  const Money = ({ vi, en, v, from }: { vi: string; en: string; v: number; from?: PayslipLineView[] }) => {
    const sub: { text: string; amount: number; reason?: string }[] = (from ?? []).map((l) => ({ text: lineText(l), amount: l.amount, reason: l.reason }));
    // Người lập lương sửa tay: thêm dòng chênh để các khoản con cộng đúng bằng số trên phiếu
    const rest = v - sub.reduce((t, l) => t + l.amount, 0);
    if (sub.length && rest) sub.push({ text: "Điều chỉnh / Adjustment", amount: rest });
    return <Row vi={vi} en={en} v={money(v)} zero={!v && !sub.length} sub={sub} />;
  };

  return (
    <>
      <style>{"@page { size: A4; margin: 12mm; }"}</style>
      <div className="print:hidden">
        <PageHeader
          title={`Phiếu lương ${fmtMonth(pr.month)} · ${p.fullName}`}
          crumbs={canPayPayroll(user) ? [{ href: "/hr/payroll", label: "Bảng lương" }, { href: `/hr/payroll/${pr.id}`, label: `Lương ${fmtMonth(pr.month)}` }] : [{ href: "/hr", label: "Nhân sự" }]}
          actions={<>{edit && tour.length > 0 && <CommissionDialog p={{ id: p.id, fullName: p.fullName }} lines={tour} label="Sửa hoa hồng" />}<PrintButton /></>}
        />
      </div>
      <PageBody>
        <div className="mx-auto w-full max-w-2xl rounded-lg border bg-card p-4 text-sm sm:p-6 print:max-w-none print:border-0 print:p-0 print:text-xs">
          <div className="mb-4 text-center print:mb-2">
            {settings.companyName && <div className="font-semibold">{settings.companyName}</div>}
            {settings.companyAddress && <div className="text-xs text-muted-foreground">{settings.companyAddress}</div>}
            <div className="mt-2 text-lg font-bold tracking-wide">PHIẾU LƯƠNG / PAYSLIP</div>
            <div className="text-muted-foreground">Tháng / Month: {fmtMonth(pr.month)}{pr.paidAt ? ` · Ngày trả / Paid: ${fmtDate(vnDay(pr.paidAt))}` : ""}</div>
          </div>
          <table className="w-full border-collapse">
            <tbody>
              <Section title="A. Thông tin nhân viên / Employee information" />
              <Row vi="Họ tên" en="Full name" v={p.fullName} />
              <Row vi="Chức danh" en="Title" v={p.title ?? ""} />
              <Row vi="Phòng ban" en="Department" v={DEPARTMENT_LABEL[p.department as Department] ?? p.department} />
              {p.grade && <Row vi="Bậc" en="Grade" v={p.grade} />}

              <Section title="B. Chấm công / Timesheet" />
              <Row vi="Công định mức" en="Standard working days" v={num(p.normDays)} hint={p.saturdayDays > 0 ? `Thứ 7 đi làm / Saturdays ${num(p.saturdayDays)}` : undefined} />
              {p.notEmployedDays > 0 && <Row vi="Công ngoài thời gian làm việc" en="Days outside employment" v={num(p.notEmployedDays)} />}
              <Row vi="Nghỉ không lương / ốm" en="Unpaid / sick leave" v={num(p.unpaidDays)} />
              <Row vi="Công thực tế" en="Actual paid days" v={num(p.actualDays)} hint={parts.length > 1 ? `Gồm ${parts.join(" · ")}` : undefined} />
              {p.probationDays > 0 && <Row vi="Trong đó thử việc" en="Of which probation" v={`${num(p.probationDays)} × ${num(p.probationRate)}%`} />}
              <Row vi="Phép năm còn lại" en="Annual leave balance" v={num(p.annualLeaveBalance)} />

              <Section title="C. Thu nhập / Earnings" />
              <Row vi="Lương cơ bản" en="Base pay" v={money(p.baseSalary)} />
              <Row vi="Lương thực tế" en="Actual pay" v={money(p.actualPay)} />
              <Money vi="Phụ cấp" en="Allowances" v={p.allowance} />
              <Money vi="Thưởng KPI" en="KPI bonus" v={p.kpiBonus} from={of("KPI")} />
              <Money vi="Hoa hồng" en="Commission" v={p.commission} from={of("COMMISSION", "COMMISSION_SUPPORT")} />
              <Money vi="Làm ngày lễ" en="Public holiday work" v={p.holidayPay} from={of("HOLIDAY")} />
              <Money vi="Bù trừ công tháng trước" en="Prior-month leave adjustment" v={p.leaveAdjust} from={of("LEAVE")} />
              <Money vi="Phép chưa nghỉ" en="Unused leave payout" v={p.leavePayout} />
              <Money vi="Thưởng review MXH" en="Social media review" v={p.socialReview} />
              <Money vi="Thưởng cuối năm" en="Year-end bonus" v={p.yearEndBonus} />
              <Money vi="Điều chỉnh khác (chịu thuế)" en="Other taxable adjustments" v={p.otherTaxable} />
              <Money vi="Điều chỉnh khác (không chịu thuế)" en="Other non-taxable adjustments" v={p.otherNontaxable} />
              <Row vi="Tổng thu nhập" en="Gross income" v={money(p.gross)} bold />

              <Section title="D. Khấu trừ / Deductions" />
              <Row vi={p.insuranceBase ? `Bảo hiểm (lương đóng ${money(p.insuranceBase)})` : "Bảo hiểm"} en="Insurance" v={money(p.insurance)} />
              <Row vi={`Thuế TNCN (${TAX_METHOD_LABEL[p.taxMethod].toLowerCase()}${p.taxMethod === "PROGRESSIVE" ? `, ${p.dependents} người phụ thuộc` : ""})`} en="Personal income tax" v={money(p.pit)} />
              <Row vi="Tổng khấu trừ" en="Total deductions" v={money(p.totalDeductions)} bold />

              <tr className="break-inside-avoid text-base font-bold print:text-sm">
                <td className="border bg-muted px-3 py-2">THỰC LĨNH <span className="font-normal text-muted-foreground">/ NET PAY</span></td>
                <td className="border bg-muted px-3 py-2 text-right tabular-nums">{money(p.net)}</td>
              </tr>
            </tbody>
          </table>
          {p.note && <p className="mt-3 text-muted-foreground">Ghi chú / Note: {p.note}</p>}
          <p className="mt-6 text-xs text-muted-foreground print:mt-2">Phiếu lương là thông tin bảo mật. / This payslip is confidential.</p>
        </div>
      </PageBody>
    </>
  );
}
