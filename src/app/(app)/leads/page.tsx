import { HOLD_REQUEST_LABEL, isHolding } from "@/lib/domain/booking-state";
import { notFound } from "next/navigation";
import { after } from "next/server";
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
import { IGNORE_REASON_LABEL, avatarTone, initials, isIgnoreReason, neighbors, relTime, replyLeft, REPLY_HOURS, URGENT_HOURS, type IgnoreReason } from "@/lib/inbox";
import { refreshAdNames } from "@/lib/integrations/ads";
import { catchUpChats, channelHealth } from "@/lib/integrations/catch-up";
import { chatConversations } from "@/lib/integrations/chat";
import {
  chatLink, chatTabCounts, hasPancakeStaff, ignoreReasonCounts, listChatLeads, pancakeConversationUrl, samePersonChats, type ChatLead, type ChatLeadStatus,
} from "@/lib/integrations/leads";
import { defaultChatSource, leadThread } from "@/lib/integrations/link";
import { adsSource, daysFromTag, findEmails, findPhones, refFromTags, replyWindow } from "@/lib/integrations/pancake";
import { processChatEvents } from "@/lib/integrations/process";
import { allTagOptions, pancakeTagMap, refreshPancakeTags } from "@/lib/integrations/tags";
import { listTags } from "@/lib/domain/chat-tags";
import { canLinkChat, canReplyChat, canSeeBooking, canSeeTrip, canViewQuotes, canViewTours, chatLeadScope, isAdmin, isSalesTeam } from "@/lib/rbac";
import { requireUser } from "@/lib/session";
import { tripUrl } from "@/lib/trip-nav";
import { LeadsInbox, type InboxItem, type LeadDetail } from "./leads-inbox";

export const metadata = { title: "Pancake Leads" };
export const dynamic = "force-dynamic";
/** Báo giá bằng AI chạy tiếp sau khi trả trang (`after`), 1–3 phút */
export const maxDuration = 300;

type StatusFilter = "ALL" | "WAIT" | "DONE" | "IGNORED";
const STATUS_FILTERS: StatusFilter[] = ["ALL", "WAIT", "DONE", "IGNORED"];
/** Bộ lọc ở nút Lọc, mỗi ô 1 tham số trên địa chỉ */
const FLAGS = ["inbox", "comment", "ad", "none", "contact", "wait", "urgent", "untagged"] as const;
type Flag = (typeof FLAGS)[number];
/** Số hội thoại mỗi lần nạp */
const PAGE = 100;

/**
 * Pancake Leads — hộp thư 3 cột: danh sách hội thoại · chat · xử lý (tạo request / gắn / bỏ qua).
 * Bộ lọc, từ khoá tìm và hội thoại đang mở (?c=) đều nằm trên địa chỉ để back / chia sẻ link được.
 */
export default async function LeadsPage({ searchParams }: { searchParams: Promise<{ status?: string; c?: string; q?: string; n?: string; tag?: string | string[] } & Partial<Record<Flag, string>>> }) {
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
  const status: StatusFilter = STATUS_FILTERS.find((s) => s === sp.status) ?? "ALL";
  const tags = [sp.tag ?? []].flat().slice(0, 50);
  const on = FLAGS.filter((f) => sp[f] === "1");
  const has = (f: Flag) => on.includes(f);
  // Tick cả Inbox và Comment = không lọc loại
  const type = has("inbox") === has("comment") ? "ALL" : has("inbox") ? "INBOX" : "COMMENT";
  const filter = { type, assignedTo: mine, fromAd: has("ad"), unassigned: has("none"), contact: has("contact"), waiting: has("wait"), urgent: has("urgent"), untagged: has("untagged"), tags };
  const limit = Math.min(Math.max(Number(sp.n) || PAGE, PAGE), 1000);
  const [found, counts, channels, d, tagMap, mapped, reasons] = await Promise.all([
    listChatLeads({ ...filter, status, q, noSpam: status === "ALL" && !q, limit: limit + 1 }), chatTabCounts(filter), channelHealth(), db(), pancakeTagMap(),
    mine ? hasPancakeStaff(mine) : true, status === "IGNORED" && !mine ? ignoreReasonCounts() : [],
  ]);
  const leads = found.slice(0, limit);
  const now = Date.now();

  const href = (patch: { status?: StatusFilter; c?: string; q?: string; flags?: Flag[]; n?: number }) => {
    const p = new URLSearchParams();
    const st = patch.status ?? status, c = "c" in patch ? patch.c : sp.c, text = "q" in patch ? patch.q : q, n = "n" in patch ? patch.n : limit;
    if (st !== "ALL") p.set("status", st);
    if (text) p.set("q", text);
    for (const f of patch.flags ?? on) p.set(f, "1");
    if (!patch.flags) for (const t of tags) p.append("tag", t);
    if (n && n !== PAGE) p.set("n", String(n));
    if (c) p.set("c", c);
    const s = p.toString();
    return s ? `/leads?${s}` : "/leads";
  };

  /** Dòng phụ, đứng trước các nhãn tag */
  const meta = (l: ChatLead) =>
    [
      l.status === "NEW" && l.requestId && "Khách quay lại",
      (l.status === "LEAD" || l.status === "LINKED") && (l.requestCode ? `Request ${l.requestCode}` : "Đã có request"),
      l.status === "IGNORED" && l.ignoredReason !== "OLD" && (l.ignoredReason && isIgnoreReason(l.ignoredReason) ? IGNORE_REASON_LABEL[l.ignoredReason] : "Đã bỏ qua"),
      !l.tags.length && l.adId && "Quảng cáo",
      !l.tags.length && l.type === "COMMENT" && l.postText,
    ].filter(Boolean).join(" · ");
  const items: InboxItem[] = leads.map((l) => {
    const last = l.messages.at(-1), hours = l.lastCustomerMessageAt ? (now - Date.parse(l.lastCustomerMessageAt)) / 3_600_000 : undefined;
    // Sắp hết hạn 24 giờ thì ghi còn bao lâu thay cho giờ nhắn
    const left = l.awaiting && l.type === "INBOX" && hours !== undefined && hours >= REPLY_HOURS - URGENT_HOURS ? replyLeft(hours) : undefined;
    return {
      id: l.id,
      href: href({ c: l.id }),
      name: l.customerName ?? "Khách chưa rõ tên",
      initials: initials(l.customerName),
      tone: avatarTone(l.id),
      time: left ?? relTime(last?.sentAt ?? l.lastCustomerMessageAt, now),
      urgent: !!left,
      snippet: last ? `${last.fromCustomer ? "" : "Trang: "}${last.body ?? (last.hasAttachment ? "Tệp đính kèm" : "")}` : (l.snippet ?? ""),
      awaiting: !!l.awaiting,
      type: l.type,
      status: l.status,
      meta: meta(l),
      tags: listTags(l.tags),
      muted: l.status === "IGNORED" && l.ignoredReason !== "OLD",
      hasContact: !!(l.phone || l.email),
      assignee: l.assignees.map((a) => a.name).join(", ") || undefined,
      unassigned: !l.assignees.length && !l.requestId,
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
        customerName: lead.customerName ?? "",
        phone: lead.phone ?? "",
        email: lead.email ?? "",
        phones: [...new Set(customerTexts.flatMap((t) => findPhones(t)))].slice(0, 5),
        emails: [...new Set(customerTexts.flatMap((t) => findEmails(t)))].slice(0, 5),
        // Khách bấm quảng cáo để nhắn → nguồn "FB Ads" + Ads ID của quảng cáo gần nhất
        defaultSource: (lead.adId ? adsSource(d.settings.requestSources) : undefined) ?? defaultChatSource(d.settings.requestSources, lead.platform),
        adId: lead.adId ?? "",
        adName: lead.adName,
        subtitle: [lead.type === "COMMENT" ? "Comment" : lead.type === "INBOX" ? "Inbox" : "Đánh giá", lead.adId && "Quảng cáo", lead.assignees.map((a) => a.name).join(", ") || (!lead.requestId && "Chưa gán"), lead.channelName].filter(Boolean).join(" · "),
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
      {/* Có tin mới thì tải lại ngay; thêm mỗi 2 phút để trang tự hỏi Pancake khi webhook im lặng (after() ở trên) */}
      <AutoRefresh watch="leads" everyMs={120_000} />
      <LeadsInbox
        items={items}
        tags={tags}
        tagOptions={allTagOptions(tagMap)}
        detail={detail}
        selectedId={selectedId}
        hasChannel={channels.length > 0}
        silent={channels.filter((c) => c.silent).map((c) => ({ name: c.name, since: c.lastEventAt ? relTime(c.lastEventAt, now) : undefined }))}
        isAdmin={isAdmin(user)}
        notMapped={!mapped}
        status={status}
        flags={on}
        q={q}
        reasons={reasons.filter((r) => isIgnoreReason(r.reason)).map((r) => `${IGNORE_REASON_LABEL[r.reason as IgnoreReason]} ${r.n}`)}
        counts={counts}
        filterHrefs={{
          status: Object.fromEntries(STATUS_FILTERS.map((s) => [s, href({ status: s, c: "", q: "", n: undefined })])) as Record<StatusFilter, string>,
          noFlags: href({ flags: [], n: undefined }),
          search: href({ q: "", n: undefined }),
          more: found.length > limit && limit < 1000 ? href({ n: limit + PAGE }) : undefined,
        }}
        closeHref={href({ c: "" })}
        sales={sales}
        sources={d.settings.requestSources}
        selfOnly={!!mine}
        tours={await tourOptions()}
      />
    </>
  );
}
