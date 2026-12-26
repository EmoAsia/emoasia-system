import { NextResponse, type NextRequest } from "next/server";
import { safeEqualHex, sha256 } from "@/lib/crypto";
import { runDailyJobs } from "@/lib/data/daily";

export const dynamic = "force-dynamic";

/** Vercel Cron gọi mỗi ngày; xác thực bằng CRON_SECRET (Vercel tự gửi header Authorization) */
export async function GET(req: NextRequest) {
  const secret = process.env.CRON_SECRET;
  if (!secret || !safeEqualHex(sha256(req.headers.get("authorization") ?? ""), sha256(`Bearer ${secret}`))) {
    return NextResponse.json({ ok: false }, { status: 401 });
  }
  const { failed } = await runDailyJobs();
  return NextResponse.json({ ok: failed.length === 0, failed }, { status: failed.length ? 500 : 200 });
}
