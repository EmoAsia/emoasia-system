import "server-only";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { AlignmentType, BorderStyle, Document, ExternalHyperlink, Footer, Header, HeadingLevel, ImageRun, LevelFormat, LineRuleType, Packer, Paragraph, ShadingType, Table, TableCell, TableLayoutType, TableRow, TextRun, VerticalAlign, WidthType, type IParagraphOptions } from "docx";
import { addDays, vnDay } from "../domain/dates";
import { parseDayImages, richBlocks, richInline } from "../domain/program";
import type { Quote } from "../domain/quote";
import type { Settings } from "../domain/types";
import { fetchJpeg } from "../safe-image";
import { dFull, dLong, mealsOf, plural, programTitle, type ProgramData } from "./program-doc";

/** Khổ và màu của file chương trình sales vẫn gửi (Google Docs): A4, Poppins, navy + đỏ, logo và chân trang ở mọi trang */
const NAVY = "113C5A", RED = "C00000", BLUE = "CFE2F3", GRAY = "BFBFBF";
const WIDTH = 9900; // bề rộng nội dung (dxa)
const border = (color = GRAY, style: (typeof BorderStyle)[keyof typeof BorderStyle] = BorderStyle.SINGLE) => ({ style, size: 4, color });
const box = (color?: string) => ({ top: border(color), bottom: border(color), left: border(color), right: border(color) });
const none = { style: BorderStyle.NONE, size: 0, color: "FFFFFF" };
const noBox = { top: none, bottom: none, left: none, right: none };

type Run = { text: string; bold?: boolean; italics?: boolean; color?: string; size?: number };
const run = (r: Run | string) => new TextRun(typeof r === "string" ? { text: r } : r);
const para = (runs: (Run | string)[] | string, o: IParagraphOptions = {}) => new Paragraph({ ...o, children: (typeof runs === "string" ? [runs] : runs).map(run) });
const rich = (text: string): Run[] => richInline(text).map((x) => ({ text: x.text, bold: x.b, italics: x.i }));
const bullet = (text: string) => para(rich(text), { numbering: { reference: "dots", level: 0 } });
const h2 = (text: string, color = NAVY) => new Paragraph({ heading: HeadingLevel.HEADING_2, keepNext: true, spacing: { before: 320, after: 140 }, children: [new TextRun({ text: text.toUpperCase(), color })] });
const richParas = (text: string) => richBlocks(text).flatMap((x) => (x.kind === "ul" ? x.items.map(bullet) : [para(rich(x.text), { spacing: { after: 80 } })]));

interface CellOpt { head?: boolean; fill?: string; borders?: ReturnType<typeof box> | typeof noBox; align?: "left" | "center" | "right"; span?: number }
const cell = (width: number, children: Paragraph[] | (Run | string)[] | string, o: CellOpt = {}) => {
  const color = o.head ? "FFFFFF" : undefined;
  const kids = typeof children !== "string" && children[0] instanceof Paragraph
    ? (children as Paragraph[])
    : [para((typeof children === "string" ? [children] : (children as (Run | string)[])).map((x) => ({ ...(typeof x === "string" ? { text: x } : x), ...(o.head ? { bold: true, color } : {}) })), { alignment: o.align, keepNext: o.head })];
  return new TableCell({
    width: { size: width, type: WidthType.DXA }, columnSpan: o.span, verticalAlign: VerticalAlign.CENTER,
    margins: { top: 70, bottom: 70, left: 110, right: 110 }, borders: o.borders ?? box(o.head ? NAVY : undefined),
    shading: o.head || o.fill ? { type: ShadingType.CLEAR, color: "auto", fill: o.head ? NAVY : o.fill! } : undefined,
    children: kids,
  });
};
const table = (widths: number[], rows: TableRow[]) => new Table({ width: { size: WIDTH, type: WidthType.DXA }, columnWidths: widths, layout: TableLayoutType.FIXED, rows });
const headRow = (widths: number[], labels: string[], align: CellOpt["align"] = "center") => new TableRow({ tableHeader: true, cantSplit: true, children: labels.map((x, i) => cell(widths[i], x, { head: true, align })) });
const row = (cells: TableCell[]) => new TableRow({ cantSplit: true, children: cells });

/** Ảnh các ngày, tải vài ảnh một lúc; khoá `<ngày>-<thứ tự>` */
async function dayPictures(x: ProgramData) {
  const jobs = x.days.flatMap((day) => {
    const imgs = parseDayImages(day.imageUrl);
    const cols = Math.min(3, imgs.length);
    // Khung ảnh (px ở 96 dpi): 1 ảnh rộng hết trang, 2–3 ảnh chia đều
    const [w, h] = cols === 1 ? [640, 300] : cols === 2 ? [312, 190] : [204, 150];
    return imgs.map((im, i) => ({ key: `${day.dayNo}-${i}`, url: im.url, w, h }));
  });
  const out = new Map<string, { data: Buffer; w: number; h: number }>();
  const next = async () => {
    for (let j = jobs.shift(); j; j = jobs.shift()) {
      const data = await fetchJpeg(j.url, j.w * 2, j.h * 2);
      if (data) out.set(j.key, { data, w: j.w, h: j.h });
    }
  };
  await Promise.all(Array.from({ length: 6 }, next));
  return out;
}

/** File Word của chương trình gửi khách: cùng nội dung và thứ tự với trang web (`ProgramView`), không có khối xác nhận */
export async function programDocx(q: Quote, x: ProgramData, settings: Settings, today: string): Promise<Buffer> {
  const [logo, pics] = await Promise.all([readFile(path.join(process.cwd(), "public/logo-emoasia.png")), dayPictures(x)]);
  const body: (Paragraph | Table)[] = [
    new Paragraph({ heading: HeadingLevel.HEADING_1, alignment: "center", spacing: { before: 120, after: 60 }, children: [new TextRun((q.title || "Your Vietnam journey").toUpperCase())] }),
  ];
  if (x.days.length) body.push(para([{ text: `${plural(x.days.length, "day")} | ${plural(x.nights, "night")}`, bold: true }], { alignment: "center", spacing: { after: 200 } }));

  // Thông tin đoàn: 2 cặp mỗi hàng, Routes chiếm cả hàng
  const fw = [1500, 3450, 1500, 3450];
  const pair = ([k, v]: [string, string], i: number, wide?: boolean) => [cell(fw[i], [{ text: `${k}:`, bold: true }]), cell(wide ? WIDTH - fw[0] : fw[i + 1], [{ text: v, bold: true }], { span: wide ? 3 : undefined })];
  const facts = x.facts.filter(([k]) => k !== "Routes"), route = x.facts.find(([k]) => k === "Routes");
  const factRows: TableRow[] = [];
  for (let i = 0; i < facts.length; i += 2) factRows.push(row(facts[i + 1] ? [...pair(facts[i], 0), ...pair(facts[i + 1], 2)] : pair(facts[i], 0, true)));
  if (route) factRows.push(row(pair(route, 0, true)));
  body.push(table(fw, factRows));
  if (x.intro?.trim()) body.push(...x.intro.split("\n").filter((s) => s.trim()).map((s, i) => para(s, { spacing: { before: i ? 0 : 200, after: 80 } })));

  if (x.link) {
    body.push(h2("Detailed itinerary", RED), new Paragraph({ children: [new ExternalHyperlink({ link: x.link, children: [new TextRun({ text: "View the full itinerary", style: "Hyperlink" })] })] }));
  } else if (x.days.length) {
    const w = [1500, 5000, 1900, 1500];
    body.push(h2("Brief itinerary", RED), table(w, [
      headRow(w, ["DAY", "ITINERARY", "MEALS", "STAY"]),
      ...x.days.map((day) => row([
        cell(w[0], [para(`Day ${day.dayNo}`), ...(x.start ? [para(dLong(addDays(x.start, day.dayNo - 1)))] : [])]),
        cell(w[1], [{ text: day.title || `Day ${day.dayNo}`, bold: true }]),
        cell(w[2], mealsOf(day.meals).map(([, l]) => l).join(", ") || "None"),
        cell(w[3], x.stayOf(day)),
      ])),
    ]));
    body.push(h2("Detailed itinerary", RED));
    const dw = [WIDTH - 1400, 1400];
    x.days.forEach((day, n) => {
      const meals = mealsOf(day.meals).map(([k]) => k).join(", ");
      if (n) body.push(para("", { spacing: { before: 60, after: 60 } }));
      body.push(table(dw, [row([cell(dw[0], `Day ${day.dayNo}${day.title ? ` | ${day.title}` : ""}`, { head: true, align: "left" }), cell(dw[1], meals ? `(${meals})` : "", { head: true, align: "right" })])]));
      const imgs = parseDayImages(day.imageUrl).flatMap((im, i) => { const p = pics.get(`${day.dayNo}-${i}`); return p ? [{ ...p, caption: im.caption }] : []; });
      if (imgs.length) {
        const cols = Math.min(3, imgs.length), iw = Array.from({ length: cols }, () => Math.floor(WIDTH / cols));
        const rows: TableRow[] = [];
        for (let i = 0; i < imgs.length; i += cols) rows.push(row(iw.map((width, c) => {
          const im = imgs[i + c];
          return cell(width, im ? [
            new Paragraph({ alignment: "center", keepNext: true, children: [new ImageRun({ type: "jpg", data: im.data, transformation: { width: im.w, height: im.h }, altText: { name: im.caption ?? "Photo", title: im.caption ?? "", description: im.caption ?? "" } })] }),
            ...(im.caption ? [para([{ text: im.caption, size: 16 }], { alignment: "center" })] : []),
          ] : "", { borders: noBox });
        })));
        body.push(para("", { spacing: { before: 0, after: 0 }, keepNext: true }), table(iw, rows));
      }
      const parts = richBlocks(day.descriptionEn);
      body.push(para("", { spacing: { before: 0, after: 0 }, keepNext: parts.length > 0 }));
      for (const p of parts) {
        if (p.kind === "ul") body.push(...p.items.map(bullet));
        else if (p.kind === "p") body.push(para(rich(p.text), { spacing: { after: 80 } }));
      }
      const tips = parts.flatMap((p) => (p.kind === "tip" ? [p.text] : []));
      if (tips.length) body.push(new Paragraph({ keepNext: true, spacing: { before: 120 }, children: [new TextRun({ text: "Notes:", bold: true, underline: {} })] }), ...tips.map(bullet));
    });
  }

  if (x.showPrice) {
    const w = [5700, 4200];
    body.push(h2("Tour prices"), table(w, [
      headRow(w, ["Package", "Tour price"]),
      ...x.priceRows.map((r) => {
        const main = r === x.mainPrice || r.highlight, tone = main ? { bold: true, color: RED } : {};
        const sub = r.sub && r.sub !== "your group" ? r.sub.replace(/^your group · /, "") : undefined;
        return row([
          cell(w[0], [para([{ text: r.label, ...tone }]), ...(r.highlight ? [para([{ text: `Your group${r.who ? ` · ${r.who}` : ""}`, color: RED, size: 16 }])] : [])]),
          cell(w[1], [para([{ text: r.value, ...tone }], { alignment: "center" }), ...[sub, r === x.mainPrice ? x.equivalent : undefined].flatMap((t) => (t ? [para([{ text: t, size: 16 }], { alignment: "center" })] : []))]),
        ]);
      }),
      ...(x.supplement ? [row([cell(w[0], "Single room supplement"), cell(w[1], x.supplement, { align: "center" })])] : []),
    ]));
    // File đứng yên nên chỉ ghi ngày hết hạn, không ghi "còn N ngày"
    [...(x.valid ? [x.valid.replace(/ · (last day|\d+ days? left)$/, "")] : []), ...x.priceNotes].forEach((t, i) => body.push(para(t, { spacing: { before: i ? 0 : 100 } })));
  }

  if (x.rooms.length) {
    const w = [3000, 4300, 2600];
    body.push(h2("Selected accommodations"), table(w, [
      headRow(w, ["Location", "Accommodation", "Room type"]),
      ...x.rooms.map((r) => row([
        cell(w[0], [{ text: [r.place, plural(r.nights, "night")].filter(Boolean).join(" – ").toUpperCase(), bold: true }], { align: "center" }),
        cell(w[1], [{ text: r.name, bold: true }, ...(r.hotel && !x.agreed ? [{ text: " or similar", italics: true }] : [])], { align: "center" }),
        cell(w[2], r.room ?? "–", { align: "center" }),
      ])),
    ]));
  }

  const inc = x.incRows.filter(([, list]) => list.length);
  if (inc.length) {
    const w = inc.map(() => WIDTH / inc.length);
    body.push(h2("Inclusion & exclusion"), table(w, [
      headRow(w, inc.map(([k]) => (k === "INCLUDED" ? "Inclusive of above prices" : "Exclusive of above prices")), "left"),
      row(inc.map(([, list], i) => new TableCell({
        width: { size: w[i], type: WidthType.DXA }, borders: box(), margins: { top: 90, bottom: 90, left: 110, right: 110 }, shading: { type: ShadingType.CLEAR, color: "auto", fill: BLUE },
        children: list.map((r) => para(["- ", ...(r.title ? [{ text: r.title, bold: true }] : []), ...(r.text ? [...(r.title ? [": "] : []), ...rich(r.text)] : [])])),
      }))),
    ]));
  }

  for (const b of [...x.policies, ...x.beforeGo]) body.push(h2(b.title), ...richParas(b.bodyEn));

  const contact = [x.sales?.name, "Your travel consultant", x.whatsapp && `WhatsApp ${x.whatsapp}`, x.email].filter(Boolean).join(" · ");
  if (x.sales) body.push(para([{ text: contact, bold: true }], { spacing: { before: 360 } }));
  body.push(para([{ text: `Proposal RV${q.revision} · prepared ${dFull(q.sentAt ? vnDay(q.sentAt) : today)}`, size: 16 }], { spacing: { before: 60 } }));

  const fw2 = [6300, 3600], small = (t: string, bold?: boolean) => para([{ text: t, size: 14, bold }]);
  const left = [small((settings.companyName ?? "EmoAsia Travel").toUpperCase(), true), ...(settings.companyAddress ? [small(`Head office: ${settings.companyAddress}`)] : []), ...(settings.companyBranch ? [small(`Branch office: ${settings.companyBranch}`)] : [])];
  const right = [settings.companyPhone && `Tel: ${settings.companyPhone}`, settings.companyEmail && `Email: ${settings.companyEmail}`, settings.companyWebsite && `Web: ${settings.companyWebsite}`].filter((t): t is string => !!t).map((t) => small(t));

  const doc = new Document({
    title: programTitle(q, x.b?.bookingNo), creator: "EmoAsia Travel",
    styles: {
      default: {
        document: { run: { font: "Poppins", size: 19, color: NAVY }, paragraph: { spacing: { line: 276, lineRule: LineRuleType.AUTO } } },
        heading1: { run: { font: "Poppins", size: 38, bold: true, color: NAVY } },
        heading2: { run: { font: "Poppins", size: 24, bold: true, color: NAVY } },
      },
    },
    numbering: { config: [{ reference: "dots", levels: [{ level: 0, format: LevelFormat.BULLET, text: "•", alignment: AlignmentType.LEFT, style: { paragraph: { indent: { left: 560, hanging: 280 } } } }] }] },
    sections: [{
      properties: { page: { size: { width: 11906, height: 16838 }, margin: { top: 2100, bottom: 1500, left: 1003, right: 1003, header: 300, footer: 400 } } },
      headers: { default: new Header({ children: [new Paragraph({ alignment: "center", border: { bottom: { ...border(), space: 6 } }, children: [new ImageRun({ type: "png", data: logo, transformation: { width: 144, height: 76 }, altText: { name: "EmoAsia Travel", title: "EmoAsia Travel", description: "Logo" } })] })] }) },
      footers: { default: new Footer({ children: [para("", { border: { top: border() }, spacing: { line: 120, lineRule: LineRuleType.AUTO } }), table(fw2, [row([cell(fw2[0], left, { borders: noBox }), cell(fw2[1], right.length ? right : "", { borders: noBox })])])] }) },
      children: body,
    }],
  });
  return Packer.toBuffer(doc);
}
