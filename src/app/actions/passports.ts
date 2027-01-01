"use server";

import { savePassports } from "@/app/actions/bookings";
import { readPassports } from "@/lib/ai/passport";
import { ScanError } from "@/lib/ai/scan";
import { audit, db, getBooking } from "@/lib/data/repo";
import { chatDocs } from "@/lib/data/chat-docs";
import { toScanFile } from "@/lib/data/scan-route";
import { aiModelFor } from "@/lib/domain/ai-models";
import { todayISO } from "@/lib/domain/dates";
import { headCount } from "@/lib/domain/guests";
import { passportExpiring } from "@/lib/domain/ops";
import { sql } from "@/lib/data/sql";
import { driveFolderId, folderScore, looksPassport, planFill, reviewPassport, tourParts, tourRefs, type FillReason, type ScannedPassport } from "@/lib/domain/passport";
import { looksOtherPaper, looksTicket } from "@/lib/domain/ticket";
import { passportScanEnabled } from "@/lib/features";
import { downloadTourFile, DriveError, fileKey, findTourFolders, linkedFolder, searchFolders, tourFiles } from "@/lib/google/drive";
import { hasServiceAccount } from "@/lib/google/service-account";
import { canEditTravellers, canSeeBooking, canViewChat } from "@/lib/rbac";
import { downloadImage } from "@/lib/safe-image";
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

/** Mỗi lần gọi đọc tối đa chừng này file: đủ nhanh để kết nối AI không hết giờ chờ */
const FILL_BATCH = 5;

export interface PassportFill {
  error?: string;
  /** Không có thư mục đúng code tour: thư mục gần giống để người dùng chọn, gọi lại kèm `folder` */
  folders?: { id: string; name: string }[];
  read?: number; saved?: number; added?: number; updated?: number;
  /** Hộ chiếu chưa lưu, cần người xem lại trong app — theo lý do */
  review?: Partial<Record<FillReason, number>>;
  noPassport?: number; failed?: number;
  /** File chưa đọc: gọi lại để đọc tiếp */
  remaining?: number;
  /** File đã đọc ở lần trước, đang chờ người xem lại */
  waitingReview?: number;
  /** Nguồn chat: giờ gửi (UTC) của các tin có hộ chiếu cần người xem lại */
  reviewAt?: string[];
  /** Nguồn chat: ảnh không tải được (link hết hạn) hoặc không mở được */
  unavailable?: number;
  /** Tình trạng danh sách đoàn sau khi lưu */
  guests?: { pax: number; listed: number; withPassport: number; expiringSoon: number };
}

/**
 * Tự đọc và lưu hộ chiếu của 1 tour từ Drive, hoặc từ ảnh khách gửi trong chat Pancake (`source` "chat"), không qua người xem — thao tác MCP `fill_passports` (docs/PASSPORT.md).
 * Chỉ lưu bản không có ô nào phải xem lại và ghép chắc chắn (`planFill`); còn lại để người xem ở nút Đọc hộ chiếu.
 * Chỉ trả số lượng: tên, số hộ chiếu, tên file không ra khỏi app.
 */
export async function fillPassports(bookingId: string, folder?: string, source: string = "drive"): Promise<PassportFill> {
  const user = await requireUser();
  if (source !== "drive" && source !== "chat") return { error: "source chỉ nhận drive hoặc chat" };
  const chat = source === "chat";
  if (chat && folder) return { error: "folder chỉ dùng khi đọc từ Drive" };
  const [b, d] = await Promise.all([getBooking(bookingId), db()]);
  const guests = async () => {
    const ts = (await db()).travellers.filter((t) => t.bookingId === b!.id);
    return { pax: headCount(b!), listed: ts.length, withPassport: ts.filter((t) => t.passportNo?.trim()).length, expiringSoon: passportExpiring(ts, b!.startDate).length };
  };
  /** `deadKey`: khoá nhớ ảnh không mở được, để khỏi thử mãi cùng một ảnh */
  let picks: { key: string; deadKey?: string; sentAt?: string; load: () => Promise<Buffer> }[];
  const s = await sql();
  if (chat) {
    const lead = b?.requestId ? d.requests.find((x) => x.id === b.requestId) : undefined;
    if (!b || !canSeeBooking(user, b) || !canEditTravellers(user, b) || !canViewChat(user, lead, b)) return { error: "Bạn không có quyền" };
    if (!passportScanEnabled(d.settings)) return { error: "Đọc giấy tờ bằng AI đang tắt (Quản trị › Tính năng)" };
    const docs = lead && (await chatDocs(lead.id));
    if (!docs) return { error: "Booking chưa gắn hội thoại Pancake nào" };
    const saved = new Set((await s.query<{ files: string[] }>("SELECT detail->'files' AS files FROM app.audit_log WHERE entity = 'traveller' AND entity_id = $1 AND action = 'passport_saved'", [b.id])).flatMap((x) => x.files ?? []));
    picks = docs.filter((x) => !saved.has(x.key)).map((x) => ({ key: x.key, deadKey: x.urlKey, sentAt: x.sentAt, load: () => downloadImage(x.url) }));
  } else {
    const res = await loadDocFolder(bookingId, "passport", folder ? { link: folder } : {});
    if (res.error) return { error: res.error };
    if (res.off) return { error: "App chưa nối Google Drive (Quản trị › Tích hợp)" };
    if (!b) return { error: "Không tìm thấy booking" };
    if (!res.folders?.length) return { folders: res.choice?.list ?? [], read: 0, remaining: 0, guests: await guests() };
    const tour = tourRefs(b, d.bookings);
    picks = res.folders.flatMap((f) => f.files.filter((x) => x.pick).map((x) => ({ key: x.key, load: () => downloadTourFile(x.id, tour, folder ? f.id : undefined) })));
  }

  // File lần trước đã đọc mà phải chờ người xem: không trả tiền đọc lại mỗi lần gọi
  const past = await s.query<{ tried: string[] | null; empty: string[] | null; dead: string[] | null }>("SELECT detail->'tried' AS tried, detail->'empty' AS empty, detail->'dead' AS dead FROM app.audit_log WHERE entity = 'traveller' AND entity_id = $1 AND action = 'passport_fill'", [b.id]);
  const tried = new Set(past.flatMap((x) => x.tried ?? [])), empty = new Set(past.flatMap((x) => x.empty ?? [])), dead = new Set(past.flatMap((x) => x.dead ?? []));
  const todo = picks.filter((x) => !tried.has(x.key) && !(x.deadKey && dead.has(x.deadKey)));
  // Ảnh trong chat phần lớn không phải hộ chiếu: cả đoàn đã có hộ chiếu thì thôi, khỏi trả tiền đọc hết
  const now = chat ? await guests() : undefined, full = !!now && now.withPassport >= now.pax;
  const batch = full ? [] : todo.slice(0, FILL_BATCH);
  const model = aiModelFor(d.settings, "passport"), today = todayISO();

  let stop: string | undefined;
  const read = await Promise.all(batch.map(async (x): Promise<{ key: string; rows?: ScannedPassport[]; dead?: string }> => {
    try {
      const file = await toScanFile(await x.load());
      if (!file) return { key: x.key, dead: x.deadKey };
      const { passports, usage } = await readPassports(file, model);
      const rows = passports.flatMap((p) => reviewPassport(p, today) ?? []);
      await audit(user.id, "traveller", b.id, "passport_scan", { found: rows.length, flags: rows.reduce((n, r) => n + Object.keys(r.issues).length, 0), source, auto: true, model, ...usage });
      return { key: x.key, rows };
    } catch (e) {
      if (e instanceof ScanError) stop ??= e.message;
      // Link ảnh Facebook có hạn: 4xx là hỏng hẳn, tải lại lịch sử chat mới có link mới
      else if (x.deadKey && /^HTTP 4(?!08|29)\d\d$/.test((e as Error).message)) return { key: x.key, dead: x.deadKey };
      else console.error("passport fill", e instanceof DriveError ? "drive" : (e as Error).name);
      return { key: x.key };
    }
  }));
  const ok = read.flatMap((r) => (r.rows ? [{ key: r.key, rows: r.rows }] : []));
  const gone = read.flatMap((r) => r.dead ?? []);
  if (batch.length && !ok.length && (stop || !gone.length)) return { error: stop ?? "Không đọc được file nào, thử lại sau" };

  const known = (await db()).travellers.filter((t) => t.bookingId === b.id).map(({ id, name, dob, passportNo }) => ({ id, name, dob, passportNo }));
  const plan = planFill<ScannedPassport & { file: string }>(ok.flatMap((r) => r.rows.map((x) => ({ ...x, file: r.key }))), known, { pax: headCount(b), startDate: b.startDate });
  const go = plan.flatMap((p) => ("why" in p ? [] : [p]));
  const review: Partial<Record<FillReason, number>> = {};
  for (const p of plan) if ("why" in p) review[p.why] = (review[p.why] ?? 0) + 1;
  const held = new Set(plan.flatMap((p) => ("why" in p ? p.row.file : [])));
  const done = ok.filter((r) => r.rows.length && !held.has(r.key)).map((r) => r.key);

  let added = 0, updated = 0;
  if (go.length) {
    // Hai ảnh của cùng một hộ chiếu: lưu một lần
    const once = go.filter((p, i) => go.findIndex((x) => x.row.passportNo === p.row.passportNo) === i);
    const res = await savePassports(b.id, once.map(({ row: { issues: _, ...row }, travellerId }) => ({ ...row, travellerId: travellerId?.startsWith("new-") ? undefined : travellerId })), done);
    if (res.error) return { error: res.error };
    added = res.added ?? 0;
    updated = res.updated ?? 0;
  }
  const waiting = ok.filter((r) => !done.includes(r.key)).map((r) => r.key);
  const blank = ok.filter((r) => !r.rows.length).map((r) => r.key);
  await audit(user.id, "traveller", b.id, "passport_fill", { tried: waiting, empty: blank, dead: gone, source, read: ok.length, added, updated, review });
  const out = { read: ok.length, saved: added + updated, added, updated, review, noPassport: blank.length, failed: read.length - ok.length - gone.length };
  const after = await guests();
  if (!chat) return { ...out, failed: read.length - ok.length, remaining: todo.length - batch.length, waitingReview: picks.length - todo.length, guests: after };
  const isBlank = new Set([...empty, ...blank]), seen = new Set([...tried, ...waiting]), allDead = new Set([...dead, ...gone]);
  const look = picks.filter((x) => seen.has(x.key) && !isBlank.has(x.key));
  return {
    ...out, remaining: after.withPassport >= after.pax ? 0 : todo.length - batch.length, waitingReview: look.length, reviewAt: [...new Set(look.map((x) => x.sentAt!))],
    unavailable: picks.filter((x) => !seen.has(x.key) && allDead.has(x.deadKey!)).length, guests: after,
  };
}
