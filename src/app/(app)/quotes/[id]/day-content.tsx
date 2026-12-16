"use client";

import { useRef, useState } from "react";
import { X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { cn } from "@/lib/utils";
import { formatDayImages, parseDayImages, plainText } from "@/lib/domain/program";

/** Đoạn có sẵn để chèn (gợi ý từ dịch vụ trong ngày, đoạn của tour ½ / 1 ngày…) */
export type Snippet = { label: string; text: string; group?: string };

/**
 * Nội dung ngày (tiếng Anh) theo mockup: thanh B / I / Danh sách / + Đoạn có sẵn / + Ảnh, đếm từ, ảnh dạng ô có chú thích.
 * Định dạng gọn lưu ngay trong chữ (**đậm**, *nghiêng*, dòng "- " = danh sách); ảnh lưu nhiều dòng trong image_url
 * ("https://… | Chú thích") — xem parseDayImages / richBlocks (src/lib/domain/program.ts).
 */
export function DayContent({
  label, value, onChange, images, onImages, disabled, snippets, rows = 9,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  images: string;
  onImages: (v: string) => void;
  disabled?: boolean;
  snippets: Snippet[];
  rows?: number;
}) {
  const ref = useRef<HTMLTextAreaElement>(null);
  const [imgOpen, setImgOpen] = useState(false);
  const [url, setUrl] = useState("");
  const [cap, setCap] = useState("");
  const words = plainText(value).trim().split(/\s+/).filter(Boolean).length;
  const imgs = parseDayImages(images);

  /** Bọc / chèn tại vị trí con trỏ rồi đặt lại vùng chọn */
  const apply = (fn: (sel: string, before: string, after: string) => { text: string; start: number; end: number }) => {
    const el = ref.current;
    const a = el?.selectionStart ?? value.length;
    const b = el?.selectionEnd ?? value.length;
    const r = fn(value.slice(a, b), value.slice(0, a), value.slice(b));
    onChange(r.text);
    requestAnimationFrame(() => { el?.focus(); el?.setSelectionRange(r.start, r.end); });
  };
  const wrap = (mark: string) => apply((sel, before, after) => {
    // Giữ dấu danh sách ("- ") ngoài phần bôi đậm / nghiêng
    const lead = sel.match(/^\s*[-•]\s+/)?.[0] ?? "";
    const t = sel.slice(lead.length) || "text";
    const pre = `${before}${lead}${mark}`;
    return { text: `${pre}${t}${mark}${after}`, start: pre.length, end: pre.length + t.length };
  });
  const list = () => apply((sel, before, after) => {
    // Đưa vùng chọn về đầu / cuối dòng rồi thêm "- " cho từng dòng
    const ls = before.lastIndexOf("\n") + 1;
    const nl = after.indexOf("\n");
    const le = nl < 0 ? after.length : nl;
    const block = before.slice(ls) + sel + after.slice(0, le);
    const out = block.split("\n").map((x) => (/^\s*[-•]\s+/.test(x) ? x : `- ${x}`)).join("\n");
    const text = before.slice(0, ls) + out + after.slice(le);
    return { text, start: ls, end: ls + out.length };
  });
  const insert = (t: string) => apply((_sel, before, after) => {
    const pre = before && !before.endsWith("\n\n") ? (before.endsWith("\n") ? "\n" : "\n\n") : "";
    const text = `${before}${pre}${t.trim()}${after}`;
    const at = before.length + pre.length + t.trim().length;
    return { text, start: at, end: at };
  });
  const groups = [...new Set(snippets.map((s) => s.group ?? ""))];
  const btn = "rounded px-2 py-1 text-sm hover:bg-muted disabled:opacity-50";

  return (
    <div className={cn("rounded-lg border bg-background", disabled && "opacity-80")}>
      <div className="flex flex-wrap items-center gap-0.5 border-b bg-muted/30 px-2 py-1">
        <button type="button" className={cn(btn, "font-bold")} disabled={disabled} onClick={() => wrap("**")} aria-label="Đậm" title="Đậm">B</button>
        <button type="button" className={cn(btn, "italic")} disabled={disabled} onClick={() => wrap("*")} aria-label="Nghiêng" title="Nghiêng">I</button>
        <button type="button" className={btn} disabled={disabled} onClick={list}>• Danh sách</button>
        <Popover>
          <PopoverTrigger asChild><button type="button" className={btn} disabled={disabled || !snippets.length}>+ Đoạn mẫu</button></PopoverTrigger>
          <PopoverContent align="start" className="max-h-80 w-96 overflow-auto p-1">
            {groups.map((g) => (
              <div key={g}>
                {g && <p className="px-2 pt-2 pb-1 text-[11px] font-semibold tracking-wide text-muted-foreground uppercase">{g}</p>}
                {snippets.filter((s) => (s.group ?? "") === g).map((s, i) => (
                  <button key={i} type="button" onClick={() => insert(s.text)} className="block w-full rounded-md px-2 py-1.5 text-left text-sm hover:bg-muted">
                    <span className="block font-medium">{s.label}</span>
                    <span className="line-clamp-2 text-xs text-muted-foreground">{plainText(s.text)}</span>
                  </button>
                ))}
              </div>
            ))}
          </PopoverContent>
        </Popover>
        <button type="button" className={btn} disabled={disabled} onClick={() => setImgOpen(true)}>+ Ảnh</button>
        <span className="ml-auto text-xs text-muted-foreground">{words} từ · English</span>
      </div>
      <Textarea ref={ref} aria-label={label} value={value} disabled={disabled} onChange={(e) => onChange(e.target.value)} rows={rows}
        placeholder="Morning: … Afternoon: … Evening: …" title="Dòng bắt đầu bằng “Tip:” hiện thành ô Good to know"
        className={cn("rounded-none border-0 text-[15px] leading-relaxed shadow-none focus-visible:ring-0", rows <= 5 ? "min-h-24" : "min-h-48")} />
      {/* Chế độ gọn (Cả chương trình): chưa có ảnh thì chỉ dùng nút "+ Ảnh" trên thanh */}
      <div className={cn("flex flex-wrap gap-2 px-3 pb-3", rows <= 5 && imgs.length === 0 && !imgOpen && "hidden")}>
        {imgs.map((im, i) => (
          <figure key={i} className="relative h-20 w-28 overflow-hidden rounded-lg border bg-muted">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={im.url} alt={im.caption ?? ""} className="size-full object-cover" />
            {im.caption && <figcaption className="absolute inset-x-0 bottom-0 truncate bg-black/45 px-1.5 py-0.5 text-[10px] text-white">{im.caption}</figcaption>}
            {!disabled && (
              <button type="button" aria-label={`Bỏ ảnh ${i + 1}`} onClick={() => onImages(formatDayImages(imgs.filter((_, j) => j !== i)))}
                className="absolute top-1 right-1 grid size-5 place-items-center rounded-full bg-black/55 text-white hover:bg-black/75"><X className="size-3" /></button>
            )}
          </figure>
        ))}
        {!disabled && (
          <Popover open={imgOpen} onOpenChange={setImgOpen}>
            <PopoverTrigger asChild>
              <button type="button" className="grid h-20 w-28 place-items-center rounded-lg border border-dashed text-xs text-muted-foreground hover:border-primary hover:text-primary">+ Ảnh</button>
            </PopoverTrigger>
            <PopoverContent align="start" className="w-80 space-y-2">
              <Input autoFocus aria-label="Link ảnh" value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://…" />
              <Input aria-label="Chú thích ảnh" value={cap} onChange={(e) => setCap(e.target.value)} placeholder="Chú thích (tuỳ chọn), vd. Ha Long sunrise" />
              {url && !/^https:\/\//i.test(url.trim()) && <p className="text-xs text-amber-700">Link phải bắt đầu bằng https://</p>}
              <div className="flex justify-end gap-2">
                <Button size="sm" variant="ghost" onClick={() => setImgOpen(false)}>Đóng</Button>
                <Button size="sm" disabled={!/^https:\/\//i.test(url.trim())} onClick={() => { onImages(formatDayImages([...imgs, { url, caption: cap }])); setUrl(""); setCap(""); setImgOpen(false); }}>Thêm ảnh</Button>
              </div>
            </PopoverContent>
          </Popover>
        )}
      </div>
    </div>
  );
}
