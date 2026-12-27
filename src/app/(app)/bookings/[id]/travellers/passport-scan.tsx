"use client";

import { useState } from "react";
import { ScanLine } from "lucide-react";
import { toast } from "sonner";
import { savePassports } from "@/app/actions/bookings";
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
import { DocPreview, RereadButton, ScanSources, useDocScan, type DocScan, type ScanItem } from "./doc-scan";

type Known = Pick<Traveller, "id" | "name" | "dob" | "passportNo">;
interface Row extends ScannedPassport { key: string; item: string; on: boolean; travellerId: string }

/** Đọc hộ chiếu (docs/PASSPORT.md): ảnh từ Drive theo code tour hoặc tải lên → AI đọc → người xem lại → lưu vào danh sách đoàn */
export function PassportScanDialog({ bookingId, existing, pax, startDate }: { bookingId: string; existing: Known[]; pax: number; startDate: string }) {
  const [open, setOpen] = useState(false);
  const [saving, save] = useRun();
  const scan = useDocScan<ScannedPassport, Row>({
    bookingId, kind: "passport", owns: (r, item) => r.item === item,
    put: (xs, item, raw, nextKey) => {
      // Đọc lại: kết quả mới thay đúng chỗ kết quả cũ của file này
      const at = xs.findIndex((x) => x.item === item), out = xs.filter((x) => x.item !== item), fresh: Row[] = [];
      for (const r of raw) {
        const all = [...out, ...fresh];
        const dup = !!r.passportNo && all.some((x) => x.passportNo === r.passportNo);
        const hit = matchTraveller(r, existing);
        // Khách đã được hộ chiếu khác ghép thì để người dùng chọn
        const travellerId = hit && !all.some((x) => x.on && x.travellerId === hit.id) ? hit.id : "";
        fresh.push({ ...r, key: nextKey(), item, on: !dup, travellerId });
      }
      out.splice(at < 0 ? out.length : at, 0, ...fresh);
      return out;
    },
  });
  const { items, rows, busy } = scan;
  const edit = (key: string, p: Partial<Row>, field?: PassportField) =>
    scan.setRows((xs) => xs.map((x) => (x.key === key ? { ...x, ...p, issues: field ? { ...x.issues, [field]: undefined } : x.issues } : x)));
  const chosen = rows.filter((r) => r.on);
  /** File Drive đã lưu hết: mọi hộ chiếu trong đó được chọn, hoặc trùng số với hộ chiếu được chọn */
  const doneFiles = () => items.filter((x) => x.fileKey && x.state === "done" && rows.filter((r) => r.item === x.key).every((r) => r.on || (!!r.passportNo && chosen.some((c) => c.passportNo === r.passportNo)))).map((x) => x.fileKey!);
  const taken = (r: Row) => !!r.travellerId && chosen.some((x) => x.key !== r.key && x.travellerId === r.travellerId);
  const sameNo = (r: Row) => !!r.passportNo && chosen.some((x) => x.key !== r.key && x.passportNo === r.passportNo);
  const blocked = chosen.some((r) => r.name.trim().length < 2 || taken(r) || sameNo(r));
  const total = existing.length + chosen.filter((r) => !r.travellerId).length;

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild><Button variant="outline" size="sm"><ScanLine /> Đọc hộ chiếu{rows.length > 0 && ` (${rows.length} chưa lưu)`}</Button></DialogTrigger>
      <DialogContent className="max-h-[92svh] overflow-y-auto sm:max-w-5xl" onInteractOutside={(e) => e.preventDefault()}>
        <DialogHeader>
          <DialogTitle className="flex items-center">Đọc hộ chiếu<InfoTip>Ảnh được gửi sang Claude API để đọc, app không lưu ảnh. Số hộ chiếu, ngày sinh, ngày hết hạn được kiểm bằng mã MRZ; ô vàng là ô cần xem lại. Bấm Lưu mới ghi vào danh sách đoàn.</InfoTip></DialogTitle>
        </DialogHeader>
        <ScanSources scan={scan} />
        {rows.map((r) => (
          <PassportCard key={r.key} r={r} it={items.find((x) => x.key === r.item)} existing={existing} startDate={startDate} edit={(p, f) => edit(r.key, p, f)} scan={scan}
            clash={!r.on ? undefined : sameNo(r) ? "Trùng số hộ chiếu với một ảnh khác" : taken(r) ? "Khách này đã ghép với hộ chiếu khác" : undefined} />
        ))}
        {rows.length > 0 && <DialogFooter className="sticky -bottom-4 -mx-4 -mb-4 items-center border-t bg-background px-4 py-3">
          <span className={cn("text-sm sm:mr-auto", total !== pax && "text-amber-700 dark:text-amber-300")}>Danh sách sau khi lưu: {total}/{pax} khách</span>
          <Button disabled={saving || busy > 0 || !chosen.length || blocked} onClick={() => save(async () => {
            const res = await savePassports(bookingId, chosen.map(({ name, sex, dob, passportNo, passportIssued, passportExpiry, nationality, travellerId, item }) => ({ name, sex, dob, passportNo, passportIssued, passportExpiry, nationality, travellerId: travellerId || undefined, file: items.find((x) => x.key === item)?.fileKey })), doneFiles());
            if (res.error) return void toast.error(res.error);
            toast.success([res.added && `Đã thêm ${res.added} khách`, res.updated && `Đã cập nhật ${res.updated} khách`].filter(Boolean).join(", ") || "Không có gì thay đổi");
            if (res.skipped?.length) toast.warning(`Bỏ qua ${res.skipped.join(", ")}: số hộ chiếu đã có trong đoàn, hoặc khách vừa bị xoá`);
            scan.reset();
            setOpen(false);
          })}>{saving ? "Đang lưu…" : `Lưu ${chosen.length || ""} khách`}</Button>
        </DialogFooter>}
      </DialogContent>
    </Dialog>
  );
}

function PassportCard({ r, it, existing, startDate, edit, scan, clash }: { r: Row; it?: ScanItem; existing: Known[]; startDate: string; edit: (p: Partial<Row>, field?: PassportField) => void; scan: DocScan; clash?: string }) {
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
  const day = (k: "dob" | "passportIssued" | "passportExpiry") => <Input id={`${r.key}-${k}`} type="date" value={r[k] ?? ""} className={cn("h-8", warn(k))} onChange={(e) => edit({ [k]: e.target.value || undefined }, k)} />;
  return (
    <div className={cn("grid gap-3 rounded-md border p-3", !big && "md:grid-cols-[18rem_1fr]", !r.on && "opacity-60")}>
      <DocPreview it={it} alt={`Hộ chiếu ${r.name}`} big={big} onBig={setBig} />
      <div className="grid content-start gap-3 sm:grid-cols-6">
        <div className="flex flex-wrap items-center gap-2 sm:col-span-6">
          <label className="flex items-center gap-2 text-sm font-medium"><input type="checkbox" className="size-4" checked={r.on} onChange={(e) => edit({ on: e.target.checked })} /> Lưu</label>
          <NativeSelect aria-label="Khách trong đoàn" className="h-8 w-auto max-w-full" value={r.travellerId} onChange={(e) => edit({ travellerId: e.target.value })}>
            <option value="">Khách mới</option>
            {existing.map((t) => <option key={t.id} value={t.id}>Cập nhật: {t.name}</option>)}
          </NativeSelect>
          {clash && <span className="text-xs text-destructive">{clash}</span>}
          <RereadButton its={it ? [it] : []} scan={scan} />
        </div>
        <div className="sm:col-span-4">{field("name", "Họ tên", text("name"))}</div>
        <div className="sm:col-span-2">{field("sex", "Giới tính", (
          <NativeSelect id={`${r.key}-sex`} className={cn("h-8", warn("sex"))} value={r.sex ?? ""} onChange={(e) => edit({ sex: (e.target.value || undefined) as Row["sex"] }, "sex")}><option value="">—</option><option value="F">Nữ</option><option value="M">Nam</option></NativeSelect>
        ))}</div>
        <div className="sm:col-span-2">{field("passportNo", "Số hộ chiếu", text("passportNo"))}</div>
        <div className="sm:col-span-2">{field("passportIssued", "Ngày cấp", day("passportIssued"))}</div>
        <div className="sm:col-span-2">{field("passportExpiry", "Hết hạn", day("passportExpiry"), short ? `Hết hạn trước ${fmtDate(addMonths(startDate, PASSPORT_MIN_MONTHS))}` : undefined)}</div>
        <div className="sm:col-span-2">{field("dob", "Ngày sinh", day("dob"))}</div>
        <div className="sm:col-span-4">{field("nationality", "Quốc tịch", <NationalitySelect id={`${r.key}-nationality`} defaultValue={r.nationality} onChange={(v) => edit({ nationality: v || undefined }, "nationality")} />)}</div>
      </div>
    </div>
  );
}
