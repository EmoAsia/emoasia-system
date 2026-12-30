import Link from "next/link";
import { cn } from "@/lib/utils";
import { InfoTip } from "@/components/info-tip";
import { LINE_BOX, ListBox, Metric, MetricRow, Section } from "@/components/lean";
import { PageBody, PageHeader } from "@/components/page-header";
import { ToneBadge } from "@/components/status-badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { fmtDate, fmtMonth, todayISO, vnDay } from "@/lib/domain/dates";
import { money } from "@/lib/format";
import { canManageHR } from "@/lib/hr/access";
import { eachDay, expiryOf, hasChoice, isSaturday, lastDayOf, leaveStartOf, satDeadline, saturdayPlan, shiftMonth } from "@/lib/hr/calendar";
import { CONTRACT_KIND_LABEL, contractPeriod } from "@/lib/hr/contract";
import { contractLists } from "@/lib/hr/contract-data";
import { DEPARTMENT_LABEL, LEAVE_STATUS_LABEL, isEmployed, type Leave } from "@/lib/hr/domain";
import { bookOf, leaveLeft, leaveUsable, leaveYear } from "@/lib/hr/leave";
import { hrData } from "@/lib/hr/repo";
import { requireUser } from "@/lib/session";
import { CancelLeaveButton, LeaveRequestDialog } from "./hr-client";
import { LeaveYear } from "./leave-year";
import { SaturdayTable } from "./saturday-table";
import { LEAVE_TONE, dayNum, leavePeriod, leavePerson, ownCalendar, saturdayPerson, standIns, wholeLeaves } from "./ui";

export const metadata = { title: "Nhân sự của tôi" };

export default async function MyHrPage({ searchParams }: { searchParams: Promise<{ new?: string; y?: string }> }) {
  const user = await requireUser();
  const today = todayISO();
  const [{ employees, leaves, adjustments, payrolls, payslips, saturdays, cal }, { contracts }] = await Promise.all([hrData(), contractLists()]);
  const query = await searchParams;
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

  const book = bookOf(me, leaves, adjustments), thisYear = Number(today.slice(0, 4));
  const { left, old } = leaveLeft(cal, book, today), usable = leaveUsable(cal, book, today);
  const soFar = leaveYear(cal, book, thisYear).months.filter((m) => m.month <= today.slice(0, 7));
  const earned = soFar.reduce((t, m) => t + m.earned + m.adjust, 0), used = soFar.reduce((t, m) => t + m.used, 0);
  const year = [thisYear - 1, thisYear, thisYear + 1].find((y) => String(y) === query.y) ?? thisYear;

  // Thứ 7 tháng tới: cả phòng cùng chọn trên một lưới; tháng này chỉ nhắc lại lịch của mình
  const month = today.slice(0, 7), next = shiftMonth(month, 1), now = saturdayPlan(cal, me, month), plan = saturdayPlan(cal, me, next), choice = hasChoice(plan);
  const people = [me, ...employees.filter((e) => e.id !== me.id && e.department === me.department && isEmployed(e, `${next}-01`))];
  const dayMonth = (ds: string[]) => ds.map((d) => fmtDate(d).slice(0, 5)).join(", ");
  const mine = wholeLeaves(leaves.filter((l) => l.employeeId === me.id));
  const shown = new Map(payrolls.filter((p) => p.status !== "DRAFT").map((p) => [p.id, p]));
  const mySlips = payslips.flatMap((p) => { const pr = shown.get(p.payrollId); return p.employeeId === me.id && pr ? [{ p, pr }] : []; }).sort((x, y) => y.pr.month.localeCompare(x.pr.month));
  const cancel = (l: Leave) => (l.status === "PENDING" || (l.status === "APPROVED" && l.startDate > today)) && <CancelLeaveButton leaveId={l.id} />;
  const signed = contracts.filter((c) => c.employeeId === me.id && c.status === "SIGNED");
  const note = (l: Leave) => l.decisionNote && <span className="block text-xs text-muted-foreground">↳ {l.decisionNote}</span>;

  return (
    <>
      <PageHeader
        title="Nhân sự của tôi"
        actions={isEmployed(me, today) && <LeaveRequestDialog me={leavePerson(me, { leaves, adjustments })} people={standIns(employees, today)} cal={ownCalendar(cal, me.id)} defaultOpen={query.new === "1"} />}
      />
      <PageBody>
        <MetricRow>
          <Metric
            label="Phép dùng được" value={dayNum(left < 0 ? left : usable)} unit="ngày" tone={left < 0 ? "warn" : "good"}
            hint={month < leaveStartOf(cal.settings) ? `Tính từ ${fmtMonth(leaveStartOf(cal.settings))}` : `Năm nay cộng ${dayNum(earned)} · đã nghỉ ${dayNum(used)}`}
            info="Phép đã cộng tới hôm nay, trừ ngày đã nghỉ và phần phải giữ cho đơn chờ duyệt, đơn đã duyệt của các ngày sau"
          />
          {old > 0 && <Metric label={`Phép năm ${thisYear - 1} còn`} value={dayNum(old)} unit="ngày" tone="warn" hint={`Dùng tới ${fmtDate(expiryOf(cal.settings, thisYear))}`} />}
          <Metric label="Đơn chờ duyệt" value={mine.filter((l) => l.status === "PENDING").length} />
          <Metric label="Vào làm" value={me.startDate ? fmtDate(me.startDate) : "—"} hint={[me.title, DEPARTMENT_LABEL[me.department]].filter(Boolean).join(" · ")} />
        </MetricRow>

        <div className="grid items-start gap-6 xl:grid-cols-[3fr_2fr]">
        <div className="min-w-0 space-y-6">
        {(choice || now.need > 0) && isEmployed(me, today) && (
          <Section
            box={!choice}
            title={`Thứ 7 đi làm tháng ${fmtMonth(next)}`}
            info={`Chọn đủ số thứ 7 phải làm. Quá hạn mà chưa đăng ký thì app tự xếp khi vào tháng. Cần đổi sau hạn thì nhờ quản lý, hoặc xin nghỉ ngày đó.`}
            action={<span className="text-sm text-muted-foreground">Tháng này: {dayMonth(now.picked ?? []) || "chưa xếp"}</span>}
          >
            {!choice ? <p className="text-sm text-muted-foreground">{plan.need ? "Đi làm mọi thứ 7 trong tháng." : "Không phải đi làm thứ 7."}</p> : (
              <div className="space-y-2">
                <p className={cn(LINE_BOX, plan.picked ? "text-sm text-muted-foreground" : "text-sm text-amber-700")}>
                  {plan.picked ? `Đã đăng ký ${dayMonth(plan.picked)}${today <= satDeadline(cal.settings, next) ? `, đổi được tới ${fmtDate(satDeadline(cal.settings, next))}` : ""}` : `Chọn ${plan.need} thứ 7 đi làm, ${today > satDeadline(cal.settings, next) ? "đã quá hạn" : "hạn"} ${fmtDate(satDeadline(cal.settings, next))}`}
                </p>
                <SaturdayTable
                  month={next} dates={[...eachDay(`${next}-01`, lastDayOf(next))].filter((d) => isSaturday(d) && !cal.holidays.has(d))}
                  groups={[{ label: DEPARTMENT_LABEL[me.department], people: people.map((e) => saturdayPerson(cal, e, next, { leaves: e.id === me.id ? mine : [], saturdays, today, closed: false }, e.id === me.id ? "SELF" : undefined)) }]}
                />
              </div>
            )}
          </Section>
        )}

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
                  <div className="mt-0.5 flex items-center justify-between gap-2"><span>{dayNum(l.days)} ngày · {l.typeText}</span>{cancel(l)}</div>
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
                        <TableCell>{l.typeText}</TableCell>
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
                    <span><b className="font-medium">{fmtMonth(pr.month)}</b><span className="block text-xs text-muted-foreground">{pr.paidAt ? `Đã trả ${fmtDate(vnDay(pr.paidAt))}` : "Đã chốt, chưa trả"}</span></span>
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
                        <TableCell>{pr.paidAt ? fmtDate(vnDay(pr.paidAt)) : "—"}</TableCell>
                        <TableCell className="text-right"><Link href={`/hr/payslips/${p.id}`} className="text-sm underline">Phiếu lương</Link></TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
            )}
          </CardContent>
        </Card>
        </div>
        <div className="min-w-0 space-y-6">
          <LeaveYear cal={cal} book={book} year={year} today={today} href={(y) => `/hr?y=${y}`} />
          {signed.length > 0 && (
            <Section title="Hợp đồng" count={signed.length}>
              <ListBox className="divide-y">
                {signed.map((c) => (
                  <Link key={c.id} href={`/hr/contracts/${c.id}`} className="flex items-center justify-between gap-3 px-3 py-2 text-sm hover:bg-muted">
                    <span className="min-w-0"><b className="font-medium">{CONTRACT_KIND_LABEL[c.kind]}</b><span className="block text-xs text-muted-foreground">{c.number} · ký {fmtDate(c.signedOn)}</span></span>
                    <span className="shrink-0 text-muted-foreground">{contractPeriod(c)}</span>
                  </Link>
                ))}
              </ListBox>
            </Section>
          )}
        </div>
        </div>
      </PageBody>
    </>
  );
}
