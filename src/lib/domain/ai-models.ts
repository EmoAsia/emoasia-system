/**
 * Model Claude cho từng tác vụ AI — Quản trị chọn ở Quản trị › Tích hợp (`settings.aiModels`), mặc định Haiku hết.
 * Chỉ nhận model trong danh sách; giá trị lạ (gõ sai, model đã gỡ khỏi danh sách) → dùng mặc định.
 */

export const AI_TASKS = ["passport", "ticket", "lead", "reply", "quotePlan", "quoteServices"] as const;
export type AiTask = (typeof AI_TASKS)[number];

export const AI_TASK_LABEL: Record<AiTask, string> = {
  passport: "Đọc hộ chiếu",
  ticket: "Đọc vé máy bay",
  lead: "Pancake chat · điền request",
  reply: "Pancake chat · soạn tin",
  quotePlan: "Báo giá · ghép chương trình",
  quoteServices: "Báo giá · gợi ý dịch vụ",
};

/** Model chọn được (id gửi Claude API) — rẻ trước, mạnh sau */
export const AI_MODELS = [
  { id: "claude-haiku-5-5", label: "Haiku 5.5" },
  { id: "claude-sonnet-5-5", label: "Sonnet 5.5" },
  { id: "claude-sonnet-5-6", label: "Sonnet 5.6" },
  { id: "claude-opus-5-5", label: "Opus 5.5" },
] as const;

export const DEFAULT_AI_MODEL = "claude-haiku-5-5";

export type AiModels = Partial<Record<AiTask, string>>;

const known = (id: unknown): id is string => typeof id === "string" && AI_MODELS.some((m) => m.id === id);

export function aiModelFor(s: { aiModels?: AiModels } | undefined, task: AiTask): string {
  const v = s?.aiModels?.[task];
  return known(v) ? v : DEFAULT_AI_MODEL;
}

/** Tên hiện trên màn (id lạ thì hiện nguyên id) */
export const aiModelLabel = (id: string) => AI_MODELS.find((m) => m.id === id)?.label ?? id;

/** Dữ liệu form → chỉ giữ tác vụ + model hợp lệ, bỏ ô để mặc định */
export function cleanAiModels(input: Record<string, unknown>): AiModels {
  const out: AiModels = {};
  for (const t of AI_TASKS) if (known(input[t]) && input[t] !== DEFAULT_AI_MODEL) out[t] = input[t] as string;
  return out;
}
