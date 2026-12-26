import { z } from "zod";
import { NUM_ERROR, readNum, type NumKind } from "@/lib/num-text";

/**
 * Ô số của form / tham số action: đọc như ô trên màn (`readNum`) nên gõ "350.000", "350k", "80,5" đều đúng; `z.coerce.number()` đọc "350.000" thành 350.
 * Trống → `blank` (mặc định null). Không đọc được / ngoài khoảng → lỗi ngay tại ô.
 */
export const numField = <const B extends null | 0 = null>(kind: NumKind, o: { min?: number; max: number; blank?: B; msg?: string }) =>
  z.unknown().transform((v, ctx): number | B => {
    const n = typeof v === "number" ? v : readNum(String(v ?? ""), kind);
    if (n === null) return (o.blank ?? null) as B;
    const min = o.min ?? 0;
    const bad = n === undefined || Number.isNaN(n) ? NUM_ERROR[kind] : n < min || n > o.max ? o.msg ?? `Từ ${min.toLocaleString("vi-VN")} đến ${o.max.toLocaleString("vi-VN")}` : undefined;
    if (bad) { ctx.addIssue({ code: z.ZodIssueCode.custom, message: bad }); return z.NEVER; }
    return n!;
  });
