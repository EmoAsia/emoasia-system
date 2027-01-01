"use client";

import { confirmDialog } from "@/components/confirm-dialog";
import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { BookUser, Copy, History, Link2, Pencil, Plus, ShieldCheck, Trash2, Webhook } from "lucide-react";
import { checkChannel, pauseChatHistory, removeChannel, rotateWebhook, saveChannel, startChatDirectory, startChatHistory } from "@/app/actions/integrations";
import { ActionDialog } from "@/components/action-dialog";
import { Field } from "@/components/form-field";
import { ToneBadge } from "@/components/status-badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useRun } from "@/components/use-run";
import { SILENT_HOURS, dayHoursSince, vnDay } from "@/lib/inbox";
import type { DirectoryJob } from "@/lib/integrations/directory";
import type { HistoryJob } from "@/lib/integrations/history-job";
import type { IntegrationChannel } from "@/lib/integrations/store";
import { cn } from "@/lib/utils";
import { addDays, fmtDate, fmtDateTime, todayISO } from "@/lib/domain/dates";

const fmt = (iso?: string) => (iso ? fmtDateTime(iso) : "—");

export function ChannelDialog({ c, canStoreToken }: { c?: IntegrationChannel; canStoreToken: boolean }) {
  return (
    <ActionDialog
      trigger={c ? <Button variant="ghost" size="icon" className="size-8" aria-label={`Sửa ${c.name}`}><Pencil className="size-4" /></Button> : <Button size="sm"><Plus /> Thêm trang</Button>}
      title={c ? `Sửa ${c.name}` : "Thêm trang Pancake"}
      info="Token trang lấy ở Pancake › Cài đặt trang › Công cụ › Public API access token. Token được mã hoá khi lưu và không xem lại được."
      action={saveChannel.bind(null, c?.id ?? null)}
      formClassName="sm:grid-cols-2"
    >
      {(e) => (
        <>
          <Field label="Tên trang *" htmlFor="ic-name" error={e.name}><Input id="ic-name" name="name" defaultValue={c?.name} placeholder="EmoAsia Travel (Fanpage)" /></Field>
          <Field label="page_id *" htmlFor="ic-page" error={e.pageId}><Input id="ic-page" name="pageId" defaultValue={c?.pageId} className="font-mono" placeholder="123456789012345" /></Field>
          <Field label="Kênh" htmlFor="ic-platform"><Input id="ic-platform" name="platform" defaultValue={c?.platform} placeholder="Facebook / Instagram / TikTok…" /></Field>
          <Field
            label={c?.hasToken ? `Token trang (đang có ••••${c.tokenHint ?? ""} — để trống = giữ nguyên)` : "Token trang *"}
            htmlFor="ic-token"
            error={e.token}
            hint={canStoreToken ? undefined : "Môi trường này không có khoá mã hoá — chỉ lưu token trên bản production"}
          >
            <Input id="ic-token" name="token" type="password" autoComplete="off" disabled={!canStoreToken} />
          </Field>
          <Label className="font-normal sm:col-span-2"><input type="checkbox" name="active" defaultChecked={c ? c.active : true} /> Đang dùng (bỏ tick = bỏ qua sự kiện của trang này)</Label>
        </>
      )}
    </ActionDialog>
  );
}

function WebhookButton({ c }: { c: IntegrationChannel }) {
  const [url, setUrl] = useState<string | null>(null);
  const [pending, start] = useRun();
  return (
    <Dialog onOpenChange={(o) => !o && setUrl(null)}>
      <DialogTrigger asChild>
        <Button variant="outline" size="sm"><Webhook /> {c.hasWebhook ? "Tạo lại URL webhook" : "Tạo URL webhook"}</Button>
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>URL webhook — {c.name}</DialogTitle>
          <DialogDescription>
            Dán URL vào Pancake › Cài đặt trang › Công cụ › Webhook. URL chứa mã bí mật, <b>chỉ hiện 1 lần</b>; tạo lại thì URL cũ hết hiệu lực.
            Mỗi trang bật webhook tốn thêm 1 connection slot của gói Pancake.
          </DialogDescription>
        </DialogHeader>
        {url ? (
          <div className="flex items-center gap-2">
            <Input readOnly aria-label="URL webhook" value={url} className="font-mono text-xs" onFocus={(e) => e.currentTarget.select()} />
            <Button size="icon" variant="outline" aria-label="Sao chép URL" onClick={() => { void navigator.clipboard?.writeText(url); toast.success("Đã sao chép"); }}><Copy className="size-4" /></Button>
          </div>
        ) : (
          <DialogFooter>
            <Button
              disabled={pending}
              onClick={() => start(async () => {
                const r = await rotateWebhook(c.id);
                if (r.error) return void toast.error(r.error);
                setUrl(r.url ?? null);
              })}
            >
              <Link2 /> {c.hasWebhook ? "Tạo URL mới (URL cũ ngừng hoạt động)" : "Tạo URL"}
            </Button>
          </DialogFooter>
        )}
      </DialogContent>
    </Dialog>
  );
}

function CheckButton({ id }: { id: string }) {
  const [pending, start] = useRun();
  return (
    <Button variant="outline" size="sm" disabled={pending} onClick={() => start(async () => {
      const r = await checkChannel(id);
      if (r.error) toast.error(r.error);
      else toast.success("Kết nối Pancake OK");
    })}>
      <ShieldCheck /> {pending ? "Đang kiểm tra…" : "Kiểm tra kết nối"}
    </Button>
  );
}

const JOB_STATUS = { RUNNING: "Đang tải", PAUSED: "Đã dừng", DONE: "Xong", ERROR: "Lỗi" } as const;
const num = (n: number) => n.toLocaleString("vi-VN");

/** Đang tải thì trang tự làm mới, mỗi lần làm mới chạy thêm một đợt */
function useAutoRefresh(running: boolean) {
  const router = useRouter();
  useEffect(() => {
    if (!running) return;
    const t = setInterval(() => { if (document.visibilityState === "visible") router.refresh(); }, 20_000);
    return () => clearInterval(t);
  }, [running, router]);
}

function DirectoryLine({ j }: { j: DirectoryJob }) {
  useAutoRefresh(j.status === "RUNNING");
  return (
    <div className="flex gap-2 sm:col-span-2">
      <dt className="shrink-0 text-muted-foreground">Danh bạ:</dt>
      <dd>
        <span className={j.status === "ERROR" ? "text-rose-700" : j.status === "DONE" ? "text-emerald-700" : undefined}>{JOB_STATUS[j.status]}</span>
        {" "}· từ {fmtDate(vnDay(j.fromAt))}{j.cursorAt && j.status !== "DONE" && <> · đã tới {fmtDate(vnDay(j.cursorAt))}</>} · {num(j.count)} hội thoại
        {j.lastError && <span className="block text-xs break-words text-amber-700">{j.lastError}</span>}
      </dd>
    </div>
  );
}

function DirectoryButton({ c, j }: { c: IntegrationChannel; j?: DirectoryJob }) {
  if (j?.status === "RUNNING") return null;
  return (
    <ActionDialog
      trigger={<Button variant="outline" size="sm"><BookUser /> {j ? "Tải tiếp danh bạ" : "Tải danh bạ"}</Button>}
      title={`Tải danh bạ: ${c.name}`}
      info="Chỉ lấy tên khách và mã hội thoại chưa có trong app, không tải tin, nên nhẹ hơn nhiều so với tải chat cũ. Trợ lý AI (MCP) tìm theo tên ra hội thoại cũ rồi tải đúng cuộc đó về."
      action={startChatDirectory.bind(null, c.id)}
      submitLabel="Bắt đầu tải"
    >
      {(e) => <Field label="Từ ngày *" htmlFor={`id-${c.id}`} error={e.from}><Input id={`id-${c.id}`} name="from" type="date" max={todayISO()} defaultValue={j ? vnDay(j.fromAt) : addDays(todayISO(), -365)} /></Field>}
    </ActionDialog>
  );
}

function HistoryLine({ j }: { j: HistoryJob }) {
  useAutoRefresh(j.status === "RUNNING");
  return (
    <div className="flex gap-2 sm:col-span-2">
      <dt className="shrink-0 text-muted-foreground">Chat cũ:</dt>
      <dd>
        <span className={j.status === "ERROR" ? "text-rose-700" : j.status === "DONE" ? "text-emerald-700" : undefined}>{JOB_STATUS[j.status]}</span>
        {" "}· từ {fmtDate(vnDay(j.fromAt))}{j.cursorAt && !j.listed && <> · đã tới {fmtDate(vnDay(j.cursorAt))}</>} · thêm {num(j.added)} hội thoại, {num(j.messages)} tin
        {j.pending > 0 && <> · còn {num(j.pending)} hội thoại chờ tải tin</>}
        {j.lastError && <span className="block text-xs break-words text-amber-700">{j.lastError}</span>}
      </dd>
    </div>
  );
}

function HistoryButtons({ c, j }: { c: IntegrationChannel; j?: HistoryJob }) {
  const [pending, start] = useRun();
  if (j?.status === "RUNNING") {
    return (
      <Button variant="outline" size="sm" disabled={pending} onClick={() => start(async () => {
        const r = await pauseChatHistory(c.id);
        if (r.error) toast.error(r.error);
      })}><History /> Dừng tải chat cũ</Button>
    );
  }
  return (
    <ActionDialog
      trigger={<Button variant="outline" size="sm"><History /> {j ? "Tải tiếp chat cũ" : "Tải chat cũ"}</Button>}
      title={`Tải chat cũ: ${c.name}`}
      info="Tải tin cũ của hội thoại đang có trước, rồi thêm hội thoại từ ngày đã chọn, đi từ mới về cũ. Mỗi hội thoại tối đa 300 tin gần nhất. Hội thoại khách nhắn lần cuối quá 7 ngày nằm ở tab Bỏ qua của Pancake Leads (lý do Chat cũ), không báo sales; khách nhắn thêm thì về Mới. Chạy nền, đóng trang được; tự dừng khi database gần đầy."
      action={startChatHistory.bind(null, c.id)}
      submitLabel="Bắt đầu tải"
    >
      {(e) => <Field label="Từ ngày *" htmlFor={`ih-${c.id}`} error={e.from}><Input id={`ih-${c.id}`} name="from" type="date" max={todayISO()} defaultValue={j ? vnDay(j.fromAt) : addDays(todayISO(), -180)} /></Field>}
    </ActionDialog>
  );
}

/** Trang đã có hội thoại → Ngừng dùng (giữ chat); trang chưa nhận tin nào → xoá hẳn */
function RemoveButton({ c }: { c: IntegrationChannel }) {
  const [pending, start] = useRun();
  const keep = c.chats > 0;
  // Đã ngừng dùng
  if (keep && !c.active && !c.hasToken && !c.hasWebhook) return null;
  const text = keep
    ? `Ngừng dùng trang ${c.name}? Token và URL webhook bị bỏ, trang không nhận tin nữa. ${c.chats} hội thoại đã nhận giữ nguyên trong request / booking. Nhớ tắt webhook trên Pancake.`
    : `Xoá trang ${c.name}? Trang chưa có hội thoại nào; token và URL webhook bị xoá. Nhớ tắt webhook trên Pancake.`;
  return (
    <Button variant="ghost" size={keep ? "sm" : "icon"} className={cn("h-8 text-rose-700", !keep && "w-8")} aria-label={keep ? undefined : `Xoá ${c.name}`} disabled={pending}
      onClick={() => confirmDialog(text, "Tiếp tục").then((ok) => { if (ok) start(async () => {
        const r = await removeChannel(c.id);
        if (r.error) toast.error(r.error);
        else toast.success(r.retired ? "Đã ngừng dùng trang" : "Đã xoá");
      }); })}>
      {keep ? "Ngừng dùng" : <Trash2 className="size-4" />}
    </Button>
  );
}

export function IntegrationsPanel({ channels, jobs, dirs, canStoreToken }: { channels: IntegrationChannel[]; jobs: HistoryJob[]; dirs: DirectoryJob[]; canStoreToken: boolean }) {
  return (
    <div className="space-y-3">
      {!canStoreToken && (
        <p className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-900 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-200">
          Môi trường này chưa có khoá mã hoá <code>APP_ENCRYPTION_KEY</code> nên không lưu / dùng được token. Khoá chỉ đặt ở môi trường Production trên Vercel.
        </p>
      )}
      {channels.length === 0 && <p className="text-sm text-muted-foreground">Chưa nối trang nào.</p>}
      {channels.map((c) => {
        const job = jobs.find((j) => j.channelId === c.id);
        const dir = dirs.find((j) => j.channelId === c.id);
        const stale = c.hasWebhook && c.active && c.lastEventAt && dayHoursSince(c.lastEventAt) >= SILENT_HOURS;
        return (
          <div key={c.id} className="rounded-lg border p-3">
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-medium">{c.name}</span>
              <span className="font-mono text-xs text-muted-foreground">{c.pageId}</span>
              {c.platform && <ToneBadge t="gray">{c.platform}</ToneBadge>}
              {c.active ? <ToneBadge t="green">Đang dùng</ToneBadge> : <ToneBadge t="gray">Tắt</ToneBadge>}
              <span className="ml-auto flex items-center gap-1">
                <ChannelDialog c={c} canStoreToken={canStoreToken} />
                <RemoveButton c={c} />
              </span>
            </div>
            <dl className="mt-2 grid gap-x-6 gap-y-1 text-sm sm:grid-cols-2">
              <div className="flex gap-2"><dt className="text-muted-foreground">Token:</dt><dd>{c.hasToken ? <span className="font-mono">••••{c.tokenHint}</span> : <span className="text-amber-700">chưa có</span>}</dd></div>
              <div className="flex gap-2">
                <dt className="text-muted-foreground">Kiểm tra:</dt>
                <dd>{c.lastCheckAt ? <>{c.lastCheckOk ? <span className="text-emerald-700">OK</span> : <span className="text-rose-700" title={c.lastCheckError}>Lỗi</span>} · {fmt(c.lastCheckAt)}</> : "chưa kiểm tra"}</dd>
              </div>
              <div className="flex gap-2"><dt className="text-muted-foreground">Webhook:</dt><dd>{c.hasWebhook ? "đã tạo URL" : <span className="text-amber-700">chưa tạo</span>}</dd></div>
              <div className="flex gap-2">
                <dt className="text-muted-foreground">Sự kiện:</dt>
                <dd className={stale ? "text-amber-700" : undefined}>{c.eventsToday} hôm nay · lần cuối {fmt(c.lastEventAt)}{stale && " — lâu không nhận, kiểm tra webhook trên Pancake"}</dd>
              </div>
              {job && <HistoryLine j={job} />}
              {dir && <DirectoryLine j={dir} />}
            </dl>
            {c.lastCheckOk === false && c.lastCheckError && <p className="mt-1 text-xs break-all text-rose-700">{c.lastCheckError}</p>}
            <div className="mt-2 flex flex-wrap gap-2">
              {c.hasToken && <CheckButton id={c.id} />}
              <WebhookButton c={c} />
              {c.hasToken && c.active && <HistoryButtons c={c} j={job} />}
              {c.hasToken && c.active && <DirectoryButton c={c} j={dir} />}
            </div>
          </div>
        );
      })}
    </div>
  );
}
