"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { AlertTriangle, Check, CircleX, Copy, ExternalLink, LoaderCircle, RotateCcw, Sparkles } from "lucide-react";
import { toast } from "sonner";
import { redraftAiQuote, aiQuoteStatus, sendAiQuote, startAiQuote, stopAiQuote, type AiQuoteView } from "@/app/actions/ai-quote";
import { InfoTip } from "@/components/info-tip";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { useRun } from "@/components/use-run";
import { AI_QUOTE_STEPS, parseAges, type AiQuotePrice } from "@/lib/domain/ai-quote";
import { cn } from "@/lib/utils";

const POLL_MS = 3000;
export const aiMoney = (n: number, p: Pick<AiQuotePrice, "currency">) => (p.currency === "USD" ? `USD ${n.toLocaleString("vi-VN")}` : `${n.toLocaleString("vi-VN")}đ`);

/** Lần báo giá bằng AI của một request: đang chạy thì hỏi lại vài giây một lần, xong thì làm mới trang (trạng thái, chuông) */
export function useAiQuote(requestId: string | undefined, initial?: AiQuoteView) {
  const router = useRouter();
  const [run, set] = useState(initial);
  const key = initial && `${initial.id}:${initial.status}:${initial.step}:${initial.quote?.draft}:${initial.stale}`;
  // Trang tải lại có bản mới hơn (mở khách khác, sửa báo giá xong quay lại)
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { set(initial); }, [requestId, key]);
  const running = run?.status === "RUNNING";
  useEffect(() => {
    if (!running || !requestId) return;
    let off = false;
    const t = setInterval(async () => {
      const r = await aiQuoteStatus(requestId).catch(() => undefined);
      if (off || !r?.run) return;
      set(r.run);
      if (r.run.status !== "RUNNING") router.refresh();
    }, POLL_MS);
    return () => { off = true; clearInterval(t); };
  }, [running, requestId, router]);
  const refresh = useCallback(async () => { if (requestId) set((await aiQuoteStatus(requestId)).run); }, [requestId]);
  return { run, set, refresh };
}

/** Tiến độ → kết quả của báo giá bằng AI (Pancake Leads, request) */
export function AiQuoteCard({ run, requestId, onChange }: { run: AiQuoteView; requestId: string; onChange: (r: AiQuoteView | undefined) => void }) {
  const [pending, start] = useRun();
  const reload = async () => onChange((await aiQuoteStatus(requestId)).run);
  const again = () => start(async () => {
    const r = await startAiQuote(requestId);
    if (r.error) return void toast.error(r.error);
    await reload();
  });
  const q = run.quote;

  if (run.status === "RUNNING")
    return (
      <section aria-label="Báo giá bằng AI" className="space-y-3 rounded-lg border bg-card p-3">
        <p className="font-medium">Đang làm báo giá</p>
        <ol className="space-y-2.5" aria-live="polite">
          {AI_QUOTE_STEPS.map((name, i) => {
            const done = i < run.step, now = i === run.step;
            return (
              <li key={name} className="flex items-center gap-2.5">
                <span className={cn("grid size-5 shrink-0 place-items-center rounded-full border", done && "border-primary bg-primary text-primary-foreground", now && "border-primary text-primary")}>
                  {done ? <Check className="size-3" /> : now ? <LoaderCircle className="size-3 animate-spin motion-reduce:animate-none" /> : null}
                </span>
                <span className={cn(done || now ? "font-medium" : "text-muted-foreground")}>{name}{now && <span className="sr-only"> (đang làm)</span>}</span>
              </li>
            );
          })}
        </ol>
        <div className="flex items-center justify-between gap-2 border-t pt-3">
          <span className="text-xs text-muted-foreground">1–3 phút, xong có thông báo ở chuông</span>
          <Button type="button" size="sm" variant="outline" disabled={pending} onClick={() => start(async () => { const r = await stopAiQuote(run.id); if (r.error) toast.error(r.error); await reload(); })}>Dừng</Button>
        </div>
      </section>
    );

  if (run.status !== "DONE" || !q)
    return (
      <section aria-label="Báo giá bằng AI" className="space-y-2.5 rounded-lg border bg-card p-3">
        <p className="flex items-start gap-2">
          <CircleX className={cn("mt-0.5 size-4 shrink-0", run.status === "FAILED" ? "text-destructive" : "text-muted-foreground")} />
          <span>{run.status === "DONE" ? "Báo giá AI làm đã bị xoá" : run.status === "STOPPED" ? "Đã dừng báo giá bằng AI" : `Báo giá bằng AI chưa xong: ${run.error ?? "lỗi hệ thống"}`}</span>
        </p>
        <div className="flex flex-wrap gap-2">
          {q && <Button asChild size="sm" variant="outline"><Link href={q.href}><ExternalLink /> Mở RV{q.revision}</Link></Button>}
          <Button type="button" size="sm" variant="outline" disabled={pending} onClick={again}><RotateCcw /> {pending ? "Đang bắt đầu…" : "Chạy lại"}</Button>
        </div>
      </section>
    );

  return (
    <section aria-label="Báo giá bằng AI" className="space-y-3 rounded-lg border bg-card p-3">
      <p className="flex items-center gap-2 font-medium">
        <span className="grid size-5 shrink-0 place-items-center rounded-full bg-emerald-700 text-white"><Check className="size-3" /></span>
        Báo giá RV{q.revision}
        <span className="ml-auto rounded-full bg-muted px-2 py-0.5 text-xs text-muted-foreground">{q.draft ? "Nháp" : "Đã khoá"}</span>
      </p>
      {q.price && (
        <dl className="grid auto-cols-fr grid-flow-col gap-2">
          {([["Người lớn", q.price.adult], ["Trẻ em", q.price.child], ["Cả đoàn", q.price.total]] as const).filter(([, v]) => v !== undefined).map(([l, v]) => (
            <div key={l} className="min-w-0 rounded-md border px-2 py-1.5">
              <dt className="text-xs text-muted-foreground">{l}</dt>
              <dd className="font-semibold tabular-nums">{aiMoney(v!, q.price!)}</dd>
            </div>
          ))}
        </dl>
      )}
      {run.incomplete && <p className="flex items-center gap-1.5 text-amber-700 dark:text-amber-300"><AlertTriangle className="size-4 shrink-0" /> Chưa đủ giá, tổng đang thấp hơn thật</p>}
      <p className="text-xs text-muted-foreground">Vốn {q.cost.toLocaleString("vi-VN")} · Lãi {q.marginLand.toLocaleString("vi-VN")}%</p>
      {run.questions.length > 0 && (
        <div className="space-y-1 rounded-lg border border-amber-300 bg-amber-50 p-3 text-amber-900 dark:border-amber-800 dark:bg-amber-500/10 dark:text-amber-100">
          <p className="flex items-center gap-1.5 font-medium"><AlertTriangle className="size-4" /> Cần trả lời ({run.questions.length})</p>
          <ul className="list-disc space-y-0.5 pl-5">{run.questions.map((x) => <li key={x}>{x}</li>)}</ul>
        </div>
      )}
      {run.assumptions.length > 0 && (
        <details>
          <summary className="cursor-pointer font-medium">Chỗ AI đã đoán ({run.assumptions.length})</summary>
          <ul className="mt-1 list-disc space-y-0.5 pl-5">{run.assumptions.map((x) => <li key={x}>{x}</li>)}</ul>
        </details>
      )}
      <div>
        <p className="font-medium">Chương trình</p>
        <ol className="mt-1 text-xs">
          {q.days.map((x) => (
            <li key={x.dayNo} className="flex gap-2 border-t py-1.5">
              <span className="w-12 shrink-0 text-muted-foreground">Ngày {x.dayNo}</span>
              <span className="min-w-0 flex-1">{x.title || "Chưa có tiêu đề"}</span>
              <span className="shrink-0 text-muted-foreground">{x.city ?? "–"}</span>
            </li>
          ))}
        </ol>
      </div>
      <div className="flex gap-2">
        <Button asChild size="sm" className="flex-1"><Link href={q.href}><ExternalLink /> Mở báo giá</Link></Button>
        <Button type="button" size="sm" variant="outline" disabled={pending} onClick={again}><RotateCcw /> {pending ? "Đang bắt đầu…" : "Làm lại"}</Button>
        <InfoTip>Làm lại tạo một revision mới, bản này vẫn còn.</InfoTip>
      </div>
    </section>
  );
}

/** Request không gắn hội thoại Pancake: sửa tin rồi chép để gửi qua WhatsApp / email */
function QuoteMessage({ run, onSent }: { run: AiQuoteView; onSent: () => Promise<void> }) {
  const [text, setText] = useState(run.message ?? "");
  const [pending, start] = useRun();
  const [drafting, startDraft] = useRun();
  const rv = run.quote!.revision;
  const copy = () => start(async () => {
    const r = await sendAiQuote(run.id, text, { lock: !run.incomplete, via: "COPY" });
    if (r.error || !r.text) return void toast.error(r.error ?? "Chưa chép được, thử lại");
    setText(r.text);
    const copied = await navigator.clipboard?.writeText(r.text).then(() => true, () => false);
    if (copied) toast.success(run.incomplete ? "Đã chép tin" : `Đã chép tin kèm link, RV${rv} đã khoá`);
    else toast.warning("Trình duyệt không cho chép: chọn chữ trong ô rồi chép tay");
    if (r.notice) toast.warning(r.notice);
    await onSent();
  });
  const redraft = () => startDraft(async () => {
    const before = text, edited = before.trim() !== (run.message ?? "").trim();
    const r = await redraftAiQuote(run.id);
    if (r.error || !r.run?.message) return void toast.error(r.error ?? "AI chưa soạn được tin, thử lại");
    setText(r.run.message);
    if (edited) toast("AI đã thay nội dung tin nháp", { action: { label: "Hoàn tác", onClick: () => setText(before) } });
    await onSent();
  });
  return (
    <section aria-label="Tin nháp" className="space-y-2 rounded-lg border bg-card p-3">
      <p className="flex items-center gap-1.5 font-medium"><Sparkles className="size-4" /> Tin nháp</p>
      <Textarea aria-label="Tin báo giá" rows={10} value={text} onChange={(e) => setText(e.target.value)} />
      <div className="flex flex-wrap gap-2">
        <Button type="button" size="sm" disabled={pending || drafting || !text.trim()} onClick={copy}><Copy /> {pending ? "Đang chép…" : run.incomplete ? "Chép tin" : `Chép tin kèm link, khoá RV${rv}`}</Button>
        <Button type="button" size="sm" variant="outline" disabled={pending || drafting} onClick={redraft}><RotateCcw /> {drafting ? "Đang soạn lại…" : "Soạn lại tin"}</Button>
      </div>
    </section>
  );
}

/** Ở request chưa có báo giá: nút bắt đầu, rồi tiến độ và kết quả */
export function AiQuoteStart({ requestId, initial, canStart }: { requestId: string; initial?: AiQuoteView; canStart: boolean }) {
  const { run, set, refresh } = useAiQuote(requestId, initial);
  const [pending, start] = useRun();
  const [ages, setAges] = useState("");
  if (run)
    return (
      <div className="max-w-xl space-y-3 text-sm">
        <AiQuoteCard run={run} requestId={requestId} onChange={set} />
        {run.message && !run.conversationId && <QuoteMessage key={run.id} run={run} onSent={refresh} />}
        {run.message && run.conversationId && <p className="text-xs text-muted-foreground">Tin nháp nằm ở ô trả lời trong mục Chat.</p>}
      </div>
    );
  if (!canStart) return null;
  return (
    <div className="flex flex-wrap items-center gap-2">
      <Input aria-label="Tuổi trẻ em" placeholder="Tuổi trẻ em: 8, 5" value={ages} onChange={(e) => setAges(e.target.value)} className="h-8 w-40" />
      <Button type="button" size="sm" disabled={pending} onClick={() => start(async () => {
        const kids = parseAges(ages);
        if (!kids) return void toast.error('Ghi tuổi từng bé, vd. "8, 5"');
        const r = await startAiQuote(requestId, kids.length ? { childAges: kids } : {});
        if (r.error) return void toast.error(r.error);
        await refresh();
      })}><Sparkles /> {pending ? "Đang bắt đầu…" : "Báo giá bằng AI"}</Button>
      <InfoTip>AI lên chương trình từ tour mẫu, tính giá và soạn tin (1–3 phút). Kết quả là báo giá nháp: không gửi gì cho khách. Cần ngày đến, số khách (gồm cả trẻ em), số ngày hoặc tour mẫu.</InfoTip>
    </div>
  );
}
