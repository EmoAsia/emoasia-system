import { cookies } from "next/headers";
import { RETURN_COOKIE, safeReturn } from "./return-path";

export { RETURN_COOKIE, safeReturn };

/** Lấy (và xoá) trang cần quay lại — dùng trong server action / route handler sau khi tạo phiên */
export async function takeReturn(): Promise<string | null> {
  const jar = await cookies();
  const raw = jar.get(RETURN_COOKIE)?.value;
  if (raw === undefined) return null;
  jar.delete(RETURN_COOKIE);
  return safeReturn(raw);
}
