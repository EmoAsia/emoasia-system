import "server-only";
import { createHash } from "node:crypto";
import sharp from "sharp";

/** Kho ảnh chương trình tour trên Supabase Storage (docs/IMAGES.md). Bucket công khai: không đưa hộ chiếu, chứng từ vào đây */
const BUCKET = "tour-images";
const MAX_SIDE = 1600;
const MIN_SIDE = 100;

/** Lỗi nói thẳng cho người dùng */
export class ImageError extends Error {}

/** Địa chỉ project: SUPABASE_URL, không đặt thì suy từ chuỗi kết nối database (user "<role>.<ref>" của pooler, hoặc host db.<ref>.supabase.co) */
export function storageUrl(env: Record<string, string | undefined> = process.env): string | undefined {
  const set = env.SUPABASE_URL?.trim().replace(/\/+$/, "");
  if (set) return set;
  try {
    const u = new URL(env.DATABASE_URL ?? "");
    const ref = u.hostname.match(/^db\.([a-z0-9]{20})\.supabase\.co$/)?.[1]
      ?? (u.hostname.endsWith(".pooler.supabase.com") ? decodeURIComponent(u.username).match(/\.([a-z0-9]{20})$/)?.[1] : undefined);
    return ref && `https://${ref}.supabase.co`;
  } catch {
    return undefined;
  }
}

export const hasTourImageStore = () => !!process.env.SUPABASE_SECRET_KEY?.trim() && !!storageUrl();

/** Link đã nằm trong kho thì không chép lại */
export const isStoredImage = (url: string) => { const base = storageUrl(); return !!base && url.startsWith(`${base}/storage/v1/object/public/${BUCKET}/`); };

/** Thu nhỏ, đổi sang JPG (bỏ EXIF: vị trí chụp…), lưu theo mã nội dung nên tải lại cùng một ảnh không tốn thêm chỗ. Trả link công khai */
export async function storeTourImage(raw: Buffer): Promise<{ url: string; bytes: number }> {
  const base = storageUrl(), key = process.env.SUPABASE_SECRET_KEY?.trim();
  if (!base || !key) throw new ImageError("Kho ảnh chưa cài đặt (Quản trị › Tích hợp)");
  const out = await sharp(raw, { limitInputPixels: 100_000_000 }).rotate()
    .resize(MAX_SIDE, MAX_SIDE, { fit: "inside", withoutEnlargement: true })
    .flatten({ background: "#ffffff" }).jpeg({ quality: 82, mozjpeg: true })
    .toBuffer({ resolveWithObject: true }).catch(() => undefined);
  if (!out) throw new ImageError("Không mở được ảnh này, đổi sang JPG / PNG rồi thử lại");
  if (Math.min(out.info.width, out.info.height) < MIN_SIDE) throw new ImageError("Ảnh quá nhỏ, dùng ảnh rõ hơn");
  const path = `${BUCKET}/${createHash("sha256").update(out.data).digest("hex").slice(0, 40)}.jpg`;
  const res = await fetch(`${base}/storage/v1/object/${path}`, {
    method: "POST",
    headers: { apikey: key, authorization: `Bearer ${key}`, "content-type": "image/jpeg", "cache-control": "max-age=31536000", "x-upsert": "true" },
    body: new Uint8Array(out.data),
    signal: AbortSignal.timeout(20_000),
  }).catch((e: Error) => { console.error("[tour-images]", e.message); return undefined; });
  if (!res?.ok) {
    if (res) console.error("[tour-images]", res.status, (await res.text().catch(() => "")).slice(0, 200));
    throw new ImageError("Chưa lưu được ảnh vào kho, thử lại");
  }
  return { url: `${base}/storage/v1/object/public/${path}`, bytes: out.data.length };
}
