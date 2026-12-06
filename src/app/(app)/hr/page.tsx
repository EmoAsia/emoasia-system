import Link from "next/link";
import { InfoTip } from "@/components/info-tip";
import { PageBody, PageHeader } from "@/components/page-header";
import { StatCard } from "@/components/stat-card";
import { ToneBadge } from "@/components/status-badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { fmtDate, fmtMonth, todayISO } from "@/lib/domain/dates";
import { money } from "@/lib/format";
import { canManageHR } from "@/lib/hr/access";
import { LEAVE_STATUS_LABEL, LEAVE_TYPE_LABEL, leaveBalance } from "@/lib/hr/domain";
import { hrData } from "@/lib/hr/repo";
import { requireUser } from "@/lib/session";
import { CancelLeaveButton, LeaveRequestDialog } from "./hr-client";
import { LEAVE_TONE, leavePeriod } from "./ui";

export const metadata = { title: "Nhân sự của tôi" };

export default async function MyHrPage() {
  const user = await requireUser();
  const today = todayISO();
  const { employees, leaves, adjustments, payrolls, payslips } = await hrData();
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

  const b = leaveBalance(me, leaves, adjustments, today);
  const mine = leaves.filter((l) => l.employeeId === me.id);
  const shown = new Set(payrolls.filter((p) => p.status !== "DRAFT").map((p) => p.id));
  const mySlips = payslips
    .filter((p) => p.employeeId === me.id && shown.has(p.payrollId))
    .map((p) => ({ p, month: payrolls.find((x) => x.id === p.payrollId)!.month }))
    .sort((a, c) => c.month.localeCompare(a.month));

  return (
    <>
      <PageHeader title="Nhân sự của tôi" actions={<LeaveRequestDialog />} />
      <PageBody>
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
          <StatCard label={`Phép năm còn dùng được`} value={`${b.available} ngày`} tone={b.available < 0 ? "warn" : "good"} hint={`Đã tích luỹ ${b.accrued}${b.adjust ? ` · điều chỉnh ${b.adjust > 0 ? "+" : ""}${b.adjust}` : ""} · đã dùng ${b.used}`} />
          <StatCard label={`Phép cả năm ${b.year}`} value={`${b.entitlement + b.adjust} ngày`} hint={`Còn lại cuối năm: ${b.yearEnd} ngày`} />
          <StatCard label="Đơn chờ duyệt" value={mine.filter((l) => l.status === "PENDING").length} hint={b.pending ? `${b.pending} ngày phép năm đang chờ` : undefined} />
          <StatCard label="Phòng ban · chức danh" value={me.title ?? "—"} hint={me.startDate ? `Vào làm ${fmtDate(me.startDate)}` : undefined} />
        </div>

        <Card>
          <CardHeader>
            <CardTitle>Đơn nghỉ của tôi</CardTitle>
            <CardDescription>Phép năm tích luỹ {me.annualLeaveDays / 12} ngày mỗi tháng làm việc · nghỉ ốm / không lương bị trừ công</CardDescription>
          </CardHeader>
          <CardContent>
            {mine.length === 0 ? (
              <p className="text-sm text-muted-foreground">Chưa có đơn nghỉ.</p>
            ) : (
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
                      <TableCell>{LEAVE_TYPE_LABEL[l.type]}</TableCell>
                      <TableCell className="text-right tabular-nums">{l.days}</TableCell>
                      <TableCell className="max-w-64 truncate" title={l.reason}>
                        {l.reason}
                        {l.decisionNote && <span className="block text-xs text-muted-foreground">↳ {l.decisionNote}</span>}
                      </TableCell>
                      <TableCell>
                        <ToneBadge t={LEAVE_TONE[l.status]}>{LEAVE_STATUS_LABEL[l.status]}</ToneBadge>
                      </TableCell>
                      <TableCell className="text-right">{(l.status === "PENDING" || (l.status === "APPROVED" && l.startDate > today)) && <CancelLeaveButton leaveId={l.id} />}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Phiếu lương<InfoTip>Hiện sau khi bảng lương tháng được chốt</InfoTip></CardTitle>
          </CardHeader>
          <CardContent>
            {mySlips.length === 0 ? (
              <p className="text-sm text-muted-foreground">Chưa có phiếu lương.</p>
            ) : (
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Tháng</TableHead>
                    <TableHead className="text-right">Tổng thu nhập</TableHead>
                    <TableHead className="text-right">Khấu trừ</TableHead>
                    <TableHead className="text-right">Thực lĩnh</TableHead>
                    <TableHead />
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {mySlips.map(({ p, month }) => (
                    <TableRow key={p.id}>
                      <TableCell>{fmtMonth(month)}</TableCell>
                      <TableCell className="text-right tabular-nums">{money(p.gross)}</TableCell>
                      <TableCell className="text-right tabular-nums">{money(p.totalDeductions)}</TableCell>
                      <TableCell className="text-right font-medium tabular-nums">{money(p.net)}</TableCell>
                      <TableCell className="text-right">
                        <Link href={`/hr/payslips/${p.id}`} className="text-sm underline">
                          Xem phiếu
                        </Link>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            )}
          </CardContent>
        </Card>
      </PageBody>
    </>
  );
}
