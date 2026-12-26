import { crc32, deflateRawSync } from "node:zlib";
import type { DocBlock, Inline } from "./hr/contract";

/** File Word (.docx) dựng gọn từ `DocBlock`: Times New Roman 13, khổ A4, lề theo văn bản hành chính. Không cần thư viện: .docx là file zip chứa XML */

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, "");
const run = (t: Inline) => `<w:r>${t.b || t.i ? `<w:rPr>${t.b ? "<w:b/>" : ""}${t.i ? "<w:i/>" : ""}</w:rPr>` : ""}<w:t xml:space="preserve">${esc(t.text)}</w:t></w:r>`;
const para = (text: Inline[], props = "") => `<w:p>${props ? `<w:pPr>${props}</w:pPr>` : ""}${text.map(run).join("")}</w:p>`;
const jc = (a?: string) => (a ? `<w:jc w:val="${a}"/>` : "");
/** Số thứ tự viết thẳng thành chữ, thụt lề treo: sửa trong Word không bị đánh số lại sai điều khoản */
const item = (mark: string, text: Inline[], keep: string) => para([{ text: `${mark}\t` }, ...text], keep + '<w:tabs><w:tab w:val="left" w:pos="454"/></w:tabs><w:ind w:left="454" w:hanging="454"/><w:jc w:val="both"/>');

function table(rows: Inline[][][], sign: boolean): string {
  const n = rows[0]?.length ?? 1, w = Math.floor(9354 / n), line = ["top", "left", "bottom", "right", "insideH", "insideV"].map((s) => `<w:${s} w:val="${sign ? "nil" : "single"}"${sign ? "" : ' w:sz="4" w:space="0" w:color="808080"'}/>`).join("");
  // Bảng ký tên không bị cắt sang hai trang
  const row = (r: Inline[][], i: number) => {
    const space = sign && r.every((c) => !c.length);
    return `<w:tr><w:trPr><w:cantSplit/>${space ? '<w:trHeight w:val="1500" w:hRule="atLeast"/>' : ""}</w:trPr>${r.map((c) => `<w:tc><w:tcPr><w:tcW w:w="${w}" w:type="dxa"/></w:tcPr>${para(c, `${sign && i < rows.length - 1 ? "<w:keepNext/>" : ""}<w:spacing w:before="40" w:after="40"/>${sign ? jc("center") : ""}`)}</w:tc>`).join("")}</w:tr>`;
  };
  return `<w:tbl><w:tblPr><w:tblW w:w="5000" w:type="pct"/><w:tblBorders>${line}</w:tblBorders><w:tblLayout w:type="fixed"/></w:tblPr><w:tblGrid>${`<w:gridCol w:w="${w}"/>`.repeat(n)}</w:tblGrid>${rows.map(row).join("")}</w:tbl><w:p><w:pPr><w:spacing w:after="0" w:line="120" w:lineRule="exact"/></w:pPr></w:p>`;
}

/** Đoạn ngay trước chỗ ký đi cùng trang với chữ ký: không để trang cuối chỉ có chữ ký */
const block = (b: DocBlock, i: number, all: DocBlock[]): string => {
  const next = all[i + 1], keep = next?.kind === "table" && next.sign ? "<w:keepNext/>" : "";
  return b.kind === "table" ? table(b.rows, b.sign)
  : b.kind === "ol" || b.kind === "ul" ? b.items.map((t, n) => item(b.kind === "ol" ? `${n + 1}.` : "-", t, keep)).join("")
  : para(b.text, `${b.kind === "title" ? '<w:pStyle w:val="Title"/>' : b.kind === "heading" ? '<w:pStyle w:val="Heading1"/><w:keepNext/>' : keep}${jc(b.align ?? (b.kind === "p" ? "both" : undefined))}`);
};

const X = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>', W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"';
const FONT = '<w:rFonts w:ascii="Times New Roman" w:hAnsi="Times New Roman" w:eastAsia="Times New Roman" w:cs="Times New Roman"/>';
const STYLES = `${X}<w:styles ${W}><w:docDefaults><w:rPrDefault><w:rPr>${FONT}<w:sz w:val="26"/><w:szCs w:val="26"/><w:lang w:val="vi-VN"/></w:rPr></w:rPrDefault><w:pPrDefault><w:pPr><w:spacing w:after="80" w:line="276" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults>`
  + '<w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/></w:style>'
  + '<w:style w:type="paragraph" w:styleId="Title"><w:name w:val="Title"/><w:basedOn w:val="Normal"/><w:pPr><w:spacing w:before="200" w:after="160"/></w:pPr><w:rPr><w:b/><w:sz w:val="32"/></w:rPr></w:style>'
  + '<w:style w:type="paragraph" w:styleId="Heading1"><w:name w:val="heading 1"/><w:basedOn w:val="Normal"/><w:pPr><w:spacing w:before="160" w:after="80"/><w:outlineLvl w:val="0"/></w:pPr><w:rPr><w:b/></w:rPr></w:style></w:styles>';

export function buildDocx(blocks: DocBlock[]): Buffer {
  const body = `${X}<w:document ${W}><w:body>${blocks.map(block).join("")}<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1134" w:right="851" w:bottom="1134" w:left="1701" w:header="567" w:footer="567" w:gutter="0"/></w:sectPr></w:body></w:document>`;
  return zip([
    ["[Content_Types].xml", `${X}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/></Types>`],
    ["_rels/.rels", `${X}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>`],
    ["word/_rels/document.xml.rels", `${X}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`],
    ["word/styles.xml", STYLES],
    ["word/document.xml", body],
  ]);
}

function zip(files: [string, string][]): Buffer {
  const out: Buffer[] = [], dir: Buffer[] = [];
  let at = 0;
  for (const [name, text] of files) {
    const raw = Buffer.from(text, "utf8"), data = deflateRawSync(raw), n = Buffer.from(name, "utf8");
    // Phần chung của đầu file và mục lục: bản 2.0, tên UTF-8, nén deflate, ngày 01/01/1980
    const meta = Buffer.alloc(26);
    [20, 0x0800, 8, 0, 0x21].forEach((v, i) => meta.writeUInt16LE(v, i * 2));
    meta.writeUInt32LE(crc32(raw), 10);
    meta.writeUInt32LE(data.length, 14);
    meta.writeUInt32LE(raw.length, 18);
    meta.writeUInt16LE(n.length, 22);
    const tail = Buffer.alloc(14);
    tail.writeUInt32LE(at, 10);
    out.push(Buffer.from([0x50, 0x4b, 3, 4]), meta, n, data);
    dir.push(Buffer.from([0x50, 0x4b, 1, 2, 20, 0]), meta, tail, n);
    at += 30 + n.length + data.length;
  }
  const central = Buffer.concat(dir), end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(files.length, 8);
  end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(central.length, 12);
  end.writeUInt32LE(at, 16);
  return Buffer.concat([...out, central, end]);
}
