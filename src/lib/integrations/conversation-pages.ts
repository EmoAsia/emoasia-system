import "server-only";
import { pancakeConversationPageUrl, parseConversationsResponse } from "./pancake";

export interface PageCursor { from_at: string; cursor_at: string | null; anchors: unknown }
type Listed = NonNullable<ReturnType<typeof parseConversationsResponse>>;

/**
 * Trang kế của danh sách hội thoại Pancake (60 / trang, mới → cũ), chỉ lấy tới `from_at`.
 * `next`: mốc cho trang sau (cũ nhất đứng đầu); `end`: hết danh sách hoặc đã quá ngày cần lấy.
 */
export async function nextConversationPage(job: PageCursor, ch: { pageId: string; token: string }, gapMs: number): Promise<{ items: Listed; next: string[]; cursorAt?: string; end: boolean }> {
  const anchors = Array.isArray(job.anchors) ? job.anchors.map(String) : [];
  let list: Listed | undefined;
  // Hội thoại làm mốc vừa có tin mới thì nhảy lên đầu danh sách, trang kế thành trang mới nhất → thử mốc khác
  for (const last of anchors.length ? anchors : [undefined]) {
    const res = await fetch(pancakeConversationPageUrl(ch.pageId, ch.token, last), { signal: AbortSignal.timeout(20_000), cache: "no-store" });
    if (!res.ok) throw new Error(`Pancake trả lỗi HTTP ${res.status}`);
    const body = await res.json().catch(() => null);
    const got = parseConversationsResponse(body, ch.pageId);
    if (!got) throw new Error(`Pancake trả lỗi: ${String((body as { message?: unknown } | null)?.message ?? "không có danh sách hội thoại").slice(0, 200)}`);
    if (!got.length || !job.cursor_at || Math.min(...got.map((x) => Date.parse(x.updatedAt))) <= Date.parse(job.cursor_at)) {
      list = got;
      break;
    }
    await new Promise((r) => setTimeout(r, gapMs));
  }
  if (!list) throw new Error("Không lật được trang kế của danh sách hội thoại Pancake");
  const from = Date.parse(job.from_at);
  const sorted = [...list].sort((a, b) => a.updatedAt.localeCompare(b.updatedAt));
  const items = sorted.filter((x) => Date.parse(x.updatedAt) >= from);
  // Mốc chỉ lấy trong khoảng đã thêm: lần sau chọn ngày xa hơn thì phần còn lại của trang này không bị sót
  const next = [...new Set([...items.map((x) => x.conversation.externalId), ...anchors])].slice(0, 8);
  return { items, next, cursorAt: items[0]?.updatedAt, end: !sorted.length || Date.parse(sorted[0].updatedAt) < from || next[0] === anchors[0] };
}
