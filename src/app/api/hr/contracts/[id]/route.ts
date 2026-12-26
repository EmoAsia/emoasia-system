import { NextResponse } from "next/server";
import { audit } from "@/lib/data/repo";
import { buildDocx } from "@/lib/docx";
import { canManageHR } from "@/lib/hr/access";
import { CONTRACT_KIND_LABEL, docBlocks } from "@/lib/hr/contract";
import { contractFor } from "@/lib/hr/contract-data";
import { currentUser } from "@/lib/session";

export const dynamic = "force-dynamic";

/** Tải hợp đồng dạng Word để sửa / gửi ký — chỉ Quản lý, Quản trị (file có số CCCD, số tài khoản đầy đủ) */
export async function GET(_: Request, { params }: { params: Promise<{ id: string }> }) {
  const user = await currentUser();
  if (!user || !canManageHR(user)) return NextResponse.json({ error: "Không có quyền" }, { status: 403 });
  const v = await contractFor(user, (await params).id);
  if (!v) return NextResponse.json({ error: "Không tìm thấy" }, { status: 404 });
  const buf = buildDocx(v.sections.flatMap((s) => docBlocks(s, v.values)));
  await audit(user.id, "hr_contract", v.contract.id, "export", { number: v.contract.number });
  const name = `${CONTRACT_KIND_LABEL[v.contract.kind]} ${v.employee.fullName} ${v.contract.number.replace(/[\\/:*?"<>|]/g, "-")}.docx`;
  return new NextResponse(new Blob([new Uint8Array(buf)]), {
    headers: {
      "Content-Type": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
      "Content-Disposition": `attachment; filename="hop-dong.docx"; filename*=UTF-8''${encodeURIComponent(name)}`,
      "Cache-Control": "no-store",
    },
  });
}
