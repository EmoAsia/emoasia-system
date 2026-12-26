import "server-only";
import { folderHasRef, looksPassport } from "../domain/passport";
import { googleToken } from "./service-account";

/** Google Drive, chỉ đọc: thấy đúng những thư mục đã chia sẻ cho email service account (docs/PASSPORT.md) */
const SCOPE = "https://www.googleapis.com/auth/drive.readonly";
const API = "https://www.googleapis.com/drive/v3/files";
const FOLDER = "application/vnd.google-apps.folder";
const ALL = { supportsAllDrives: "true", includeItemsFromAllDrives: "true" };
export const MAX_DRIVE_BYTES = 20 * 1024 * 1024;

/** Lỗi nói thẳng cho người dùng */
export class DriveError extends Error {}

export interface DriveFile { id: string; name: string; mimeType: string; size?: string; parents?: string[]; thumbnailLink?: string }

async function get(url: string): Promise<Response> {
  const res = await fetch(url, { headers: { Authorization: `Bearer ${await googleToken(SCOPE)}` }, cache: "no-store", signal: AbortSignal.timeout(20_000) });
  if (res.ok) return res;
  if (res.status === 404) throw new DriveError("Không mở được trên Drive: thư mục chưa chia sẻ cho app, hoặc đã xoá");
  const j = (await res.json().catch(() => ({}))) as { error?: { message?: string } };
  throw new Error(`Drive ${res.status}: ${j.error?.message ?? ""}`);
}

async function list(q: string, corpora?: string): Promise<DriveFile[]> {
  const out: DriveFile[] = [];
  let pageToken: string | undefined;
  do {
    const p = new URLSearchParams({ ...ALL, q, pageSize: "200", orderBy: "name", fields: "nextPageToken,files(id,name,mimeType,size,parents)", ...(corpora ? { corpora } : {}), ...(pageToken ? { pageToken } : {}) });
    const j = (await (await get(`${API}?${p}`)).json()) as { files?: DriveFile[]; nextPageToken?: string };
    out.push(...(j.files ?? []));
    pageToken = j.nextPageToken;
  } while (pageToken && out.length < 1000);
  return out;
}

const info = async (id: string) =>
  (await (await get(`${API}/${encodeURIComponent(id)}?${new URLSearchParams({ supportsAllDrives: "true", fields: "id,name,mimeType,size,parents,thumbnailLink" })}`)).json()) as DriveFile;

/** Chính nó hoặc một thư mục cha (tối đa 4 cấp) mang code tour / số booking này */
async function underTour(f: DriveFile, refs: string[]): Promise<boolean> {
  let at: DriveFile | undefined = f;
  for (let i = 0; at && i < 5; i++) {
    if (at.mimeType === FOLDER && folderHasRef(at.name, refs)) return true;
    const up: string | undefined = at.parents?.[0];
    // Hết phần được chia sẻ thì thư mục cha không đọc được
    at = up ? await info(up).catch((e) => { if (e instanceof DriveError) return undefined; throw e; }) : undefined;
  }
  return false;
}

/** Thư mục có tên chứa code tour hoặc số booking */
export async function findTourFolders(refs: string[]): Promise<DriveFile[]> {
  const names = refs.map((r) => `name contains '${r.trim().replace(/\\/g, "\\\\").replace(/'/g, "\\'")}'`).join(" or ");
  return (await list(`mimeType = '${FOLDER}' and trashed = false and (${names})`, "allDrives")).filter((f) => folderHasRef(f.name, refs));
}

/** Thư mục người dùng dán link; không thuộc tour này → DriveError */
export async function tourFolder(id: string, refs: string[]): Promise<DriveFile> {
  const f = await info(id);
  if (f.mimeType !== FOLDER) throw new DriveError("Link này không phải thư mục Drive");
  if (!(await underTour(f, refs))) throw new DriveError(`Thư mục "${f.name}" không có code tour ${refs[0]} trong tên. Đổi tên thư mục, hoặc tải ảnh lên`);
  return f;
}

/** Ảnh + PDF trong thư mục và thư mục con 1 cấp. Có thư mục con / file tên hộ chiếu thì `pick` chỉ các file đó; không thì mọi ảnh */
export async function passportFiles(folderId: string): Promise<(DriveFile & { folder?: string; pick: boolean })[]> {
  const kids = await list(`'${folderId}' in parents and trashed = false`);
  const subs = kids.filter((f) => f.mimeType === FOLDER).slice(0, 20);
  const inside = await Promise.all(subs.map(async (s) => (await list(`'${s.id}' in parents and trashed = false`)).map((f) => ({ ...f, folder: s.name }))));
  const files = [...kids.map((f) => ({ ...f, folder: undefined as string | undefined })), ...inside.flat()].filter((f) => f.mimeType.startsWith("image/") || f.mimeType === "application/pdf");
  const named = (f: (typeof files)[number]) => looksPassport(f.name) || (!!f.folder && looksPassport(f.folder));
  const any = files.some(named);
  return files.map((f) => ({ ...f, pick: any ? named(f) : f.mimeType.startsWith("image/") }));
}

/** Tải 1 file thuộc tour này (kiểm lại thư mục cha: id file gửi từ trình duyệt). HEIC lấy bản JPG Drive dựng sẵn */
export async function downloadTourFile(id: string, refs: string[]): Promise<Buffer> {
  const f = await info(id);
  if (f.mimeType === FOLDER || !(await underTour(f, refs))) throw new DriveError("File không nằm trong thư mục của tour này");
  if (/hei[cf]/i.test(f.mimeType)) {
    if (!f.thumbnailLink) throw new DriveError("Drive chưa đọc được ảnh HEIC này, đổi sang JPG rồi thử lại");
    return Buffer.from(await (await get(f.thumbnailLink.replace(/=s\d+$/, "=s2000"))).arrayBuffer());
  }
  if (Number(f.size ?? 0) > MAX_DRIVE_BYTES) throw new DriveError("File lớn hơn 20 MB");
  return Buffer.from(await (await get(`${API}/${encodeURIComponent(id)}?alt=media&supportsAllDrives=true`)).arrayBuffer());
}
