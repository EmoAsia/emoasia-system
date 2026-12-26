import { NextResponse } from "next/server";
import { sql } from "@/lib/data/sql";

export const dynamic = "force-dynamic";

/** Kiểm tra kết nối DB. Ai cũng gọi được nên chỉ trả lời còn chạy hay không */
export async function GET() {
  const started = Date.now();
  try {
    await (await sql()).query("SELECT 1 FROM app.app_user LIMIT 1");
    return NextResponse.json({ ok: true, ms: Date.now() - started });
  } catch (e) {
    console.error("health", e);
    return NextResponse.json({ ok: false }, { status: 500 });
  }
}
