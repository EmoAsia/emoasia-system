import "server-only";
import { createHash } from "node:crypto";
import Anthropic from "@anthropic-ai/sdk";
import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod";
import type { z } from "zod/v4";

/** Gọi Claude API cho các nút AI (đọc giấy tờ — docs/PASSPORT.md; AI tạo request / lên chương trình / tính giá — docs/AI.md). Model theo tác vụ: `aiModelFor` */
export const hasClaudeKey = () => !!process.env.ANTHROPIC_API_KEY?.trim();

/** Lỗi nói thẳng cho người dùng */
export class ScanError extends Error {}

export type ScanFile = { kind: "image"; jpeg: Buffer } | { kind: "pdf"; data: Buffer };
/** `thinking`: phần token ra dùng để suy nghĩ (đã nằm trong `output`) — xem mức effort có đáng tiền không */
export interface ScanUsage { input: number; output: number; thinking?: number; /** Phần `input` đọc từ cache (rẻ hơn) — chỉ nút gọi nhiều lượt */ cached?: number }

type Effort = "low" | "medium" | "high";

/**
 * Khoá dùng lại kết quả cũ: model + lời dặn + chữ gửi đi (+ mã thật sau các mã ngắn T1 / P1). Đổi bất kỳ thứ nào là hỏi lại —
 * thiếu model / lời dặn thì sửa lời dặn hay đổi model xong bấm lại vẫn ra kết quả cũ.
 */
export const aiKey = (...parts: string[]) => createHash("sha256").update(parts.join("\u0000")).digest("hex").slice(0, 32);

/** Client dùng chung; chưa có khoá thì báo thẳng */
export function aiClient() {
  if (!hasClaudeKey()) throw new ScanError("Chưa có khoá Claude API (Quản trị › Tích hợp)");
  return new Anthropic({ timeout: 50_000, maxRetries: 1 });
}

/** Lỗi gọi API → câu nói thẳng cho người dùng. Chỉ ghi loại lỗi, không ghi nội dung gửi đi */
export function aiError(e: unknown, tag: string, failed: string): ScanError {
  if (e instanceof ScanError) return e;
  console.error(tag, e instanceof Anthropic.APIError ? `${e.status} ${e.type ?? e.name}` : (e as Error).name);
  if (e instanceof Anthropic.AuthenticationError || e instanceof Anthropic.PermissionDeniedError) return new ScanError("Khoá Claude API không dùng được, báo Quản trị");
  if (e instanceof Anthropic.RateLimitError) return new ScanError("Claude API đang quá tải hoặc hết hạn mức, thử lại sau ít phút");
  if (e instanceof Anthropic.BadRequestError) return new ScanError("Claude API từ chối yêu cầu (hoặc tài khoản hết tiền), báo Quản trị nếu lặp lại");
  return new ScanError(failed);
}

async function call<S extends z.ZodType>(o: {
  model: string; system?: string; content: Anthropic.MessageParam["content"]; schema: S; effort: Effort; maxTokens: number;
  /** Tên trong log server + câu báo khi AI không đọc được */
  tag: string; failed: string;
}): Promise<{ out: z.infer<S>; usage: ScanUsage }> {
  const client = aiClient();
  try {
    const r = await client.messages.parse({
      model: o.model,
      max_tokens: o.maxTokens,
      ...(o.system ? { system: o.system } : {}),
      output_config: { effort: o.effort, format: zodOutputFormat(o.schema) },
      messages: [{ role: "user", content: o.content }],
    });
    if (r.stop_reason !== "end_turn" || !r.parsed_output) throw new ScanError(o.failed);
    const thinking = r.usage.output_tokens_details?.thinking_tokens;
    return {
      out: r.parsed_output as z.infer<S>,
      usage: { input: r.usage.input_tokens, output: r.usage.output_tokens, ...(thinking === undefined ? {} : { thinking }) },
    };
  } catch (e) {
    throw aiError(e, o.tag, o.failed);
  }
}

/** Gửi 1 ảnh / PDF cho Claude, nhận dữ liệu đúng khuôn `schema` */
export const extract = <S extends z.ZodType>(file: ScanFile, prompt: string, schema: S, model: string) =>
  call({
    model, schema, effort: "medium", maxTokens: 16_000, tag: "scan", failed: "AI không đọc được file này, thử lại hoặc nhập tay",
    content: [
      file.kind === "pdf"
        ? { type: "document", source: { type: "base64", media_type: "application/pdf", data: file.data.toString("base64") } }
        : { type: "image", source: { type: "base64", media_type: "image/jpeg", data: file.jpeg.toString("base64") } },
      { type: "text", text: prompt },
    ],
  });

/** Gửi chữ (không có file) cho Claude, nhận dữ liệu đúng khuôn `schema`. Lời dặn cố định trong code */
export const askJson = <S extends z.ZodType>(o: { model: string; system: string; text: string; schema: S; effort: Effort }) =>
  call({ model: o.model, system: o.system, schema: o.schema, effort: o.effort, maxTokens: 8_000, tag: "ai", failed: "AI không trả lời được, thử lại hoặc làm tay", content: o.text });
