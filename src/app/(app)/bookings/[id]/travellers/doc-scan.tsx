"use client";

import { useRef, useState } from "react";
import { Check, ExternalLink, FileText, Loader2, RotateCcw, ScanLine, Upload, X } from "lucide-react";
import { loadDocFolder, type DocKind } from "@/app/actions/passports";
import { InfoTip } from "@/components/info-tip";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useRun } from "@/components/use-run";
import { cn } from "@/lib/utils";

/** Phần dùng chung của Đọc hộ chiếu và Đọc vé (docs/PASSPORT.md): lấy file từ Drive / tải lên, hàng đợi đọc, xem ảnh, đọc lại */

const KIND: Record<DocKind, { path: string; empty: string; upload: string }> = {
  passport: { path: "passports", empty: "Không thấy trang hộ chiếu trong file", upload: "Ảnh hoặc PDF hộ chiếu" },
  ticket: { path: "tickets", empty: "Không thấy chuyến bay đi / đến Việt Nam trong file", upload: "Ảnh hoặc PDF vé máy bay" },
};

export interface ScanItem { key: string; name: string; file?: File; driveId?: string; folderId?: string; fileKey?: string; state: "wait" | "reading" | "done" | "error"; error?: string; url?: string; pdf?: boolean }
type DriveState = Awaited<ReturnType<typeof loadDocFolder>>;

const PARALLEL = 4;
const MAX_BYTES = 4 * 1024 * 1024;

/** Thu nhỏ ảnh điện thoại trước khi gửi (Vercel nhận tối đa 4,5 MB). Trình duyệt không mở được thì gửi nguyên, server báo lỗi */
async function shrink(file: File): Promise<Blob> {
  if (!file.type.startsWith("image/")) return file;
  try {
    const bmp = await createImageBitmap(file, { imageOrientation: "from-image" });
    const k = Math.min(1, 2000 / Math.max(bmp.width, bmp.height));
    const c = document.createElement("canvas");
    c.width = Math.round(bmp.width * k);
    c.height = Math.round(bmp.height * k);
    c.getContext("2d")!.drawImage(bmp, 0, 0, c.width, c.height);
    bmp.close();
    return (await new Promise<Blob | null>((ok) => c.toBlob(ok, "image/jpeg", 0.9))) ?? file;
  } catch {
    return file;
  }
}

/**
 * Hàng đợi đọc file, giữ ngoài hộp thoại: lỡ đóng thì mở lại vẫn còn, không phải trả tiền đọc lần nữa.
 * `put` ghép kết quả mới đọc của một file vào danh sách (đọc lại thì thay kết quả cũ của file đó); `owns` = dòng này có lấy từ file đó không.
 */
export function useDocScan<Raw, Row>({ bookingId, kind, put, owns }: { bookingId: string; kind: DocKind; put: (rows: Row[], item: string, fresh: Raw[], nextKey: () => string) => Row[]; owns: (row: Row, item: string) => boolean }) {
  const [items, setItems] = useState<ScanItem[]>([]);
  const [rows, setRows] = useState<Row[]>([]);
  const [drive, setDrive] = useState<DriveState>();
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const queue = useRef<ScanItem[]>([]);
  const running = useRef(0);
  const seq = useRef(0);
  const patch = (key: string, p: Partial<ScanItem>) => setItems((xs) => xs.map((x) => (x.key === key ? { ...x, ...p } : x)));

  async function read(it: ScanItem) {
    patch(it.key, { state: "reading", error: undefined });
    try {
      const body = new FormData();
      if (it.driveId) { body.set("driveId", it.driveId); if (it.folderId) body.set("folderId", it.folderId); }
      else {
        const blob = await shrink(it.file!);
        if (blob.size > MAX_BYTES) throw new Error("File lớn hơn 4 MB");
        body.set("file", blob, it.name);
      }
      const res = await fetch(`/api/bookings/${bookingId}/${KIND[kind].path}`, { method: "POST", body });
      if (res.redirected || res.status === 401) throw new Error("Hết phiên đăng nhập, đăng nhập lại ở tab mới rồi bấm Thử lại");
      const j = (await res.json().catch(() => ({ error: "Không đọc được, thử lại" }))) as { rows?: Raw[]; preview?: string; error?: string };
      if (!j.rows) throw new Error(j.error ?? "Không đọc được, thử lại");
      if (!j.rows.length) return patch(it.key, { state: "error", error: KIND[kind].empty, url: j.preview ?? it.url });
      patch(it.key, { state: "done", url: j.preview ?? it.url });
      const keys = j.rows.map(() => `${it.key}-${++seq.current}`);
      setRows((xs) => { let n = 0; return put(xs, it.key, j.rows!, () => keys[n++]); });
    } catch (e) {
      patch(it.key, { state: "error", error: e instanceof TypeError ? "Mất kết nối, thử lại" : (e as Error).message });
    }
  }
  function pump() {
    while (running.current < PARALLEL && queue.current.length) {
      const it = queue.current.shift()!;
      running.current++;
      void read(it).finally(() => { running.current--; pump(); });
    }
  }
  function add(list: Omit<ScanItem, "key" | "state">[]) {
    const xs = list.map((x): ScanItem => ({ ...x, key: `f${++seq.current}`, state: "wait" }));
    setItems((old) => [...old, ...xs]);
    queue.current.push(...xs);
    pump();
  }
  const upload = (files: FileList | null) => files?.length && add([...files].map((file) => ({ name: file.name, file, pdf: file.type === "application/pdf", url: URL.createObjectURL(file) })));
  const retry = (it: ScanItem) => { patch(it.key, { state: "wait" }); queue.current.push(it); pump(); };
  /** Bỏ file lỗi; file đọc lại bị lỗi mà còn kết quả lần trước thì giữ kết quả đó */
  const drop = (key: string) => (rows.some((r) => owns(r, key)) ? patch(key, { state: "done", error: undefined }) : setItems((xs) => xs.filter((y) => y.key !== key)));
  /** Đã lưu xong: lần sau mở là phiên mới */
  const reset = () => {
    items.forEach((x) => x.url?.startsWith("blob:") && URL.revokeObjectURL(x.url));
    setItems([]);
    setRows([]);
    setDrive(undefined);
    setPicked(new Set());
  };
  const busy = items.filter((x) => x.state === "wait" || x.state === "reading").length;
  return { bookingId, kind, items, rows, setRows, add, upload, retry, drop, reset, busy, drive, setDrive, picked, setPicked };
}
export type DocScan = Omit<ReturnType<typeof useDocScan<unknown, unknown>>, "rows" | "setRows">;

/** Chọn file (Drive · tải lên) + tình trạng đang đọc / file lỗi */
export function ScanSources({ scan }: { scan: DocScan }) {
  const picker = useRef<HTMLInputElement>(null);
  const { items, add, upload, busy } = scan;
  return (
    <>
      <div className="grid gap-3 md:grid-cols-2">
        <DriveBox scan={scan} onPick={(files) => add(files.filter((f) => !items.some((x) => x.driveId === f.id)).map((f) => ({ name: f.name, driveId: f.id, folderId: f.folderId, fileKey: f.key, pdf: /\.pdf$/i.test(f.name) })))} />
        <div
          className="flex flex-col items-center justify-center gap-2 rounded-md border border-dashed p-4 text-sm"
          onDragOver={(e) => e.preventDefault()}
          onDrop={(e) => { e.preventDefault(); upload(e.dataTransfer.files); }}
        >
          <input ref={picker} type="file" multiple accept="image/*,application/pdf" className="hidden" aria-label={KIND[scan.kind].upload} onChange={(e) => { upload(e.target.files); e.target.value = ""; }} />
          <Button type="button" variant="outline" size="sm" onClick={() => picker.current?.click()}><Upload /> Tải ảnh / PDF</Button>
          <span className="text-xs text-muted-foreground max-sm:hidden">hoặc kéo thả vào đây</span>
        </div>
      </div>
      {busy > 0 && <p className="flex items-center gap-2 text-sm" role="status"><Loader2 className="size-4 animate-spin" /> Đang đọc {busy} file</p>}
      {items.filter((x) => x.state === "error").map((x) => (
        <div key={x.key} className="flex items-center gap-2 rounded-md border border-destructive/40 px-3 py-1.5 text-sm">
          <span className="min-w-0 flex-1"><b className="font-medium break-all">{x.name}</b>: <span className="text-destructive">{x.error}</span></span>
          <Button type="button" variant="ghost" size="sm" onClick={() => scan.retry(x)}><RotateCcw /> Thử lại</Button>
          <Button type="button" variant="ghost" size="icon" className="size-7" aria-label={`Bỏ ${x.name}`} onClick={() => scan.drop(x.key)}><X className="size-4" /></Button>
        </div>
      ))}
    </>
  );
}

/** Ảnh đã đọc (bấm để phóng to), hoặc link mở PDF: file tải lên mở tại chỗ, file Drive mở trên Drive */
export function DocPreview({ it, alt, big, onBig }: { it?: ScanItem; alt: string; big: boolean; onBig: (v: boolean) => void }) {
  if (!it) return null;
  const href = it.pdf ? (it.driveId ? `https://drive.google.com/file/d/${it.driveId}/view` : it.url) : undefined;
  if (it.pdf || !it.url) return (
    <a href={href} target="_blank" rel="noreferrer" className="flex min-h-16 items-center justify-center gap-2 rounded border p-2 text-sm break-all underline"><FileText className="size-4 shrink-0" /> {it.name} {it.driveId && <ExternalLink className="size-3.5 shrink-0" />}</a>
  );
  return (
    <button type="button" onClick={() => onBig(!big)} aria-label={big ? "Thu nhỏ ảnh" : "Phóng to ảnh"} className={big ? "cursor-zoom-out" : "cursor-zoom-in"}>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={it.url} alt={alt} className={cn("w-full rounded border bg-muted object-contain", !big && "max-h-56")} />
    </button>
  );
}

export function RereadButton({ its, scan }: { its: ScanItem[]; scan: DocScan }) {
  const busy = its.some((x) => x.state === "wait" || x.state === "reading");
  return <Button type="button" variant="ghost" size="sm" className="ml-auto" disabled={busy || !its.length} onClick={() => its.forEach(scan.retry)}>{busy ? <Loader2 className="animate-spin" /> : <RotateCcw />} Đọc lại</Button>;
}

/** Thư mục Drive của tour: app tìm theo code tour, không thấy thì dán link */
function DriveBox({ scan, onPick }: { scan: DocScan; onPick: (files: { id: string; name: string; key: string; folderId: string }[]) => void }) {
  const [pending, start] = useRun();
  const [term, setTerm] = useState("");
  const [find, setFind] = useState(false);
  const { drive: res, setDrive: setRes, picked: on, setPicked: setOn } = scan;
  const load = (by?: { link?: string; name?: string }) => start(async () => {
    const r = await loadDocFolder(scan.bookingId, scan.kind, by);
    setRes(r);
    if (r.folders?.length) setFind(false);
    setOn(new Set(r.folders?.flatMap((f) => f.files.filter((x) => x.pick).map((x) => x.id))));
  });
  const choice = res?.choice;
  const files = res?.folders?.flatMap((f) => f.files.map((x) => ({ ...x, folderId: f.id }))) ?? [];
  const picked = files.filter((f) => on.has(f.id));
  return (
    <div className="grid content-start gap-2 rounded-md border p-3 text-sm">
      {!res?.folders?.length && (
        <Button type="button" variant="outline" size="sm" className="justify-self-start" disabled={pending} onClick={() => load()}>{pending ? <Loader2 className="animate-spin" /> : <ScanLine />} Lấy từ Google Drive</Button>
      )}
      {res?.off && <p className="text-amber-700 dark:text-amber-300">App chưa nối Google Drive (Quản trị › Tích hợp).</p>}
      {res?.error && <p className="text-destructive">{res.error}</p>}
      {res?.folders?.length === 0 && <p className="text-amber-700 dark:text-amber-300">{choice?.by === "name" ? (choice.list.length ? `Thư mục có “${choice.name}”` : `Không thấy thư mục nào có “${choice.name}”.`) : `Không thấy thư mục mang code tour này${choice?.list.length ? ". Gần giống:" : "."}`}</p>}
      {!!choice?.list.length && (
        <ul className="max-h-48 divide-y overflow-y-auto rounded-md border">
          {choice.list.map((f) => (
            <li key={f.id} className="flex items-center gap-2 px-2 py-1">
              <span className="min-w-0 flex-1 break-all">{f.name}</span>
              <Button type="button" variant="ghost" size="sm" className="h-7 shrink-0" disabled={pending} aria-label={`Chọn ${f.name}`} onClick={() => load({ link: f.id })}>Chọn</Button>
            </li>
          ))}
        </ul>
      )}
      {!!choice?.others && <p className="text-xs text-muted-foreground">Không hiện {choice.others} thư mục của booking khác.</p>}
      {res && !res.off && (!files.length || find) && (
        <form className="flex items-center gap-2" onSubmit={(e) => { e.preventDefault(); const s = term.trim(); if (s) load(/[/=]/.test(s) ? { link: s } : { name: s }); }}>
          <Input aria-label="Tên hoặc link thư mục Drive" placeholder="Tên hoặc link thư mục" className="h-8" value={term} onChange={(e) => setTerm(e.target.value)} />
          <Button type="submit" size="sm" variant="outline" disabled={pending || !term.trim()}>{pending ? <Loader2 className="animate-spin" /> : null} Tìm</Button>
          <InfoTip>Gõ đủ tên khách hoặc một chữ trong tên thư mục (Drive không tìm theo chữ gõ dở), hoặc dán link thư mục.</InfoTip>
        </form>
      )}
      {res?.folders?.map((f, i) => (
        <div key={i} className="min-w-0">
          <div className="font-medium break-all">{f.name}</div>
          {f.noCode && <p className="text-amber-700 dark:text-amber-300">Tên thư mục không có code tour này, kiểm tra đúng đoàn.</p>}
          {f.files.length === 0 && <p className="text-muted-foreground">Không có ảnh / PDF.</p>}
          <div className="max-h-40 overflow-y-auto">
            {f.files.map((x) => {
              const it = scan.items.find((y) => y.driveId === x.id);
              const busy = it?.state === "wait" || it?.state === "reading";
              // Đã đọc / đã lưu: không còn ô tick, đọc nữa thì bấm Đọc lại
              if (busy || it?.state === "done" || (x.saved && !it)) return (
                <div key={x.id} className="flex items-center gap-2 py-0.5">
                  <Check className={cn("size-4 shrink-0 text-emerald-700 dark:text-emerald-300", busy && "invisible")} />
                  <span className="min-w-0 flex-1 break-all">{x.folder && <span className="text-muted-foreground">{x.folder} / </span>}{x.name}<span className="text-muted-foreground"> · {busy ? "Đang đọc" : it ? "Đã đọc" : "Đã lưu"}</span></span>
                  <Button type="button" variant="ghost" size="sm" className="h-6 shrink-0 px-2" disabled={busy} aria-label={`Đọc lại ${x.name}`} onClick={() => (it ? scan.retry(it) : onPick([{ ...x, folderId: f.id }]))}><RotateCcw /> Đọc lại</Button>
                </div>
              );
              return <label key={x.id} className="flex items-start gap-2 py-0.5">
                <input type="checkbox" className="mt-0.5 size-4 shrink-0" checked={on.has(x.id)} onChange={(e) => setOn((s) => { const n = new Set(s); if (e.target.checked) n.add(x.id); else n.delete(x.id); return n; })} />
                <span className="min-w-0 break-all">{x.folder && <span className="text-muted-foreground">{x.folder} / </span>}{x.name}</span>
              </label>;
            })}
          </div>
        </div>
      ))}
      {files.length > 0 && !find && <Button type="button" variant="link" size="sm" className="h-auto justify-self-start p-0" onClick={() => setFind(true)}>Thư mục khác</Button>}
      {files.some((f) => !f.saved && !scan.items.some((x) => x.driveId === f.id)) && <Button type="button" size="sm" className="justify-self-start" disabled={!picked.length} onClick={() => { onPick(picked); setOn(new Set()); }}>Đọc {picked.length || ""} file</Button>}
    </div>
  );
}
