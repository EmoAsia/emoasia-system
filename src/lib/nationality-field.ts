import { z } from "zod";
import { normalizeNationality } from "@/lib/domain/countries";

/** Ô quốc tịch trong form (server): rỗng → undefined; chữ nhận ra → tên chuẩn; không nhận ra → lỗi */
export const nationalityField = z
  .string()
  .trim()
  .optional()
  .refine((v) => !v || !!normalizeNationality(v), "Chọn quốc tịch trong danh sách")
  .transform((v) => normalizeNationality(v));
