"use client";

import { useState } from "react";
import { ScanLine } from "lucide-react";
import { toast } from "sonner";
import { saveFlights } from "@/app/actions/trip-info";
import { NativeSelect } from "@/components/form-field";
import { InfoTip } from "@/components/info-tip";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { useRun } from "@/components/use-run";
import { FLIGHT_BOOKED_BY, FLIGHT_BOOKED_BY_LABEL, FLIGHT_DIRECTION_LABEL, flightErrors, flightLabel, flightWarnings, type Flight, type FlightBookedBy, type FlightInput } from "@/lib/domain/flights";
import { directionOf, findSameFlight, matchPassenger, mergePnr, sameFlight, type ScannedFlight, type TicketField } from "@/lib/domain/ticket";
import type { Traveller } from "@/lib/domain/types";
import { cn } from "@/lib/utils";
import { DocPreview, RereadButton, ScanSources, useDocScan, type DocScan, type ScanItem } from "./doc-scan";

type Guest = Pick<Traveller, "id" | "name">;
/** Một chuyến; nhiều vé cùng chuyến gộp lại, `by` = tên hành khách theo từng file */
interface Row extends Omit<ScannedFlight, "passengers"> { key: string; on: boolean; by: Record<string, string[]>; flightId: string; travellerIds: string[]; bookedBy: FlightBookedBy }

const FIELDS: [TicketField, string, string][] = [
  ["flightNo", "Mã chuyến", "text"], ["depAirport", "Sân bay đi", "text"], ["depDate", "Ngày cất cánh", "date"], ["depTime", "Giờ cất cánh", "time"],
  ["arrAirport", "Sân bay đến", "text"], ["arrDate", "Ngày hạ cánh", "date"], ["arrTime", "Giờ hạ cánh", "time"],
];

/** Đọc vé máy bay (docs/PASSPORT.md): vé từ Drive theo code tour hoặc tải lên → AI đọc → người xem lại → lưu vào mục Chuyến bay */
export function TicketScanDialog({ bookingId, flights, travellers, pax, startDate, endDate }: { bookingId: string; flights: Flight[]; travellers: Guest[]; pax: number; startDate: string; endDate: string }) {
  const [open, setOpen] = useState(false);
  const [saving, save] = useRun();
  const all = travellers.map((t) => t.id);
  const matched = (names: string[]) => [...new Set(names.flatMap((n) => matchPassenger(n, travellers)?.id ?? []))];
  const scan = useDocScan<ScannedFlight, Row>({
    bookingId, kind: "ticket", owns: (r, item) => item in r.by,
    put: (xs, item, raw, nextKey) => {
      // Đọc lại: bỏ phần của file này; chuyến không còn vé nào thì bỏ, còn vé khác thì giữ
      const out = xs.flatMap((x) => {
        if (!(item in x.by)) return x;
        const { [item]: _, ...by } = x.by;
        return Object.keys(by).length ? { ...x, by } : [];
      });
      const fresh: Row[] = [];
      for (const { passengers, ...f } of raw) {
        const key = nextKey(), ids = matched(passengers), same = [out, fresh].find((l) => l.some((x) => sameFlight(x, f)));
        if (same) {
          const i = same.findIndex((x) => sameFlight(x, f)), x = same[i], had = Object.values(x.by).flat();
          // Vé trước không ghép được ai thì đang chọn cả đoàn: có tên cụ thể thì thu lại đúng người
          const base = x.flightId || matched(had).length ? x.travellerIds : [];
          same[i] = { ...x, by: { ...x.by, [item]: [...(x.by[item] ?? []), ...passengers] }, pnr: mergePnr(x.pnr, f.pnr), travellerIds: ids.length ? [...new Set([...base, ...ids])] : x.travellerIds };
          continue;
        }
        const old = findSameFlight(f, flights);
        // Chuyến đã có: giữ người đang chọn (rỗng = cả đoàn), thêm người trên vé
        const on = old ? (old.travellerIds.length ? [...new Set([...old.travellerIds, ...ids])] : all) : ids.length ? ids : all;
        fresh.push({ ...f, key, on: true, by: { [item]: passengers }, flightId: old?.id ?? "", pnr: mergePnr(old?.pnr, f.pnr), travellerIds: on, bookedBy: old?.bookedBy ?? "CUSTOMER" });
      }
      return [...out, ...fresh].sort((a, b) => `${a.depDate} ${a.depTime}`.localeCompare(`${b.depDate} ${b.depTime}`));
    },
  });
  const { items, rows, busy } = scan;
  const edit = (key: string, p: Partial<Row>, field?: TicketField) =>
    scan.setRows((xs) => xs.map((x) => (x.key === key ? { ...x, ...p, issues: field ? { ...x.issues, [field]: undefined } : x.issues } : x)));
  const chosen = rows.filter((r) => r.on);
  const input = (r: Row): FlightInput => ({ direction: directionOf(r.depAirport, r.arrAirport) ?? "DOMESTIC", flightNo: r.flightNo, depAirport: r.depAirport, arrAirport: r.arrAirport, depDate: r.depDate, depTime: r.depTime, arrDate: r.arrDate, arrTime: r.arrTime, travellerIds: [], bookedBy: r.bookedBy });
  const clash = (r: Row) =>
    !r.on ? undefined
    : chosen.some((x) => x.key !== r.key && sameFlight(x, r)) ? "Trùng với một chuyến khác ở đây"
    : r.flightId && chosen.some((x) => x.key !== r.key && x.flightId === r.flightId) ? "Hai chuyến đang cập nhật vào cùng một chuyến có sẵn"
    : flights.some((x) => x.id !== r.flightId && sameFlight(x, r)) ? "Chuyến này đã có trong booking, chọn Cập nhật"
    : !directionOf(r.depAirport, r.arrAirport) ? "Không có sân bay Việt Nam"
    : Object.values(flightErrors(input(r)))[0]
    ?? (travellers.length && !r.travellerIds.length ? "Chọn hành khách" : undefined);
  const blocked = chosen.some((r) => clash(r));
  /** File Drive đã lưu hết: mọi chuyến trong đó được chọn */
  const doneFiles = () => items.filter((x) => x.fileKey && x.state === "done" && rows.filter((r) => x.key in r.by).every((r) => r.on)).map((x) => x.fileKey!);

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild><Button variant="outline" size="sm"><ScanLine /> Đọc vé{rows.length > 0 && ` (${rows.length} chưa lưu)`}</Button></DialogTrigger>
      <DialogContent className="max-h-[92svh] overflow-y-auto sm:max-w-5xl" onInteractOutside={(e) => e.preventDefault()}>
        <DialogHeader>
          <DialogTitle className="flex items-center">Đọc vé máy bay<InfoTip>Vé được gửi sang Claude API để đọc, app không lưu file. Vé không có mã kiểm tra như hộ chiếu: đối chiếu ngày giờ với vé trước khi lưu. Chặng nối chuyến ngoài Việt Nam được bỏ qua. Bấm Lưu mới ghi vào Chuyến bay.</InfoTip></DialogTitle>
        </DialogHeader>
        <ScanSources scan={scan} />
        {rows.map((r) => (
          <TicketCard key={r.key} r={r} its={items.filter((x) => x.key in r.by)} flights={flights} travellers={travellers} pax={pax} edit={(p, f) => edit(r.key, p, f)} scan={scan} clash={clash(r)}
            notes={flightWarnings([{ ...input(r), id: r.key, bookingId }], { startDate, endDate }, []).filter((w) => !w.startsWith("Chưa có"))} />
        ))}
        {rows.length > 0 && <DialogFooter className="sticky -bottom-4 -mx-4 -mb-4 items-center border-t bg-background px-4 py-3">
          <Button disabled={saving || busy > 0 || !chosen.length || blocked} onClick={() => save(async () => {
            const res = await saveFlights(bookingId, chosen.map(({ flightId, flightNo, depAirport, arrAirport, depDate, depTime, arrDate, arrTime, pnr, bookedBy, travellerIds }) => ({ flightId: flightId || undefined, flightNo, depAirport, arrAirport, depDate, depTime, arrDate, arrTime, pnr, bookedBy, travellerIds })), doneFiles());
            if (res.error) return void toast.error(res.error);
            toast.success([res.added && `Đã thêm ${res.added} chuyến bay`, res.updated && `Đã cập nhật ${res.updated} chuyến bay`].filter(Boolean).join(", ") || "Không có gì thay đổi");
            if (res.skipped?.length) toast.warning(`Bỏ qua ${res.skipped.join(", ")}: chuyến đã có, hoặc vừa bị xoá`);
            scan.reset();
            setOpen(false);
          })}>{saving ? "Đang lưu…" : `Lưu ${chosen.length || ""} chuyến bay`}</Button>
        </DialogFooter>}
      </DialogContent>
    </Dialog>
  );
}

function TicketCard({ r, its, flights, travellers, pax, edit, scan, clash, notes }: { r: Row; its: ScanItem[]; flights: Flight[]; travellers: Guest[]; pax: number; edit: (p: Partial<Row>, field?: TicketField) => void; scan: DocScan; clash?: string; notes: string[] }) {
  const [big, setBig] = useState("");
  const names = [...new Set(Object.values(r.by).flat())];
  const lost = travellers.length ? names.filter((n) => !matchPassenger(n, travellers)) : [];
  const dir = directionOf(r.depAirport, r.arrAirport);
  const guests = [
    ...(lost.length ? [`Chưa ghép được: ${lost.join(", ")}`] : []),
    ...(!names.length ? ["Vé không in tên hành khách, đang chọn cả đoàn"] : []),
    ...(!travellers.length && names.length && names.length !== pax ? [`Vé có ${names.length} khách, đoàn ${pax} khách: thêm danh sách đoàn trước để chọn đúng người`] : []),
  ];
  return (
    <div className={cn("grid gap-3 rounded-md border p-3", !big && "md:grid-cols-[18rem_1fr]", !r.on && "opacity-60")}>
      <div className="grid content-start gap-2">{its.map((it) => <DocPreview key={it.key} it={it} alt={`Vé ${r.flightNo}`} big={big === it.key} onBig={(v) => setBig(v ? it.key : "")} />)}</div>
      <div className="grid content-start gap-3 sm:grid-cols-8">
        <div className="flex flex-wrap items-center gap-2 sm:col-span-8">
          <label className="flex items-center gap-2 text-sm font-medium"><input type="checkbox" className="size-4" checked={r.on} onChange={(e) => edit({ on: e.target.checked })} /> Lưu</label>
          <NativeSelect aria-label="Chuyến trong booking" className="h-8 w-auto max-w-full" value={r.flightId} onChange={(e) => edit({ flightId: e.target.value })}>
            <option value="">Chuyến mới</option>
            {flights.map((f) => <option key={f.id} value={f.id}>Cập nhật: {flightLabel(f)}</option>)}
          </NativeSelect>
          {dir && <span className="text-sm text-muted-foreground">{FLIGHT_DIRECTION_LABEL[dir]}</span>}
          <RereadButton its={its} scan={scan} />
        </div>
        {(clash || notes.length > 0) && <div className="text-xs sm:col-span-8">{clash && <p className="text-destructive">{clash}</p>}{notes.map((n) => <p key={n} className="text-amber-700 dark:text-amber-300">{n}</p>)}</div>}
        {FIELDS.map(([k, label, type]) => (
          <div key={k} className={cn("grid content-start gap-1 sm:col-span-2", k === "arrAirport" && "sm:col-start-3")}>
            <label htmlFor={`${r.key}-${k}`} className="text-xs text-muted-foreground">{label}</label>
            <Input id={`${r.key}-${k}`} type={type} value={r[k]} maxLength={k === "depAirport" || k === "arrAirport" ? 3 : 10} className={cn("h-8", type === "text" && "font-mono uppercase", r.issues[k] && "border-amber-500 bg-amber-50 dark:bg-amber-950/40")} onChange={(e) => edit({ [k]: type === "text" ? e.target.value.toUpperCase().replace(/\s/g, "") : e.target.value }, k)} />
            {r.issues[k] && <span className="text-xs text-amber-700 dark:text-amber-300">{r.issues[k]}</span>}
          </div>
        ))}
        <div className="grid content-start gap-1 sm:col-span-4">
          <label htmlFor={`${r.key}-pnr`} className="text-xs text-muted-foreground">Mã đặt chỗ (PNR)</label>
          <Input id={`${r.key}-pnr`} value={r.pnr} maxLength={200} className="h-8 font-mono uppercase" onChange={(e) => edit({ pnr: e.target.value.toUpperCase() })} />
        </div>
        <div className="grid content-start gap-1 sm:col-span-4">
          <label htmlFor={`${r.key}-by`} className="text-xs text-muted-foreground">Ai đặt vé</label>
          <NativeSelect id={`${r.key}-by`} className="h-8" value={r.bookedBy} onChange={(e) => edit({ bookedBy: e.target.value as FlightBookedBy })}>{FLIGHT_BOOKED_BY.map((x) => <option key={x} value={x}>{FLIGHT_BOOKED_BY_LABEL[x]}</option>)}</NativeSelect>
        </div>
        <fieldset className="sm:col-span-8">
          <legend className="mb-1 text-xs text-muted-foreground">Hành khách {travellers.length ? `(${r.travellerIds.length}/${travellers.length})` : ": cả đoàn"}</legend>
          {guests.map((g) => <p key={g} className="text-xs text-amber-700 dark:text-amber-300">{g}</p>)}
          <div className="grid max-h-40 gap-x-3 overflow-y-auto sm:grid-cols-2">
            {travellers.map((t) => (
              <label key={t.id} className="flex items-center gap-2 py-0.5 text-sm">
                <input type="checkbox" className="size-4 shrink-0" checked={r.travellerIds.includes(t.id)} onChange={(e) => edit({ travellerIds: e.target.checked ? [...r.travellerIds, t.id] : r.travellerIds.filter((x) => x !== t.id) })} /> <span className="min-w-0 break-words">{t.name}</span>
              </label>
            ))}
          </div>
        </fieldset>
      </div>
    </div>
  );
}
