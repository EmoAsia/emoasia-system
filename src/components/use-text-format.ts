"use client";

import { useRef } from "react";

/** Thanh định dạng của ô chữ nhiều dòng: **đậm**, *nghiêng*, dòng "- " / "1. " = danh sách. Chèn tại con trỏ rồi đặt lại vùng chọn */
export function useTextFormat(value: string, onChange: (v: string) => void) {
  const ref = useRef<HTMLTextAreaElement>(null);
  const apply = (fn: (sel: string, before: string, after: string) => { text: string; start: number; end: number }) => {
    const el = ref.current;
    const a = el?.selectionStart ?? value.length;
    const b = el?.selectionEnd ?? value.length;
    const r = fn(value.slice(a, b), value.slice(0, a), value.slice(b));
    onChange(r.text);
    requestAnimationFrame(() => { el?.focus(); el?.setSelectionRange(r.start, r.end); });
  };
  const LEAD = /^\s*([-•]|\d+[.)])\s+/;
  const wrap = (mark: string, sample = "text") => apply((sel, before, after) => {
    // Giữ dấu danh sách ("- ") ngoài phần bôi đậm / nghiêng
    const lead = sel.match(LEAD)?.[0] ?? "";
    const t = sel.slice(lead.length) || sample;
    const pre = `${before}${lead}${mark}`;
    return { text: `${pre}${t}${mark}${after}`, start: pre.length, end: pre.length + t.length };
  });
  /** Đưa vùng chọn về đầu / cuối dòng rồi đánh dấu từng dòng */
  const list = (numbered = false) => apply((sel, before, after) => {
    const ls = before.lastIndexOf("\n") + 1;
    const nl = after.indexOf("\n");
    const le = nl < 0 ? after.length : nl;
    const block = before.slice(ls) + sel + after.slice(0, le);
    const out = block.split("\n").map((x, i) => (numbered ? `${i + 1}. ${x.replace(LEAD, "")}` : /^\s*[-•]\s+/.test(x) ? x : `- ${x.replace(LEAD, "")}`)).join("\n");
    const text = before.slice(0, ls) + out + after.slice(le);
    return { text, start: ls, end: ls + out.length };
  });
  /** Chèn thành một đoạn riêng */
  const insert = (t: string) => apply((_sel, before, after) => {
    const pre = before && !before.endsWith("\n\n") ? (before.endsWith("\n") ? "\n" : "\n\n") : "";
    const text = `${before}${pre}${t.trim()}${after}`;
    const at = before.length + pre.length + t.trim().length;
    return { text, start: at, end: at };
  });
  /** Chèn ngay tại con trỏ, thay chữ đang chọn */
  const put = (t: string) => apply((_sel, before, after) => ({ text: before + t + after, start: before.length + t.length, end: before.length + t.length }));
  return { ref, wrap, list, insert, put };
}
