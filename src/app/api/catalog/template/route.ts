import { NextResponse, type NextRequest } from "next/server";
import { transportData, transportStd } from "@/lib/data/transport";
import { exportSimpleRows } from "@/lib/import/catalog-simple";
import { exportTemplateRows } from "@/lib/import/catalog-template";
import { loadExisting } from "@/lib/import/catalog-template-write";
import { buildTemplateXlsx } from "@/lib/import/xlsx";
import { audit } from "@/lib/data/repo";
import { canExportCatalog, canImportCatalog } from "@/lib/rbac";
import { currentUser } from "@/lib/session";
import { todayISO } from "@/lib/domain/dates";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/** Tải mẫu import danh mục (?data=1: kèm dữ liệu hiện có = Xuất dữ liệu) — D22 GĐ3 */
export async function GET(req: NextRequest) {
  const user = await currentUser();
  const withData = req.nextUrl.searchParams.get("data") === "1";
  if (!user || !(withData ? canExportCatalog(user) : canExportCatalog(user) || canImportCatalog(user))) return NextResponse.json({ error: "Không có quyền" }, { status: 403 });
  const ex = await loadExisting();
  let data: Parameters<typeof buildTemplateXlsx>[1];
  if (withData) {
    const [td, std] = await Promise.all([transportData(), transportStd()]);
    data = { ...exportTemplateRows(ex), ...exportSimpleRows(ex, { routes: td.routes, vehicles: td.vehicles, prices: std.prices }, todayISO()) };
  }
  const file = await buildTemplateXlsx(ex.cities, data);
  if (withData) await audit(user.id, "export", undefined, "catalog", {});
  const name = withData ? `emoasia-danh-muc-${todayISO()}.xlsx` : "emoasia-mau-import-danh-muc.xlsx";
  return new NextResponse(new Blob([new Uint8Array(file)]), {
    headers: {
      "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": `attachment; filename="${name}"`,
      "Cache-Control": "no-store",
    },
  });
}
