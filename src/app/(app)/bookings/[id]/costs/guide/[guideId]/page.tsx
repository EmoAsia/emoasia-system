import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { cn } from "@/lib/utils";
import { LINE_BOX, Metric, MetricRow } from "@/components/lean";
import { Button } from "@/components/ui/button";
import { fundOptionsOf } from "@/lib/data/funds";
import { payRequestsData } from "@/lib/data/payment-requests";
import { db, getBooking } from "@/lib/data/repo";
import { fmtDate, todayISO } from "@/lib/domain/dates";
import { guideSettle, isUnsettled } from "@/lib/domain/finance/guide";
import { isAwaitingConfirm } from "@/lib/domain/finance/txn";
import { SERVICE_CATEGORY_LABEL } from "@/lib/domain/labels";
import { isOpenRequest, requestedByService } from "@/lib/domain/payment-request";
import { money } from "@/lib/format";
import { canManageFinance, canOpenGuideSettle, canOperateBooking } from "@/lib/rbac";
import { requireUser } from "@/lib/session";
import { bookingUrl } from "@/lib/trip-nav";
import { PageActions } from "../../../booking-shell";
import { PrintButton } from "../../../ops/ops-actions";
import { GuideSettleForm, type SettleRow } from "./settle-form";

export const metadata = { title: "Quyết toán guide" };
export const dynamic = "force-dynamic";

/** Quyết toán guide × booking: nhận (tạm ứng, thu hộ) − thực chi từng dịch vụ → hoàn ứng hoặc chi bù. In ra để guide ký */
export default async function GuideSettlePage({ params }: { params: Promise<{ id: string; guideId: string }> }) {
  const { id, guideId } = await params;
  const user = await requireUser();
  const b = await getBooking(id);
  if (!b || !canOpenGuideSettle(user, b)) notFound();
  const edit = (canOperateBooking(user, b) || canManageFinance(user)) && b.opsStatus !== "NOT_SENT";
  const d = await db();
  const guide = d.resources.find((r) => r.id === guideId && r.kind === "GUIDE");
  if (!guide) notFound();
  const today = todayISO();
  const pr = await payRequestsData();
  const st = guideSettle(guide.id, b.id, d, requestedByService(pr.requests, pr.lines));
  const g = st.balance;
  const waitingBack = d.finTxns.filter((t) => t.bookingId === b.id && t.resourceId === guide.id && t.kind === "GUIDE_RETURN" && isAwaitingConfirm(t)).reduce((t, x) => t + x.amount, 0);
  const waitingIn = d.finTxns.filter((t) => t.bookingId === b.id && t.resourceId === guide.id && t.kind === "CUSTOMER_IN" && isAwaitingConfirm(t) && !t.flagNote).reduce((t, x) => t + x.amount, 0);
  const asked = pr.requests.filter((r) => r.resourceId === guide.id && isOpenRequest(r) && (r.kind === "ADVANCE" || r.kind === "SETTLE") && pr.lines.some((l) => l.requestId === r.id && l.bookingId === b.id));
  const askedSettle = asked.filter((r) => r.kind === "SETTLE").reduce((t, r) => t + r.amount, 0);
  const row = (l: (typeof st.mine)[number], mine: boolean): SettleRow => ({
    id: l.service.id, name: l.service.description, due: Math.round(l.left), mine,
    sub: [l.service.date && fmtDate(l.service.date).slice(0, 5), SERVICE_CATEGORY_LABEL[l.service.category], !mine && l.service.supplierName, l.paid > 0.5 && `đã chi ${money(l.paid)}`].filter(Boolean).join(" · "),
  });
  const rows = [...st.mine.map((l) => row(l, true)), ...st.others.map((l) => row(l, false))];
  const settled = !st.mine.length && !isUnsettled(g);
  return (
    <div className="@container space-y-4">
      <div className={cn(LINE_BOX, "flex flex-wrap items-center gap-2 print:border-0 print:p-0")}>
        <Button asChild variant="ghost" size="sm" className="print:hidden"><Link href={bookingUrl(b, "costs")}><ArrowLeft /> Chi</Link></Button>
        <h2 className="text-lg font-semibold">Quyết toán guide · {guide.name}</h2>
        {guide.phone && <span className="text-sm text-muted-foreground">{guide.phone}</span>}
        <PageActions className="ml-auto"><PrintButton /></PageActions>
      </div>
      <p className="hidden text-sm print:block">{b.bookingNo} · {b.code} · {b.customerName} · {fmtDate(b.startDate)} → {fmtDate(b.endDate)}</p>
      <MetricRow>
        <Metric label="Tạm ứng" value={money(g.advance)} hint={asked.some((r) => r.kind === "ADVANCE") ? `đang đề nghị ${money(asked.filter((r) => r.kind === "ADVANCE").reduce((t, r) => t + r.amount, 0))}` : undefined} />
        {g.collected + waitingIn > 0 && <Metric label="Thu hộ khách" value={money(g.collected)} hint={waitingIn ? `${money(waitingIn)} chờ kế toán xác nhận` : undefined} />}
        <Metric label="Đã quyết toán" value={money(g.spend)} hint={st.done.length ? `${st.done.length} khoản` : undefined} />
        <Metric label="Đã hoàn ứng" value={money(g.returned)} hint={waitingBack ? `${money(waitingBack)} chờ kế toán xác nhận` : undefined} />
        <Metric label={g.outstanding < -0.5 ? "Công ty nợ guide" : "Guide còn giữ"} value={money(Math.abs(g.outstanding))} tone={isUnsettled(g) ? "warn" : "good"} hint={askedSettle ? `đang đề nghị chi bù ${money(askedSettle)}` : undefined} />
      </MetricRow>
      {settled && <p className={cn(LINE_BOX, "text-sm text-emerald-700")}>Đã quyết toán xong.</p>}
      {edit && (rows.length > 0 || isUnsettled(g) || b.opsStatus !== "COMPLETED") && (
        <GuideSettleForm
          key={`${g.outstanding}|${rows.map((r) => `${r.id}:${r.due}`).join()}`}
          bookingId={b.id} guideId={guide.id} guideName={guide.name} rows={rows}
          held={g.outstanding} advance={g.advance} collected={g.collected} spend={g.spend} returned={g.returned} waitingIn={waitingIn} waitingBack={waitingBack} askedSettle={askedSettle}
          ended={b.endDate <= today || b.status === "CANCELLED"} closed={b.opsStatus === "COMPLETED"} direct={canManageFinance(user)} funds={fundOptionsOf(d)} today={today}
        />
      )}
      {st.done.length > 0 && (
        <section>
          <h3 className="mb-2 text-[15px] font-semibold">Đã quyết toán <span className="text-sm font-normal text-muted-foreground tabular-nums">{money(g.spend)}đ</span></h3>
          <ul className="divide-y rounded-xl border bg-card text-sm">
            {st.done.map((x) => (
              <li key={x.service.id} className="flex items-center justify-between gap-3 px-4 py-2">
                <span className="min-w-0"><span className="block">{x.service.description}</span><span className="block text-xs text-muted-foreground">{[x.service.date && fmtDate(x.service.date).slice(0, 5), SERVICE_CATEGORY_LABEL[x.service.category]].filter(Boolean).join(" · ")}</span></span>
                <span className="tabular-nums">{money(x.amount)}</span>
              </li>
            ))}
          </ul>
        </section>
      )}
      <div className="hidden grid-cols-3 gap-6 pt-10 text-center text-sm print:grid">
        {["Guide", "Điều hành", "Kế toán"].map((x) => <div key={x} className="space-y-20"><div className="font-medium">{x}</div><div className="border-t border-dotted pt-1 text-xs">Ký, ghi rõ họ tên</div></div>)}
      </div>
    </div>
  );
}
