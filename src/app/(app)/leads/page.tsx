import { HOLD_REQUEST_LABEL, isHolding } from "@/lib/domain/booking-state";
import { notFound } from "next/navigation";
import { after } from "next/server";
import { PageHeader } from "@/components/page-header";
import { AutoRefresh } from "@/components/live";
import { matchCustomer } from "@/lib/data/customers";
import { markLinkRead } from "@/lib/data/notifications";
import { db } from "@/lib/data/repo";
import { tourOptions } from "@/lib/data/tours";
import { todayISO } from "@/lib/domain/dates";
import { REQUEST_STATUS_LABEL } from "@/lib/domain/labels";
import { messageVars, needsBooking, renderTemplate } from "@/lib/domain/message";
import { clientName } from "@/lib/domain/user-name";
import { aiQuoteStatus } from "@/app/actions/ai-quote";
import { aiAssistEnabled, aiQuoteEnabled, chatReplyEnabled, quotesEnabled } from "@/lib/features";
import { hasClaudeKey } from "@/lib/ai/scan";
import { IGNORE_REASON_LABEL, avatarTone, initials, isIgnoreReason, neighbors, relTime, type IgnoreReason } from "@/lib/inbox";
import { refreshAdNames } from "@/lib/integrations/ads";
import { catchUpChats, channelHealth } from "@/lib/integrations/catch-up";
import { chatConversations } from "@/lib/integrations/chat";
import {
  chatLeadPulse, chatLink, countChatLeads, hasPancakeStaff, ignoreReasonCounts, listChatLeads, pancakeConversationUrl, samePersonChats, type ChatLeadStatus,
} from "@/lib/integrations/leads";
import { defaultChatSource, leadThread } from "@/lib/integrations/link";
import { adsSource, daysFromTag, findEmails, findPhones, refFromTags, replyWindow } from "@/lib/integrations/pancake";
import { processChatEvents } from "@/lib/integrations/process";
import { refreshPancakeTags } from "@/lib/integrations/tags";
import { canLinkChat, canReplyChat, canSeeBooking, canSeeTrip, canViewQuotes, canViewTours, chatLeadScope, isAdmin, isSalesTeam } from "@/lib/rbac";
import { requireUser } from "@/lib/session";
import { tripUrl } from "@/lib/trip-nav";
import { LeadsInbox, type InboxItem, type LeadDetail } from "./leads-inbox";

export const metadata = { title: "Pancake Leads" };
export const dynamic = "force-dynamic";
/** Báo giá bằng AI chạy tiếp sau khi trả trang (`after`), 1–3 phút */
export const maxDuration = 300;

type StatusFilter = "NEW" | "DONE" | "IGNORED" | "ALL";
const STATUS_FILTERS: StatusFilter[] = ["NEW", "DONE", "IGNORED", "ALL"];
const TYPE_FILTERS = ["ALL", "INBOX", "COMMENT"];
const PAGE = 100;

/**
 * Pancake Leads — hộp thư 3 cột: danh sách hội thoại · chat · xử lý (tạo request / gắn / bỏ qua).
 * Bộ lọc, từ khoá tìm và hội thoại đang mở (?c=) đều nằm trên địa chỉ để back / chia sẻ link được.
 */
export default async function LeadsPage({ searchParams }: { searchParams: Promise<{ status?: string; type?: string; c?: string; q?: string; wait?: string; n?: string }> }) {
  const user = await requireUser();
  // Quản lý: mọi hội thoại; Sales: hội thoại Pancake gán cho mình + chat của chuyến mình phụ trách
  const scope = chatLeadScope(user);
  if (!scope) notFound();
  const mine = scope === "MINE" ? user.id : undefined;
  // Xử lý nốt sự kiện webhook chưa xử lý (sự kiện cũ / lỗi tạm thời)
  await processChatEvents({ limit: 500 }).catch(() => 0);
  // Gọi Pancake sau khi trả trang — không bắt người dùng chờ; kết quả hiện ở lần tải sau (trang tự làm mới). Lỗi thì bỏ qua:
  // tên quảng cáo mới, danh sách tag, tin bị lỡ khi webhook im lặng
  after(() => Promise.all([refreshAdNames().catch(() => 0), refreshPancakeTags().catch(() => 0), catchUpChats().catch(() => 0)]));

  const sp = await searchParams;
  const q = (sp.q ?? "").trim().slice(0, 100);
  const waiting = !q && sp.wait === "1";
  const status = (STATUS_FILTERS.find((s) => s === sp.status) ?? "NEW") as StatusFilter;
  const type = TYPE_FILTERS.find((t) => t === sp.type) ?? "ALL";
  const limit = Math.min(Math.max(Number(sp.n) || PAGE, PAGE), 1000);
  const [found, counts, channels, d, pulse, mapped, reasons] = await Promise.all([
    listChatLeads({ status, type, assignedTo: mine, q, waiting, limit: limit + 1 }), countChatLeads(mine), channelHealth(), db(), chatLeadPulse(todayISO(), mine),
    mine ? hasPancakeStaff(mine) : true, status === "IGNORED" && !mine ? ignoreReasonCounts() : [],
  ]);
  const leads = found.slice(0, limit);
  const now = Date.now();

  const href = (patch: { status?: string; type?: string; c?: string; q?: string; wait?: boolean; n?: number }) => {
    const p = new URLSearchParams();
    const st = patch.status ?? status, ty = patch.type ?? type, c = "c" in patch ? patch.c : sp.c, text = "q" in patch ? patch.q : q, w = patch.wait ?? waiting, n = patch.n ?? limit;
    if (st !== "NEW") p.set("status", st);
    if (ty !== "ALL") p.set("type", ty);
    if (text) p.set("q", text);
    if (w) p.set("wait", "1");
    if (n !== PAGE) p.set("n", String(n));
    if (c) p.set("c", c);
    const s = p.toString();
    return s ? `/leads?${s}` : "/leads";
  };

  const items: InboxItem[] = leads.map((l) => {
    const last = l.messages.at(-1);
    return {
      id: l.id,
      href: href({ c: l.id }),
      name: l.customerName ?? "Khách chưa rõ tên",
      initials: initials(l.customerName),
      tone: avatarTone(l.id),
      time: relTime(last?.sentAt ?? l.lastCustomerMessageAt, now),
      snippet: last ? `${last.fromCustomer ? "" : "Trang: "}${last.body ?? (last.hasAttachment ? "Tệp đính kèm" : "")}` : (l.snippet ?? ""),
      awaiting: !!l.awaiting,
      returning: l.status === "NEW" && !!l.requestId,
      ignoredReason: l.ignoredReason && isIgnoreReason(l.ignoredReason) ? IGNORE_REASON_LABEL[l.ignoredReason] : undefined,
      type: l.type,
      status: l.status,
      requestCode: l.requestCode,
      hasContact: !!(l.phone || l.email),
      assignee: l.assignees.map((a) => a.name).join(", ") || undefined,
      fromAd: !!l.adId,
      tags: l.tags,
    };
  });

  // ---------- Hội thoại đang mở ----------
  const selectedId = sp.c;
  let detail: LeadDetail | undefined;
  if (selectedId && /^[0-9a-f-]{36}$/i.test(selectedId)) {
    const [lead] = leads.find((l) => l.id === selectedId) ? [leads.find((l) => l.id === selectedId)!] : await listChatLeads({ id: selectedId, status: "ALL", assignedTo: mine });
    const [conv] = await chatConversations({ ids: [selectedId] });
    if (lead && conv) {
      await markLinkRead(user.id, chatLink(lead.id));
      const bookingById = new Map(d.bookings.map((b) => [b.id, b]));
      const open = lead.status === "NEW" || lead.status === "IGNORED";
      const linked = lead.requestId ? d.requests.find((r) => r.id === lead.requestId) : undefined;
      const linkedBooking = linked?.bookingId ? bookingById.get(linked.bookingId) : undefined;
      const sees = !!linkedBooking && canSeeBooking(user, linkedBooking);
      const customerTexts = conv.messages.filter((m) => m.fromCustomer && m.body).map((m) => m.body!);
      const thread = leadThread(conv.messages, lead.handledAt);
      // Vừa comment vừa inbox: cùng một người trên Facebook thì đi chung một request
      const people = open ? await samePersonChats(lead.id) : [];
      const other = people.map((p) => (p.status === "NEW" ? undefined : d.requests.find((r) => r.id === p.requestId))).find(Boolean);
      const match = open ? matchCustomer(user, d, { phone: lead.phone, email: lead.email }, todayISO()) : undefined;
      const nb = neighbors(items.map((i) => i.id), selectedId);
      const w = replyWindow(conv.type, conv.lastCustomerMessageAt, now);
      const replyOn = chatReplyEnabled(d.settings);
      const canReply = canReplyChat(user, linked, linkedBooking) || (!!mine && !linked);
      const salesUser = d.users.find((u) => u.id === (linkedBooking?.salesId ?? linked?.salesId));
      const salesName = salesUser?.name;
      const vars = messageVars({ customer: lead.customerName ?? "", bookingNo: linkedBooking?.bookingNo, sales: clientName((!open && salesUser) || user) });
      // Khách chưa có booking: bỏ mẫu cần thông tin booking (nhắc thanh toán, trước ngày đi…)
      const templates = d.messageTemplates.filter((t) => t.active && (linkedBooking || !needsBooking(t)));
      const tagRef = refFromTags(lead.tags.map((t) => t.text));
      detail = {
        id: lead.id,
        status: lead.status as ChatLeadStatus,
        type: lead.type,
        channelName: lead.channelName,
        customerName: lead.customerName ?? "",
        phone: lead.phone ?? "",
        email: lead.email ?? "",
        phones: [...new Set(customerTexts.flatMap((t) => findPhones(t)))].slice(0, 5),
        emails: [...new Set(customerTexts.flatMap((t) => findEmails(t)))].slice(0, 5),
        // Khách bấm quảng cáo để nhắn → nguồn "FB Ads" + Ads ID của quảng cáo gần nhất
        defaultSource: (lead.adId ? adsSource(d.settings.requestSources) : undefined) ?? defaultChatSource(d.settings.requestSources, lead.platform),
        adId: lead.adId ?? "",
        adName: lead.adName,
        tags: lead.tags,
        // Tag chương trình (7D6N - NC) → điền sẵn ô Ref package, số ngày chỉ để đưa tour cùng số ngày lên đầu
        tagRef,
        tagDays: tagRef ? daysFromTag(tagRef) : undefined,
        receivedAt: thread.receivedAt ?? todayISO(),
        today: todayISO(),
        customerNotes: thread.customerNotes,
        aiFill: open && aiAssistEnabled(d.settings) && hasClaudeKey(),
        aiReply: aiAssistEnabled(d.settings) && hasClaudeKey(),
        aiQuote: open && quotesEnabled(d.settings) && aiQuoteEnabled(d.settings) && hasClaudeKey() && canViewTours(user),
        run: linked && !linked.bookingId && quotesEnabled(d.settings) && canViewQuotes(user, linked) ? (await aiQuoteStatus(linked.id)).run : undefined,
        // Chuyến trước của chính hội thoại này đã có khung riêng
        match: match && { ...match, trips: match.trips.filter((t) => t.requestId !== linked?.id) },
        samePerson: people.length
          ? {
              free: people.filter((p) => !p.requestId).map((p) => p.type),
              linked: other && { requestId: other.id, code: other.code ?? other.customerName, sales: d.users.find((u) => u.id === other.salesId)?.name, linkable: canLinkChat(user, other, other.bookingId ? bookingById.get(other.bookingId) : undefined) },
            }
          : undefined,
        linked: linked
          ? {
              // Chuyến của sales khác (chat Pancake gán cho mình): chỉ cho biết ai phụ trách
              ...(canSeeTrip(user, linked, linkedBooking) ? { href: tripUrl(linked, linkedBooking, sees), chatHref: tripUrl(linked, linkedBooking, sees, "chat") } : {}),
              id: linked.id,
              code: linked.code ?? "",
              name: linked.customerName,
              status: linkedBooking ? (linkedBooking.status === "CANCELLED" ? "Booking đã huỷ" : isHolding(linkedBooking) ? HOLD_REQUEST_LABEL : linkedBooking.endDate < todayISO() ? "Đã đi" : "Đã chốt booking") : REQUEST_STATUS_LABEL[linked.status],
              salesName,
              lost: linked.status === "LOST",
            }
          : undefined,
        assignees: lead.assignees.map((a) => a.name),
        // Sales mặc định = người được gán trên Pancake (đã ghép với người dùng thuộc team Sales), khách quay lại thì sales của chuyến trước
        suggestedSalesId: mine ?? [...lead.assignees.map((a) => a.userId), linkedBooking?.salesId ?? linked?.salesId].find((uid) => uid && d.users.some((u) => u.id === uid && isSalesTeam(u))),
        ignoredReason: lead.ignoredReason && isIgnoreReason(lead.ignoredReason) ? IGNORE_REASON_LABEL[lead.ignoredReason] : undefined,
        handledBy: lead.handledByName,
        handledAt: relTime(lead.handledAt, now),
        conv,
        pancakeUrl: pancakeConversationUrl(conv.pageId, conv.externalId),
        canReply,
        replyOff: !replyOn,
        outside24h: w.outside24h,
        hoursSince: w.hours,
        templates: canReply ? templates.map((t) => ({ id: t.id, name: t.name, body: renderTemplate(t.body, vars) })) : [],
        prevHref: nb.prev ? href({ c: nb.prev }) : undefined,
        nextHref: nb.next ? href({ c: nb.next }) : undefined,
        afterHref: href({ c: nb.after }),
        selfHref: href({ c: lead.id }),
      };
    }
  }

  // Sales để giao request: kèm số request đang mở (chưa chốt / chưa đóng) để chia việc đều
  const openLoad = new Map<string, number>();
  for (const r of d.requests) if (r.salesId && !r.bookingId && r.status !== "WON" && r.status !== "LOST") openLoad.set(r.salesId, (openLoad.get(r.salesId) ?? 0) + 1);
  const sales = d.users
    .filter((u) => (mine ? u.id === mine : isSalesTeam(u)))
    .map((u) => ({ id: u.id, name: u.name, tag: u.codeTag, salesCode: u.salesCode, load: openLoad.get(u.id) ?? 0 }))
    .sort((a, b) => a.name.localeCompare(b.name, "vi"));

  return (
    <>
      <PageHeader title="Pancake Leads" />
      {/* Có tin mới thì tải lại ngay; thêm mỗi 2 phút để trang tự hỏi Pancake khi webhook im lặng (after() ở trên) */}
      <AutoRefresh watch="leads" everyMs={120_000} />
      <LeadsInbox
        items={items}
        detail={detail}
        selectedId={selectedId}
        hasChannel={channels.length > 0}
        silent={channels.filter((c) => c.silent).map((c) => ({ name: c.name, since: c.lastEventAt ? relTime(c.lastEventAt, now) : undefined }))}
        isAdmin={isAdmin(user)}
        notMapped={!mapped}
        status={status}
        type={type}
        q={q}
        waiting={waiting}
        reasons={reasons.filter((r) => isIgnoreReason(r.reason)).map((r) => `${IGNORE_REASON_LABEL[r.reason as IgnoreReason]} ${r.n}`)}
        counts={{ NEW: counts.NEW, DONE: counts.LEAD + counts.LINKED, IGNORED: counts.IGNORED, ALL: counts.NEW + counts.LEAD + counts.LINKED + counts.IGNORED }}
        filterHrefs={{
          status: Object.fromEntries(STATUS_FILTERS.map((s) => [s, href({ status: s, c: "", q: "", wait: false, n: PAGE })])) as Record<StatusFilter, string>,
          type: Object.fromEntries(TYPE_FILTERS.map((t) => [t, href({ type: t, c: "" })])),
          wait: href({ wait: !waiting, q: "", c: "", n: PAGE }),
          search: href({ q: "", wait: false, n: PAGE }),
          more: found.length > limit ? href({ n: limit + PAGE }) : undefined,
        }}
        closeHref={href({ c: "" })}
        sales={sales}
        sources={d.settings.requestSources}
        selfOnly={!!mine}
        tours={await tourOptions()}
        pulse={pulse}
      />
    </>
  );
}
