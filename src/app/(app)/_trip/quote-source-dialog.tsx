"use client";

import { useEffect, useMemo, useRef, useState, useTransition } from "react";
import { AlertTriangle, Loader2 } from "lucide-react";
import { toast } from "sonner";
import { createQuoteFrom, findOtherQuotes, loadQuoteSources, previewQuoteSource } from "@/app/actions/quotes";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { InfoTip } from "@/components/info-tip";
import { Input } from "@/components/ui/input";
import { REV_NAME_MAX } from "@/lib/domain/quote";
import { foldText } from "@/lib/domain/catalog-grid";
import type { QuoteSource, QuoteSources, SourceItem, SourcePreview } from "@/lib/domain/quote-source";
import { cn } from "@/lib/utils";

type Kind = "rev" | "tour" | "other";
const LABEL: Record<Kind, string> = { rev: "Revision trước", tour: "Tour mẫu", other: "Báo giá khác" };
const INFO: Record<Kind, string> = {
  rev: "Chép toàn bộ nội dung, dịch vụ và % lãi. Request / booking đã đổi ngày đi hoặc số khách thì tính lại số lượng, loại xe, giá, tỉ giá theo chuyến hiện tại; giá sửa tay giữ nguyên. Bản cũ không đổi.",
  tour: "Lấy chương trình, ảnh, dịch vụ. Số phòng, loại xe và giá tính theo chuyến này.",
  other: "Lấy chương trình, ảnh, dịch vụ, % lãi. Số phòng, loại xe và giá tính lại theo chuyến này. Không lấy tên khách và ghi chú nội bộ.",
};
const INFO_REQUEST = "Lấy chương trình, ảnh, dịch vụ, % lãi từ báo giá ở request. Số phòng, loại xe và giá tính lại theo booking.";
const FAILED = "Không tải được, thử lại";

/** Popup Tạo báo giá, chọn nguồn: revision trước · tour mẫu · báo giá khác (request khác) · bản trống */
export function QuoteSourceDialog({ owner, open, onOpenChange, fromId }: {
  owner: { requestId: string } | { bookingId: string };
  open: boolean;
  onOpenChange: (o: boolean) => void;
  /** Revision chọn sẵn (mặc định: mới nhất) */
  fromId?: string;
}) {
  const [src, setSrc] = useState<QuoteSources | null>(null);
  const [error, setError] = useState<string>();
  const [kind, setKind] = useState<Kind>("tour");
  const [q, setQ] = useState("");
  const [sameDays, setSameDays] = useState(true);
  const [picked, setPicked] = useState<string>();
  const [others, setOthers] = useState<{ items: SourceItem[]; more: boolean } | null>(null);
  const [preview, setPreview] = useState<{ key: string; data: SourcePreview | { error: string } } | null>(null);
  const [revName, setRevName] = useState("");
  /** Revision trước khác chuyến hiện tại: giữ ngày đi, số khách, giá cũ thay vì tính lại */
  const [keepTrip, setKeepTrip] = useState(false);
  const [pending, start] = useTransition();
  // owner là object tạo mới mỗi lần render → giữ trong ref để không tải lại
  const own = useRef(owner);
  own.current = owner;

  useEffect(() => {
    if (!open) return;
    let stale = false;
    setSrc(null); setError(undefined); setQ(""); setPicked(fromId); setOthers(null); setPreview(null); setRevName(""); setKeepTrip(false);
    loadQuoteSources(own.current).then((r) => {
      if (stale) return;
      if ("error" in r) return setError(r.error);
      setSrc(r);
      setKind(r.revs.length ? "rev" : "tour");
      setSameDays(!!r.days);
    }, () => { if (!stale) setError(FAILED); });
    return () => { stale = true; };
  }, [open, fromId]);

  const days = sameDays ? src?.days : undefined;
  // Báo giá khách khác có thể rất nhiều → tìm ở server
  useEffect(() => {
    if (!open || !src || kind !== "other") return;
    let stale = false;
    setOthers(null);
    const t = setTimeout(() => {
      findOtherQuotes(own.current, { q, days }).then((r) => {
        if (stale) return;
        if ("error" in r) { setError(r.error); return; }
        setOthers(r);
      }, () => { if (!stale) setError(FAILED); });
    }, q ? 250 : 0);
    return () => { stale = true; clearTimeout(t); };
  }, [open, src, kind, q, days]);

  const items = useMemo<SourceItem[] | null>(() => {
    if (!src) return null;
    if (kind === "rev") return src.revs;
    if (kind === "other") return others?.items ?? null;
    const words = foldText(q).split(" ").filter(Boolean);
    return src.tours.filter((t) => {
      const text = foldText(`${t.name} ${t.sub} ${t.search ?? ""}`);
      // Tour ghi ở request luôn hiện (khi chưa gõ tìm), dù khác số ngày
      return words.every((w) => text.includes(w)) && (!days || t.days === days || (!words.length && t.id === src.tourId));
    });
  }, [src, kind, q, days, others]);
  const sel = items?.find((x) => x.id === picked) ?? items?.[0];
  // Bản của request gốc (booking) nằm ở Revision trước nhưng chép như báo giá khác: tính lại theo booking
  const srcKind: Kind = sel?.fromRequest ? "other" : kind;
  const key = sel ? `${srcKind}:${sel.id}` : "";

  useEffect(() => {
    if (!open || !key) return;
    let stale = false;
    const [k, id] = key.split(":") as [Kind, string];
    previewQuoteSource(own.current, { kind: k, id }).then(
      (data) => { if (!stale) setPreview({ key, data }); },
      () => { if (!stale) setPreview({ key, data: { error: FAILED } }); },
    );
    return () => { stale = true; };
  }, [open, key]);
  const view = preview?.key === key ? preview.data : undefined;

  const create = (source: QuoteSource) => start(async () => {
    const r = await createQuoteFrom(owner, source, revName);
    if (r?.error) toast.error(r.error);
  });
  const pick = (k: Kind) => { setKind(k); setQ(""); setPicked(undefined); };
  const tripText = src ? [src.customer, `${src.pax} khách`, src.days ? `${src.days} ngày` : "", src.start ? `đi ${src.start.split("-").reverse().join("/")}` : "chưa có ngày đi"].filter(Boolean).join(" · ") : "";

  return (
    <Dialog open={open} onOpenChange={(o) => !pending && onOpenChange(o)}>
      <DialogContent className="flex max-h-[92svh] flex-col gap-0 overflow-hidden p-0 sm:max-w-4xl">
        <DialogHeader className="px-5 pt-5 pb-3 text-left">
          <DialogTitle>Tạo báo giá</DialogTitle>
          <DialogDescription>{tripText || "Đang tải…"}</DialogDescription>
        </DialogHeader>
        {error ? (
          <p role="alert" className="px-5 pb-6 text-sm text-destructive">{error}</p>
        ) : !src ? (
          <p className="flex items-center gap-2 px-5 pb-6 text-sm text-muted-foreground"><Loader2 className="size-4 animate-spin" /> Đang tải…</p>
        ) : (
          <>
            <div className="grid gap-2 px-5 pb-4 sm:grid-cols-3">
              {(["rev", "tour", "other"] as const).map((k) => (
                <button
                  key={k} type="button" aria-pressed={kind === k} disabled={k === "rev" && !src.revs.length} onClick={() => pick(k)}
                  className={cn("rounded-lg border-2 px-3 py-2 text-left text-sm font-semibold transition-colors disabled:opacity-50", kind === k ? "border-primary bg-accent" : "hover:bg-muted/60")}
                >
                  {LABEL[k]}
                  {k === "rev" && <span className="ml-1.5 font-normal text-muted-foreground">{src.revs.length || "chưa có"}</span>}
                </button>
              ))}
            </div>
            <div className="grid min-h-0 flex-1 content-start gap-4 overflow-y-auto border-t bg-muted/40 px-5 py-4 md:grid-cols-2">
              <div className="min-w-0 space-y-2">
                {kind !== "rev" && (
                  <>
                    <Input key={kind} value={q} onChange={(e) => { setQ(e.target.value); setPicked(undefined); }} className="bg-card" aria-label={kind === "tour" ? "Tìm tour mẫu" : "Tìm báo giá"} placeholder={kind === "tour" ? "Tìm tên tour, nơi đến" : "Tìm tên khách, nơi đến"} />
                    {!!src.days && (
                      <label className="flex min-h-8 items-center gap-2 text-sm">
                        <input type="checkbox" className="size-4 accent-primary" checked={sameDays} onChange={(e) => { setSameDays(e.target.checked); setPicked(undefined); }} />
                        Cùng số ngày ({src.days})
                      </label>
                    )}
                  </>
                )}
                {!items ? (
                  <p className="flex items-center gap-2 py-2 text-sm text-muted-foreground"><Loader2 className="size-4 animate-spin" /> Đang tìm…</p>
                ) : items.length === 0 ? (
                  <p className="py-2 text-sm text-muted-foreground">
                    {kind === "tour" ? "Không có tour khớp." : "Không có báo giá khớp."}
                    {days ? <> <button type="button" className="font-medium text-primary underline underline-offset-2" onClick={() => setSameDays(false)}>Bỏ lọc số ngày</button></> : null}
                  </p>
                ) : (
                  <ul className="max-h-[34svh] space-y-1.5 overflow-y-auto md:max-h-[44svh]">
                    {items.map((x) => (
                      <li key={x.id}>
                        <button type="button" aria-pressed={sel?.id === x.id} onClick={() => setPicked(x.id)} className={cn("w-full rounded-lg border-2 bg-card px-3 py-2 text-left text-sm", sel?.id === x.id ? "border-primary" : "hover:border-input")}>
                          <span className="block font-medium">{x.name}</span>
                          <span className="block text-xs text-muted-foreground">{x.sub}</span>
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
                {kind === "other" && others?.more && <p className="text-xs text-muted-foreground">30 bản mới nhất</p>}
              </div>
              {sel && (
                <section aria-label="Xem trước" aria-busy={!view} className="min-w-0 self-start rounded-lg border bg-card p-4 text-sm">
                  {!view ? (
                    <p className="flex items-center gap-2 text-muted-foreground"><Loader2 className="size-4 animate-spin" /> Đang xem trước…</p>
                  ) : "error" in view ? (
                    <p className="text-destructive">{view.error}</p>
                  ) : (
                    <Preview kind={srcKind} sameCustomer={sel.fromRequest} p={view} askedDays={src.days} pax={src.pax} hasStart={!!src.start} keepTrip={keepTrip} onKeepTrip={setKeepTrip} revision={sel.name.split(" · ")[0]} />
                  )}
                </section>
              )}
            </div>
            <div className="flex flex-wrap items-center gap-2 border-t px-5 py-3">
              <Button variant="ghost" disabled={pending} onClick={() => create({ kind: "blank" })}>Bản trống</Button>
              <Input aria-label={`Tên RV${src.nextRevision}`} placeholder={`Tên RV${src.nextRevision} (tuỳ chọn)`} value={revName} maxLength={REV_NAME_MAX} disabled={pending} onChange={(e) => setRevName(e.target.value)} className="w-full sm:ml-auto sm:w-60" />
              <Button className="max-sm:ml-auto" disabled={pending || !sel} onClick={() => sel && create(srcKind === "rev" ? { kind: "rev", id: sel.id, keepTrip } : { kind: srcKind, id: sel.id })}>
                {pending ? "Đang tạo…" : `Tạo RV${src.nextRevision}`}
              </Button>
            </div>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}

function Preview({ kind, sameCustomer, p, askedDays, pax, hasStart, keepTrip, onKeepTrip, revision }: {
  kind: Kind; sameCustomer?: boolean; p: SourcePreview; askedDays?: number; pax: number; hasStart: boolean;
  keepTrip: boolean; onKeepTrip: (v: boolean) => void; revision: string;
}) {
  const kept = kind === "rev" && keepTrip ? [] : [...new Set(p.kept)];
  const warns = [
    askedDays && p.days.length !== askedDays ? `Khác số ngày: bản ${p.days.length} ngày, chuyến ${askedDays} ngày` : "",
    p.services === 0 ? "Chưa có dịch vụ, chỉ lấy được chương trình" : "",
    kind !== "rev" && !hasStart && p.services > 0 ? "Chuyến chưa có ngày đi nên chưa lấy được giá theo ngày" : "",
    // Chưa có ngày đi thì mọi dòng đều giữ giá cũ — đã báo ở dòng trên
    hasStart && kept.length ? `Giữ giá cũ, cần kiểm lại: ${kept.slice(0, 4).join(", ")}${kept.length > 4 ? ` và ${kept.length - 4} dịch vụ khác` : ""}` : "",
    p.nameDays.length ? `Nội dung ngày ${p.nameDays.join(", ")} còn nhắc tên khách cũ` : "",
    p.nameBlocks?.length ? `Đoạn ${p.nameBlocks.join(", ")} còn nhắc tên khách cũ` : "",
  ].filter(Boolean);
  return (
    <>
      <h3 className="flex items-center gap-1 text-base font-semibold">{p.title}<InfoTip>{sameCustomer ? INFO_REQUEST : INFO[kind]}</InfoTip></h3>
      {p.trip ? (
        <fieldset className="mt-2 grid gap-2">
          <legend className="sr-only">Ngày đi và số khách</legend>
          {([[false, "Theo chuyến hiện tại", p.trip.now, p.trip.nowPrice], [true, `Giữ như ${revision}`, p.trip.old, p.trip.oldPrice]] as const).map(([v, label, trip, price]) => (
            <label key={label} className={cn("flex cursor-pointer items-start gap-2 rounded-lg border px-3 py-2", keepTrip === v && "border-primary bg-accent")}>
              <input type="radio" name="keepTrip" className="mt-1 accent-primary" checked={keepTrip === v} onChange={() => onKeepTrip(v)} />
              <span><b className="font-medium">{label}</b>: {trip}<span className="block text-muted-foreground">{price ? `${price} / khách` : "Chưa có giá"}</span></span>
            </label>
          ))}
        </fieldset>
      ) : <p className="mt-0.5 text-muted-foreground">
        {p.price ? <><b className="text-foreground">{p.price}</b> / khách{kind === "rev" ? "" : ` cho đoàn ${pax} khách`}</> : "Chưa có giá"}
        {p.quoted && <> · giá gốc {p.quoted}</>}
      </p>}
      <ol className="mt-3 divide-y border-y">
        {p.days.map((d) => (
          <li key={d.dayNo} className="flex gap-3 py-1.5"><span className="w-14 shrink-0 text-muted-foreground">Ngày {d.dayNo}</span><span className="min-w-0">{d.title || "—"}</span></li>
        ))}
      </ol>
      {warns.length > 0 && (
        <ul className="mt-3 space-y-1">
          {warns.map((w) => <li key={w} className="flex gap-2 text-amber-800 dark:text-amber-200"><AlertTriangle className="mt-0.5 size-4 shrink-0" />{w}</li>)}
        </ul>
      )}
    </>
  );
}
