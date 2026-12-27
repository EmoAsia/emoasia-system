import { NextResponse } from "next/server";
import { programData, programTitle } from "@/lib/data/program-doc";
import { programDocx } from "@/lib/data/program-docx";
import { serviceNamesEn } from "@/lib/data/program-views";
import { audit, db } from "@/lib/data/repo";
import { todayISO } from "@/lib/domain/dates";
import { quoteTrip } from "@/lib/domain/quote-owner";
import { quotesEnabled } from "@/lib/features";
import { canViewBookingQuotes, canViewQuotes } from "@/lib/rbac";
import { currentUser } from "@/lib/session";

export const dynamic = "force-dynamic";
/** Tải ảnh các ngày của tour dài */
export const maxDuration = 60;

/** Chương trình ra file Word để sales sửa tiếp; quyền như trang xem trước */
export async function GET(_: Request, { params }: { params: Promise<{ id: string }> }) {
  const user = await currentUser();
  const d = await db();
  const { id } = await params;
  const q = quotesEnabled(d.settings) ? d.quotes.find((x) => x.id === id) : undefined;
  const { r, b } = q ? quoteTrip(d, q) : {};
  const may = !!user && !user.mustChangePassword && !!q && (q.bookingId ? !!b && canViewBookingQuotes(user, b) : !!r && canViewQuotes(user, r, b));
  if (!may) return NextResponse.json({ error: "Không có quyền" }, { status: 403 });
  const today = todayISO();
  const file = await programDocx(q, await programData(d, q, today, await serviceNamesEn(q.id)), d.settings, today);
  await audit(user.id, "quote", q.id, "export.docx", { revision: q.revision });
  // Tên file chỉ dùng ký tự ASCII: có dấu / gạch dài thì có máy lưu thành "download"
  const name = programTitle(q, b?.bookingNo).replace(/[–—]/g, "-").replace(/đ/g, "d").replace(/Đ/g, "D").normalize("NFD").replace(/[^\x20-\x7e]/g, "").replace(/[\\/:*?"<>|%]+/g, " ").replace(/\s+/g, " ").trim();
  return new Response(new Uint8Array(file), {
    headers: {
      "Content-Type": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
      "Content-Disposition": `attachment; filename="${name}.docx"`,
      "Cache-Control": "no-store",
    },
  });
}
