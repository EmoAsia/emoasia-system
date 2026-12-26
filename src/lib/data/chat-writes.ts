import "server-only";
import { customerPatch, emailKey, phoneKey, withoutContactConflicts, type CustomerLike } from "../domain/customer";
import type { User } from "../domain/types";
import { SAME_PERSON, chatLink, type ChatLeadStatus } from "../integrations/leads";
import { realEmail } from "../integrations/pancake";
import { fromRow, insertRow, updateRow } from "./rows";
import type { Query, Row } from "./sql";

/** Hội thoại đã bị người khác xử lý giữa chừng */
export class ChatTaken extends Error {
  constructor() {
    super("Hội thoại vừa được người khác xử lý — tải lại trang");
  }
}

interface Conv extends Row {
  id: string; status: ChatLeadStatus; request_id: string | null; customer_name: string | null; channel_name: string;
  phone: string | null; email: string | null; ad_id: string | null;
}

export interface AttachedChat {
  conversationId: string;
  name?: string;
  channel: string;
  /** Chuyến trước đó của hội thoại (đổi sang chuyến mới) */
  fromRequestId?: string;
  /** Ô của request / hồ sơ khách được điền thêm từ chat */
  filled: string[];
}

/**
 * Gắn 1 hội thoại Pancake vào request — một đường duy nhất cho mọi nơi (Pancake Leads, form Request mới, mục Chat của chuyến đi). Gọi trong transaction:
 * - `from`: "OPEN" = chỉ hội thoại Mới / Đã bỏ qua; id (hoặc null) = hội thoại phải đang gắn đúng request đó. Không khớp → `ChatTaken`;
 * - khách quay lại (hội thoại Mới mà còn chuyến cũ) → chuyến cũ giữ đoạn chat của mình; hội thoại đang gắn nhầm → gỡ hẳn khỏi chuyến cũ;
 * - `fill`: điền ô còn trống từ chat — "all" SĐT, email (request + hồ sơ khách; đã thuộc khách khác thì chỉ ghi ở request) và Ads ID · "ad" chỉ Ads ID (form tạo request đã có ô SĐT / email);
 * - báo sales phụ trách (người làm không tự nhận; `notify: false` khi nơi gọi đã báo "giao request").
 */
export async function attachChat(
  q: Query,
  user: Pick<User, "id" | "name">,
  o: { conversationId: string; requestId: string; status: "LEAD" | "LINKED"; from: "OPEN" | string | null; fill?: "all" | "ad"; notify?: boolean },
): Promise<AttachedChat> {
  const [c] = await q<Conv>(
    `SELECT c.id, c.status, c.request_id, c.customer_name, c.phone, c.email, c.ad_id, ch.name AS channel_name
       FROM app.chat_conversation c JOIN app.integration_channel ch ON ch.id = c.channel_id WHERE c.id = $1::uuid FOR UPDATE OF c`,
    [o.conversationId],
  );
  if (!c || (o.from === "OPEN" ? c.status !== "NEW" && c.status !== "IGNORED" : c.request_id !== o.from)) throw new ChatTaken();
  const back = c.status === "NEW" || c.status === "IGNORED";
  if (c.request_id && c.request_id !== o.requestId) {
    if (back) {
      // Chuyến cũ xem tới trước tin mở đầu chuyến mới
      await q(
        `UPDATE app.chat_conversation_request l SET until = COALESCE((SELECT min(m.sent_at) FROM app.chat_message m, app.chat_conversation x
            WHERE x.id = l.conversation_id AND m.conversation_id = x.id AND m.from_customer AND m.sent_at > x.handled_at), now())
          WHERE l.conversation_id = $1::uuid AND l.request_id = $2::uuid`,
        [c.id, c.request_id],
      );
    } else await q("DELETE FROM app.chat_conversation_request WHERE conversation_id = $1::uuid AND request_id = $2::uuid", [c.id, c.request_id]);
  }
  await q(
    `INSERT INTO app.chat_conversation_request (conversation_id, request_id) VALUES ($1::uuid, $2::uuid)
     ON CONFLICT (conversation_id, request_id) DO UPDATE SET until = NULL`,
    [c.id, o.requestId],
  );
  await q(
    `UPDATE app.chat_conversation SET status = $2, request_id = $3::uuid, handled_by_id = $4::uuid, handled_at = now(), ignored_reason = NULL, updated_at = now() WHERE id = $1::uuid`,
    [c.id, o.status, o.requestId, user.id],
  );
  const filled = o.fill ? await fillFromChat(q, o.requestId, c, o.fill === "all") : [];
  if (o.notify !== false) await notifyChatLinked(q, user, o.requestId, c);
  return {
    conversationId: c.id, name: c.customer_name ?? undefined, channel: c.channel_name, filled,
    fromRequestId: c.request_id && c.request_id !== o.requestId ? c.request_id : undefined,
  };
}

/**
 * Khoá hội thoại cùng các hội thoại khác của người đó, theo thứ tự id — gọi đầu transaction, trước khoá tạo khách: hai người xử lý
 * comment và inbox của cùng một khách cùng lúc thì người sau chờ, không khoá chéo nhau.
 */
export async function lockPersonChats(q: Query, conversationId: string): Promise<void> {
  await q(
    `SELECT o.id FROM app.chat_conversation c JOIN app.chat_conversation o ON o.id = c.id OR ${SAME_PERSON("c", "o")}
      WHERE c.id = $1::uuid ORDER BY o.id FOR UPDATE OF o`,
    [conversationId],
  );
}

/** Hội thoại khác của cùng một người (vừa comment vừa inbox) còn chưa gắn chuyến nào → gắn luôn vào request này */
export async function attachSamePerson(q: Query, user: Pick<User, "id" | "name">, conversationId: string, requestId: string): Promise<AttachedChat[]> {
  const rows = await q<{ id: string }>(
    `SELECT o.id FROM app.chat_conversation c JOIN app.chat_conversation o ON o.id <> c.id AND ${SAME_PERSON("c", "o")}
      WHERE c.id = $1::uuid AND o.status IN ('NEW', 'IGNORED') AND o.request_id IS NULL ORDER BY o.id`,
    [conversationId],
  );
  const out: AttachedChat[] = [];
  for (const r of rows) out.push(await attachChat(q, user, { conversationId: r.id, requestId, status: "LINKED", from: "OPEN", notify: false }));
  return out;
}

async function fillFromChat(q: Query, requestId: string, c: Conv, contact: boolean): Promise<string[]> {
  const [r] = await q<{ phone: string | null; email: string | null; ad_id: string | null; customer_id: string | null }>(
    "SELECT phone, email, ad_id, customer_id FROM app.request WHERE id = $1::uuid FOR UPDATE",
    [requestId],
  );
  const phone = contact ? c.phone ?? undefined : undefined, email = contact ? realEmail(c.email) : undefined;
  const patch = { ...(!r.phone && phone ? { phone } : {}), ...(!r.email && email ? { email } : {}), ...(!r.ad_id && c.ad_id ? { adId: c.ad_id } : {}) };
  await updateRow(q, "request", requestId, patch);
  if (r.customer_id && (phone || email)) {
    const people = (await q("SELECT id, name, phone, phone_key, email FROM app.customer WHERE id = $1::uuid OR phone_key = $2 OR lower(email) = $3", [r.customer_id, phoneKey(phone) ?? null, emailKey(email) ?? null]))
      .map((x) => fromRow<CustomerLike>(x));
    const me = people.find((x) => x.id === r.customer_id);
    if (me) await updateRow(q, "customer", me.id, withoutContactConflicts(customerPatch(me, { phone, email }, "fill"), me.id, people).patch);
  }
  return Object.keys(patch);
}

/** Báo sales phụ trách chuyến đi: người khác vừa gắn chat vào request của mình */
async function notifyChatLinked(q: Query, user: Pick<User, "id" | "name">, requestId: string, c: Conv) {
  const [t] = await q<{ sales_id: string; booking_id: string | null }>(
    `SELECT u.id AS sales_id, r.booking_id FROM app.request r LEFT JOIN app.booking b ON b.id = r.booking_id
       JOIN app.app_user u ON u.id = COALESCE(b.sales_id, r.sales_id) AND u.active WHERE r.id = $1::uuid`,
    [requestId],
  );
  if (!t || t.sales_id === user.id) return;
  await insertRow(q, "notification", {
    userId: t.sales_id, actorId: user.id, kind: "LEAD_ASSIGNED", requestId, bookingId: t.booking_id, link: chatLink(c.id),
    text: `${user.name} gắn chat Pancake của ${c.customer_name ?? "khách"} vào chuyến này`,
  });
}
