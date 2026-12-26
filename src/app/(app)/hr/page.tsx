import Link from "next/link";
import { InfoTip } from "@/components/info-tip";
import { PageBody, PageHeader } from "@/components/page-header";
import { StatCard } from "@/components/stat-card";
import { ToneBadge } from "@/components/status-badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { fmtDate, fmtMonth, todayISO } from "@/lib/domain/dates";
import { money } from "@/lib/format";
import { canManageHR } from "@/lib/hr/access";
import { LEAVE_STATUS_LABEL, isEmployed, leaveBalance, leaveTypeText, type Leave } from "@/lib/hr/domain";
import { hrData } from "@/lib/hr/repo";
import { requireUser } from "@/lib/session";
import { CancelLeaveButton, LeaveRequestDialog } from "./hr-client";
import { LEAVE_TONE, dayNum, leavePeriod, leavePerson, standIns } from "./ui";

export const metadata = { title: "Nhân sự của tôi" };

export default async function MyHrPage({ searchParams }: { searchParams: Promise<{ new?: string }> }) {
  const user = await requireUser();
  const today = todayISO();
  const { employees, leaves, adjustments, payrolls, payslips, holidays, holidaySet } = await hrData();
  const me = employees.find((e) => e.userId === user.id);

  if (!me) {
    return (
      <>
        <PageHeader title="Nhân sự của tôi" />
        <PageBody>
          <Card>
            <CardContent className="py-8 text-center text-sm text-muted-foreground">
              Tài khoản của bạn chưa gắn với hồ sơ nhân viên.
              {canManageHR(user) ? (
                <>
                  {" "}
                  Tạo hồ sơ tại{" "}
                  <Link href="/hr/employees" className="underline">
                    Nhân viên
                  </Link>
                  .
                </>
              ) : (
                " Nhờ Quản lý tạo hồ sơ để xin nghỉ và xem phiếu lương."
              )}
            </CardContent>
          </Card>
        </PageBody>
      </>
    );
  }

  const h = { leaves, adjustments, holidaySet };
  const b = leaveBalance(me, leaves, adjustments, today, holidaySet);
  const adjusts = adjustments.filter((a) => a.employeeId === me.id && a.year === b.year);
  const mine = leaves.filter((l) => l.employeeId === me.id);
  const shown = new Map(payrolls.filter((p) => p.status !== "DRAFT").map((p) => [p.id, p]));
  const mySlips = payslips.flatMap((p) => { const pr = shown.get(p.payrollId); return p.employeeId === me.id && pr ? [{ p, pr }] : []; }).sort((x, y) => y.pr.month.localeCompare(x.pr.month));
  const cancel = (l: Leave) => (l.status === "PENDING" || (l.status === "APPROVED" && l.startDate > today)) && <CancelLeaveButton leaveId={l.id} />;
  const note = (l: Leave) => l.decisionNote && <span className="block text-xs text-muted-foreground">↳ {l.decisionNote}</span>;

  return (
    <>
      <PageHeader
        title="Nhân sự của tôi"
        actions={isEmployed(me, today) && <LeaveRequestDialog me={leavePerson(me, h, today)} people={standIns(employees, today)} holidays={holidays.map((x) => x.date)} year={b.year} defaultOpen={(await searchParams).new === "1"} />}
      />
      <PageBody>
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
          <StatCard
            label="Phép năm còn dùng được" value={`${dayNum(b.available)} ngày`} tone={b.available < 0 ? "warn" : "good"}
            hint={`Đã tích luỹ ${dayNum(b.accrued)}${b.adjust ? ` · điều chỉnh ${b.adjust > 0 ? "+" : ""}${dayNum(b.adjust)}` : ""} · đã dùng ${dayNum(b.used)}`}
            info={<>{dayNum(me.annualLeaveDays)} ngày / năm, cộng dồn theo tháng làm việc; đủ 5 năm thêm 1 ngày.{adjusts.map((a) => <span key={a.id} className="block">{a.days > 0 ? "+" : ""}{dayNum(a.days)} · {a.note}</span>)}</>}
          />
          <StatCard label={`Phép cả năm ${b.year}`} value={`${dayNum(b.entitlement + b.adjust)} ngày`} hint={`Còn lại cuối năm: ${dayNum(b.yearEnd)} ngày`} />
          <StatCard label="Đơn chờ duyệt" value={mine.filter((l) => l.status === "PENDING").length} hint={b.pending ? `${dayNum(b.pending)} ngày phép năm đang chờ` : undefined} />
          <StatCard label="Phòng ban · chức danh" value={me.title ?? "—"} hint={me.startDate ? `Vào làm ${fmtDate(me.startDate)}` : undefined} />
        </div>

        <Card>
          <CardHeader>
            <CardTitle>Đơn nghỉ<InfoTip>Nghỉ ốm, thai sản, không lương bị trừ công. Đơn đã duyệt huỷ được khi chưa tới ngày.</InfoTip></CardTitle>
          </CardHeader>
          <CardContent>
            {mine.length === 0 && <p className="text-sm text-muted-foreground">Chưa có đơn nghỉ.</p>}
            <ul className="divide-y md:hidden">
              {mine.map((l) => (
                <li key={l.id} className="py-2.5 text-sm first:pt-0">
                  <div className="flex items-center justify-between gap-2"><b className="font-medium">{leavePeriod(l)}</b><ToneBadge t={LEAVE_TONE[l.status]}>{LEAVE_STATUS_LABEL[l.status]}</ToneBadge></div>
                  <div className="mt-0.5 flex items-center justify-between gap-2"><span>{dayNum(l.days)} ngày · {leaveTypeText(l.type)}</span>{cancel(l)}</div>
                  <div className="text-muted-foreground">{l.reason}{note(l)}</div>
                </li>
              ))}
            </ul>
            {mine.length > 0 && (
              <div className="hidden md:block">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Thời gian</TableHead>
                      <TableHead>Loại</TableHead>
                      <TableHead className="text-right">Ngày</TableHead>
                      <TableHead>Lý do</TableHead>
                      <TableHead>Trạng thái</TableHead>
                      <TableHead />
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {mine.map((l) => (
                      <TableRow key={l.id}>
                        <TableCell className="whitespace-nowrap">{leavePeriod(l)}</TableCell>
                        <TableCell>{leaveTypeText(l.type)}</TableCell>
                        <TableCell className="text-right tabular-nums">{dayNum(l.days)}</TableCell>
                        <TableCell className="max-w-64 truncate" title={l.reason}>{l.reason}{note(l)}</TableCell>
                        <TableCell><ToneBadge t={LEAVE_TONE[l.status]}>{LEAVE_STATUS_LABEL[l.status]}</ToneBadge></TableCell>
                        <TableCell className="text-right">{cancel(l)}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Phiếu lương<InfoTip>Hiện sau khi bảng lương tháng được chốt</InfoTip></CardTitle>
          </CardHeader>
          <CardContent>
            {mySlips.length === 0 && <p className="text-sm text-muted-foreground">Chưa có phiếu lương.</p>}
            <ul className="divide-y md:hidden">
              {mySlips.map(({ p, pr }) => (
                <li key={p.id}>
                  <Link href={`/hr/payslips/${p.id}`} className="flex items-center justify-between gap-2 py-2.5 text-sm">
                    <span><b className="font-medium">{fmtMonth(pr.month)}</b><span className="block text-xs text-muted-foreground">{pr.paidAt ? `Đã trả ${fmtDate(pr.paidAt.slice(0, 10))}` : "Đã chốt, chưa trả"}</span></span>
                    <span className="font-medium tabular-nums">{money(p.net)}đ</span>
                  </Link>
                </li>
              ))}
            </ul>
            {mySlips.length > 0 && (
              <div className="hidden md:block">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Tháng</TableHead>
                      <TableHead className="text-right">Tổng thu nhập</TableHead>
                      <TableHead className="text-right">Khấu trừ</TableHead>
                      <TableHead className="text-right">Thực lĩnh</TableHead>
                      <TableHead>Ngày trả</TableHead>
                      <TableHead />
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {mySlips.map(({ p, pr }) => (
                      <TableRow key={p.id}>
                        <TableCell>{fmtMonth(pr.month)}</TableCell>
                        <TableCell className="text-right tabular-nums">{money(p.gross)}</TableCell>
                        <TableCell className="text-right tabular-nums">{money(p.totalDeductions)}</TableCell>
                        <TableCell className="text-right font-medium tabular-nums">{money(p.net)}</TableCell>
                        <TableCell>{pr.paidAt ? fmtDate(pr.paidAt.slice(0, 10)) : "—"}</TableCell>
                        <TableCell className="text-right"><Link href={`/hr/payslips/${p.id}`} className="text-sm underline">Phiếu lương</Link></TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
            )}
          </CardContent>
        </Card>
      </PageBody>
    </>
  );
}
