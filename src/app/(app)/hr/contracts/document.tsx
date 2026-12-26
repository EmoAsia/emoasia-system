"use client";

import { BLANK, VAR_BY_KEY, docBlocks, isBlank, sectionName, type DocBlock, type Inline, type MergedSection, type Values } from "@/lib/hr/contract";
import { cn } from "@/lib/utils";

/**
 * Hợp đồng dạng trang giấy, dùng cho soạn mẫu, soạn hợp đồng, xem và in. Biến chưa có giá trị hiện tên biến trên màn, in ra thành chỗ chấm.
 * `onVar`: bấm vào biến để điền / sửa riêng. `tools`: nút sửa của từng điều khoản.
 */
export function ContractDocument({ sections, values, template, signed, overridden = [], onVar, tools }: {
  sections: MergedSection[];
  values: Values;
  /** Đang soạn mẫu: biến là chuyện bình thường, không tô vàng */
  template?: boolean;
  /** Bản đã ký: chỗ thiếu hiện như trên giấy, không nhắc điền */
  signed?: boolean;
  overridden?: string[];
  onVar?: (key: string) => void;
  tools?: (s: MergedSection, i: number) => React.ReactNode;
}) {
  const own = new Set(overridden);
  const chip = (x: Inline, i: number) => {
    if (!x.key) return x.b ? <b key={i}>{x.text}</b> : x.i ? <i key={i}>{x.text}</i> : <span key={i}>{x.text}</span>;
    const label = VAR_BY_KEY.get(x.key)?.label ?? x.key;
    const body = x.missing && !signed ? <><span className="print:hidden">{label}</span><span className="hidden print:inline">{BLANK}</span></> : x.text;
    const cls = cn(
      "print:bg-transparent print:p-0 print:text-inherit print:no-underline", x.b && "font-bold", x.i && "italic",
      x.missing && !signed && (template ? "rounded box-decoration-clone bg-sky-100 px-1 text-sky-900" : "rounded box-decoration-clone bg-amber-200 px-1 text-amber-950"),
      !x.missing && own.has(x.key) && "rounded box-decoration-clone bg-violet-100 px-0.5",
    );
    // Không dùng <button>: nút là một khối, giá trị dài không xuống dòng theo chữ và làm giãn dòng căn đều
    return onVar
      ? <span key={i} role="button" tabIndex={0} title={x.missing ? `Điền ${label}` : label} onClick={() => onVar(x.key!)} onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); onVar(x.key!); } }} className={cn("cursor-pointer hover:underline hover:decoration-dotted hover:underline-offset-4", cls)}>{body}</span>
      : <span key={i} className={cls}>{body}</span>;
  };
  const text = (xs: Inline[]) => xs.map(chip);
  const block = (b: DocBlock, i: number) =>
    b.kind === "table" ? (
      <table key={i} className={cn("my-2 w-full table-fixed border-collapse break-inside-avoid", b.sign && "text-center")}>
        <tbody>
          {b.rows.map((r, n) => <tr key={n} className={cn(b.sign && r.every((c) => !c.length) && "h-24")}>{r.map((c, k) => <td key={k} className={cn("px-2 py-1 align-top", !b.sign && "border border-neutral-400")}>{text(c)}</td>)}</tr>)}
        </tbody>
      </table>
    ) : b.kind === "ol" || b.kind === "ul" ? (
      <ol key={i} className="space-y-1">{b.items.map((t, n) => <li key={n} className="flex gap-2 sm:text-justify print:text-justify"><span className="w-5 shrink-0">{b.kind === "ol" ? `${n + 1}.` : "-"}</span><span className="min-w-0">{text(t)}</span></li>)}</ol>
    ) : b.kind === "title" ? <h2 key={i} className="my-3 text-center text-[1.25em] font-bold">{text(b.text)}</h2>
      : b.kind === "heading" ? <h3 key={i} className="mt-3 mb-1 break-after-avoid font-bold">{text(b.text)}</h3>
      : <p key={i} className={cn("my-1", b.align === "center" ? "text-center" : b.align === "right" ? "text-right" : "sm:text-justify print:text-justify")}>{text(b.text)}</p>;

  return (
    <article className="mx-auto w-full max-w-[210mm] rounded-lg border bg-white px-4 py-6 font-['Times_New_Roman',Tinos,serif] text-[15px] leading-relaxed text-neutral-950 [overflow-wrap:anywhere] sm:px-[18mm] sm:py-[15mm] print:max-w-none print:rounded-none print:border-0 print:p-0 print:text-[13pt] print:leading-normal">
      {sections.map((s, i) => {
        const gone = isBlank(s), changed = !template && !!s.original;
        return (
          <section key={s.id} id={`dk-${s.id}`} className={cn("group relative scroll-mt-32", tools && "rounded-md hover:bg-neutral-50 max-sm:pr-7 print:p-0", changed && "border-l-2 border-violet-400 pl-2 print:border-0 print:pl-0", gone && "print:hidden", i === sections.length - 1 && "print:break-before-avoid", i === sections.length - 2 && "print:break-inside-avoid")}>
            {/* Nút sửa nằm ở lề phải, không đè lên chữ */}
            {tools && <div className="absolute top-0 left-full flex font-sans max-sm:-ml-6 max-sm:flex-col sm:ml-1 print:hidden">{tools(s, i)}</div>}
            {(s.stale || s.dropped) && <p className="pt-1 font-sans text-xs text-amber-700 print:hidden">{s.dropped ? "Mẫu đã bỏ điều này, giữ lại vì đã sửa riêng" : "Mẫu đã đổi sau khi sửa riêng điều này"}</p>}
            {gone ? <p className="my-2 rounded border border-dashed px-3 py-2 font-sans text-sm text-muted-foreground">Đã bỏ: {sectionName(s.original ?? s)}</p> : docBlocks(s, values).map(block)}
          </section>
        );
      })}
    </article>
  );
}
