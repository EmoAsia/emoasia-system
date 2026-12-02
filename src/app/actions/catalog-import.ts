"use server";

import { revalidatePath } from "next/cache";
import { audit } from "@/lib/data/repo";
import { buildCatalogPlan, type CatalogIssue } from "@/lib/import/catalog";
import { existingCatalog, writeCatalogImport, type CatalogImportResult } from "@/lib/import/catalog-write";
import { parseCsv } from "@/lib/import/parse";
import { canManageCatalog } from "@/lib/rbac";
import { requireUser } from "@/lib/session";

type Fail = { ok?: false; error: string };
const KEYS = ["hotels", "tickets", "guides"] as const;

interface Sample { name: string; detail?: string }
export interface CatalogPreview {
  ok: true;
  files: Record<(typeof KEYS)[number], boolean>;
  counts: {
    suppliers: { insert: number; update: number; keepManual: number; deactivate: number; byCategory: Record<string, number> };
    tickets: { insert: number; update: number; deactivate: number; prices: number; noPrice: number };
    guides: { insert: number; update: number; keepManual: number; deactivate: number; byRegion: Record<string, number> };
  };
  strippedPersonal: number;
  issues: CatalogIssue[];
  samples: { suppliers: Sample[]; tickets: Sample[]; guides: Sample[] };
}

async function plan(form: FormData) {
  const me = await requireUser();
  if (!canManageCatalog(me)) throw new Error("Chỉ Quản trị / Sales Manager được import danh mục");
  const input: { hotels?: string[][]; tickets?: string[][]; guides?: string[][] } = {};
  for (const k of KEYS) {
    const f = form.get(k);
    if (f && typeof f === "object" && "text" in f && f.size > 0) {
      if (f.size > 5_000_000) throw new Error("File quá lớn");
      input[k] = parseCsv(await f.text());
    }
  }
  if (!input.hotels && !input.tickets && !input.guides) throw new Error("Chọn ít nhất 1 file CSV");
  return { me, input, p: buildCatalogPlan(input, await existingCatalog()) };
}

const tally = (xs: (string | undefined)[]) => xs.reduce<Record<string, number>>((m, x) => ({ ...m, [x ?? "—"]: (m[x ?? "—"] ?? 0) + 1 }), {});

/** Chạy thử: đọc + lập kế hoạch, KHÔNG ghi gì */
export async function previewCatalogImport(form: FormData): Promise<CatalogPreview | Fail> {
  try {
    const { input, p } = await plan(form);
    const allSup = [...p.suppliers.insert, ...p.suppliers.update];
    const allTk = [...p.tickets.insert, ...p.tickets.update];
    const allGd = [...p.guides.insert, ...p.guides.update];
    return {
      ok: true,
      files: { hotels: !!input.hotels, tickets: !!input.tickets, guides: !!input.guides },
      counts: {
        suppliers: { insert: p.suppliers.insert.length, update: p.suppliers.update.length, keepManual: p.suppliers.keepManual.length, deactivate: p.suppliers.deactivate.length, byCategory: tally(allSup.map((x) => x.category)) },
        tickets: { insert: p.tickets.insert.length, update: p.tickets.update.length, deactivate: p.tickets.deactivate.length, prices: allTk.reduce((t, x) => t + x.prices.length, 0), noPrice: allTk.filter((x) => !x.prices.length).length },
        guides: { insert: p.guides.insert.length, update: p.guides.update.length, keepManual: p.guides.keepManual.length, deactivate: p.guides.deactivate.length, byRegion: tally(allGd.map((x) => x.region)) },
      },
      strippedPersonal: p.strippedPersonal,
      issues: p.issues,
      samples: {
        suppliers: allSup.slice(0, 8).map((x) => ({ name: x.name, detail: [x.place, x.note?.split("\n").find((l) => l.startsWith("Hạng"))].filter(Boolean).join(" · ") })),
        tickets: allTk.slice(0, 8).map((x) => ({ name: x.name, detail: `${x.city} · ${x.prices.map((pr) => `${pr.year}${pr.dayType !== "ALL" ? ` ${pr.dayType === "WEEKDAY" ? "T2–T6" : "T7–CN"}` : ""}: ${pr.cost.toLocaleString("vi-VN")}`).join(" · ") || "chưa có giá"}` })),
        guides: allGd.slice(0, 8).map((x) => ({ name: x.name, detail: [x.phone, x.languages, x.note].filter(Boolean).join(" · ") })),
      },
    };
  } catch (e) {
    return { error: e instanceof Error ? e.message : "Lỗi không xác định" };
  }
}

export async function runCatalogImport(form: FormData): Promise<({ ok: true } & CatalogImportResult) | Fail> {
  try {
    if (form.get("confirm") !== "on") throw new Error("Tick xác nhận đã xem báo cáo chạy thử");
    const { me, p } = await plan(form);
    const r = await writeCatalogImport(p);
    await audit(me.id, "catalog", undefined, "import_sheet", r);
    revalidatePath("/", "layout");
    return { ok: true, ...r };
  } catch (e) {
    return { error: e instanceof Error ? e.message : "Lỗi không xác định" };
  }
}
