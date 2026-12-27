"use server";

import { db, getBooking } from "@/lib/data/repo";
import { sql } from "@/lib/data/sql";
import { driveFolderId, folderScore, looksPassport, tourParts, tourRefs } from "@/lib/domain/passport";
import { looksOtherPaper, looksTicket } from "@/lib/domain/ticket";
import { passportScanEnabled } from "@/lib/features";
import { DriveError, fileKey, findTourFolders, linkedFolder, searchFolders, tourFiles } from "@/lib/google/drive";
import { hasServiceAccount } from "@/lib/google/service-account";
import { canEditTravellers, canSeeBooking } from "@/lib/rbac";
import { requireUser } from "@/lib/session";

export interface DocFolder { id: string; name: string; noCode?: boolean; files: { id: string; name: string; folder?: string; pick: boolean; key: string; saved: boolean }[] }

/** Thư mục để người dùng chọn: gần giống code tour, hoặc tìm theo tên. `others` = số thư mục của booking khác đã bỏ ra */
export interface FolderChoice { by: "near" | "name"; name?: string; list: { id: string; name: string }[]; others: number }

/** Loại giấy tờ đọc được: file nào chọn sẵn, chỗ nhớ file đã lưu. Không thấy file tên hộ chiếu thì chọn mọi ảnh trừ ảnh vé; vé thì không (ảnh trong thư mục tour thường là hộ chiếu, vé xe) */
export type DocKind = "passport" | "ticket";
const KIND = {
  passport: { looks: looksPassport, orImage: (name: string) => !looksOtherPaper(name), entity: "traveller", saved: "passport_saved" },
  ticket: { looks: looksTicket, orImage: undefined, entity: "booking_flight", saved: "ticket_saved" },
} as const;

/** Ảnh / PDF trên Drive của tour: tự tìm thư mục theo code tour, không thấy thì gợi ý thư mục gần giống (`choice`); `by.link` = link dán vào hoặc id thư mục đã chọn, `by.name` = tìm theo tên. File đã lưu vào danh sách đoàn (`saved`) không chọn sẵn để khỏi trả tiền đọc lại. `off` = app chưa nối Drive */
export async function loadDocFolder(bookingId: string, kind: DocKind, by: { link?: string; name?: string } = {}): Promise<{ error?: string; off?: boolean; folders?: DocFolder[]; choice?: FolderChoice }> {
  const user = await requireUser();
  const [b, d] = await Promise.all([getBooking(bookingId), db()]);
  if (!b || !canSeeBooking(user, b) || !canEditTravellers(user, b)) return { error: "Bạn không có quyền" };
  if (!passportScanEnabled(d.settings)) return { error: "Đọc giấy tờ bằng AI đang tắt (Quản trị › Tính năng)" };
  if (!hasServiceAccount()) return { off: true };
  const k = KIND[kind];
  if (!k) return { error: "Dữ liệu không hợp lệ" };
  const tour = tourRefs(b, d.bookings), { link } = by;
  try {
    if (by.name !== undefined) {
      const name = String(by.name).trim().slice(0, 80);
      if (name.length < 2) return { error: "Nhập ít nhất 2 ký tự" };
      const hits = await searchFolders([name]), mine = hits.filter((f) => !tour.isOther(f.name));
      return { folders: [], choice: { by: "name", name, list: mine.slice(0, 20).map(({ id, name }) => ({ id, name })), others: hits.length - mine.length } };
    }
    const id = link ? driveFolderId(link) : undefined;
    if (link && !id) return { error: "Link thư mục Drive không đúng" };
    const found = id ? [await linkedFolder(id, tour)] : (await findTourFolders(tour.refs)).slice(0, 5).map((f) => ({ ...f, noCode: false }));
    if (!found.length) {
      const parts = tourParts(b), hits = await searchFolders(parts.names);
      const near = hits.map((f) => ({ f, score: folderScore(f.name, parts) })).filter((x) => x.score > 0);
      const mine = near.filter((x) => !tour.isOther(x.f.name)).sort((x, y) => y.score - x.score);
      return { folders: [], choice: { by: "near", list: mine.slice(0, 5).map(({ f }) => ({ id: f.id, name: f.name })), others: near.length - mine.length } };
    }
    const done = await (await sql()).query<{ files: string[] }>("SELECT detail->'files' AS files FROM app.audit_log WHERE entity = $2 AND entity_id = $1 AND action = $3", [b.id, k.entity, k.saved]);
    const had = new Set(done.flatMap((x) => x.files ?? []));
    const folders = await Promise.all(found.map(async (f) => ({
      id: f.id, name: f.name, noCode: f.noCode, files: (await tourFiles(f.id, tour.isOther, k.looks, k.orImage)).map((x) => {
        const key = fileKey(x), saved = had.has(key);
        return { id: x.id, name: x.name, folder: x.folder, pick: x.pick && !saved, key, saved };
      }),
    })));
    // Thư mục con cũng mang code thì file hiện ở cả hai: giữ lần đầu
    const seen = new Set<string>();
    return { folders: folders.map((f) => ({ ...f, files: f.files.filter((x) => !seen.has(x.id) && seen.add(x.id)) })) };
  } catch (e) {
    if (e instanceof DriveError) return { error: e.message };
    console.error("doc folder", (e as Error).message);
    return { error: "Không kết nối được Google Drive, tải ảnh lên thay" };
  }
}
