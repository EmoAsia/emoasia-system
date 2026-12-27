import "server-only";
import { folderHasRef } from "../domain/passport";
import { googleToken } from "./service-account";

/** Google Drive, chỉ đọc: thấy đúng những thư mục đã chia sẻ cho email service account (docs/PASSPORT.md) */
const SCOPE = "https://www.googleapis.com/auth/drive.readonly";
const API = "https://www.googleapis.com/drive/v3/files";
const FOLDER = "application/vnd.google-apps.folder";
const ALL = { supportsAllDrives: "true", includeItemsFromAllDrives: "true" };
export const MAX_DRIVE_BYTES = 20 * 1024 * 1024;

/** Lỗi nói thẳng cho người dùng */
export class DriveError extends Error {}

export interface DriveFile { id: string; name: string; mimeType: string; size?: string; parents?: string[]; thumbnailLink?: string; md5Checksum?: string; modifiedTime?: string }

async function get(url: string): Promise<Response> {
  const res = await fetch(url, { headers: { Authorization: `Bearer ${await googleToken(SCOPE)}` }, cache: "no-store", signal: AbortSignal.timeout(20_000) });
  if (res.ok) return res;
  if (res.status === 404) throw new DriveError("Không mở được trên Drive: thư mục chưa chia sẻ cho app, hoặc đã xoá");
  const j = (await res.json().catch(() => ({}))) as { error?: { message?: string } };
  throw new Error(`Drive ${res.status}: ${j.error?.message ?? ""}`);
}

async function list(q: string, corpora?: string, orderBy = "name", max = 1000): Promise<DriveFile[]> {
  const out: DriveFile[] = [];
  let pageToken: string | undefined;
  do {
    const p = new URLSearchParams({ ...ALL, q, pageSize: String(Math.min(200, max)), orderBy, fields: "nextPageToken,files(id,name,mimeType,size,parents,md5Checksum,modifiedTime)", ...(corpora ? { corpora } : {}), ...(pageToken ? { pageToken } : {}) });
    const j = (await (await get(`${API}?${p}`)).json()) as { files?: DriveFile[]; nextPageToken?: string };
    out.push(...(j.files ?? []));
    pageToken = j.nextPageToken;
  } while (pageToken && out.length < max);
  return out;
}

const info = async (id: string) =>
  (await (await get(`${API}/${encodeURIComponent(id)}?${new URLSearchParams({ supportsAllDrives: "true", fields: "id,name,mimeType,size,parents,thumbnailLink" })}`)).json()) as DriveFile;

/** Nhận ra đúng file đó với đúng nội dung đó: thay ảnh khác vào cùng file thì khoá đổi */
export const fileKey = (f: DriveFile) => `${f.id}:${f.md5Checksum ?? f.modifiedTime ?? ""}`;

/** Tour đang mở: `refs` = code tour của nó; `isOther` = tên thư mục mang code của booking khác */
export interface TourRef { refs: string[]; isOther: (folderName: string) => boolean }

/**
 * File / thư mục thuộc đâu, dò lên tối đa 5 cấp: "tour" = dưới thư mục mang code tour này; "other" = dưới thư mục của booking khác;
 * "link" = dưới thư mục người dùng dán link (tên không có code nào); undefined = không thuộc các nơi trên.
 */
async function placeOf(f: DriveFile, tour: TourRef, linkId?: string): Promise<"tour" | "other" | "link" | undefined> {
  let at: DriveFile | undefined = f, linked = false;
  for (let i = 0; at && i < 6; i++) {
    if (at.mimeType === FOLDER) {
      if (folderHasRef(at.name, tour.refs)) return "tour";
      if (tour.isOther(at.name)) return "other";
      if (at.id === linkId) linked = true;
    }
    const up: string | undefined = at.parents?.[0];
    // Hết phần được chia sẻ thì thư mục cha không đọc được
    at = up ? await info(up).catch((e) => { if (e instanceof DriveError) return undefined; throw e; }) : undefined;
  }
  return linked ? "link" : undefined;
}

const nameHas = (s: string) => `name contains '${s.trim().replace(/\\/g, "\\\\").replace(/'/g, "\\'")}'`;

/** Thư mục có tên chứa mọi chữ trong một cụm của `any` (vd. ["alice s5"]), mới sửa trước. Drive tìm theo cả chữ, không tìm giữa chữ */
export async function searchFolders(any: string[]): Promise<DriveFile[]> {
  const ors = any.map((s) => s.split(/\s+/).filter(Boolean).map(nameHas).join(" and ")).filter(Boolean).map((x) => `(${x})`);
  return ors.length ? list(`mimeType = '${FOLDER}' and trashed = false and (${ors.join(" or ")})`, "allDrives", "modifiedTime desc", 100) : [];
}

/** Thư mục có tên chứa code tour */
export async function findTourFolders(refs: string[]): Promise<DriveFile[]> {
  const names = refs.map(nameHas).join(" or ");
  return (await list(`mimeType = '${FOLDER}' and trashed = false and (${names})`, "allDrives")).filter((f) => folderHasRef(f.name, refs));
}

/** Thư mục người dùng dán link. Tên không có code tour này thì vẫn mở, `noCode` để nhắc kiểm lại; của booking khác → DriveError */
export async function linkedFolder(id: string, tour: TourRef): Promise<DriveFile & { noCode: boolean }> {
  const f = await info(id);
  if (f.mimeType !== FOLDER) throw new DriveError("Link này không phải thư mục Drive");
  const place = await placeOf(f, tour, id);
  if (place === "other") throw new DriveError(`Thư mục "${f.name}" là của booking khác`);
  return { ...f, noCode: place !== "tour" };
}

/** Ảnh + PDF trong thư mục và thư mục con 1 cấp (trừ thư mục của booking khác). `pick` = file có tên (hoặc nằm trong thư mục con có tên) đúng loại giấy tờ `looks`; không có file nào như vậy thì chọn các ảnh qua được `orImage` (không truyền = không chọn) */
export async function tourFiles(folderId: string, isOther: TourRef["isOther"], looks: (name: string) => boolean, orImage?: (name: string) => boolean): Promise<(DriveFile & { folder?: string; pick: boolean })[]> {
  const kids = await list(`'${folderId}' in parents and trashed = false`);
  const subs = kids.filter((f) => f.mimeType === FOLDER && !isOther(f.name)).slice(0, 20);
  const inside = await Promise.all(subs.map(async (s) => (await list(`'${s.id}' in parents and trashed = false`)).map((f) => ({ ...f, folder: s.name }))));
  const files = [...kids.map((f) => ({ ...f, folder: undefined as string | undefined })), ...inside.flat()].filter((f) => f.mimeType.startsWith("image/") || f.mimeType === "application/pdf");
  const full = (f: (typeof files)[number]) => (f.folder ? `${f.folder} ${f.name}` : f.name);
  const named = (f: (typeof files)[number]) => looks(full(f));
  const any = files.some(named);
  return files.map((f) => ({ ...f, pick: any ? named(f) : !!orImage && f.mimeType.startsWith("image/") && orImage(full(f)) }));
}

/** Tải 1 file thuộc tour này hoặc thư mục đã dán link `linkId` (kiểm lại thư mục cha: id gửi từ trình duyệt). HEIC lấy bản JPG Drive dựng sẵn */
export async function downloadTourFile(id: string, tour: TourRef, linkId?: string): Promise<Buffer> {
  const f = await info(id);
  const place = f.mimeType === FOLDER ? undefined : await placeOf(f, tour, linkId);
  if (place !== "tour" && place !== "link") throw new DriveError("File không nằm trong thư mục của tour này");
  if (/hei[cf]/i.test(f.mimeType)) {
    if (!f.thumbnailLink) throw new DriveError("Drive chưa đọc được ảnh HEIC này, đổi sang JPG rồi thử lại");
    return Buffer.from(await (await get(f.thumbnailLink.replace(/=s\d+$/, "=s2000"))).arrayBuffer());
  }
  if (Number(f.size ?? 0) > MAX_DRIVE_BYTES) throw new DriveError("File lớn hơn 20 MB");
  return Buffer.from(await (await get(`${API}/${encodeURIComponent(id)}?alt=media&supportsAllDrives=true`)).arrayBuffer());
}
