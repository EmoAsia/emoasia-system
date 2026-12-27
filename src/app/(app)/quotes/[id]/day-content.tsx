"use client";

import { useRef, useState } from "react";
import { Loader2, Upload, X } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { useTextFormat } from "@/components/use-text-format";
import { cn } from "@/lib/utils";
import { pastedImages } from "@/lib/domain/pasted-images";
import { parseDayImages, plainText, type DayImage } from "@/lib/domain/program";
import { shrinkImage } from "@/lib/shrink-image";

/** Đoạn có sẵn để chèn (gợi ý từ dịch vụ trong ngày, đoạn của tour ½ / 1 ngày…) */
export type Snippet = { label: string; text: string; group?: string };

/** Đưa 1 ảnh (file, link https hoặc data:) vào kho ảnh tour, trả link trong kho */
async function upload(src: Blob | string): Promise<string> {
  const body = new FormData();
  if (typeof src === "string" && !src.startsWith("data:")) body.set("url", src);
  else {
    const blob = await shrinkImage(typeof src === "string" ? await (await fetch(src)).blob() : src, 1600);
    if (blob.size > 4 * 1024 * 1024) throw new Error("Ảnh lớn hơn 4 MB");
    body.set("file", blob, "image.jpg");
  }
  const res = await fetch("/api/tour-images", { method: "POST", body }).catch(() => { throw new Error("Mất kết nối, thử lại"); });
  if (res.redirected || res.status === 401) throw new Error("Hết phiên đăng nhập, đăng nhập lại ở tab mới rồi thử lại");
  const j = (await res.json().catch(() => ({}))) as { url?: string; error?: string };
  if (!j.url) throw new Error(j.error ?? "Chưa lưu được ảnh, thử lại");
  return j.url;
}

/** Giữ chữ đang gõ riêng: danh sách ảnh bỏ khoảng trắng ở cuối, lấy lại từ đó thì không gõ được dấu cách */
function CaptionInput({ initial, onChange }: { initial: string; onChange: (v: string) => void }) {
  const [v, setV] = useState(initial);
  return <Input autoFocus aria-label="Chú thích ảnh" value={v} placeholder="Chú thích, vd. Ha Long sunrise" onChange={(e) => { setV(e.target.value); onChange(e.target.value); }} />;
}

/** Một lần thêm tối đa bấy nhiêu ảnh */
const MAX_AT_ONCE = 10;
const imageFiles = (dt: DataTransfer) => [...dt.files].filter((f) => f.type.startsWith("image/"));

/**
 * Nội dung ngày (tiếng Anh) theo mockup: thanh B / I / Danh sách / + Đoạn có sẵn / + Ảnh, đếm từ, ảnh dạng ô có chú thích.
 * Định dạng gọn lưu ngay trong chữ (**đậm**, *nghiêng*, dòng "- " = danh sách); ảnh lưu nhiều dòng trong image_url
 * ("https://… | Chú thích"). Dán (Ctrl+V), kéo thả, chọn file hoặc dán link: ảnh vào kho ảnh tour (docs/IMAGES.md) — xem parseDayImages / richBlocks (src/lib/domain/program.ts).
 */
export function DayContent({
  label, value, onChange, images, onImages, disabled, snippets, rows = 9,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  images: string;
  /** Nhận hàm sửa danh sách ảnh hiện tại: ảnh tải xong sau vài giây, trong lúc đó danh sách có thể đã đổi */
  onImages: (fn: (xs: DayImage[]) => DayImage[]) => void;
  disabled?: boolean;
  snippets: Snippet[];
  rows?: number;
}) {
  const { ref, wrap, list, insert } = useTextFormat(value, onChange);
  const [imgOpen, setImgOpen] = useState(false);
  const [url, setUrl] = useState("");
  const [cap, setCap] = useState("");
  const words = plainText(value).trim().split(/\s+/).filter(Boolean).length;
  const [busy, setBusy] = useState(0);
  const [over, setOver] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const imgs = parseDayImages(images);

  /** Tải lên song song, xong hết mới thêm để giữ thứ tự. Link không chép được thì giữ link gốc (trừ khi `strict`: hình lẫn trong đoạn dán) */
  async function addImages(all: (Blob | string)[], opt: { caption?: string; strict?: boolean } = {}) {
    const list = all.slice(0, MAX_AT_ONCE);
    if (!list.length) return;
    setBusy((n) => n + list.length);
    const errors = new Set<string>();
    let kept = false;
    const urls = await Promise.all(list.map(async (x) => {
      try {
        return await upload(x);
      } catch (e) {
        if (typeof x === "string" && !x.startsWith("data:") && !opt.strict) { kept = true; return x; }
        errors.add((e as Error).message);
        return undefined;
      }
    }));
    setBusy((n) => n - list.length);
    const add = urls.filter((x) => x !== undefined).map((url) => ({ url, caption: opt.caption }));
    if (add.length) onImages((xs) => [...xs, ...add.filter((a) => !xs.some((x) => x.url === a.url))]);
    const failed = list.length - add.length;
    if (failed) toast.error(`${failed} ảnh chưa thêm được: ${[...errors].join(" · ")}`);
    if (kept) toast.warning("Chưa chép được ảnh vào kho, đang dùng link gốc: trang gốc xoá ảnh thì khách không thấy");
    if (all.length > list.length) toast.warning(`Mỗi lần thêm tối đa ${MAX_AT_ONCE} ảnh, còn ${all.length - list.length} ảnh chưa thêm`);
  }

  function onPaste(e: React.ClipboardEvent) {
    if (disabled) return;
    const dt = e.clipboardData;
    const text = dt.getData("text/plain").trim();
    // Có chữ thì để chữ vào ô như thường (Excel kèm cả ảnh chụp vùng ô — không lấy), chỉ lấy thêm hình nằm trong đoạn
    if (!text) {
      const files = imageFiles(dt);
      if (!files.length) return;
      e.preventDefault();
      setImgOpen(false);
      return void addImages(files);
    }
    if (e.target !== ref.current) return;
    const { links, lost } = pastedImages(dt.getData("text/html"));
    void addImages(links, { strict: true });
    if (lost) toast.warning(`${lost} hình trong đoạn không dán kèm được. Copy riêng từng hình rồi dán lại`);
  }
  function onDrop(e: React.DragEvent) {
    setOver(false);
    if (disabled || !e.dataTransfer.types.includes("Files")) return;
    e.preventDefault();
    const files = imageFiles(e.dataTransfer);
    if (files.length) void addImages(files);
    else toast.error("Chỉ nhận file ảnh");
  }

  const groups = [...new Set(snippets.map((s) => s.group ?? ""))];
  const btn = "rounded px-2 py-1 text-sm hover:bg-muted disabled:opacity-50";

  return (
    <div className={cn("rounded-lg border bg-card", disabled && "opacity-80", over && "border-primary ring-2 ring-primary/30")}
      onPaste={onPaste} onDrop={onDrop} onDragLeave={() => setOver(false)}
      onDragOver={(e) => { if (!disabled && e.dataTransfer.types.includes("Files")) { e.preventDefault(); setOver(true); } }}>
      <div className="flex flex-wrap items-center gap-0.5 border-b bg-muted/30 px-2 py-1">
        <button type="button" className={cn(btn, "font-bold")} disabled={disabled} onClick={() => wrap("**")} aria-label="Đậm" title="Đậm">B</button>
        <button type="button" className={cn(btn, "italic")} disabled={disabled} onClick={() => wrap("*")} aria-label="Nghiêng" title="Nghiêng">I</button>
        <button type="button" className={btn} disabled={disabled} onClick={() => list()}>• Danh sách</button>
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
        placeholder="Morning: … Afternoon: … Evening: …" title="Dòng bắt đầu bằng “Tip:” hiện ở mục Notes cuối ngày"
        className={cn("rounded-none border-0 text-[15px] leading-relaxed shadow-none focus-visible:ring-0", rows <= 5 ? "min-h-24" : "min-h-48")} />
      {/* Chế độ gọn (Cả chương trình): chưa có ảnh thì chỉ dùng nút "+ Ảnh" trên thanh */}
      <div className={cn("flex flex-wrap gap-2 px-3 pb-3", rows <= 5 && imgs.length === 0 && !imgOpen && !busy && "hidden")}>
        {imgs.map((im, i) => (
          <figure key={i} className="relative h-20 w-28 overflow-hidden rounded-lg border bg-muted">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={im.url} alt={im.caption ?? ""} className="size-full object-cover" />
            {!disabled && (
              <Popover>
                <PopoverTrigger asChild><button type="button" aria-label={`Chú thích ảnh ${i + 1}`} title="Chú thích" className="absolute inset-0" /></PopoverTrigger>
                <PopoverContent align="start" className="w-72">
                  <CaptionInput initial={im.caption ?? ""} onChange={(caption) => onImages((xs) => xs.map((x, j) => (j === i ? { ...x, caption } : x)))} />
                </PopoverContent>
              </Popover>
            )}
            {im.caption && <figcaption className="pointer-events-none absolute inset-x-0 bottom-0 truncate bg-black/45 px-1.5 py-0.5 text-[10px] text-white">{im.caption}</figcaption>}
            {!disabled && (
              <button type="button" aria-label={`Bỏ ảnh ${i + 1}`} onClick={() => onImages((xs) => xs.filter((_, j) => j !== i))}
                className="absolute top-1 right-1 grid size-5 place-items-center rounded-full bg-black/55 text-white hover:bg-black/75"><X className="size-3" /></button>
            )}
          </figure>
        ))}
        {busy > 0 && (
          <div role="status" className="flex h-20 w-28 items-center justify-center gap-1.5 rounded-lg border bg-muted text-xs text-muted-foreground">
            <Loader2 className="size-3.5 animate-spin" />Đang tải {busy}
          </div>
        )}
        <input ref={fileRef} type="file" accept="image/*" multiple hidden aria-label="Chọn ảnh" onChange={(e) => { const files = [...(e.target.files ?? [])]; e.target.value = ""; setImgOpen(false); void addImages(files); }} />
        {!disabled && (
          <Popover open={imgOpen} onOpenChange={setImgOpen}>
            <PopoverTrigger asChild>
              <button type="button" className="grid h-20 w-28 place-items-center rounded-lg border border-dashed text-xs text-muted-foreground hover:border-primary hover:text-primary">+ Ảnh</button>
            </PopoverTrigger>
            <PopoverContent align="start" className="w-80 space-y-2">
              <Button size="sm" variant="outline" className="w-full" onClick={() => fileRef.current?.click()}><Upload />Chọn ảnh</Button>
              <p className="text-xs text-muted-foreground">Hoặc dán hình (Ctrl+V), kéo thả, dán link:</p>
              <Input autoFocus aria-label="Link ảnh" value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://…" />
              <Input aria-label="Chú thích ảnh" value={cap} onChange={(e) => setCap(e.target.value)} placeholder="Chú thích (tuỳ chọn), vd. Ha Long sunrise" />
              {url && !/^https:\/\//i.test(url.trim()) && <p className="text-xs text-amber-700">Link phải bắt đầu bằng https://</p>}
              <div className="flex justify-end gap-2">
                <Button size="sm" variant="ghost" onClick={() => setImgOpen(false)}>Đóng</Button>
                <Button size="sm" disabled={!/^https:\/\//i.test(url.trim())} onClick={() => { void addImages([url.trim()], { caption: cap }); setUrl(""); setCap(""); setImgOpen(false); }}>Thêm ảnh</Button>
              </div>
            </PopoverContent>
          </Popover>
        )}
      </div>
    </div>
  );
}
