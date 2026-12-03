import { ChatThread, type ChatTemplateOption } from "@/components/chat-thread";
import type { Booking, Lead, User } from "@/lib/domain/types";
import { chatConversations } from "@/lib/integrations/chat";
import { pancakeConversationUrl } from "@/lib/integrations/leads";
import { replyWindow } from "@/lib/integrations/pancake";
import { canReplyChat, canViewChat } from "@/lib/rbac";
import { chatReplyEnabled } from "@/lib/features";
import { db } from "@/lib/data/repo";

const REPLY_OFF = "Gửi tin từ app đang tắt (Cài đặt › Thông số) — trả lời khách trên Pancake.";

/** Mục Chat của chuyến đi: các hội thoại Pancake gắn với request (GĐ2 xem, GĐ3 trả lời) */
export async function ChatSection({ user, r, b, templates }: { user: User; r: Lead; b?: Booking; templates: ChatTemplateOption[] }) {
  if (!canViewChat(user, r, b)) return <p className="text-sm text-muted-foreground">Bạn không xem được chat của chuyến đi này.</p>;
  const convs = await chatConversations({ requestId: r.id });
  if (convs.length === 0) return <p className="rounded-lg border p-8 text-center text-sm text-muted-foreground">Chưa có hội thoại Pancake nào gắn với chuyến đi này.</p>;
  const replyOn = chatReplyEnabled((await db()).settings);
  const canReply = canReplyChat(user, r, b);
  const now = Date.now();
  return (
    <div className="space-y-4">
      {convs.map((c) => {
        const w = replyWindow(c.type, c.lastCustomerMessageAt, now);
        return (
          <ChatThread
            key={c.id}
            conv={c}
            canReply={canReply}
            canSync
            outside24h={w.outside24h}
            hoursSince={w.hours}
            templates={canReply ? templates : []}
            pancakeUrl={pancakeConversationUrl(c.pageId, c.externalId)}
            sendDisabledReason={replyOn ? undefined : REPLY_OFF}
          />
        );
      })}
    </div>
  );
}
