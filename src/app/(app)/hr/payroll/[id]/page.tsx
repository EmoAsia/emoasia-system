import { Download } from "lucide-react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { InfoTip } from "@/components/info-tip";
import { ListBox, Meter, Metric, MetricRow, Pill, Section } from "@/components/lean";
import { PageBody, PageHeader } from "@/components/page-header";
import { ToneBadge } from "@/components/status-badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableFooter, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { fundOptionsOf } from "@/lib/data/funds";
import { db } from "@/lib/data/repo";
import { sql } from "@/lib/data/sql";
import { diffDays, fmtDate, fmtDateTime, fmtMonth, todayISO, vnDay } from "@/lib/domain/dates";
import { financeEnabled } from "@/lib/features";
import { money, moneyShort } from "@/lib/format";
import { canEditPay, canManageHR, canPayPayroll } from "@/lib/hr/access";
import { accountingSaturday, paySchedule } from "@/lib/hr/calendar";
import { DEPARTMENT_LABEL, type Department } from "@/lib/hr/domain";
import { AUTO_KEYS, isCommission, isEdited, kpiDrops, openTours, type AutoKey, type PayrollChange, type Payslip } from "@/lib/hr/payroll";
import { payrollWarnings } from "@/lib/hr/payroll-check";
import { buildPayroll, loadAdjusts, payrollDiff, payrollPending, payrollSales, startMonthOf } from "@/lib/hr/payroll-data";
import { hrData, payslipLines } from "@/lib/hr/repo";
import { TAX_METHOD_LABEL, type TaxMethod } from "@/lib/hr/statutory";
import { requireUser } from "@/lib/session";
import { bookingUrl } from "@/lib/trip-nav";
import { CommissionDialog, PayrollStatusButtons, PayslipEditDialog, RecalcButton } from "../payroll-client";
import { PAYROLL_STATUS } from "../status";

export const metadata = { title: "Bảng lương tháng" };

const AUTO_LABEL: Record<AutoKey, string> = { unpaidDays: "nghỉ trừ lương", allowance: "phụ cấp", kpiBonus: "KPI", holidayPay: "làm ngày lễ", leaveAdjust: "bù trừ công", leavePayout: "phép chưa nghỉ", insurance: "bảo hiểm", pit: "thuế" };

/** Các số đổi của một lần tính: mỗi dòng một khoản, hoa hồng theo từng tour */
function Changes({ items }: { items: PayrollChange[] }) {
  // Số công (có nửa ngày) giữ nguyên, tiền có dấu phân cách
  const text = (v?: number | string) => (typeof v === "number" ? (Math.abs(v) < 1000 ? String(v).replace(".", ",") : money(v)) : (TAX_METHOD_LABEL[v as TaxMethod] ?? v));
  return (
    <ul className="space-y-0.5 text-sm">
      {items.map((x, i) => (
        <li key={i} className="flex flex-wrap items-baseline justify-between gap-x-3">
          <span className="min-w-0"><span className="font-medium">{x.name}</span> · {x.bookingId ? <Link href={bookingUrl({ id: x.bookingId })} className="underline-offset-4 hover:underline">{x.label}</Link> : x.label}</span>
          {x.to !== undefined && <span className="ml-auto text-right tabular-nums"><span className="text-muted-foreground">{text(x.from)} →</span> {text(x.to)}{x.kept !== undefined && <span className="block text-xs text-violet-700">Đã điều chỉnh, vẫn trả {money(x.kept)}</span>}</span>}
        </li>
      ))}
    </ul>
  );
}

export default async function PayrollPage({ params }: { params: Promise<{ id: string }> }) {
  const user = await requireUser();
  if (!canPayPayroll(user)) notFound();
  const { id } = await params;
  const [h, d] = await Promise.all([hrData(), db()]);
  const pr = h.payrolls.find((p) => p.id === id);
  if (!pr) notFound();
  const today = todayISO(), draft = pr.status === "DRAFT", manage = canManageHR(user);
  const rows = h.payslips.filter((s) => s.payrollId === pr.id).sort((a, b) => a.department.localeCompare(b.department) || a.fullName.localeCompare(b.fullName));
  const emp = new Map(h.employees.map((e) => [e.id, e]));
  const t = (f: (s: Payslip) => number) => rows.reduce((a, s) => a + f(s), 0);
  const other = (s: Payslip) => s.allowance + s.kpiBonus + s.holidayPay + s.leaveAdjust + s.leavePayout + s.socialReview + s.yearEndBonus + s.otherTaxable + s.otherNontaxable;
  const paidOut = t((s) => Math.max(0, s.net));
  const st = PAYROLL_STATUS[pr.status];
  const title = `Lương ${fmtMonth(pr.month)}`;

  const lines = await payslipLines({ payrollId: pr.id });
  const { from, close, pay } = paySchedule(h.cal, pr.month, accountingSaturday(h.cal, h.employees)), left = diffDays(today, pay);
  let warnings: ReturnType<typeof payrollWarnings> = [], pending: PayrollChange[] = [], tours: ReturnType<typeof openTours> = { open: [], unsettled: [] }, drops: ReturnType<typeof kpiDrops> = [];
  if (pr.status !== "PAID") {
    const { query: q } = await sql(), sales = await payrollSales(today), built = await buildPayroll(q, pr.month, sales, rows);
    if (draft) {
      const startMonth = await startMonthOf(q, pr.month), used = new Set(built.flatMap((s) => s.lines.map((l) => `${s.employeeId}|${l.kind}|${l.bookingId}`)));
      const idle = (await loadAdjusts(q, pr.month)).filter((a) => !used.has(`${a.employeeId}|${a.kind}|${a.bookingId}`));
      pending = payrollPending(rows, built, lines, sales);
      tours = openTours(sales.commissions, startMonth, pr.month);
      warnings = payrollWarnings({
        ...h, month: pr.month, startMonth, today, slips: rows, diff: payrollDiff(rows, built), commissions: sales.commissions, userName: (uid) => d.users.find((u) => u.id === uid)?.name ?? "?",
        idleAdjusts: idle.map((a) => `${sales.commissions.find((c) => c.bookingId === a.bookingId)?.bookingNo} ${emp.get(a.employeeId)?.fullName}`),
      });
    } else drops = kpiDrops(rows, built);
  }
  const userName = new Map(d.users.map((u) => [u.id, u.name]));
  // Tour chờ chốt đã có ô số và danh sách riêng; hộp Chốt bảng lương vẫn nhắc đủ
  const todo = warnings.filter((w) => w.href !== "#tours");
  const waiting = [...tours.open.map((c) => ({ c, open: true })), ...tours.unsettled.map((c) => ({ c, open: false }))];
  const runs = [...(pending.length ? [{ at: "", by: "", items: pending }] : []), ...(draft ? pr.changes : [])];

  /** Phần chung của dòng bảng (máy tính) và thẻ (điện thoại) */
  const cells = (s: Payslip) => {
    const e = emp.get(s.employeeId);
    const edited: string[] = AUTO_KEYS.filter((k) => isEdited(s, k)).map((k) => AUTO_LABEL[k]);
    const tour = lines.filter((l) => l.payslipId === s.id && isCommission(l.kind)), adjusted = tour.filter((l) => l.autoAmount !== undefined);
    if (adjusted.length) edited.push(`hoa hồng ${adjusted.map((l) => l.bookingNo).join(", ")}`);
    const days = [
      e?.startDate?.startsWith(pr.month) && s.notEmployedDays > 0 && `Vào làm ${fmtDate(e.startDate)}`,
      e?.endDate?.startsWith(pr.month) && `Làm tới ${fmtDate(e.endDate)}`,
      s.unpaidDays > 0 && `Nghỉ trừ lương ${s.unpaidDays}`,
      s.probationDays > 0 && `Thử việc ${s.probationDays} công × ${s.probationRate}%`,
    ].filter(Boolean) as string[];
    return {
      days, edit: draft && canEditPay(user, e) && <PayslipEditDialog p={s} />,
      sales: draft && tour.length > 0 && canEditPay(user, e) ? <CommissionDialog p={{ id: s.id, fullName: s.fullName }} lines={tour} /> : money(s.commission),
      name: (
        <>
          <Link href={`/hr/payslips/${s.id}`} className="font-medium underline-offset-4 hover:underline">{s.fullName}</Link>
          <div className="text-xs text-muted-foreground">{DEPARTMENT_LABEL[s.department as Department] ?? s.department}{s.note ? ` · ${s.note}` : ""}</div>
          {edited.length > 0 && <div className="text-xs text-violet-700">Sửa tay: {edited.join(", ")}</div>}
        </>
      ),
    };
  };

  return (
    <>
      <PageHeader
        title={title}
        info={draft ? "Tự tính: công theo ngày vào làm, nghỉ việc và đơn nghỉ; hoa hồng của tour đã Hoàn tất và đã kết thúc, mỗi tour trả một lần, số đổi sau khi trả thì bù trừ kỳ sau; thưởng KPI; bảo hiểm; thuế TNCN. Còn nháp thì app tính lại mỗi đêm. Tour kết thúc trước bảng lương đầu tiên trong app coi như đã trả." : undefined}
        crumbs={[{ href: "/hr", label: "Nhân sự" }, { href: "/hr/payroll", label: "Bảng lương" }]}
        actions={
          <>
            <ToneBadge t={st.tone}>{st.label}{pr.status === "PAID" && pr.paidAt ? ` ${fmtDate(vnDay(pr.paidAt))}` : ""}</ToneBadge>
            <Button asChild size="sm" variant="outline"><a href={`/api/hr/payroll/${pr.id}`} title="Bảng lương và sheet Chuyển khoản để nhập vào ngân hàng"><Download /> Excel</a></Button>
            {draft && manage && <RecalcButton id={pr.id} />}
            <PayrollStatusButtons
              id={pr.id} status={pr.status} manage={manage} title={title.toLowerCase()} people={rows.length} net={paidOut} warnings={warnings.map((w) => w.text)} today={today}
              book={financeEnabled(d.settings)} funds={fundOptionsOf(d)?.filter((f) => f.currency === "VND")}
            />
          </>
        }
      />
      <PageBody>
        {pr.status !== "PAID" && (
          <MetricRow>
            <Metric label="Ngày trả lương" value={fmtDate(pay)} tone={left < 0 ? "bad" : left <= 2 ? "warn" : undefined} hint={left > 0 ? `Còn ${left} ngày` : left ? `Quá ${-left} ngày` : "Hôm nay"} info="Đặt ở Thông số kinh doanh › Nhân sự. Rơi vào ngày nghỉ thì lùi về ngày làm việc liền trước.">
              <Meter parts={[{ value: Math.min(diffDays(from, today), diffDays(from, pay)), className: "bg-primary" }, { value: left, className: "" }]} />
            </Metric>
            <Metric label="Hạn chốt" value={draft ? fmtDate(close) : "Đã chốt"} tone={draft && today >= close ? "bad" : undefined} hint={draft ? (today < close ? `Còn ${diffDays(today, close)} ngày` : today === close ? "Hôm nay" : `Quá ${diffDays(close, today)} ngày`) : pr.finalizedAt && fmtDate(vnDay(pr.finalizedAt))} />
            {draft && <Metric label="Chưa Hoàn tất" value={tours.open.length} unit="tour" tone={tours.open.length ? "warn" : "good"} hint="Hoa hồng dồn sang kỳ sau" href={tours.open.length ? "#tours" : undefined} />}
            {draft && <Metric label="Chưa quyết toán" value={tours.unsettled.length} unit="tour" tone={tours.unsettled.length ? "warn" : "good"} hint="Hoa hồng còn có thể đổi" href={tours.unsettled.length ? "#tours" : undefined} />}
          </MetricRow>
        )}
        {drops.length > 0 && (
          <p className="rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-900">
            Khách huỷ sau khi chốt làm giảm thưởng KPI: {drops.map((x) => `${x.fullName} ${money(x.from)} → ${money(x.to)}`).join(", ")}. {manage ? "Mở lại rồi Tính lại để trừ ra" : "Nhờ Quản lý mở lại để trừ ra"}; đã trả thì không thu lại.
          </p>
        )}
        {todo.length > 0 && (
          <section aria-label="Cần xem" className="rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-900">
            <h3 className="font-semibold">Cần xem ({todo.length})</h3>
            <ul className="mt-1 list-disc space-y-0.5 pl-4">
              {todo.map((w) => <li key={w.text}>{w.text}{w.href && manage && <> · <Link href={w.href} className="font-medium underline">Mở</Link></>}</li>)}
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
            <ul className="divide-y md:hidden">
              {rows.map((s) => {
                const { name, days, sales, edit } = cells(s);
                return (
                  <li key={s.id} className="py-2.5 text-sm first:pt-0">
                    <div className="flex items-start gap-2"><div className="min-w-0 flex-1">{name}</div><b className={`font-semibold tabular-nums${s.net < 0 ? " text-rose-700" : ""}`}>{money(s.net)}</b>{edit}</div>
                    <div className="mt-1 text-muted-foreground">Công {s.actualDays}/{s.normDays} · Gross {money(s.gross)}{(s.commission !== 0 || lines.some((l) => l.payslipId === s.id && isCommission(l.kind))) && <> · Hoa hồng {sales}</>}</div>
                    {days.length > 0 && <div className="text-xs text-amber-700">{days.join(" · ")}</div>}
                  </li>
                );
              })}
            </ul>
            <Table className="hidden md:table">
              <TableHeader>
                <TableRow>
                  <TableHead>Nhân viên</TableHead>
                  <TableHead className="text-right">Công</TableHead>
                  <TableHead className="text-right">Lương thực tế</TableHead>
                  <TableHead className="text-right">Phụ cấp, thưởng<InfoTip>Phụ cấp, KPI, làm ngày lễ, review MXH, thưởng cuối năm, phép chưa nghỉ, bù trừ công, điều chỉnh khác</InfoTip></TableHead>
                  <TableHead className="text-right">Hoa hồng{draft && manage && <InfoTip>Bấm vào số để xem và sửa theo từng tour</InfoTip>}</TableHead>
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
                  const { name, days, sales, edit } = cells(s);
                  return (
                    <TableRow key={s.id}>
                      <TableCell>{name}</TableCell>
                      <TableCell className="text-right tabular-nums" title={`Phép năm dùng ${s.annualLeaveUsed} · còn ${s.annualLeaveBalance}`}>
                        {s.actualDays}/{s.normDays}
                        {days.map((x) => <div key={x} className="text-xs whitespace-nowrap text-amber-700">{x}</div>)}
                      </TableCell>
                      <TableCell className="text-right tabular-nums">{money(s.actualPay)}</TableCell>
                      <TableCell className="text-right tabular-nums">{money(other(s))}</TableCell>
                      <TableCell className="text-right tabular-nums">{sales}</TableCell>
                      <TableCell className="text-right tabular-nums">{money(s.gross)}</TableCell>
                      <TableCell className="text-right tabular-nums">{money(s.insurance)}</TableCell>
                      <TableCell className="text-right tabular-nums">{money(s.pit)}</TableCell>
                      <TableCell className={`text-right font-medium tabular-nums${s.net < 0 ? " text-rose-700" : ""}`}>{money(s.net)}</TableCell>
                      <TableCell className="text-right tabular-nums text-muted-foreground">{money(s.employerInsurance)}</TableCell>
                      <TableCell className="text-right">{edit}</TableCell>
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
        {(waiting.length > 0 || runs.length > 0) && (
          <div className="grid items-start gap-6 xl:grid-cols-2">
            {waiting.length > 0 && (
              <Section title="Tour chờ chốt" count={waiting.length} info="Hoàn tất tour do điều hành bấm, quyết toán do Kế toán bấm. Xong trước khi chốt bảng lương thì hoa hồng vào kỳ này." className="scroll-mt-28">
                <span id="tours" className="block scroll-mt-28" />
                <ListBox>
                  <ul className="divide-y">
                    {waiting.map(({ c, open }) => (
                      <li key={c.bookingId}>
                        <Link href={bookingUrl({ id: c.bookingId }, open ? "ops" : "costs")} className="flex items-center gap-3 px-3 py-2 text-sm hover:bg-muted/50">
                          <span className="min-w-0 flex-1"><b className="font-medium">{c.bookingNo}</b> {c.customerName}<span className="block text-xs text-muted-foreground">Về {fmtDate(c.endDate)} · {userName.get(c.main.userId)}</span></span>
                          <span className="text-right tabular-nums">{money(c.main.amount + (c.support?.amount ?? 0))}</span>
                          <Pill tone={open ? "amber" : "blue"}>{open ? "Chưa Hoàn tất" : "Chưa quyết toán"}</Pill>
                        </Link>
                      </li>
                    ))}
                  </ul>
                </ListBox>
              </Section>
            )}
            {runs.length > 0 && (
              <Section title="Số đã đổi" info="So với lần tính trước. App tính lại mỗi đêm, hoặc khi bấm Tính lại.">
                <ListBox className="divide-y">
                  {runs.map((r, i) => (
                    <details key={i} open={i === 0} className="group px-3 py-2">
                      <summary className="cursor-pointer text-sm font-medium">{r.at ? `${fmtDateTime(r.at)} · ${r.by ?? "App tính lại"}` : "Chưa tính lại"} <span className="font-normal text-muted-foreground">({r.items.length})</span></summary>
                      <div className="mt-1.5"><Changes items={r.items} /></div>
                    </details>
                  ))}
                </ListBox>
              </Section>
            )}
          </div>
        )}
      </PageBody>
    </>
  );
}
