import { quotesEnabled } from "@/lib/features";
import Link from "next/link";
import { requestUrl } from "@/lib/trip-nav";
import { notFound } from "next/navigation";
import { AlertTriangle, CircleDollarSign, PhoneCall, Users } from "lucide-react";
import { PageBody, PageHeader } from "@/components/page-header";
import { allBookingViews, db } from "@/lib/data/repo";
import { diffDays, fmtDate, todayISO } from "@/lib/domain/dates";
import { quoteBadge, type QuoteBadge } from "@/lib/domain/quote";
import { scheduleStatus } from "@/lib/domain/schedule";
import { TRIP_STAGE_LABEL, TRIP_STAGES, tripStage, type TripStage } from "@/lib/domain/trip";
import { moneyShort } from "@/lib/format";
import { can, canSeeTrip, canViewQuotes, canViewRequests } from "@/lib/rbac";
import type { Lead } from "@/lib/domain/types";
import { requireUser } from "@/lib/session";
import { cn } from "@/lib/utils";
import { ToneBadge } from "@/components/status-badge";
import { SalesFilter } from "./sales-filter";

export const metadata = { title: "Pipeline" };
export const dynamic = "force-dynamic";
/** Số thẻ tối đa mỗi cột (đã sắp theo độ ưu tiên) — cột dài xem đủ ở Requests / Bookings */
const COL_LIMIT = 60;

const COL_ACCENT: Record<string, string> = {
  LEAD: "bg-sky-500", QUOTE: "bg-amber-500", WON: "bg-violet-500", OPS: "bg-indigo-500", TRAVELING: "bg-emerald-500", DONE: "bg-muted-foreground/50",
};

interface CardData {
  id: string;
  href: string;
  name: string;
  code?: string;
  sales?: string;
  when?: string;
  pax?: number;
  value?: number;
  flags: { icon: "fu" | "pay" | "margin"; text: string; tone: "red" | "amber" }[];
  quote?: QuoteBadge | null;
  sortKey: string;
}

export default async function PipelinePage({ searchParams }: { searchParams: Promise<{ s?: string }> }) {
  const user = await requireUser();
  if (!canViewRequests(user)) notFound();
  const { s = "" } = await searchParams;
  const today = todayISO();
  const d = await db();
  const quotesOn = quotesEnabled(d.settings);
  const views = new Map((await allBookingViews(today)).map((v) => [v.booking.id, v]));
  const users = new Map(d.users.map((u) => [u.id, u]));
  const showSales = can(user, "request.view_all");

  const cols = new Map<TripStage, CardData[]>(TRIP_STAGES.map((st) => [st, []]));
  let lost = 0;
  // Chuyến đi = request (+ booking); booking cũ không có request gốc cũng tính là 1 chuyến
  const orphan = d.bookings
    .filter((b) => !b.requestId || !d.requests.some((r) => r.id === b.requestId))
    .map((b) => ({ r: { id: b.id, customerName: b.customerName, receivedAt: b.closedAt, status: "WON", bookingId: b.id, code: b.code } as Lead, b, href: `/bookings/${b.id}`, orphan: true }));
  const trips = [
    ...d.requests.map((r) => ({ r, b: r.bookingId ? d.bookings.find((x) => x.id === r.bookingId) : undefined, href: requestUrl(r), orphan: false })),
    ...orphan,
  ];
  for (const { r, b, href, orphan } of trips) {
    // Booking cũ không có request: `r` chỉ là bản giả từ booking → xét quyền theo booking
    if (!canSeeTrip(user, orphan ? undefined : r, b)) continue;
    const salesId = b?.salesId ?? r.salesId;
    if (showSales && s && (s === "none" ? !!salesId : salesId !== s && b?.supportSalesId !== s)) continue;
    const stage = tripStage(r, b, today);
    if (stage === "LOST" || stage === "CANCELLED") {
      lost++;
      continue;
    }
    if (stage === "DONE" && b && diffDays(b.endDate, today) > 30) continue;
    const v = b ? views.get(b.id) : undefined;
    const flags: CardData["flags"] = [];
    if (!b && r.nextFollowUpAt && r.nextFollowUpAt <= today) flags.push({ icon: "fu", text: r.nextFollowUpAt < today ? "FU quá hạn" : "FU hôm nay", tone: r.nextFollowUpAt < today ? "red" : "amber" });
    if (b && v) {
      const dues = scheduleStatus(d.paymentDues.filter((x) => x.bookingId === b.id), v.finance.paid, today, 3);
      if (dues.some((x) => x.state === "OVERDUE")) flags.push({ icon: "pay", text: "Quá hạn thu", tone: "red" });
      else if (dues.some((x) => x.state === "DUE_SOON")) flags.push({ icon: "pay", text: "Sắp thu", tone: "amber" });
      if (v.finance.marginFlag && can(user, "finance.view_all")) flags.push({ icon: "margin", text: v.finance.marginFlag === "HIGH" ? "Margin cao" : "Margin thấp", tone: "amber" });
    }
    const start = b?.startDate ?? r.travelStart;
    // Nhãn báo giá cho chuyến chưa chốt (và chuyến vừa chốt từ báo giá)
    const quote = (stage === "LEAD" || stage === "QUOTE" || stage === "WON") && !orphan && quotesOn && canViewQuotes(user, r, b)
      ? quoteBadge(d.quotes.filter((x) => x.requestId === r.id))
      : null;
    cols.get(stage as (typeof TRIP_STAGES)[number])!.push({
      id: r.id,
      // Chuyến đang báo giá: mở thẳng tab Báo giá
      href: quote && stage !== "WON" ? `${href}/quotes` : href,
      name: b?.customerName ?? r.customerName,
      code: b?.code ?? r.code,
      sales: salesId ? users.get(salesId)?.name : undefined,
      when: start ? fmtDate(start) : r.travelDateText,
      pax: b ? b.adults + b.children : r.pax,
      value: v?.finance.price,
      flags,
      quote,
      sortKey: stage === "LEAD" || stage === "QUOTE" ? `${flags.length ? 0 : 1}${r.nextFollowUpAt ?? "9"}${r.receivedAt}` : (start ?? "9"),
    });
  }
  for (const list of cols.values()) list.sort((a, b) => a.sortKey.localeCompare(b.sortKey));
  const salesOpts = d.users.filter((u) => u.role === "SALES" || u.role === "SALES_MANAGER").filter((u) => u.active).map((u) => ({ id: u.id, name: u.name }));

  return (
    <>
      <PageHeader title="Pipeline" actions={showSales ? <SalesFilter options={salesOpts} value={s} /> : undefined} />
      <PageBody>
        <p className="text-sm text-muted-foreground">
          Mỗi thẻ là một chuyến đi, tự chuyển cột theo trạng thái (báo giá, chốt, gửi điều hành, ngày đi). Cột Hoàn tất hiện tour kết thúc trong 30 ngày. {lost > 0 && <>{lost} chuyến không chốt / đã huỷ được ẩn.</>}
        </p>
        <div className="-mx-4 overflow-x-auto px-4 pb-2 md:-mx-6 md:px-6">
          <div className="grid min-w-max auto-cols-[17rem] grid-flow-col gap-3">
            {TRIP_STAGES.map((st) => {
              const list = cols.get(st)!;
              const total = list.reduce((t, c) => t + (c.value ?? 0), 0);
              return (
                <section key={st} aria-label={TRIP_STAGE_LABEL[st]} className="flex max-h-[calc(100svh-11rem)] flex-col rounded-xl border bg-muted/40">
                  <header className="flex items-center gap-2 border-b px-3 py-2.5">
                    <span className={cn("size-2 rounded-full", COL_ACCENT[st])} />
                    <h2 className="text-sm font-semibold">{TRIP_STAGE_LABEL[st]}</h2>
                    <span className="rounded-full bg-background px-1.5 text-xs text-muted-foreground">{list.length}</span>
                    {total > 0 && <span className="ml-auto text-xs text-muted-foreground">{moneyShort(total)}</span>}
                  </header>
                  <ol className="flex-1 space-y-2 overflow-y-auto p-2">
                    {list.length === 0 && <li className="py-6 text-center text-xs text-muted-foreground">Trống</li>}
                    {list.slice(0, COL_LIMIT).map((c) => (
                      <li key={c.id}>
                        <Link href={c.href} className="block rounded-lg border bg-background p-3 text-sm shadow-xs transition hover:border-primary/40 hover:shadow-sm">
                          <div className="flex items-start justify-between gap-2">
                            <span className="font-medium leading-tight">{c.name}</span>
                            {c.value ? <span className="shrink-0 text-xs font-medium">{moneyShort(c.value)}</span> : null}
                          </div>
                          {c.code && <div className="mt-0.5 truncate font-mono text-[11px] text-muted-foreground">{c.code}</div>}
                          <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
                            {c.when && <span>✈ {c.when}</span>}
                            {c.pax ? <span className="inline-flex items-center gap-1"><Users className="size-3" />{c.pax}</span> : null}
                            {showSales && <span className={cn(!c.sales && "text-amber-600")}>{c.sales ?? "Chưa chia"}</span>}
                          </div>
                          {c.quote && (
                            <div className="mt-2">
                              <ToneBadge t={c.quote.tone} className="max-w-full truncate text-[11px]">{c.quote.label}</ToneBadge>
                            </div>
                          )}
                          {c.flags.length > 0 && (
                            <div className="mt-2 flex flex-wrap gap-1">
                              {c.flags.map((f) => {
                                const Icon = f.icon === "fu" ? PhoneCall : f.icon === "pay" ? CircleDollarSign : AlertTriangle;
                                return (
                                  <span key={f.text} className={cn("inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] font-medium", f.tone === "red" ? "bg-red-100 text-red-800 dark:bg-red-500/20 dark:text-red-200" : "bg-amber-100 text-amber-900 dark:bg-amber-500/20 dark:text-amber-100")}>
                                    <Icon className="size-3" /> {f.text}
                                  </span>
                                );
                              })}
                            </div>
                          )}
                        </Link>
                      </li>
                    ))}
                    {list.length > COL_LIMIT && (
                      <li className="px-1 py-2 text-center text-xs text-muted-foreground">
                        + {list.length - COL_LIMIT} chuyến nữa ·{" "}
                        <Link href={st === "LEAD" || st === "QUOTE" ? "/requests" : "/bookings"} className="underline">xem tất cả</Link>
                      </li>
                    )}
                  </ol>
                </section>
              );
            })}
          </div>
        </div>
      </PageBody>
    </>
  );
}
