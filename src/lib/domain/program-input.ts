import { z } from "zod";
import { BLOCK_KINDS, blockMissing } from "./program";

/** Đoạn nội dung gửi lên từ màn soạn báo giá / tour mẫu */
export const ProgramBlockSchema = z
  .object({
    kind: z.enum(BLOCK_KINDS),
    title: z.string().trim().max(200),
    bodyEn: z.string().trim().max(10_000),
    sort: z.number().int().min(0).max(10_000),
    autoKey: z.string().max(30).nullish(),
    autoText: z.string().max(10_000).nullish(),
    hidden: z.boolean().nullish(),
  })
  .refine((b) => !blockMissing(b), { message: "Đoạn nội dung còn thiếu tiêu đề hoặc nội dung" });
