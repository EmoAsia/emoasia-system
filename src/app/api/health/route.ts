import { NextResponse } from "next/server";
import { sql } from "@/lib/data/sql";

export const dynamic = "force-dynamic";

/** Kiểm tra kết nối DB (không trả về thông tin nhạy cảm) */
export async function GET() {
  const started = Date.now();
  try {
    const s = await sql();
    const r = await s.query<{ n: number }>("SELECT count(*)::int AS n FROM app.app_user");
    return NextResponse.json({ ok: true, db: s.kind, users: r[0].n, ms: Date.now() - started });
  } catch (e) {
    console.error("health", e); // chi tiết (tên máy chủ, tài khoản DB) chỉ ở log
    return NextResponse.json({ ok: false, code: (e as { code?: string }).code }, { status: 500 });
  }
}
