"use client";

import { useState, useTransition } from "react";
import { toast } from "sonner";
import { Copy, Link2, Pencil, Plus, ShieldCheck, Trash2, Webhook } from "lucide-react";
import { checkChannel, deleteChannel, rotateWebhook, saveChannel } from "@/app/actions/integrations";
import { ActionDialog } from "@/components/action-dialog";
import { Field } from "@/components/form-field";
import { ToneBadge } from "@/components/status-badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import type { IntegrationChannel } from "@/lib/integrations/store";

const fmt = (iso?: string) => (iso ? new Date(iso).toLocaleString("vi-VN", { timeZone: "Asia/Ho_Chi_Minh" }) : "—");

export function ChannelDialog({ c, canStoreToken }: { c?: IntegrationChannel; canStoreToken: boolean }) {
  return (
    <ActionDialog
      trigger={c ? <Button variant="ghost" size="icon" className="size-8" aria-label={`Sửa ${c.name}`}><Pencil className="size-4" /></Button> : <Button size="sm"><Plus /> Thêm trang</Button>}
      title={c ? `Sửa ${c.name}` : "Thêm trang Pancake"}
      description="Token trang lấy ở Pancake › Cài đặt trang › Công cụ › Public API access token. Token được mã hoá khi lưu và không xem lại được."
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
  const [pending, start] = useTransition();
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
  const [pending, start] = useTransition();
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

function DeleteButton({ c }: { c: IntegrationChannel }) {
  const [pending, start] = useTransition();
  return (
    <Button variant="ghost" size="icon" className="size-8 text-rose-600" aria-label={`Xoá ${c.name}`} disabled={pending}
      onClick={() => confirm(`Xoá trang ${c.name}? Token và sự kiện webhook đã nhận của trang này sẽ bị xoá; nhớ tắt webhook trên Pancake.`) && start(async () => {
        const r = await deleteChannel(c.id);
        if (r.error) toast.error(r.error);
        else toast.success("Đã xoá");
      })}>
      <Trash2 className="size-4" />
    </Button>
  );
}

export function IntegrationsPanel({ channels, canStoreToken }: { channels: IntegrationChannel[]; canStoreToken: boolean }) {
  return (
    <div className="space-y-3">
      {!canStoreToken && (
        <p className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-900 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-200">
          Môi trường này chưa có khoá mã hoá <code>APP_ENCRYPTION_KEY</code> nên không lưu / dùng được token. Khoá chỉ đặt ở môi trường Production trên Vercel.
        </p>
      )}
      {channels.length === 0 && <p className="text-sm text-muted-foreground">Chưa nối trang nào.</p>}
      {channels.map((c) => {
        const stale = c.hasWebhook && c.active && c.lastEventAt && Date.now() - Date.parse(c.lastEventAt) > 3 * 86_400_000;
        return (
          <div key={c.id} className="rounded-lg border p-3">
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-medium">{c.name}</span>
              <span className="font-mono text-xs text-muted-foreground">{c.pageId}</span>
              {c.platform && <ToneBadge t="gray">{c.platform}</ToneBadge>}
              {c.active ? <ToneBadge t="green">Đang dùng</ToneBadge> : <ToneBadge t="gray">Tắt</ToneBadge>}
              <span className="ml-auto flex items-center gap-1">
                <ChannelDialog c={c} canStoreToken={canStoreToken} />
                <DeleteButton c={c} />
              </span>
            </div>
            <dl className="mt-2 grid gap-x-6 gap-y-1 text-sm sm:grid-cols-2">
              <div className="flex gap-2"><dt className="text-muted-foreground">Token:</dt><dd>{c.hasToken ? <span className="font-mono">••••{c.tokenHint}</span> : <span className="text-amber-700">chưa có</span>}</dd></div>
              <div className="flex gap-2">
                <dt className="text-muted-foreground">Kiểm tra:</dt>
                <dd>{c.lastCheckAt ? <>{c.lastCheckOk ? <span className="text-emerald-700">OK</span> : <span className="text-rose-600" title={c.lastCheckError}>Lỗi</span>} · {fmt(c.lastCheckAt)}</> : "chưa kiểm tra"}</dd>
              </div>
              <div className="flex gap-2"><dt className="text-muted-foreground">Webhook:</dt><dd>{c.hasWebhook ? "đã tạo URL" : <span className="text-amber-700">chưa tạo</span>}</dd></div>
              <div className="flex gap-2">
                <dt className="text-muted-foreground">Sự kiện:</dt>
                <dd className={stale ? "text-amber-700" : undefined}>{c.eventsToday} hôm nay · lần cuối {fmt(c.lastEventAt)}{stale && " — lâu không nhận, kiểm tra webhook trên Pancake"}</dd>
              </div>
            </dl>
            {c.lastCheckOk === false && c.lastCheckError && <p className="mt-1 text-xs break-all text-rose-600">{c.lastCheckError}</p>}
            <div className="mt-2 flex flex-wrap gap-2">
              {c.hasToken && <CheckButton id={c.id} />}
              <WebhookButton c={c} />
            </div>
          </div>
        );
      })}
    </div>
  );
}
