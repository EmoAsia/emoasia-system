import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { ChatThread } from "@/components/chat-thread";
import { PageBody, PageHeader } from "@/components/page-header";
import { Button } from "@/components/ui/button";
import { db } from "@/lib/data/repo";
import { messageVars, renderTemplate } from "@/lib/domain/message";
import { chatConversations } from "@/lib/integrations/chat";
import { pancakeConversationUrl } from "@/lib/integrations/leads";
import { replyWindow } from "@/lib/integrations/pancake";
import { canManageChatLeads, canReplyChat } from "@/lib/rbac";
import { requireUser } from "@/lib/session";
import { requestUrl } from "@/lib/trip-nav";

export const metadata = { title: "Chat Pancake" };
export const dynamic = "force-dynamic";

/** Chat của 1 hội thoại chưa gắn chuyến đi (trang Lead): Sales Manager hỏi thêm thông tin trước khi tạo lead */
export default async function LeadChatPage({ params }: { params: Promise<{ id: string }> }) {
  const user = await requireUser();
  if (!canManageChatLeads(user)) notFound();
  const { id } = await params;
  const [c] = await chatConversations({ ids: [id] });
  if (!c) notFound();
  const d = await db();
  if (c.requestId) {
    const r = d.requests.find((x) => x.id === c.requestId);
    if (r) redirect(requestUrl(r, "chat"));
  }
  const canReply = canReplyChat(user);
  const vars = messageVars({ customer: c.customerName ?? "" });
  const w = replyWindow(c.type, c.lastCustomerMessageAt);
  return (
    <>
      <PageHeader
        title={c.customerName ?? "Hội thoại"}
        crumbs={[{ href: "/leads", label: "Lead từ Pancake" }]}
        actions={<Button asChild size="sm" variant="outline"><Link href="/leads">Về danh sách</Link></Button>}
      />
      <PageBody>
        <p className="text-sm text-muted-foreground">Hỏi thêm thông tin (email, ngày đi, số khách…) rồi quay lại danh sách để <b>Tạo request</b> hoặc <b>Gắn vào request</b>.</p>
        <ChatThread
          conv={c}
          canReply={canReply}
          canSync
          outside24h={w.outside24h}
          hoursSince={w.hours}
          templates={canReply ? d.messageTemplates.filter((t) => t.active).map((t) => ({ id: t.id, name: t.name, body: renderTemplate(t.body, vars) })) : []}
          pancakeUrl={pancakeConversationUrl(c.pageId, c.externalId)}
          maxHeight="65svh"
        />
      </PageBody>
    </>
  );
}
