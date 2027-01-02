import Link from "next/link";
import { PageBody, PageHeader } from "@/components/page-header";
import { LINE_BOX, ListBox, Meter, Metric, MetricRow, Section, TaskRow } from "@/components/lean";
import { Delta } from "@/components/delta";
import { payRequestsData } from "@/lib/data/payment-requests";
import { allBookingViews, db } from "@/lib/data/repo";
import { addDays, diffDays, fmtDate, todayISO } from "@/lib/domain/dates";
import { boardForDay, transfersOn } from "@/lib/domain/board";
import { serviceAmount } from "@/lib/domain/finance";
import { rowsOf } from "@/lib/data/core-cache";
import { supplierDeadlines } from "@/lib/domain/ops";
import { OPS_TASK_LABEL, opsTasks, type OpsTask } from "@/lib/domain/ops-tasks";
import { requestedByService, serviceRequestState } from "@/lib/domain/payment-request";
import { marginToCheck, opsGroup } from "@/lib/domain/booking-list";
import { kpiGoal, kpiRevenue, kpiTier, visibleCommission } from "@/lib/domain/commission";
import { bySales, mySalesFigures, opsFigures, overdueDues, salesFigures, type SalesFigures, type SalesRow } from "@/lib/domain/dashboard";
import { inTourReport } from "@/lib/domain/finance/reports";
import { awaitsSettle } from "@/lib/domain/finance/settle";
import { cashOnHand, isAwaitingConfirm } from "@/lib/domain/finance/txn";
import { guideAdvances, guideCover, isUnsettled } from "@/lib/domain/finance/guide";
import { followUpDue, followUpState } from "@/lib/domain/follow-up";
import { FollowedUpButton } from "@/components/follow-up-quick";
import { isOpenRequest, markCancelled } from "@/lib/domain/request-list";
import { quoteBadge } from "@/lib/domain/quote";
import { salesCalls } from "@/lib/domain/sales-calls";
import { isOutstanding, payableDue, supplierLines } from "@/lib/domain/supplier-ledger";
import { financeEnabled, quotesEnabled } from "@/lib/features";
import { moneyShort, pct } from "@/lib/format";
import { isLeaveApprover, leaveScope } from "@/lib/hr/access";
import { pendingLeaveCount } from "@/lib/hr/repo";
import { chatLeadPulse, hasChatChannels } from "@/lib/integrations/leads";
import { listHref as list, monthHref } from "@/lib/list-view";
import { showNum } from "@/lib/num-text";
import { can, canManageFinance, canSeeBooking, canSeeRequest, canViewRequests, chatLeadScope, isSalesTeam, managesSales } from "@/lib/rbac";
import { requireUser } from "@/lib/session";
import { TASK_KIND_LABEL, todayTasks, type Task } from "@/lib/today";
import { cn } from "@/lib/utils";

export const metadata = { title: "Dashboard" };
export const dynamic = "force-dynamic";

const mShort = (month: string) => `T${Number(month.slice(5))}`;

/** Dashboard theo vai trò: mỗi khối chỉ hiện với người có việc / quyền tương ứng, số bấm mở danh sách lọc sẵn */
export default async function HomePage() {
  const user = await requireUser();
  const today = todayISO();
  const month = today.slice(0, 7);
  const d = await db();
  const views = (await allBookingViews(today)).filter((v) => canSeeBooking(user, v.booking));
  const seeReq = canViewRequests(user);
  const requests = seeReq ? markCancelled(d.requests.filter((r) => canSeeRequest(user, r)), d.bookings) : [];

  // ── Cả công ty (Quản lý / Sales Manager / Kế toán) ──
  const company = can(user, "dashboard.company") || can(user, "dashboard.sales_team")
    // Kế toán không theo từng sales: bảng đó có ở Tổng quan
    ? { f: salesFigures(views, requests, month, today), rows: user.role === "ACCOUNTANT" ? [] : bySales(views, requests, month, today) }
    : null;
  // Request chưa có người theo — cho người chia (Sales Manager, Quản lý) và Marketing
  const intake = managesSales(user) || user.role === "MARKETING"
    ? (() => { const open = requests.filter(isOpenRequest); return { unassigned: open.filter((r) => !r.salesId).length, fresh: open.filter((r) => r.status === "NEW").length }; })()
    : null;

  // ── Của tôi (người thuộc team Sales) — chỉ booking / request mình là sales chính ──
  const mine = isSalesTeam(user) || user.role === "SALES"
    ? await (async () => {
        const myReq = requests.filter((r) => r.salesId === user.id);
        const open = myReq.filter((r) => r.status !== "WON" && r.status !== "LOST");
        const quotes = quotesEnabled(d.settings) ? d.quotes : [];
        const qBy = new Map<string, typeof quotes>();
        for (const q of quotes) if (q.requestId) qBy.set(q.requestId, [...(qBy.get(q.requestId) ?? []), q]);
        const scope = chatLeadScope(user);
        const kpi = kpiRevenue(d.bookings, user.id, month);
        const comm = views.filter((v) => v.commission.month === month).map((v) => ({ n: visibleCommission(v.commission, user.id, false)?.total ?? 0, final: v.commission.state === "FINAL" }));
        return {
          f: mySalesFigures(views, requests, user.id, month, today),
          kpi: { revenue: kpi, tier: kpiTier(kpi, d.kpiTiers).tier, goal: kpiGoal(kpi, d.kpiTiers, user.kpiTarget) },
          comm: { total: comm.reduce((t, x) => t + x.n, 0), final: comm.reduce((t, x) => t + (x.final ? x.n : 0), 0) },
          newReq: open.filter((r) => r.status === "NEW").length,
          fuDue: open.filter((r) => followUpDue(r, today)).length,
          fuOverdue: open.filter((r) => followUpState(r, today) === "OVERDUE").length,
          quoteWait: open.filter((r) => { const b = quoteBadge(qBy.get(r.id) ?? []); return b?.state === "SENT" || b?.state === "VIEWED"; }).length,
          chats: scope && (await hasChatChannels()) ? (await chatLeadPulse(today, scope === "MINE" ? user.id : undefined)).waiting : null,
          // Việc của riêng mình (không phải việc cả đội khi là Sales Manager / Quản lý) → tính như vai trò Sales
          calls: salesCalls(todayTasks({
            user: { ...user, role: "SALES" }, today, requests: myReq, bookings: views.filter((v) => v.booking.salesId === user.id).map((v) => v.booking),
            finance: new Map(views.map((v) => [v.booking.id, v.finance])), quotes, followUps: d.followUps,
          }), today),
          notSent: views.filter((v) => v.booking.salesId === user.id && opsGroup.notSent(v.booking, today)).length,
        };
      })()
    : null;

  // ── Marketing ── số request (không có tiền)
  const marketing = user.role === "MARKETING" ? salesFigures([], requests, month, today) : null;

  // ── Điều hành ── Ops chỉ thấy chuyến mình phụ trách; Ops Manager / Quản lý thấy tất cả
  const ops = can(user, "ops.edit")
    ? await (async () => {
        const all = can(user, "ops.edit_all");
        const scope = all ? views : views.filter((v) => v.booking.opsOwnerId === user.id);
        const pr = await payRequestsData();
        const covered = requestedByService(pr.requests, pr.lines);
        for (const p of d.supplierPayments) covered.set(p.opsServiceId, (covered.get(p.opsServiceId) ?? 0) + p.amount);
        // Phần đã nằm trong tiền guide giữ không phải hạn trả NCC nữa
        for (const [id, n] of guideCover(d)) covered.set(id, (covered.get(id) ?? 0) + n);
        const guideName = new Map(d.resources.map((r) => [r.id, r.name])), unsettled = new Map<string, { id: string; name: string; amount: number }[]>();
        for (const g of guideAdvances(d.finTxns)) if (g.bookingId && isUnsettled(g)) unsettled.set(g.bookingId, [...(unsettled.get(g.bookingId) ?? []), { id: g.resourceId, name: guideName.get(g.resourceId) ?? "Guide", amount: g.outstanding }]);
        // Kế toán từ chối đề nghị mà điều hành chưa gửi lại (dịch vụ còn, chưa trả đủ)
        const refused = new Set(pr.requests.filter((r) => r.status === "REJECTED").map((r) => r.id));
        const maybe = new Set(pr.lines.filter((l) => l.opsServiceId && refused.has(l.requestId)).map((l) => l.opsServiceId!));
        const rejectedOf = (xs: typeof d.services) => xs.filter((s) => maybe.has(s.id) && s.status !== "CANCELLED" && serviceAmount(s) - (covered.get(s.id) ?? 0) > 0.5 && serviceRequestState(s.id, pr.requests, pr.lines)?.status === "REJECTED").map((s) => s.supplierName ?? s.description);
        const supById = new Map(d.suppliers.map((x) => [x.id, x]));
        const tasks = opsTasks(scope.map(({ booking, finance }) => { const services = rowsOf(d.services, "bookingId", booking.id); return { booking, services, deadlines: supplierDeadlines(services, covered, booking, (id) => supById.get(id)), rejected: maybe.size ? rejectedOf(services) : [], guides: unsettled.get(booking.id), awaiting: finance.awaiting > 0, travellers: rowsOf(d.travellers, "bookingId", booking.id) }; }), today);
        const near = scope.map((v) => v.booking).filter((b) => b.opsStatus !== "NOT_SENT");
        const transfers = [today, addDays(today, 1)].flatMap((day) => {
          const there = near.filter((b) => b.startDate === day || b.endDate === day);
          return there.length ? transfersOn(day, boardForDay(day, there, there.flatMap((b) => [...rowsOf(d.services, "bookingId", b.id)]), d.assignments, d.resources, d.flights)) : [];
        });
        const margin = all && can(user, "finance.view_all") ? views.filter((v) => marginToCheck(v.booking, v.finance.marginFlag, today)).length : 0;
        return { all, f: opsFigures(scope, today), margin, tasks, transfers };
      })()
    : null;
  const opsQ = ops && !ops.all ? { "f.opsOwnerId": user.id } : {};

  // ── Kế toán ──
  const finOn = financeEnabled(d.settings);
  const cash = canManageFinance(user)
    ? await (async () => {
        const terms = new Map(d.suppliers.map((x) => [x.id, x]));
        const due = payableDue(supplierLines(d.services, d.supplierPayments, d.bookings, (id) => terms.get(id), guideCover(d)).filter(isOutstanding), today);
        const left = (xs: { due: number }[]) => xs.reduce((t, x) => t + x.due, 0);
        const guides = finOn ? guideAdvances(d.finTxns).filter(isUnsettled) : [];
        const { requests: prs } = await payRequestsData();
        const st = (s: string) => prs.filter((r) => r.status === s);
        const sum = (xs: { amount: number }[]) => xs.reduce((t, x) => t + x.amount, 0);
        const inc = d.finTxns.filter((t) => isAwaitingConfirm(t) && t.bookingId);
        return {
          incoming: { n: inc.length, total: sum(inc) },
          order: { n: st("PENDING").length, total: sum(st("PENDING")), late: st("PENDING").filter((r) => r.dueDate && r.dueDate < today).length },
          bank: { n: st("ORDERED").length, total: sum(st("ORDERED")) },
          overdue: overdueDues(views),
          fund: finOn ? cashOnHand(d.finAccounts, d.finTxns, d.settings.usdRate) : null,
          week: left(due.week), late: left(due.overdue),
          guides: { n: guides.length, held: guides.reduce((t, g) => t + Math.max(0, g.outstanding), 0) },
          settle: finOn ? views.filter((v) => awaitsSettle(v.booking) && inTourReport(v.booking, v.finance, today)).length : 0,
        };
      })()
    : null;

  // ── Nghỉ phép chờ duyệt ──
  const leaves = isLeaveApprover(user) ? await pendingLeaveCount(user.id, leaveScope(user)) : null;

  const hello = new Intl.DateTimeFormat("vi-VN", { timeZone: "Asia/Ho_Chi_Minh", weekday: "long", day: "numeric", month: "numeric" }).format(new Date());
  const firstName = user.name.replace(/\(.*\)/, "").trim().split(/\s+/).at(-1);
  const users = new Map(d.users.map((u) => [u.id, u.name]));
  const empty = !company && !mine && !marketing && !ops && !cash && leaves === null;

  const overviewLink = <Link href="/overview" className="text-sm text-primary hover:underline">Tổng quan</Link>;
  const intakeTiles = intake && [
    <Metric key="u" href={list("/requests", { tab: "open", quick: "unassigned" })} label="Chưa chia sales" value={intake.unassigned} tone={intake.unassigned ? "warn" : undefined} />,
    <Metric key="n" href={list("/requests", { tab: "open", quick: "new" })} label="Chưa liên hệ" value={intake.fresh} tone={intake.fresh ? "warn" : undefined} />,
  ];

  const companyBlock = company && (
    <Section key="company" title={`Tháng ${Number(month.slice(5))} · cả công ty`} action={overviewLink}>
      <div className="space-y-3">
        <Figures f={company.f} month={month} q={{}} req={seeReq}>{intakeTiles}</Figures>
        {company.rows.length > 0 && <SalesTable rows={company.rows} total={company.f} users={users} month={month} seeReq={seeReq} />}
      </div>
    </Section>
  );

  const cashBlock = cash && (
    <Section key="cash" title="Kế toán">
      <MetricRow>
        {cash.fund && cash.fund.funds > 0 && (
          <Metric href="/finance" label="Tiền đang có" value={moneyShort(cash.fund.total)} tone={cash.fund.total < 0 ? "bad" : undefined}
            hint={cash.fund.usd ? <>{moneyShort(cash.fund.vnd)} VND + {showNum(cash.fund.usd, "USD")} USD</> : `${cash.fund.funds} quỹ`} info="Tổng số dư các quỹ, USD quy theo tỷ giá Thông số; không gồm tiền trả trước ở NCC và khoản chưa ghi quỹ" />
        )}
        <Metric href="/cash" label="Tiền về chờ xác nhận" value={cash.incoming.n} hint={cash.incoming.n ? moneyShort(cash.incoming.total) : undefined} tone={cash.incoming.n ? "warn" : undefined} />
        <Metric href="/cash?tab=order" label="Đề nghị TT chờ lập lệnh" value={cash.order.n} tone={cash.order.late ? "bad" : undefined}
          hint={cash.order.n ? <>{moneyShort(cash.order.total)}{cash.order.late > 0 && <span className="text-rose-700"> · {cash.order.late} quá hạn</span>}</> : undefined} />
        <Metric href="/cash?tab=bank" label="Chờ ngân hàng duyệt" value={cash.bank.n} hint={cash.bank.n ? moneyShort(cash.bank.total) : undefined} />
        <Metric href={`/operations/payables?v=${cash.week > 0 || !cash.late ? "week" : "late"}`} label="Trả NCC 7 ngày tới" value={moneyShort(cash.week)} tone={cash.late > 0 ? "bad" : undefined} hint={cash.late > 0 ? <span className="text-rose-700">quá hạn {moneyShort(cash.late)}</span> : undefined} />
        <Metric href={list("/bookings", { quick: "overdue" })} label="Khách nợ quá hạn" value={cash.overdue.count} unit="booking" tone={cash.overdue.count ? "bad" : undefined} hint={cash.overdue.count ? moneyShort(cash.overdue.amount) : undefined} />
        {cash.guides.n > 0 && <Metric href="/finance/debts" label="Guide chưa quyết toán" value={cash.guides.n} unit="chuyến" hint={`đang giữ ${moneyShort(cash.guides.held)}`} />}
        {cash.settle > 0 && <Metric href="/finance/tours?st=wait" label="Tour chờ quyết toán" value={cash.settle} unit="tour" />}
      </MetricRow>
    </Section>
  );

  return (
    <>
      <PageHeader title="Dashboard" bodyTitle />
      <PageBody>
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Chào {firstName}</h1>
          <p className="text-sm text-muted-foreground first-letter:uppercase">{hello}</p>
        </div>

        {mine && (
          <Section title={`Tháng ${Number(month.slice(5))} của tôi`} info="Chỉ tính booking / request bạn là sales chính; hoa hồng gồm cả phần sales hỗ trợ">
            <div className="space-y-3">
              <Figures f={mine.f} month={month} q={{ "f.salesId": user.id }} req={seeReq}>
                <KpiMetric {...mine.kpi} />
                <Metric href="/reports/commission" label="Hoa hồng tháng" value={moneyShort(mine.comm.total)} info="Theo tháng tour kết thúc; chốt khi tour đã về và được Hoàn tất"
                  hint={!mine.comm.total ? undefined : mine.comm.final === mine.comm.total ? "đã chốt" : mine.comm.final ? `đã chốt ${moneyShort(mine.comm.final)}` : "tạm tính"} />
              </Figures>
              <MetricRow>
                <Metric href={list("/requests", { tab: "open", quick: "new", "f.salesId": user.id })} label="Request mới chưa liên hệ" value={mine.newReq} tone={mine.newReq ? "warn" : undefined} />
                <Metric href={list("/requests", { tab: "open", quick: "fu_due", "f.salesId": user.id })} label="Follow-up đến hạn" value={mine.fuDue} tone={mine.fuOverdue ? "bad" : undefined} hint={mine.fuOverdue ? `${mine.fuOverdue} quá hạn` : undefined} />
                <Metric href={list("/requests", { tab: "open", quick: "quote_wait", "f.salesId": user.id })} label="Báo giá chờ khách" value={mine.quoteWait} />
                {mine.notSent > 0 && <Metric href={list("/bookings", { quick: "notsent", "f.salesId": user.id })} label="Booking chưa gửi điều hành" value={mine.notSent} tone="warn" />}
                {mine.chats !== null && <Metric href="/leads?status=WAIT&wait=1" label="Khách chờ trả lời" value={mine.chats} tone={mine.chats ? "warn" : undefined} info="Hội thoại Pancake khách nhắn cuối, quá 2 giờ chưa ai trả lời (tin tự động của trang không tính)" />}
              </MetricRow>
              {mine.calls.length > 0 && (
                <div className="space-y-2">
                  <h3 className="text-sm font-semibold">Khách cần liên hệ <span className="font-normal text-muted-foreground">{mine.calls.length}</span></h3>
                  <SalesCallList tasks={mine.calls} today={today} moreHref={list("/requests", { tab: "open", quick: "fu_due", "f.salesId": user.id })} />
                </div>
              )}
            </div>
          </Section>
        )}

        {marketing && (
          <Section title={`Tháng ${Number(month.slice(5))} · request`} action={overviewLink}>
            <MetricRow>
              <Metric href={monthHref("/requests", month, "receivedAt")} label="Request nhận" value={marketing.received} hint={marketing.winRate === null ? undefined : `chốt ${pct(marketing.winRate)}`} />
              {intakeTiles}
            </MetricRow>
          </Section>
        )}

        {/* Kế toán: việc tiền trước, số cả công ty sau */}
        {user.role === "ACCOUNTANT" ? [cashBlock, companyBlock] : [companyBlock, cashBlock]}

        {ops && (
          <Section title={ops.all ? "Điều hành" : "Điều hành · chuyến tôi phụ trách"}>
            <MetricRow>
              <Metric href={list("/bookings", { quick: "soon", ...opsQ })} label="Đến trong 7 ngày" value={ops.f.departing}
                hint={ops.f.departingPending ? <span className="text-amber-700">{ops.f.departingPending} dịch vụ chưa xác nhận</span> : undefined} />
              <Metric href={list("/bookings", { quick: "running", ...opsQ })} label="Đang đi" value={ops.f.running} />
              <Metric href={list("/bookings", { quick: "cutoffsvc", ...opsQ })} label="Quá cut-off, còn dịch vụ chưa XN" value={ops.f.cutoffLate} tone={ops.f.cutoffLate ? "bad" : undefined} />
              <Metric href={list("/bookings", { quick: "unclosed", ...opsQ })} label="Đã về, chưa hoàn tất tour" value={ops.f.toComplete} tone={ops.f.toComplete ? "warn" : undefined} />
              {ops.all && ops.f.notSentSoon > 0 && <Metric href={list("/bookings", { quick: "notsent14" })} label="Chờ sales gửi" value={ops.f.notSentSoon} tone="warn" info="Booking đến trong 14 ngày mà sales chưa gửi điều hành" />}
              {ops.all && ops.f.unassigned > 0 && <Metric href={list("/bookings", { quick: "noops" })} label="Chưa phân công điều hành" value={ops.f.unassigned} tone="warn" />}
              {ops.margin > 0 && <Metric href={list("/bookings", { quick: "margin" })} label="Cần kiểm tra margin" value={ops.margin} tone="warn" info="Margin cao bất thường (chi phí có thể chưa nhập đủ) hoặc dưới mức tối thiểu; booking chưa hoàn tất tour, chưa về quá 30 ngày" />}
            </MetricRow>
            {ops.transfers.length > 0 && (
              <div className="mt-3 space-y-2">
                <h3 className="text-sm font-semibold">Đón / tiễn hôm nay, ngày mai <span className="font-normal text-muted-foreground">{ops.transfers.length}</span></h3>
                <ListBox>
                  {ops.transfers.map((t) => (
                    <TaskRow
                      key={`${t.kind}-${t.day}-${t.booking.id}`} href={`/bookings/${t.booking.id}/ops`} kind={t.kind === "IN" ? "Đón" : "Tiễn"} kindTone="muted"
                      who={t.booking.customerName} sub={`${t.booking.bookingNo} · ${t.booking.adults + t.booking.children} khách`}
                      detail={<>{[t.flight, t.car && `Xe: ${t.car}`, t.guide && `Guide: ${t.guide}`, t.stay && `KS: ${t.stay}`].filter(Boolean).join(" · ")}{t.missing.length > 0 && <span className="text-rose-700">{(t.flight || t.car || t.guide || t.stay) && " · "}{t.missing.join(", ")}</span>}</>}
                      due={`${t.time ?? "—"} · ${t.day === today ? "hôm nay" : "ngày mai"}`} dueTone={t.missing.length ? "red" : "gray"}
                    />
                  ))}
                </ListBox>
              </div>
            )}
            {ops.tasks.length > 0 && (
              <div className="mt-3 space-y-2">
                <h3 className="text-sm font-semibold">Việc cần làm <span className="font-normal text-muted-foreground">{ops.tasks.length}</span></h3>
                <OpsTaskList tasks={ops.tasks} />
              </div>
            )}
          </Section>
        )}

        {leaves !== null && (
          <Section title="Nhân sự">
            <MetricRow className="sm:max-w-xs">
              <Metric href="/hr/leaves" label="Nghỉ phép chờ duyệt" value={leaves} tone={leaves ? "warn" : undefined} />
            </MetricRow>
          </Section>
        )}

        {empty && (
          <p className={cn(LINE_BOX, "py-12 text-center text-sm text-muted-foreground")}>Tài khoản chưa được giao vai trò nghiệp vụ. Liên hệ Quản trị để được phân quyền.</p>
        )}
      </PageBody>
    </>
  );
}

/** Số tháng: doanh thu chốt (so kỳ trước) · booking chốt · request nhận (tỷ lệ chốt) · còn phải thu; `children` = ô thêm theo khối */
function Figures({ f, month, q, req, children }: { f: SalesFigures; month: string; q: Record<string, string>; req: boolean; children?: React.ReactNode }) {
  const closed = monthHref("/bookings", month, "closedAt", { quick: "live", ...q });
  return (
    <MetricRow>
      <Metric href={closed} label="Doanh thu chốt" value={moneyShort(f.revenue)} info="Giá bán của booking chốt trong tháng, gồm vé máy bay" hint={f.prev && <Delta cur={f.revenue} prev={f.prev.revenue} label={f.prev.label} />} />
      <Metric href={closed} label="Booking chốt" value={f.closed} />
      {req && <Metric href={monthHref("/requests", month, "receivedAt", q)} label="Request nhận" value={f.received} hint={f.winRate === null ? undefined : `chốt ${pct(f.winRate)}`} />}
      <Metric href={list("/bookings", { quick: "receivable", ...q })} label="Còn phải thu" value={moneyShort(f.receivable)} hint={f.receivableCount ? `${f.receivableCount} booking` : undefined} tone={f.receivable > 0 ? "warn" : undefined} />
      {children}
    </MetricRow>
  );
}

/** Doanh thu tính KPI của tháng + còn bao nhiêu tới mốc kế tiếp */
function KpiMetric({ revenue, tier, goal }: { revenue: number; tier: { name: string } | null; goal: ReturnType<typeof kpiGoal> }) {
  return (
    <Metric href="/reports/commission" label="Doanh thu KPI" value={moneyShort(revenue)} info="Land tour (Việt Nam + nước ngoài) của booking chốt trong tháng, không gồm vé máy bay"
      hint={<>{tier?.name}{tier && goal && " · "}{goal && `còn ${moneyShort(goal.amount - revenue)} tới ${goal.label}`}</>}>
      {goal && <Meter parts={[{ value: revenue, className: "bg-primary/70" }, { value: goal.amount - revenue, className: "bg-transparent" }]} />}
    </Metric>
  );
}

/** Bảng theo sales: dòng Tổng đúng bằng các ô số phía trên */
function SalesTable({ rows, total, users, month, seeReq }: { rows: SalesRow[]; total: SalesFigures; users: Map<string, string>; month: string; seeReq: boolean }) {
  const cells = (r: SalesFigures, q: Record<string, string>) => (
    <>
      {seeReq && <td className="px-3 py-2 text-right tabular-nums"><Link className="hover:underline" href={monthHref("/requests", month, "receivedAt", q)}>{r.received}</Link></td>}
      {seeReq && <td className="px-3 py-2 text-right text-muted-foreground tabular-nums">{r.winRate === null ? "—" : pct(r.winRate)}</td>}
      <td className="px-3 py-2 text-right tabular-nums"><Link className="hover:underline" href={monthHref("/bookings", month, "closedAt", { quick: "live", ...q })}>{r.closed}</Link></td>
      <td className="px-3 py-2 text-right font-medium tabular-nums">{moneyShort(r.revenue)}</td>
      <td className={cn("px-4 py-2 text-right tabular-nums", r.receivable > 0 && "text-amber-700")}><Link className="hover:underline" href={list("/bookings", { quick: "receivable", ...q })}>{moneyShort(r.receivable)}</Link></td>
    </>
  );
  return (
    <ListBox>
      <div className="overflow-x-auto">
        <table className="w-full min-w-[34rem] text-sm">
          <thead className="bg-muted/60 text-xs text-muted-foreground">
            <tr>
              <th className="px-4 py-2 text-left font-medium">Sales</th>
              {seeReq && <th className="px-3 py-2 text-right font-medium">Request nhận</th>}
              {seeReq && <th className="px-3 py-2 text-right font-medium">Tỷ lệ chốt</th>}
              <th className="px-3 py-2 text-right font-medium">Booking chốt</th>
              <th className="px-3 py-2 text-right font-medium">Doanh thu chốt</th>
              <th className="px-4 py-2 text-right font-medium">Còn phải thu</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => r.salesId ? (
              <tr key={r.salesId} className="border-t"><td className="px-4 py-2 font-medium">{users.get(r.salesId) ?? "?"}</td>{cells(r, { "f.salesId": r.salesId })}</tr>
            ) : (
              <tr key="none" className="border-t"><td className="px-4 py-2 text-amber-700">Chưa chia sales</td>{cells(r, { "f.salesId": "none" })}</tr>
            ))}
          </tbody>
          <tfoot><tr className="border-t bg-muted/60 font-medium"><td className="px-4 py-2">Tổng</td>{cells(total, {})}</tr></tfoot>
        </table>
      </div>
    </ListBox>
  );
}

const CALLS_SHOWN = 8;
/** Khách cần liên hệ: bấm mở đúng chỗ làm việc (follow-up, bản khách xác nhận, booking). Nhiều hơn thì mở danh sách Requests */
function SalesCallList({ tasks, today, moreHref }: { tasks: Task[]; today: string; moreHref: string }) {
  return (
    <>
      <ListBox>
        {tasks.slice(0, CALLS_SHOWN).map((t) => {
          const [who, ...code] = t.title.split(" · ");
          const late = t.due ? diffDays(t.due, today) : 0;
          const tone = t.kind === "confirmed" || late > 0 ? "red" : "amber";
          const when = t.kind === "confirmed" ? "xác nhận" : t.kind === "new_lead" ? "nhận" : t.kind === "follow_up" ? "hẹn" : "hạn";
          const isDue = t.kind !== "confirmed" && t.kind !== "new_lead";
          return (
            <TaskRow key={t.key} href={t.href} kind={TASK_KIND_LABEL[t.kind]} kindTone={tone} who={who} sub={code.join(" · ") || undefined} detail={t.detail} dueTone={tone}
              due={t.due ? `${when} ${fmtDate(t.due).slice(0, 5)} · ${late > 0 ? (isDue ? `quá ${late} ngày` : `${late} ngày trước`) : late === 0 ? "hôm nay" : `còn ${-late} ngày`}` : t.kind === "follow_up" ? "chưa hẹn" : undefined}
              action={t.requestId ? <FollowedUpButton requestId={t.requestId} name={who} first={t.kind === "new_lead"} /> : null} />
          );
        })}
      </ListBox>
      {tasks.length > CALLS_SHOWN && <Link href={moreHref} className="text-sm text-primary hover:underline">Xem follow-up đến hạn trong Requests</Link>}
    </>
  );
}

const TASKS_SHOWN = 10;
/** Nhiều hơn thì không ai đọc hết, chỉ làm trang nặng */
const TASKS_MAX = 50;
function OpsTaskList({ tasks }: { tasks: OpsTask[] }) {
  const row = (t: OpsTask) => {
    const follow = t.kind === "UNSENT" || t.kind === "NO_REPLY";
    const tone = t.kind === "COMPLETE" || t.kind === "TODO" || t.kind === "GUIDE" ? "gray" : follow ? "amber" : t.left <= 0 ? "red" : t.left <= 3 ? "amber" : "gray";
    const when = t.kind === "RELEASE" || t.kind === "HOLD" || t.kind === "DEPOSIT" || follow ? "hạn" : t.kind === "NIGHT" ? "đêm" : t.kind === "BIRTHDAY" ? "ngày" : t.cancelled && t.kind !== "GUIDE" ? "huỷ" : t.kind === "COMPLETE" || t.kind === "GUIDE" ? "về" : "đến";
    return (
      <TaskRow
        key={`${t.bookingId}-${t.kind}`} href={t.href ?? `/bookings/${t.bookingId}/ops`}
        kind={OPS_TASK_LABEL[t.kind]} kindTone={t.kind === "DECLINED" || t.kind === "PENDING_ACTION" || (tone === "red") ? "red" : tone === "amber" ? "amber" : "muted"}
        who={t.customerName} sub={t.bookingNo} detail={t.detail} dueTone={tone}
        due={t.kind === "REJECTED" ? undefined : `${when} ${fmtDate(t.date).slice(0, 5)}${t.kind !== "COMPLETE" && t.kind !== "GUIDE" ? (t.left < 0 ? ` · ${t.kind === "CANCEL" ? "" : "quá "}${-t.left} ngày${t.kind === "CANCEL" ? " trước" : ""}` : t.left === 0 ? " · hôm nay" : t.left <= 7 ? ` · còn ${t.left} ngày` : "") : ""}`}
      />
    );
  };
  return (
    <>
      <ListBox>{tasks.slice(0, TASKS_SHOWN).map(row)}</ListBox>
      {tasks.length > TASKS_SHOWN && (
        <details>
          <summary className="cursor-pointer text-sm text-primary">Xem thêm {Math.min(tasks.length, TASKS_MAX) - TASKS_SHOWN} việc{tasks.length > TASKS_MAX && ` (gấp nhất trong ${tasks.length})`}</summary>
          <ListBox className="mt-2">{tasks.slice(TASKS_SHOWN, TASKS_MAX).map(row)}</ListBox>
        </details>
      )}
    </>
  );
}
