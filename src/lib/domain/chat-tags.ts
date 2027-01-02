import { daysFromTag, nameKey } from "../integrations/pancake";

/**
 * Tag Pancake chia nhóm (chỉ trong app — trên Pancake vẫn là các tag rời). Hàm thuần, có test: tests/chat-tags.test.ts.
 * Nhóm "chọn một": gắn tag mới thì gỡ tag cũ cùng nhóm (FO3 → FO5). Nhãn thì gắn được nhiều.
 */
export const TAG_GROUPS = ["STAGE", "FOLLOW_UP", "LOST", "PROGRAM", "LABEL"] as const;
export type TagGroup = (typeof TAG_GROUPS)[number];
export const TAG_GROUP_LABEL: Record<TagGroup, string> = { STAGE: "Tình trạng", FOLLOW_UP: "Follow-up", LOST: "Lost", PROGRAM: "Chương trình", LABEL: "Nhãn" };
export const isTagGroup = (v: unknown): v is TagGroup => TAG_GROUPS.includes(v as TagGroup);
export const singleChoice = (g: TagGroup) => g !== "LABEL";

export interface ChatTag {
  id: number;
  text: string;
  color?: string;
  group: TagGroup;
  /** Thứ tự trên trang Pancake */
  position?: number;
}

/** Tình trạng theo thứ tự bán hàng */
const STAGES = [/^cho bao gia$/, /^da gui bao gia$/, /^revise\b/, /^cho coc$/, /^booked$/];
const stageAt = (text: string) => STAGES.findIndex((r) => r.test(nameKey(text)));
const followDay = (text: string) => Number(/^FO\s*(\d+)/i.exec(text.trim())?.[1] ?? NaN);

/** Đoán nhóm theo tên tag; không nhận ra → Nhãn */
export function guessTagGroup(text: string): TagGroup {
  if (Number.isFinite(followDay(text))) return "FOLLOW_UP";
  if (/^lost\b/i.test(text.trim())) return "LOST";
  if (daysFromTag(text)) return "PROGRAM";
  return stageAt(text) >= 0 ? "STAGE" : "LABEL";
}

/** Tên ngắn khi đã có tên nhóm bên cạnh: "FO30-Last" → "30", "Lost - NoReply" → "NoReply" */
export function shortTag(t: Pick<ChatTag, "text" | "group">): string {
  if (t.group === "FOLLOW_UP" && Number.isFinite(followDay(t.text))) return String(followDay(t.text));
  if (t.group === "LOST") return t.text.replace(/^lost\s*[-–:]?\s*/i, "") || t.text;
  return t.text;
}

/** Thứ tự trong nhóm: Follow-up theo số ngày, Tình trạng theo bước bán hàng, còn lại theo Pancake */
function rank(t: ChatTag): number {
  const own = t.group === "FOLLOW_UP" ? followDay(t.text) : t.group === "STAGE" && stageAt(t.text) >= 0 ? stageAt(t.text) : NaN;
  return Number.isFinite(own) ? own : 1000 + (t.position ?? 1000 + t.id);
}
export const sortTags = <T extends ChatTag>(tags: T[]): T[] =>
  [...tags].sort((a, b) => TAG_GROUPS.indexOf(a.group) - TAG_GROUPS.indexOf(b.group) || rank(a) - rank(b) || a.text.localeCompare(b.text, "vi"));

const LIST_ORDER: TagGroup[] = ["LOST", "STAGE", "FOLLOW_UP", "PROGRAM", "LABEL"];
/** Thứ tự nhãn ở dòng danh sách: điều quyết định việc cần làm đứng trước */
export const listTags = <T extends ChatTag>(tags: T[]): T[] => [...tags].sort((a, b) => LIST_ORDER.indexOf(a.group) - LIST_ORDER.indexOf(b.group) || rank(a) - rank(b));

/** Bấm 1 tag: cần gắn gì, gỡ gì. Nhóm chọn một → gỡ mọi tag khác cùng nhóm */
export function tagChange(options: ChatTag[], attached: number[], id: number, on: boolean): { add: number[]; remove: number[] } {
  const t = options.find((x) => x.id === id);
  if (!t) return { add: [], remove: [] };
  if (!on) return { add: [], remove: attached.includes(id) ? [id] : [] };
  const same = singleChoice(t.group) ? options.filter((x) => x.group === t.group && x.id !== id && attached.includes(x.id)).map((x) => x.id) : [];
  return { add: attached.includes(id) ? [] : [id], remove: same };
}

const DARK_INK = "#10151f";
const rgb = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
const hexOf = (c: number[]) => `#${c.map((v) => Math.round(v).toString(16).padStart(2, "0")).join("")}`;
function luminance(hex: string): number {
  const [r, g, b] = rgb(hex).map((v) => v / 255).map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
/** Màu tag trên Pancake → nền + chữ đọc được: màu sáng dùng chữ tối, màu vừa thì đậm thêm tới khi chữ trắng đủ tương phản 4,5 : 1 */
export function tagTone(color?: string): { bg: string; fg: string } {
  const raw = (color ?? "").toLowerCase();
  let bg = /^#[0-9a-f]{3}$/.test(raw) ? `#${[...raw.slice(1)].map((c) => c + c).join("")}` : /^#[0-9a-f]{6}/.test(raw) ? raw.slice(0, 7) : "#5b6472";
  if (luminance(bg) > 0.45) return { bg, fg: DARK_INK };
  while (luminance(bg) > 0.178) bg = hexOf(rgb(bg).map((v) => v * 0.95));
  return { bg, fg: "#ffffff" };
}
