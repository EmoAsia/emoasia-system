"use client";

import { confirmDialog } from "@/components/confirm-dialog";
import { InfoTip } from "@/components/info-tip";
import { useId, useState } from "react";
import { Check, Copy, Download, ExternalLink, FileCheck2, Link2, Link2Off, Save, Send } from "lucide-react";
import { toast } from "sonner";
import { createBookingLink, createGuideLink, revokeBookingLink, saveRooms, setInvoice } from "@/app/actions/ops-docs";
import { Button } from "@/components/ui/button";
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import { useRun } from "@/components/use-run";

/** Một dòng link (xác nhận cuối cho khách / phiếu guide): tạo, chép, mở, tắt */
export function BookingLinkRow({ bookingId, kind, token, title, hint, warn, canEdit }: { /** Điều cần biết trước khi gửi */ warn?: string; bookingId: string; kind: "voucher" | "guide"; token?: string; title: string; hint: string; canEdit: boolean }) {
  const [t, setT] = useState(token);
  const [pending, start] = useRun();
  const [copied, setCopied] = useState(false);
  const path = kind === "voucher" ? "v" : "g";
  const url = t ? `${typeof window === "undefined" ? "" : window.location.origin}/${path}/${t}` : "";
  return (
    <div className="flex flex-wrap items-center gap-2 py-2">
      <div className="min-w-0 grow basis-52">
        <div className="flex items-center gap-1 font-medium">{title}<InfoTip>{hint}</InfoTip></div>
        {warn && <div className="text-xs text-amber-700 dark:text-amber-300">{warn}</div>}
      </div>
      {t ? (
        <>
          <Button size="sm" variant="outline" onClick={async () => { await navigator.clipboard?.writeText(url).catch(() => undefined); setCopied(true); setTimeout(() => setCopied(false), 1500); }}>
            {copied ? <Check /> : <Copy />} {copied ? "Đã chép" : "Chép link"}
          </Button>
          <Button size="sm" variant="ghost" asChild><a href={`/${path}/${t}`} target="_blank" rel="noreferrer"><ExternalLink /> Mở</a></Button>
          {canEdit && (
            <Button size="sm" variant="ghost" aria-label="Tắt link" disabled={pending} onClick={() => confirmDialog("Tắt link? Link cũ sẽ không mở được nữa.", "Tắt link").then((ok) => { if (ok) start(async () => { const r = await revokeBookingLink(bookingId, kind); if (r.error) toast.error(r.error); else setT(undefined); }); })}>
              <Link2Off />
            </Button>
          )}
        </>
      ) : (
        canEdit && (
          <Button size="sm" disabled={pending} onClick={() => start(async () => { const r = await createBookingLink(bookingId, kind); if ("error" in r && r.error) toast.error(r.error); else setT(r.token); })}>
            <Link2 /> Tạo link
          </Button>
        )
      )}
    </div>
  );
}

/** Gửi phiếu riêng cho 1 guide / tài xế: tạo link nếu chưa có, kèm tin soạn sẵn */
export function GuideSheetButton({ bookingId, assignmentId, text, sign, phone }: { bookingId: string; assignmentId: string; text: string; sign: string; phone?: string }) {
  const [url, setUrl] = useState<string>();
  const [v, setV] = useState("");
  const [pending, start] = useRun();
  const open = () => start(async () => {
    const r = await createGuideLink(bookingId, assignmentId);
    if (!r.token) return void toast.error(r.error ?? "Không tạo được link");
    const u = `${window.location.origin}/g/${r.token}`;
    setUrl(u);
    setV(`${text}\n${u}\n${sign}`);
  });
  const copy = async () => { await navigator.clipboard?.writeText(v).catch(() => undefined); toast.success("Đã chép tin"); };
  return (
    <Dialog open={!!url} onOpenChange={(o) => !o && setUrl(undefined)}>
      <Button size="sm" variant="ghost" disabled={pending} onClick={open}><Send /> Gửi phiếu</Button>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Phiếu guide / tài xế</DialogTitle>
          <DialogDescription>Link chỉ có những ngày người này đi. Phiếu tài xế không có số hộ chiếu khách.</DialogDescription>
        </DialogHeader>
        <Textarea aria-label="Tin gửi guide" rows={5} value={v} onChange={(e) => setV(e.target.value)} className="text-sm" />
        <DialogFooter className="gap-2">
          <Button variant="ghost" asChild><a href={url} target="_blank" rel="noreferrer"><ExternalLink /> Mở</a></Button>
          <Button variant="outline" onClick={copy}><Copy /> Sao chép</Button>
          {phone && <Button onClick={async () => { await copy(); window.open(`https://zalo.me/${phone.replace(/\D/g, "")}`, "_blank", "noopener"); }}>Zalo</Button>}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** Ghi số hoá đơn NCC + ngày nhận */
export function InvoiceButton({ bookingId, serviceId, invoiceNo, receivedAt, today, open: openProp, onOpenChange }: { bookingId: string; serviceId: string; invoiceNo?: string; receivedAt?: string; today: string; open?: boolean; onOpenChange?: (o: boolean) => void }) {
  const [openState, setOpenState] = useState(false);
  const open = openProp ?? openState;
  const setOpen = (o: boolean) => { setOpenState(o); onOpenChange?.(o); };
  const [no, setNo] = useState(invoiceNo ?? "");
  const [date, setDate] = useState(receivedAt ?? today);
  const [pending, start] = useRun();
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      {openProp === undefined && <DialogTrigger asChild>
        <Button variant="ghost" size="icon" className="size-7" aria-label="Hoá đơn NCC" title={receivedAt ? `HĐ ${invoiceNo ?? ""}` : "Ghi hoá đơn NCC"}>
          <FileCheck2 className={receivedAt ? "size-3.5 text-emerald-700" : "size-3.5"} />
        </Button>
      </DialogTrigger>}
      <DialogContent className="sm:max-w-sm">
        <DialogHeader>
          <DialogTitle>Hoá đơn nhà cung cấp</DialogTitle>
          <DialogDescription>Đánh dấu đã nhận hoá đơn (VAT / phiếu thu) để đối chiếu khi chốt sổ.</DialogDescription>
        </DialogHeader>
        <div className="grid gap-3">
          <div className="grid gap-1"><Label htmlFor={`inv-${serviceId}`}>Số hoá đơn</Label><Input id={`inv-${serviceId}`} value={no} onChange={(e) => setNo(e.target.value)} /></div>
          <div className="grid gap-1"><Label htmlFor={`invd-${serviceId}`}>Ngày nhận</Label><Input id={`invd-${serviceId}`} type="date" value={date} onChange={(e) => setDate(e.target.value)} /></div>
        </div>
        <DialogFooter className="gap-2">
          {receivedAt && <Button variant="ghost" disabled={pending} onClick={() => start(async () => { const r = await setInvoice(bookingId, serviceId, "", null); if (r.error) toast.error(r.error); else setOpen(false); })}>Bỏ</Button>}
          <Button disabled={pending} onClick={() => start(async () => { const r = await setInvoice(bookingId, serviceId, no, date || today); if (r.error) toast.error(r.error); else { toast.success("Đã ghi hoá đơn"); setOpen(false); } })}>Lưu</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** Xếp phòng cho cả đoàn */
export function RoomEditor({ bookingId, travellers, canEdit }: { bookingId: string; travellers: { id: string; name: string; room?: string }[]; canEdit: boolean }) {
  const [rooms, setRooms] = useState<Record<string, string>>(Object.fromEntries(travellers.map((t) => [t.id, t.room ?? ""])));
  const [saved, setSaved] = useState(rooms);
  const [pending, start] = useRun();
  const listId = useId();
  // Tên phòng đã dùng: gõ lại đúng chữ thì mới gom cùng phòng
  const names = [...new Set(Object.values(rooms).map((x) => x.trim()).filter(Boolean))].sort((a, b) => a.localeCompare(b, "en", { numeric: true }));
  return (
    <div className="space-y-2">
      <datalist id={listId}>{names.map((n) => <option key={n} value={n} />)}</datalist>
      <div className="grid gap-2 sm:grid-cols-2">
        {travellers.map((t, i) => (
          <label key={t.id} className="flex items-center gap-2 text-sm">
            <span className="w-6 text-right text-muted-foreground">{i + 1}.</span>
            <span className="min-w-0 flex-1 truncate">{t.name}</span>
            <Input aria-label={`Phòng của ${t.name}`} list={listId} value={rooms[t.id] ?? ""} disabled={!canEdit} onChange={(e) => setRooms((r) => ({ ...r, [t.id]: e.target.value }))} className="h-8 w-28" placeholder="R1 DBL" />
          </label>
        ))}
      </div>
      {canEdit && (
        <Button size="sm" disabled={pending} onClick={() => start(async () => {
          // Chỉ gửi ô đã sửa: gửi cả bảng sẽ ghi đè phòng người khác vừa xếp
          const r = await saveRooms(bookingId, Object.fromEntries(Object.entries(rooms).filter(([id, v]) => v !== saved[id])));
          if (r.error) return void toast.error(r.error);
          setSaved(rooms);
          toast.success("Đã lưu xếp phòng");
        })}>
          <Save /> Lưu
        </Button>
      )}
    </div>
  );
}

export function CsvButton({ filename, csv, label = "Tải CSV" }: { filename: string; csv: string; label?: string }) {
  return (
    <Button
      size="sm"
      variant="outline"
      onClick={() => {
        const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
        const a = document.createElement("a");
        a.href = url;
        // Bỏ dấu trong tên file để mọi trình duyệt / hệ điều hành giữ đúng tên
        a.download = filename.normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/đ/g, "d").replace(/Đ/g, "D");
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
      }}
    >
      <Download /> {label}
    </Button>
  );
}
