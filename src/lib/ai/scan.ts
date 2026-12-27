import "server-only";
import Anthropic from "@anthropic-ai/sdk";
import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod";
import type { z } from "zod/v4";

/** Đọc giấy tờ bằng Claude (hộ chiếu, vé máy bay — docs/PASSPORT.md). Đổi model bằng biến môi trường PASSPORT_MODEL, không cần sửa code */
export const scanModel = () => process.env.PASSPORT_MODEL?.trim() || "claude-sonnet-5-6";
export const hasClaudeKey = () => !!process.env.ANTHROPIC_API_KEY?.trim();

/** Lỗi nói thẳng cho người dùng */
export class ScanError extends Error {}

export type ScanFile = { kind: "image"; jpeg: Buffer } | { kind: "pdf"; data: Buffer };
export interface ScanUsage { input: number; output: number }

/** Gửi 1 ảnh / PDF cho Claude, nhận dữ liệu đúng khuôn `schema` */
export async function extract<S extends z.ZodType>(file: ScanFile, prompt: string, schema: S): Promise<{ out: z.infer<S>; usage: ScanUsage }> {
  if (!hasClaudeKey()) throw new ScanError("Chưa có khoá Claude API (Quản trị › Tích hợp)");
  const client = new Anthropic({ timeout: 50_000, maxRetries: 1 });
  try {
    const r = await client.messages.parse({
      model: scanModel(),
      max_tokens: 16_000,
      output_config: { effort: "medium", format: zodOutputFormat(schema) },
      messages: [{
        role: "user",
        content: [
          file.kind === "pdf"
            ? { type: "document", source: { type: "base64", media_type: "application/pdf", data: file.data.toString("base64") } }
            : { type: "image", source: { type: "base64", media_type: "image/jpeg", data: file.jpeg.toString("base64") } },
          { type: "text", text: prompt },
        ],
      }],
    });
    if (r.stop_reason !== "end_turn" || !r.parsed_output) throw new ScanError("AI không đọc được file này, thử lại hoặc nhập tay");
    return { out: r.parsed_output as z.infer<S>, usage: { input: r.usage.input_tokens, output: r.usage.output_tokens } };
  } catch (e) {
    if (e instanceof ScanError) throw e;
    // Chỉ ghi loại lỗi, không ghi nội dung giấy tờ
    console.error("scan", e instanceof Anthropic.APIError ? `${e.status} ${e.type ?? e.name}` : (e as Error).name);
    if (e instanceof Anthropic.AuthenticationError || e instanceof Anthropic.PermissionDeniedError) throw new ScanError("Khoá Claude API không dùng được, báo Quản trị");
    if (e instanceof Anthropic.RateLimitError) throw new ScanError("Claude API đang quá tải hoặc hết hạn mức, thử lại sau ít phút");
    if (e instanceof Anthropic.BadRequestError) throw new ScanError("Claude API từ chối file này (hoặc tài khoản hết tiền), báo Quản trị nếu file nào cũng vậy");
    throw new ScanError("Không đọc được, thử lại");
  }
}

/** Gửi chữ (không có file) cho Claude, nhận dữ liệu đúng khuôn `schema` — nút Dùng AI ở chat / báo giá. Prompt cố định trong code */
export async function askJson<S extends z.ZodType>(
  o: { model: string; system: string; text: string; schema: S; effort?: "low" | "medium" | "high"; maxTokens?: number },
): Promise<{ out: z.infer<S>; usage: ScanUsage }> {
  if (!hasClaudeKey()) throw new ScanError("Chưa có khoá Claude API (Quản trị › Tích hợp)");
  const client = new Anthropic({ timeout: 50_000, maxRetries: 1 });
  try {
    const r = await client.messages.parse({
      model: o.model,
      max_tokens: o.maxTokens ?? 8_000,
      system: o.system,
      output_config: { effort: o.effort ?? "low", format: zodOutputFormat(o.schema) },
      messages: [{ role: "user", content: o.text }],
    });
    if (r.stop_reason !== "end_turn" || !r.parsed_output) throw new ScanError("AI không trả lời được, thử lại hoặc làm tay");
    return { out: r.parsed_output as z.infer<S>, usage: { input: r.usage.input_tokens, output: r.usage.output_tokens } };
  } catch (e) {
    if (e instanceof ScanError) throw e;
    // Chỉ ghi loại lỗi, không ghi nội dung gửi đi
    console.error("ai", e instanceof Anthropic.APIError ? `${e.status} ${e.type ?? e.name}` : (e as Error).name);
    if (e instanceof Anthropic.AuthenticationError || e instanceof Anthropic.PermissionDeniedError) throw new ScanError("Khoá Claude API không dùng được, báo Quản trị");
    if (e instanceof Anthropic.RateLimitError) throw new ScanError("Claude API đang quá tải hoặc hết hạn mức, thử lại sau ít phút");
    if (e instanceof Anthropic.BadRequestError) throw new ScanError("Claude API từ chối yêu cầu (hoặc tài khoản hết tiền), báo Quản trị nếu lặp lại");
    throw new ScanError("AI không trả lời được, thử lại");
  }
}
