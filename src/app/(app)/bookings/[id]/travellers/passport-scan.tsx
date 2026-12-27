"use client";

import { useRef, useState } from "react";
import { Check, FileText, Loader2, RotateCcw, ScanLine, Upload, X } from "lucide-react";
import { toast } from "sonner";
import { savePassports } from "@/app/actions/bookings";
import { loadPassportFolder } from "@/app/actions/passports";
import { NativeSelect } from "@/components/form-field";
import { InfoTip } from "@/components/info-tip";
import { NationalitySelect } from "@/components/nationality-select";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { useRun } from "@/components/use-run";
import { addMonths, PASSPORT_MIN_MONTHS, passportExpiring } from "@/lib/domain/ops";
import { fmtDate } from "@/lib/domain/dates";
import { matchTraveller, type PassportField, type ScannedPassport } from "@/lib/domain/passport";
import type { Traveller } from "@/lib/domain/types";
import { cn } from "@/lib/utils";

type Known = Pick<Traveller, "id" | "name" | "dob" | "passportNo">;
interface Item { key: string; name: string; file?: File; driveId?: string; folderId?: string; fileKey?: string; state: "wait" | "reading" | "done" | "error"; error?: string; url?: string; pdf?: boolean }
interface Row extends ScannedPassport { key: string; item: string; on: boolean; travellerId: string }

type DriveState = Awaited<ReturnType<typeof loadPassportFolder>>;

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

/** Đọc hộ chiếu (docs/PASSPORT.md): ảnh từ Drive theo code tour hoặc tải lên → AI đọc → người xem lại → lưu vào danh sách đoàn */
export function PassportScanDialog({ bookingId, existing, pax, startDate }: { bookingId: string; existing: Known[]; pax: number; startDate: string }) {
  const [open, setOpen] = useState(false);
  // Kết quả nằm ngoài hộp thoại: lỡ đóng thì mở lại vẫn còn, không phải trả tiền đọc lần nữa
  const scan = useScan(bookingId, existing);
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild><Button variant="outline" size="sm"><ScanLine /> Đọc hộ chiếu{scan.rows.length > 0 && ` (${scan.rows.length} chưa lưu)`}</Button></DialogTrigger>
      <DialogContent className="max-h-[92svh] overflow-y-auto sm:max-w-5xl" onInteractOutside={(e) => e.preventDefault()}>
        <DialogHeader>
          <DialogTitle className="flex items-center">Đọc hộ chiếu<InfoTip>Ảnh được gửi sang Claude API để đọc, app không lưu ảnh. Số hộ chiếu, ngày sinh, ngày hết hạn được kiểm bằng mã MRZ; ô vàng là ô cần xem lại. Bấm Lưu mới ghi vào danh sách đoàn.</InfoTip></DialogTitle>
        </DialogHeader>
        <Scan scan={scan} bookingId={bookingId} existing={existing} pax={pax} startDate={startDate} close={() => setOpen(false)} />
      </DialogContent>
    </Dialog>
  );
}

function useScan(bookingId: string, existing: Known[]) {
  const [items, setItems] = useState<Item[]>([]);
  const [rows, setRows] = useState<Row[]>([]);
  const [drive, setDrive] = useState<DriveState>();
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const queue = useRef<Item[]>([]);
  const running = useRef(0);
  const seq = useRef(0);

  const patch = (key: string, p: Partial<Item>) => setItems((xs) => xs.map((x) => (x.key === key ? { ...x, ...p } : x)));
  const edit = (key: string, p: Partial<Row>, field?: PassportField) =>
    setRows((xs) => xs.map((x) => (x.key === key ? { ...x, ...p, issues: field ? { ...x.issues, [field]: undefined } : x.issues } : x)));

  async function read(it: Item) {
    patch(it.key, { state: "reading", error: undefined });
    try {
      const body = new FormData();
      if (it.driveId) { body.set("driveId", it.driveId); if (it.folderId) body.set("folderId", it.folderId); }
      else {
        const blob = await shrink(it.file!);
        if (blob.size > MAX_BYTES) throw new Error("File lớn hơn 4 MB");
        body.set("file", blob, it.name);
      }
      const res = await fetch(`/api/bookings/${bookingId}/passports`, { method: "POST", body });
      if (res.redirected || res.status === 401) throw new Error("Hết phiên đăng nhập, đăng nhập lại ở tab mới rồi bấm Thử lại");
      const j = (await res.json().catch(() => ({ error: "Không đọc được, thử lại" }))) as { rows?: ScannedPassport[]; preview?: string; error?: string };
      if (!j.rows) throw new Error(j.error ?? "Không đọc được, thử lại");
      if (!j.rows.length) return patch(it.key, { state: "error", error: "Không thấy trang hộ chiếu trong file", url: j.preview ?? it.url });
      patch(it.key, { state: "done", url: j.preview ?? it.url });
      setRows((xs) => {
        // Đọc lại: kết quả mới thay đúng chỗ kết quả cũ của file này
        const at = xs.findIndex((x) => x.item === it.key);
        const out = xs.filter((x) => x.item !== it.key), fresh: Row[] = [];
        j.rows!.forEach((r) => {
          const all = [...out, ...fresh];
          const dup = !!r.passportNo && all.some((x) => x.passportNo === r.passportNo);
          const hit = matchTraveller(r, existing);
          // Khách đã được hộ chiếu khác ghép thì để người dùng chọn
          const travellerId = hit && !all.some((x) => x.on && x.travellerId === hit.id) ? hit.id : "";
          fresh.push({ ...r, key: `${it.key}-${++seq.current}`, item: it.key, on: !dup, travellerId });
        });
        out.splice(at < 0 ? out.length : at, 0, ...fresh);
        return out;
      });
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
  function add(list: Omit<Item, "key" | "state">[]) {
    const xs = list.map((x): Item => ({ ...x, key: `f${++seq.current}`, state: "wait" }));
    setItems((old) => [...old, ...xs]);
    queue.current.push(...xs);
    pump();
  }
  const upload = (files: FileList | null) => files?.length && add([...files].map((file) => ({ name: file.name, file, pdf: file.type === "application/pdf", url: URL.createObjectURL(file) })));

  const retry = (it: Item) => { patch(it.key, { state: "wait" }); queue.current.push(it); pump(); };
  /** Bỏ file lỗi; file đọc lại bị lỗi mà còn kết quả lần trước thì giữ kết quả đó */
  const drop = (key: string) => (rows.some((r) => r.item === key) ? patch(key, { state: "done", error: undefined }) : setItems((xs) => xs.filter((y) => y.key !== key)));
  /** Đã lưu xong: lần sau mở là phiên mới */
  const reset = () => {
    items.forEach((x) => x.url?.startsWith("blob:") && URL.revokeObjectURL(x.url));
    setItems([]);
    setRows([]);
    setDrive(undefined);
    setPicked(new Set());
  };
  return { items, rows, edit, add, upload, retry, drop, reset, drive, setDrive, picked, setPicked };
}

function Scan({ scan, bookingId, existing, pax, startDate, close }: { scan: ReturnType<typeof useScan>; bookingId: string; existing: Known[]; pax: number; startDate: string; close: () => void }) {
  const { items, rows, edit, add, upload } = scan;
  const [saving, save] = useRun();
  const picker = useRef<HTMLInputElement>(null);
  const chosen = rows.filter((r) => r.on);
  /** File Drive đã lưu hết: mọi hộ chiếu trong đó được chọn, hoặc trùng số với hộ chiếu được chọn */
  const doneFiles = () => items.filter((x) => x.fileKey && x.state === "done" && rows.filter((r) => r.item === x.key).every((r) => r.on || (!!r.passportNo && chosen.some((c) => c.passportNo === r.passportNo)))).map((x) => x.fileKey!);
  const busy = items.filter((x) => x.state === "wait" || x.state === "reading").length;
  const failed = items.filter((x) => x.state === "error");
  const taken = (r: Row) => !!r.travellerId && chosen.some((x) => x.key !== r.key && x.travellerId === r.travellerId);
  const sameNo = (r: Row) => !!r.passportNo && chosen.some((x) => x.key !== r.key && x.passportNo === r.passportNo);
  const blocked = chosen.some((r) => r.name.trim().length < 2 || taken(r) || sameNo(r));
  const total = existing.length + chosen.filter((r) => !r.travellerId).length;

  return (
    <>
      <div className="grid gap-3 md:grid-cols-2">
        <DriveBox bookingId={bookingId} scan={scan} onPick={(files) => add(files.filter((f) => !items.some((x) => x.driveId === f.id)).map((f) => ({ name: f.name, driveId: f.id, folderId: f.folderId, fileKey: f.key, pdf: /\.pdf$/i.test(f.name) })))} />
        <div
          className="flex flex-col items-center justify-center gap-2 rounded-md border border-dashed p-4 text-sm"
          onDragOver={(e) => e.preventDefault()}
          onDrop={(e) => { e.preventDefault(); upload(e.dataTransfer.files); }}
        >
          <input ref={picker} type="file" multiple accept="image/*,application/pdf" className="hidden" aria-label="Ảnh hoặc PDF hộ chiếu" onChange={(e) => { upload(e.target.files); e.target.value = ""; }} />
          <Button type="button" variant="outline" size="sm" onClick={() => picker.current?.click()}><Upload /> Tải ảnh / PDF</Button>
          <span className="text-xs text-muted-foreground max-sm:hidden">hoặc kéo thả vào đây</span>
        </div>
      </div>

      {busy > 0 && <p className="flex items-center gap-2 text-sm" role="status"><Loader2 className="size-4 animate-spin" /> Đang đọc {busy} file</p>}
      {failed.map((x) => (
        <div key={x.key} className="flex items-center gap-2 rounded-md border border-destructive/40 px-3 py-1.5 text-sm">
          <span className="min-w-0 flex-1"><b className="font-medium break-all">{x.name}</b>: <span className="text-destructive">{x.error}</span></span>
          <Button type="button" variant="ghost" size="sm" onClick={() => scan.retry(x)}><RotateCcw /> Thử lại</Button>
          <Button type="button" variant="ghost" size="icon" className="size-7" aria-label={`Bỏ ${x.name}`} onClick={() => scan.drop(x.key)}><X className="size-4" /></Button>
        </div>
      ))}

      {rows.map((r) => {
        const it = items.find((x) => x.key === r.item);
        return (
          <PassportCard key={r.key} r={r} it={it} existing={existing} startDate={startDate} edit={(p, f) => edit(r.key, p, f)} reread={() => it && scan.retry(it)}
            clash={!r.on ? undefined : sameNo(r) ? "Trùng số hộ chiếu với một ảnh khác" : taken(r) ? "Khách này đã ghép với hộ chiếu khác" : undefined} />
        );
      })}

      {rows.length > 0 && <DialogFooter className="sticky -bottom-4 -mx-4 -mb-4 items-center border-t bg-background px-4 py-3">
        <span className={cn("text-sm sm:mr-auto", total !== pax && "text-amber-700 dark:text-amber-300")}>Danh sách sau khi lưu: {total}/{pax} khách</span>
        <Button disabled={saving || busy > 0 || !chosen.length || blocked} onClick={() => save(async () => {
          const res = await savePassports(bookingId, chosen.map(({ name, sex, dob, passportNo, passportExpiry, nationality, travellerId, item }) => ({ name, sex, dob, passportNo, passportExpiry, nationality, travellerId: travellerId || undefined, file: items.find((x) => x.key === item)?.fileKey })), doneFiles());
          if (res.error) return void toast.error(res.error);
          toast.success([res.added && `Đã thêm ${res.added} khách`, res.updated && `Đã cập nhật ${res.updated} khách`].filter(Boolean).join(", ") || "Không có gì thay đổi");
          if (res.skipped?.length) toast.warning(`Bỏ qua ${res.skipped.join(", ")}: số hộ chiếu đã có trong đoàn, hoặc khách vừa bị xoá`);
          scan.reset();
          close();
        })}>{saving ? "Đang lưu…" : `Lưu ${chosen.length || ""} khách`}</Button>
      </DialogFooter>}
    </>
  );
}

function PassportCard({ r, it, existing, startDate, edit, reread, clash }: { r: Row; it?: Item; existing: Known[]; startDate: string; edit: (p: Partial<Row>, field?: PassportField) => void; reread: () => void; clash?: string }) {
  const [big, setBig] = useState(false);
  const short = passportExpiring([r], startDate).length > 0;
  const field = (k: PassportField, label: string, input: React.ReactNode, note?: string) => (
    <div className="grid content-start gap-1">
      <label htmlFor={`${r.key}-${k}`} className="text-xs text-muted-foreground">{label}</label>
      {input}
      {(r.issues[k] || note) && <span className="text-xs text-amber-700 dark:text-amber-300">{r.issues[k] ?? note}</span>}
    </div>
  );
  const warn = (k: PassportField) => (r.issues[k] ? "border-amber-500 bg-amber-50 dark:bg-amber-950/40" : undefined);
  const text = (k: "name" | "passportNo", upper = true) => (
    <Input id={`${r.key}-${k}`} value={r[k] ?? ""} className={cn("h-8", upper && "uppercase", k === "passportNo" && "font-mono", warn(k))} onChange={(e) => edit({ [k]: e.target.value.toUpperCase() }, k)} />
  );
  const day = (k: "dob" | "passportExpiry") => <Input id={`${r.key}-${k}`} type="date" value={r[k] ?? ""} className={cn("h-8", warn(k))} onChange={(e) => edit({ [k]: e.target.value || undefined }, k)} />;
  return (
    <div className={cn("grid gap-3 rounded-md border p-3", !big && "md:grid-cols-[18rem_1fr]", !r.on && "opacity-60")}>
      {it?.pdf ? (
        it.url
          ? <a href={it.url} target="_blank" rel="noreferrer" className="flex h-24 items-center justify-center gap-2 rounded border text-sm underline"><FileText className="size-4" /> {it.name}</a>
          : <span className="flex h-24 items-center justify-center gap-2 rounded border p-2 text-sm break-all"><FileText className="size-4 shrink-0" /> {it.name}</span>
      ) : (
        <button type="button" onClick={() => setBig(!big)} aria-label={big ? "Thu nhỏ ảnh" : "Phóng to ảnh"} className={big ? "cursor-zoom-out" : "cursor-zoom-in"}>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={it?.url} alt={`Hộ chiếu ${r.name}`} className={cn("w-full rounded border bg-muted object-contain", !big && "max-h-56")} />
        </button>
      )}
      <div className="grid content-start gap-3 sm:grid-cols-6">
        <div className="flex flex-wrap items-center gap-2 sm:col-span-6">
          <label className="flex items-center gap-2 text-sm font-medium"><input type="checkbox" className="size-4" checked={r.on} onChange={(e) => edit({ on: e.target.checked })} /> Lưu</label>
          <NativeSelect aria-label="Khách trong đoàn" className="h-8 w-auto max-w-full" value={r.travellerId} onChange={(e) => edit({ travellerId: e.target.value })}>
            <option value="">Khách mới</option>
            {existing.map((t) => <option key={t.id} value={t.id}>Cập nhật: {t.name}</option>)}
          </NativeSelect>
          {clash && <span className="text-xs text-destructive">{clash}</span>}
          <Button type="button" variant="ghost" size="sm" className="ml-auto" disabled={it?.state !== "done"} onClick={reread}>{it?.state === "wait" || it?.state === "reading" ? <Loader2 className="animate-spin" /> : <RotateCcw />} Đọc lại</Button>
        </div>
        <div className="sm:col-span-4">{field("name", "Họ tên", text("name"))}</div>
        <div className="sm:col-span-2">{field("sex", "Giới tính", (
          <NativeSelect id={`${r.key}-sex`} className={cn("h-8", warn("sex"))} value={r.sex ?? ""} onChange={(e) => edit({ sex: (e.target.value || undefined) as Row["sex"] }, "sex")}><option value="">—</option><option value="F">Nữ</option><option value="M">Nam</option></NativeSelect>
        ))}</div>
        <div className="sm:col-span-2">{field("passportNo", "Số hộ chiếu", text("passportNo"))}</div>
        <div className="sm:col-span-2">{field("dob", "Ngày sinh", day("dob"))}</div>
        <div className="sm:col-span-2">{field("passportExpiry", "Hết hạn", day("passportExpiry"), short ? `Hết hạn trước ${fmtDate(addMonths(startDate, PASSPORT_MIN_MONTHS))}` : undefined)}</div>
        <div className="sm:col-span-6">{field("nationality", "Quốc tịch", <NationalitySelect id={`${r.key}-nationality`} defaultValue={r.nationality} onChange={(v) => edit({ nationality: v || undefined }, "nationality")} />)}</div>
      </div>
    </div>
  );
}

/** Thư mục Drive của tour: app tìm theo code tour, không thấy thì dán link */
function DriveBox({ bookingId, scan, onPick }: { bookingId: string; scan: ReturnType<typeof useScan>; onPick: (files: { id: string; name: string; key: string; folderId: string }[]) => void }) {
  const [pending, start] = useRun();
  const [term, setTerm] = useState("");
  const [find, setFind] = useState(false);
  const { drive: res, setDrive: setRes, picked: on, setPicked: setOn } = scan;
  const load = (by?: { link?: string; name?: string }) => start(async () => {
    const r = await loadPassportFolder(bookingId, by);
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
