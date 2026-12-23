import { redirect } from "next/navigation";
import { transportData } from "@/lib/data/transport";
import { tariffHref } from "@/lib/domain/transport";
import { requireUser } from "@/lib/session";

/** Biểu giá xe đã chuyển vào hồ sơ nhà xe (tab Biểu giá xe) — giữ link cũ */
export default async function TariffRedirect({ params }: { params: Promise<{ id: string }> }) {
  await requireUser();
  const { id } = await params;
  const t = (await transportData()).tariffs.find((x) => x.id === id);
  redirect(t ? tariffHref(t.supplierId, t.id) : "/suppliers?tab=transport&sub=tariffs");
}
