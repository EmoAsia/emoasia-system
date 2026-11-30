/**
 * @nhắc tên trong internal note: "@Phạm Thu Trang".
 * Chỉ nhận người trong danh sách được phép (người xem được chuyến đi đó), ưu tiên tên dài nhất
 * để "@Nguyễn Văn An" không bị nhận nhầm thành "@Nguyễn Văn".
 */
export interface Mentionable {
  id: string;
  name: string;
}

const isWordChar = (ch: string | undefined) => !!ch && /[\p{L}\p{N}_]/u.test(ch);

export interface MentionSpan {
  start: number;
  end: number;
  user: Mentionable;
}

export function findMentions(body: string, candidates: Mentionable[]): MentionSpan[] {
  const sorted = [...candidates].filter((c) => c.name.trim()).sort((a, b) => b.name.length - a.name.length);
  const lower = body.toLocaleLowerCase("vi");
  const spans: MentionSpan[] = [];
  for (let i = 0; i < body.length; i++) {
    if (body[i] !== "@" || isWordChar(body[i - 1])) continue;
    for (const c of sorted) {
      const name = c.name.toLocaleLowerCase("vi");
      if (lower.startsWith(name, i + 1) && !isWordChar(body[i + 1 + name.length])) {
        spans.push({ start: i, end: i + 1 + c.name.length, user: c });
        i += c.name.length;
        break;
      }
    }
  }
  return spans;
}

/** Danh sách id được nhắc (không trùng, bỏ chính người viết) */
export function mentionedIds(body: string, candidates: Mentionable[], authorId?: string): string[] {
  return [...new Set(findMentions(body, candidates).map((s) => s.user.id))].filter((id) => id !== authorId);
}

/** Từ khoá đang gõ sau "@" ngay trước con trỏ, ví dụ "xin chào @Tra|" → "Tra" */
export function mentionQuery(text: string, caret: number): { start: number; query: string } | null {
  const before = text.slice(0, caret);
  const at = before.lastIndexOf("@");
  if (at < 0 || isWordChar(before[at - 1])) return null;
  const query = before.slice(at + 1);
  if (query.length > 30 || /[\n@]/.test(query) || /\s{2}/.test(query)) return null;
  return { start: at, query };
}
