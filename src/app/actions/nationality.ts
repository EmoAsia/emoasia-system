"use server";

import { db } from "@/lib/data/repo";
import { normalizeNationality } from "@/lib/domain/countries";
import { requireUser } from "@/lib/session";

/** Các quốc tịch hay gặp (đếm theo khách hàng + khách trong đoàn) — hiện lên đầu ô chọn */
export async function commonNationalities(): Promise<string[]> {
  await requireUser();
  const d = await db();
  const n = new Map<string, number>();
  for (const x of [...d.customers, ...d.travellers]) {
    const c = normalizeNationality(x.nationality);
    if (c) n.set(c, (n.get(c) ?? 0) + 1);
  }
  return [...n.entries()].sort((a, b) => b[1] - a[1]).slice(0, 8).map(([c]) => c);
}
