import { ChatThread, type ChatTemplateOption } from "@/components/chat-thread";
import type { Booking, Lead, User } from "@/lib/domain/types";
import { chatConversations } from "@/lib/integrations/chat";
import { pancakeConversationUrl } from "@/lib/integrations/leads";
import { replyWindow } from "@/lib/integrations/pancake";
import { aiQuoteStatus } from "@/app/actions/ai-quote";
import { canLinkChat, canReplyChat, canViewChat, canViewQuotes } from "@/lib/rbac";
import { ChatLinkDialog, ChatThreadMenu } from "@/components/chat-link";
import { aiAssistEnabled, chatReplyEnabled } from "@/lib/features";
import { hasClaudeKey } from "@/lib/ai/scan";
import { db } from "@/lib/data/repo";

const REPLY_OFF = "Gửi tin từ app đang tắt (Quản trị › Tính năng) — trả lời khách trên Pancake.";

/** Mục Chat của chuyến đi: các hội thoại Pancake gắn với request (GĐ2 xem, GĐ3 trả lời) */
export async function ChatSection({ user, r, b, templates }: { user: User; r: Lead; b?: Booking; templates: ChatTemplateOption[] }) {
  if (!canViewChat(user, r, b)) return <p className="rounded-xl border bg-card px-4 py-2.5 text-sm text-muted-foreground">Bạn không xem được chat của chuyến đi này.</p>;
  const convs = await chatConversations({ requestId: r.id });
  const canLink = canLinkChat(user, r, b);
  const run = !b && canViewQuotes(user, r) ? (await aiQuoteStatus(r.id)).run : undefined;
  if (convs.length === 0) {
    return (
      <div className="space-y-3 rounded-xl border bg-card p-8 text-center text-sm text-muted-foreground">
        <p>Chưa có hội thoại Pancake nào gắn với chuyến đi này.</p>
        {canLink && <ChatLinkDialog requestId={r.id} variant="default" />}
      </div>
    );
  }
  const { settings } = await db();
  const replyOn = chatReplyEnabled(settings), aiOn = aiAssistEnabled(settings) && hasClaudeKey();
  const canReply = canReplyChat(user, r, b);
  const now = Date.now();
  return (
    <div className="space-y-4">
      {canLink && (
        <div className="flex justify-end">
          <ChatLinkDialog requestId={r.id} />
        </div>
      )}
      {convs.map((c) => {
        const w = replyWindow(c.type, c.lastCustomerMessageAt, now);
        return (
          <ChatThread
            key={c.id}
            conv={c}
            canReply={canReply && !c.moved}
            canSync={!c.moved}
            readOnlyNote={c.moved ? "Khách quay lại hỏi chuyến khác: hội thoại đã sang request mới, ở đây giữ đoạn chat của chuyến này." : undefined}
            outside24h={w.outside24h}
            hoursSince={w.hours}
            templates={canReply ? templates : []}
            aiReply={aiOn}
            quote={run}
            pancakeUrl={pancakeConversationUrl(c.pageId, c.externalId)}
            sendDisabledReason={replyOn ? undefined : REPLY_OFF}
            headerEnd={canLink && !c.moved ? <ChatThreadMenu key={`menu-${c.id}`} conversationId={c.id} name={c.customerName} /> : undefined}
          />
        );
      })}
    </div>
  );
}
