import { NextResponse, type NextRequest } from "next/server";
import { SESSION_EXPIRED } from "@/lib/auth/expired";
import { audit } from "@/lib/data/repo";
import { canUploadTourImages } from "@/lib/rbac";
import { downloadImage } from "@/lib/safe-image";
import { currentUser } from "@/lib/session";
import { ImageError, isStoredImage, storeTourImage } from "@/lib/tour-images";

export const maxDuration = 60;

/** Vercel nhận tối đa 4,5 MB một lần gửi; trình duyệt đã thu nhỏ trước */
const MAX_UPLOAD = 4 * 1024 * 1024;
const reply = (body: { url: string } | { error: string }, status = 200) => NextResponse.json(body, { status, headers: { "cache-control": "no-store" } });

/** Đưa 1 ảnh vào kho ảnh tour: `file` tải lên / dán, hoặc `url` để server chép về. Route vì server action chạy lần lượt, nhiều ảnh phải chờ lâu */
export async function POST(req: NextRequest) {
  const user = await currentUser();
  if (!user || user.mustChangePassword) return reply({ error: SESSION_EXPIRED }, 401);
  if (!canUploadTourImages(user)) return reply({ error: "Bạn không có quyền thêm ảnh" }, 403);
  const form = await req.formData().catch(() => undefined);
  const file = form?.get("file"), link = form?.get("url");
  try {
    let raw: Buffer;
    if (file instanceof File && file.size > 0) {
      if (file.size > MAX_UPLOAD) return reply({ error: "Ảnh lớn hơn 4 MB" }, 400);
      raw = Buffer.from(await file.arrayBuffer());
    } else if (typeof link === "string" && /^https:\/\//i.test(link)) {
      if (isStoredImage(link)) return reply({ url: link });
      const got = await downloadImage(link).catch(() => undefined);
      if (!got) return reply({ error: "Không tải được ảnh từ link này" }, 422);
      raw = got;
    } else return reply({ error: "Chưa có ảnh" }, 400);
    const r = await storeTourImage(raw);
    await audit(user.id, "tour_image", undefined, "upload", { url: r.url, bytes: r.bytes, source: file ? "file" : "link" });
    return reply({ url: r.url });
  } catch (e) {
    if (e instanceof ImageError) return reply({ error: e.message }, 422);
    console.error("[tour-images]", (e as Error).message);
    return reply({ error: "Chưa lưu được ảnh, thử lại" }, 500);
  }
}
