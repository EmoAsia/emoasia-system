import { notFound } from "next/navigation";
import { after } from "next/server";
import { PageHeader } from "@/components/page-header";
import { NotesAutoRefresh } from "@/components/internal-notes-client";
import { db } from "@/lib/data/repo";
import { customerKindOf, phoneKey } from "@/lib/domain/customer";
import { todayISO } from "@/lib/domain/dates";
import { REQUEST_STATUS_LABEL } from "@/lib/domain/labels";
import { messageVars, renderTemplate } from "@/lib/domain/message";
import { avatarTone, initials, neighbors, relTime } from "@/lib/inbox";
import { chatConversations } from "@/lib/integrations/chat";
import { defaultChatSource } from "@/lib/integrations/link";
import { chatLeadPulse, countChatLeads, hasChatChannels, listChatLeads, pancakeConversationUrl, type ChatLeadStatus } from "@/lib/integrations/leads";
import { adsSource, daysFromTag, findEmails, findPhones, replyWindow } from "@/lib/integrations/pancake";
import { refreshAdNames } from "@/lib/integrations/ads";
import { refreshPancakeTags } from "@/lib/integrations/tags";
import { tourOptions } from "@/lib/data/tours";
import { processChatEvents } from "@/lib/integrations/process";
import { canReplyChat, canSeeRequest, chatLeadScope, isSalesTeam } from "@/lib/rbac";
import { chatReplyEnabled } from "@/lib/features";
import { requireUser } from "@/lib/session";
import { requestUrl } from "@/lib/trip-nav";
import { LeadsInbox, type InboxItem, type LeadDetail } from "./leads-inbox";

export const metadata = { title: "Pancake chat" };
export const dynamic = "force-dynamic";

type StatusFilter = "NEW" | "DONE" | "IGNORED" | "ALL";
const STATUS_FILTERS: StatusFilter[] = ["NEW", "DONE", "IGNORED", "ALL"];
const TYPE_FILTERS = ["ALL", "INBOX", "COMMENT"];


/**
 * Hộp thư Pancake chat — 3 cột: danh sách hội thoại · chat · xử lý (tạo request / gắn / bỏ qua).
 * Hội thoại đang mở nằm trên địa chỉ (?c=) để back / chia sẻ link được.
 */
export default async function LeadsPage({ searchParams }: { searchParams: Promise<{ status?: string; type?: string; c?: string }> }) {
  const user = await requireUser();
  // Quản lý: mọi hội thoại; Sales: chỉ hội thoại Pancake đang gán cho mình
  const scope = chatLeadScope(user);
  if (!scope) notFound();
  const mine = scope === "MINE" ? user.id : undefined;
  // Xử lý nốt sự kiện webhook chưa xử lý (sự kiện cũ / lỗi tạm thời)
  await processChatEvents({ limit: 500 }).catch(() => 0);
  // Tra tên quảng cáo mới + danh sách tag của trang (Pancake API) sau khi trả trang — không bắt người dùng chờ Pancake;
  // tên mới hiện ở lần tải sau (trang tự làm mới 20 giây / lần). Lỗi thì bỏ qua
  after(() => Promise.all([refreshAdNames().catch(() => 0), refreshPancakeTags().catch(() => 0)]));

  const sp = await searchParams;
  const status = (STATUS_FILTERS.find((s) => s === sp.status) ?? "NEW") as StatusFilter;
  const type = TYPE_FILTERS.find((t) => t === sp.type) ?? "ALL";
  const [leads, counts, hasChannel, d, pulse] = await Promise.all([listChatLeads({ status, type, assignedTo: mine }), countChatLeads(mine), hasChatChannels(), db(), chatLeadPulse(todayISO(), mine)]);
  const now = Date.now();

  const href = (patch: { status?: string; type?: string; c?: string }) => {
    const p = new URLSearchParams();
    const st = patch.status ?? status;
    const ty = patch.type ?? type;
    const c = "c" in patch ? patch.c : sp.c;
    if (st !== "NEW") p.set("status", st);
    if (ty !== "ALL") p.set("type", ty);
    if (c) p.set("c", c);
    const q = p.toString();
    return q ? `/leads?${q}` : "/leads";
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
      awaiting: !!last?.fromCustomer,
      type: l.type,
      status: l.status,
      requestCode: l.requestCode,
      hasContact: !!(l.phone || l.email),
      assignee: l.assignees.map((a) => a.name).join(", ") || undefined,
      fromAd: !!l.adId,
      tags: l.tags,
      search: `${l.tags.map((t) => t.text).join(" ")} ${l.customerName ?? ""} ${l.phone ?? ""} ${l.email ?? ""} ${l.requestCode ?? ""} ${l.assignees.map((a) => a.name).join(" ")} ${l.adId ?? ""} ${l.adName ?? ""} ${l.messages.map((m) => m.body ?? "").join(" ")}`.toLowerCase(),
    };
  });

  // ---------- Hội thoại đang mở ----------
  const selectedId = sp.c;
  let detail: LeadDetail | undefined;
  if (selectedId && /^[0-9a-f-]{36}$/i.test(selectedId)) {
    const [lead] = leads.find((l) => l.id === selectedId) ? [leads.find((l) => l.id === selectedId)!] : await listChatLeads({ id: selectedId, status: "ALL", assignedTo: mine });
    const [conv] = await chatConversations({ ids: [selectedId] });
    if (lead && conv) {
      const bookingById = new Map(d.bookings.map((b) => [b.id, b]));
      // Gợi ý chống trùng: người có cùng SĐT / email → các request của người đó
      const pk = phoneKey(lead.phone);
      const em = lead.email?.toLowerCase();
      const people = d.customers.filter((c) => (pk && (c.phoneKey ?? phoneKey(c.phone)) === pk) || (em && c.email?.toLowerCase() === em));
      const ids = new Set(people.map((c) => c.id));
      // Sales chỉ thấy request của mình
      const theirRequests = d.requests.filter((r) => r.customerId && ids.has(r.customerId) && canSeeRequest(user, r));
      const linked = lead.requestId ? d.requests.find((r) => r.id === lead.requestId) : undefined;
      const linkedBooking = linked?.bookingId ? bookingById.get(linked.bookingId) : undefined;
      const customerTexts = conv.messages.filter((m) => m.fromCustomer && m.body).map((m) => m.body!);
      const nb = neighbors(items.map((i) => i.id), selectedId);
      const w = replyWindow(conv.type, conv.lastCustomerMessageAt, now);
      const replyOn = chatReplyEnabled(d.settings);
      const canReply = canReplyChat(user, linked, linkedBooking) || (!!mine && !linked);
      const vars = messageVars({ customer: lead.customerName ?? "", code: linked?.code });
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
        // Tag dạng 7D6N → điền sẵn ô Ref package (nhiều tag khác nhau thì không đoán)
        tagRef: (() => {
          const hits = lead.tags.filter((t) => daysFromTag(t.text));
          return new Set(hits.map((t) => daysFromTag(t.text))).size === 1 ? hits[0].text.toUpperCase().replace(/\s+/g, "") : undefined;
        })(),
        receivedAt: lead.firstCustomerMessageAt ? new Date(new Date(lead.firstCustomerMessageAt).getTime() + 7 * 3600_000).toISOString().slice(0, 10) : todayISO(),
        customerNotes: customerTexts.join("\n").slice(0, 1500),
        match: people.length
          ? {
              name: people[0].name,
              kind: people.some((c) => customerKindOf(c.id, d.requests, bookingById) === "CUSTOMER") ? "CUSTOMER" : "LEAD",
              booked: theirRequests.filter((r) => r.bookingId && bookingById.get(r.bookingId)?.status !== "CANCELLED").length,
              requests: theirRequests
                .sort((a, b) => (b.receivedAt ?? "").localeCompare(a.receivedAt ?? ""))
                .slice(0, 4)
                .map((r) => ({ id: r.id, code: r.code ?? "", name: r.customerName, status: REQUEST_STATUS_LABEL[r.status], date: r.receivedAt, href: requestUrl(r) })),
            }
          : undefined,
        linked: linked
          ? {
              href: requestUrl(linked),
              chatHref: requestUrl(linked, "chat"),
              code: linked.code ?? "",
              name: linked.customerName,
              status: linkedBooking ? "Đã chốt booking" : REQUEST_STATUS_LABEL[linked.status],
              salesName: d.users.find((u) => u.id === (linkedBooking?.salesId ?? linked.salesId))?.name,
            }
          : undefined,
        assignees: lead.assignees.map((a) => a.name),
        // Sales mặc định = người được gán trên Pancake (đã ghép với người dùng thuộc team Sales)
        suggestedSalesId: mine ?? lead.assignees.map((a) => a.userId).find((uid) => uid && d.users.some((u) => u.id === uid && u.active && isSalesTeam(u))),
        handledBy: lead.handledByName,
        handledAt: relTime(lead.handledAt, now),
        conv,
        pancakeUrl: pancakeConversationUrl(conv.pageId, conv.externalId),
        canReply,
        replyOff: !replyOn,
        outside24h: w.outside24h,
        hoursSince: w.hours,
        templates: canReply ? d.messageTemplates.filter((t) => t.active).map((t) => ({ id: t.id, name: t.name, body: renderTemplate(t.body, vars) })) : [],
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
      <PageHeader title="Pancake chat" />
      <NotesAutoRefresh intervalMs={20_000} />
      <LeadsInbox
        items={items}
        detail={detail}
        selectedId={selectedId}
        hasChannel={hasChannel}
        status={status}
        type={type}
        counts={{ NEW: counts.NEW, DONE: counts.LEAD + counts.LINKED, IGNORED: counts.IGNORED, ALL: counts.NEW + counts.LEAD + counts.LINKED + counts.IGNORED }}
        filterHrefs={{
          status: Object.fromEntries(STATUS_FILTERS.map((s) => [s, href({ status: s, c: "" })])) as Record<StatusFilter, string>,
          type: Object.fromEntries(TYPE_FILTERS.map((t) => [t, href({ type: t, c: "" })])),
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
