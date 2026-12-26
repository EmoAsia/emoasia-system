"use server";

import { db, getBooking } from "@/lib/data/repo";
import { driveFolderId, tourRefs } from "@/lib/domain/passport";
import { passportScanEnabled } from "@/lib/features";
import { DriveError, findTourFolders, linkedFolder, passportFiles } from "@/lib/google/drive";
import { hasServiceAccount } from "@/lib/google/service-account";
import { canEditTravellers, canSeeBooking } from "@/lib/rbac";
import { requireUser } from "@/lib/session";

export interface PassportFolder { id: string; name: string; noCode?: boolean; files: { id: string; name: string; folder?: string; pick: boolean }[] }

/** Ảnh / PDF trên Drive của tour: tự tìm thư mục theo code tour hoặc số booking, hoặc theo link dán vào. `off` = app chưa nối Drive */
export async function loadPassportFolder(bookingId: string, link?: string): Promise<{ error?: string; off?: boolean; folders?: PassportFolder[] }> {
  const user = await requireUser();
  const [b, d] = await Promise.all([getBooking(bookingId), db()]);
  if (!b || !canSeeBooking(user, b) || !canEditTravellers(user, b)) return { error: "Bạn không có quyền" };
  if (!passportScanEnabled(d.settings)) return { error: "Đọc hộ chiếu đang tắt (Quản trị › Tính năng)" };
  if (!hasServiceAccount()) return { off: true };
  const tour = tourRefs(b, d.bookings);
  try {
    const id = link ? driveFolderId(link) : undefined;
    if (link && !id) return { error: "Link thư mục Drive không đúng" };
    const found = id ? [await linkedFolder(id, tour)] : (await findTourFolders(tour.refs)).slice(0, 5).map((f) => ({ ...f, noCode: false }));
    const folders = await Promise.all(found.map(async (f) => ({
      id: f.id, name: f.name, noCode: f.noCode, files: (await passportFiles(f.id, tour.isOther)).map(({ id, name, folder, pick }) => ({ id, name, folder, pick })),
    })));
    // Thư mục con cũng mang code thì file hiện ở cả hai: giữ lần đầu
    const seen = new Set<string>();
    return { folders: folders.map((f) => ({ ...f, files: f.files.filter((x) => !seen.has(x.id) && seen.add(x.id)) })) };
  } catch (e) {
    if (e instanceof DriveError) return { error: e.message };
    console.error("passport folder", (e as Error).message);
    return { error: "Không kết nối được Google Drive, tải ảnh lên thay" };
  }
}
