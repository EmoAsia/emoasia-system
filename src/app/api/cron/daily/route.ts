import { NextResponse, type NextRequest } from "next/server";
import { runDailyJobs } from "@/lib/data/daily";

export const dynamic = "force-dynamic";

/** Vercel Cron gọi mỗi ngày; xác thực bằng CRON_SECRET (Vercel tự gửi header Authorization) */
export async function GET(req: NextRequest) {
  const secret = process.env.CRON_SECRET;
  if (!secret || req.headers.get("authorization") !== `Bearer ${secret}`) {
    return NextResponse.json({ ok: false }, { status: 401 });
  }
  return NextResponse.json({ ok: true, ...(await runDailyJobs()) });
}
