import { NextResponse, type NextRequest } from "next/server";
import { audit } from "@/lib/data/repo";
import { todayISO } from "@/lib/domain/dates";
import { exportTripRows } from "@/lib/import/trip-template";
import { buildTripXlsx, loadTripExisting } from "@/lib/import/trip-write";
import { isAdmin } from "@/lib/rbac";
import { currentUser } from "@/lib/session";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/** Mẫu import request / booking (?data=1: kèm dữ liệu hiện có = Xuất dữ liệu) — chỉ Quản trị */
export async function GET(req: NextRequest) {
  const user = await currentUser();
  if (!user || !isAdmin(user)) return NextResponse.json({ error: "Không có quyền" }, { status: 403 });
  const withData = req.nextUrl.searchParams.get("data") === "1";
  const ex = await loadTripExisting();
  const file = await buildTripXlsx(ex, withData ? exportTripRows(ex) : undefined);
  // Xuất có thông tin liên hệ khách → ghi nhật ký
  if (withData) await audit(user.id, "import", undefined, "export_trips", { requests: ex.requests.length, bookings: ex.bookings.length });
  const name = withData ? `emoasia-request-booking-${todayISO()}.xlsx` : "emoasia-mau-import-request-booking.xlsx";
  return new NextResponse(new Blob([new Uint8Array(file)]), {
    headers: {
      "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": `attachment; filename="${name}"`,
      "Cache-Control": "no-store",
    },
  });
}
