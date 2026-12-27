import type { NextRequest } from "next/server";
import { readPassports } from "@/lib/ai/passport";
import { scanRoute } from "@/lib/data/scan-route";
import { todayISO } from "@/lib/domain/dates";
import { reviewPassport } from "@/lib/domain/passport";

export const dynamic = "force-dynamic";
export const maxDuration = 120;

/** Đọc 1 file hộ chiếu cho danh sách đoàn (docs/PASSPORT.md) */
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  return scanRoute(req, (await params).id, { entity: "traveller", action: "passport_scan", task: "passport" }, async (file, _b, model) => {
    const { passports, usage } = await readPassports(file, model);
    return { rows: passports.flatMap((p) => reviewPassport(p, todayISO()) ?? []), usage };
  });
}
