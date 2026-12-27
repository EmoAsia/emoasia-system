import type { NextRequest } from "next/server";
import { readTickets } from "@/lib/ai/ticket";
import { scanRoute } from "@/lib/data/scan-route";
import { reviewFlight } from "@/lib/domain/ticket";

export const dynamic = "force-dynamic";
export const maxDuration = 120;

/** Đọc 1 file vé máy bay cho mục Chuyến bay (docs/PASSPORT.md) */
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  return scanRoute(req, (await params).id, { entity: "booking_flight", action: "ticket_scan", task: "ticket" }, async (file, b, model) => {
    const { flights, usage } = await readTickets(file, model);
    return { rows: flights.flatMap((f) => reviewFlight(f, b.startDate) ?? []), usage };
  });
}
