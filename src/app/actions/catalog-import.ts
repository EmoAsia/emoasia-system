"use server";

import { revalidatePath } from "next/cache";
import { audit } from "@/lib/data/repo";
import { CATALOG_FILE_LABEL, buildCatalogPlan, detectCatalogFile, type CatalogFileKind, type CatalogIssue } from "@/lib/import/catalog";
import { existingCatalog, existingProducts, writeCatalogImport, writePriceList, type CatalogImportResult, type PriceListResult } from "@/lib/import/catalog-write";
import { buildPriceListPlan, type PriceListPlan } from "@/lib/import/price-list";
import { parseCsv } from "@/lib/import/parse";
import { canManageCatalog } from "@/lib/rbac";
import { requireUser } from "@/lib/session";

type Fail = { ok?: false; error: string };
const KEYS = ["hotels", "tickets", "guides"] as const;
const PRICE_KEY = "priceList";

interface Sample { name: string; detail?: string }
export interface CatalogPreview {
  ok: true;
  files: Record<(typeof KEYS)[number] | typeof PRICE_KEY, boolean>;
  detected: { file: string; label: string }[];
  priceList?: { insert: number; update: number; deactivate: number; byCategory: Record<string, number>; byRegion: Record<string, number>; issues: { level: string; line: number; message: string }[]; samples: Sample[] };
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
  let priceText: string | undefined;
  const detected: { file: string; kind: CatalogFileKind }[] = [];
  // 1 ô chọn nhiều file: tự nhận diện từng file theo dòng tiêu đề
  for (const f of form.getAll("files")) {
    if (!(f && typeof f === "object" && "text" in f) || f.size === 0) continue;
    if (f.size > 5_000_000) throw new Error(`File "${f.name}" quá lớn`);
    const text = await f.text();
    const rows = parseCsv(text);
    const kind = detectCatalogFile(rows);
    if (!kind) throw new Error(`Không nhận ra file "${f.name}" — cần CSV tab KHÁCH SẠN, VÉ THẮNG CẢNH, GUIDE hoặc bảng giá chuẩn`);
    const dup = detected.find((x) => x.kind === kind);
    if (dup) throw new Error(`"${f.name}" và "${dup.file}" cùng là ${CATALOG_FILE_LABEL[kind]} — chỉ chọn 1 file mỗi loại`);
    detected.push({ file: f.name, kind });
    if (kind === "priceList") priceText = text;
    else input[kind] = rows;
  }
  if (!input.hotels && !input.tickets && !input.guides && !priceText) throw new Error("Chọn ít nhất 1 file CSV");
  const pl: PriceListPlan | undefined = priceText ? buildPriceListPlan(priceText, await existingProducts()) : undefined;
  return { me, input, p: buildCatalogPlan(input, await existingCatalog()), pl, detected };
}

const tally = (xs: (string | undefined)[]) => xs.reduce<Record<string, number>>((m, x) => ({ ...m, [x ?? "—"]: (m[x ?? "—"] ?? 0) + 1 }), {});

/** Chạy thử: đọc + lập kế hoạch, KHÔNG ghi gì */
export async function previewCatalogImport(form: FormData): Promise<CatalogPreview | Fail> {
  try {
    const { input, p, pl, detected } = await plan(form);
    const allSup = [...p.suppliers.insert, ...p.suppliers.update];
    const allTk = [...p.tickets.insert, ...p.tickets.update];
    const allGd = [...p.guides.insert, ...p.guides.update];
    return {
      ok: true,
      files: { hotels: !!input.hotels, tickets: !!input.tickets, guides: !!input.guides, priceList: !!pl },
      detected: detected.map((x) => ({ file: x.file, label: CATALOG_FILE_LABEL[x.kind] })),
      priceList: pl && {
        insert: pl.insert.length, update: pl.update.length, deactivate: pl.deactivate.length,
        byCategory: tally([...pl.insert, ...pl.update].map((x) => x.category)),
        byRegion: tally([...pl.insert, ...pl.update].map((x) => x.region)),
        issues: pl.issues,
        samples: [...pl.insert, ...pl.update].slice(0, 6).map((x) => ({ name: `${x.name}${x.vehicle ? ` · ${x.vehicle}` : ""}`, detail: `${x.cost.toLocaleString("vi-VN")}đ${x.ruleNote ? ` · ${x.ruleNote}` : ""}` })),
      },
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

export async function runCatalogImport(form: FormData): Promise<({ ok: true; priceList?: PriceListResult } & CatalogImportResult) | Fail> {
  try {
    if (form.get("confirm") !== "on") throw new Error("Tick xác nhận đã xem báo cáo chạy thử");
    const { me, p, pl } = await plan(form);
    const r = await writeCatalogImport(p);
    const priceList = pl ? await writePriceList(pl) : undefined;
    await audit(me.id, "catalog", undefined, "import_sheet", { ...r, priceList });
    revalidatePath("/", "layout");
    return { ok: true, ...r, priceList };
  } catch (e) {
    return { error: e instanceof Error ? e.message : "Lỗi không xác định" };
  }
}
