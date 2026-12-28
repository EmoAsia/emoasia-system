import "server-only";
import { NextResponse, type NextRequest } from "next/server";
import sharp from "sharp";
import { ScanError, type ScanFile, type ScanUsage } from "@/lib/ai/scan";
import { aiModelFor, type AiTask } from "@/lib/domain/ai-models";
import { SESSION_EXPIRED } from "@/lib/auth/expired";
import { audit, db, getBooking } from "@/lib/data/repo";
import { tourRefs } from "@/lib/domain/passport";
import type { Booking } from "@/lib/domain/types";
import { passportScanEnabled } from "@/lib/features";
import { DriveError, downloadTourFile } from "@/lib/google/drive";
import { canEditTravellers, canSeeBooking } from "@/lib/rbac";
import { currentUser } from "@/lib/session";

/** Vercel nhận tối đa 4,5 MB một lần gửi */
const MAX_UPLOAD = 4 * 1024 * 1024;

const fail = (error: string, status = 400) => NextResponse.json({ error }, { status, headers: { "cache-control": "no-store" } });

/** Ảnh / PDF → dạng gửi cho Claude (ảnh xoay đúng chiều, tối đa 2000px); không mở được → undefined */
export async function toScanFile(data: Buffer): Promise<ScanFile | undefined> {
  if (data.subarray(0, 5).toString("latin1") === "%PDF-") return { kind: "pdf", data };
  const jpeg = await sharp(data, { limitInputPixels: 100_000_000 }).rotate().resize(2000, 2000, { fit: "inside", withoutEnlargement: true }).jpeg({ quality: 88 }).toBuffer().catch(() => undefined);
  return jpeg && { kind: "image", jpeg };
}

/**
 * Đọc 1 file giấy tờ (tải lên `file`, hoặc `driveId` trong thư mục của tour) → dữ liệu đã kiểm, chưa ghi gì vào booking.
 * Là route chứ không phải server action vì server action chạy lần lượt, nhiều file phải chờ lâu. Không lưu ảnh.
 */
export async function scanRoute<R>(req: NextRequest, id: string, log: { entity: string; action: string; task: AiTask }, read: (file: ScanFile, b: Booking, model: string) => Promise<{ rows: R[]; usage: ScanUsage }>) {
  const user = await currentUser();
  if (!user || user.mustChangePassword) return fail(SESSION_EXPIRED, 401);
  const [b, d] = await Promise.all([getBooking(id), db()]);
  if (!b || !canSeeBooking(user, b) || !canEditTravellers(user, b)) return fail("Bạn không có quyền", 403);
  if (!passportScanEnabled(d.settings)) return fail("Đọc giấy tờ bằng AI đang tắt (Quản trị › Tính năng)", 403);

  const form = await req.formData().catch(() => undefined);
  const up = form?.get("file"), driveId = form?.get("driveId"), folderId = form?.get("folderId");
  try {
    let data: Buffer;
    if (typeof driveId === "string" && driveId) data = await downloadTourFile(driveId, tourRefs(b, d.bookings), typeof folderId === "string" ? folderId : undefined);
    else if (up instanceof File && up.size > 0) {
      if (up.size > MAX_UPLOAD) return fail("File lớn hơn 4 MB");
      data = Buffer.from(await up.arrayBuffer());
    } else return fail("Chưa có file");

    const file = await toScanFile(data);
    if (!file) return fail("Không mở được ảnh này, đổi sang JPG / PNG / PDF rồi thử lại");
    let preview: string | undefined;
    if (file.kind === "image") {
      // Ảnh từ Drive chưa có trên máy người dùng: gửi kèm bản xem
      if (driveId) preview = `data:image/jpeg;base64,${(await sharp(file.jpeg).resize(1400, 1400, { fit: "inside", withoutEnlargement: true }).jpeg({ quality: 80 }).toBuffer()).toString("base64")}`;
    }
    const model = aiModelFor(d.settings, log.task);
    const { rows, usage } = await read(file, b, model);
    await audit(user.id, log.entity, b.id, log.action, { found: rows.length, flags: rows.reduce((n, r) => n + Object.keys((r as { issues?: object }).issues ?? {}).length, 0), source: driveId ? "drive" : "upload", model, ...usage });
    return NextResponse.json({ rows, preview }, { headers: { "cache-control": "no-store" } });
  } catch (e) {
    if (e instanceof ScanError || e instanceof DriveError) return fail(e.message, 422);
    console.error(log.action, (e as Error).message);
    return fail("Không đọc được file này, thử lại", 500);
  }
}
