import { NextResponse, type NextRequest } from "next/server";
import sharp from "sharp";
import { readPassports, ScanError, passportModel, type PassportFile } from "@/lib/ai/passport";
import { SESSION_EXPIRED } from "@/lib/auth/expired";
import { audit, db, getBooking } from "@/lib/data/repo";
import { todayISO } from "@/lib/domain/dates";
import { reviewPassport, tourRefs } from "@/lib/domain/passport";
import { passportScanEnabled } from "@/lib/features";
import { DriveError, downloadTourFile } from "@/lib/google/drive";
import { canEditTravellers, canSeeBooking } from "@/lib/rbac";
import { currentUser } from "@/lib/session";

export const dynamic = "force-dynamic";
export const maxDuration = 120;

/** Vercel nhận tối đa 4,5 MB một lần gửi */
const MAX_UPLOAD = 4 * 1024 * 1024;

const fail = (error: string, status = 400) => NextResponse.json({ error }, { status, headers: { "cache-control": "no-store" } });

/**
 * Đọc 1 file hộ chiếu (tải lên `file`, hoặc `driveId` trong thư mục của tour) → dữ liệu đã kiểm, chưa ghi gì vào danh sách khách.
 * Là route chứ không phải server action vì server action chạy lần lượt, đoàn đông phải chờ lâu. Không lưu ảnh.
 */
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const user = await currentUser();
  if (!user || user.mustChangePassword) return fail(SESSION_EXPIRED, 401);
  const { id } = await params;
  const [b, d] = await Promise.all([getBooking(id), db()]);
  if (!b || !canSeeBooking(user, b) || !canEditTravellers(user, b)) return fail("Bạn không có quyền", 403);
  if (!passportScanEnabled(d.settings)) return fail("Đọc hộ chiếu đang tắt (Quản trị › Tính năng)", 403);

  const form = await req.formData().catch(() => undefined);
  const up = form?.get("file"), driveId = form?.get("driveId"), folderId = form?.get("folderId");
  try {
    let data: Buffer;
    if (typeof driveId === "string" && driveId) data = await downloadTourFile(driveId, tourRefs(b, d.bookings), typeof folderId === "string" ? folderId : undefined);
    else if (up instanceof File && up.size > 0) {
      if (up.size > MAX_UPLOAD) return fail("File lớn hơn 4 MB");
      data = Buffer.from(await up.arrayBuffer());
    } else return fail("Chưa có file");

    let file: PassportFile, preview: string | undefined;
    if (data.subarray(0, 5).toString("latin1") === "%PDF-") file = { kind: "pdf", data };
    else {
      const img = sharp(data, { limitInputPixels: 100_000_000 }).rotate();
      const jpeg = await img.resize(2000, 2000, { fit: "inside", withoutEnlargement: true }).jpeg({ quality: 88 }).toBuffer().catch(() => undefined);
      if (!jpeg) return fail("Không mở được ảnh này, đổi sang JPG / PNG / PDF rồi thử lại");
      file = { kind: "image", jpeg };
      // Ảnh từ Drive chưa có trên máy người dùng: gửi kèm bản xem
      if (driveId) preview = `data:image/jpeg;base64,${(await sharp(jpeg).resize(1400, 1400, { fit: "inside", withoutEnlargement: true }).jpeg({ quality: 80 }).toBuffer()).toString("base64")}`;
    }
    const { passports, usage } = await readPassports(file);
    const rows = passports.flatMap((p) => reviewPassport(p, todayISO()) ?? []);
    await audit(user.id, "traveller", b.id, "passport_scan", { found: rows.length, source: driveId ? "drive" : "upload", model: passportModel(), ...usage });
    return NextResponse.json({ rows, preview }, { headers: { "cache-control": "no-store" } });
  } catch (e) {
    if (e instanceof ScanError || e instanceof DriveError) return fail(e.message, 422);
    console.error("passport route", (e as Error).message);
    return fail("Không đọc được file này, thử lại", 500);
  }
}
