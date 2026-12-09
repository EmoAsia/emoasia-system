"use client";

import { Check, Copy } from "lucide-react";
import { useActionState, useState, useTransition } from "react";
import { toast } from "sonner";
import { createMyApiToken, revokeApiTokenAction, type CreateTokenState } from "@/app/actions/api-tokens";
import { Field } from "@/components/form-field";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { configSnippets } from "@/lib/mcp/config";

export function CopyBlock({ label, text }: { label: string; text: string }) {
  const [done, setDone] = useState(false);
  return (
    <div className="space-y-1">
      <div className="flex items-center justify-between gap-2">
        <span className="text-sm font-medium">{label}</span>
        <Button
          type="button"
          size="sm"
          variant="outline"
          aria-label={`Copy ${label}`}
          onClick={() => navigator.clipboard.writeText(text).then(() => { setDone(true); setTimeout(() => setDone(false), 1500); })}
        >
          {done ? <Check /> : <Copy />} {done ? "Đã copy" : "Copy"}
        </Button>
      </div>
      <pre className="overflow-x-auto rounded-md bg-muted p-3 text-xs"><code>{text}</code></pre>
    </div>
  );
}

export function CreateTokenForm({ url, defaultDays, maxDays }: { url: string; defaultDays: number; maxDays: number }) {
  const [state, action, pending] = useActionState<CreateTokenState, FormData>(createMyApiToken, {});
  const snip = state.token ? configSnippets(url, state.token) : null;
  return (
    <div className="space-y-4">
      <form action={action} className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_9rem_auto] sm:items-end">
        <Field label="Tên token" htmlFor="token-name">
          <Input id="token-name" name="name" placeholder="vd. Claude Desktop máy công ty" maxLength={80} required />
        </Field>
        <Field label="Hạn dùng (ngày)" htmlFor="token-days">
          <Input id="token-days" name="days" type="number" min={1} max={maxDays} defaultValue={defaultDays} required />
        </Field>
        <Button type="submit" disabled={pending}>{pending ? "Đang tạo…" : "Tạo token"}</Button>
      </form>
      {state.error && (
        <Alert variant="destructive">
          <AlertDescription>{state.error}</AlertDescription>
        </Alert>
      )}
      {snip && (
        <div className="space-y-3 rounded-md border border-amber-300 bg-amber-50 p-3 dark:border-amber-700 dark:bg-amber-950/40">
          <p className="text-sm font-medium">Token “{state.name}” chỉ hiện 1 lần — copy ngay, không gửi cho người khác. Mất thì thu hồi và tạo token mới.</p>
          <CopyBlock label="Token" text={state.token!} />
          <CopyBlock label="Claude Code — chạy trong terminal" text={snip.claudeCode} />
          <CopyBlock label="Claude Desktop — dán vào claude_desktop_config.json" text={snip.claudeDesktop} />
        </div>
      )}
    </div>
  );
}

export function RevokeButton({ id, name }: { id: string; name: string }) {
  const [pending, start] = useTransition();
  return (
    <Button
      size="sm"
      variant="outline"
      disabled={pending}
      aria-label={`Thu hồi token ${name}`}
      onClick={() => {
        if (!confirm(`Thu hồi token “${name}”? Máy đang dùng token này sẽ mất kết nối ngay.`)) return;
        start(async () => {
          const r = await revokeApiTokenAction(id);
          if (r.error) toast.error(r.error);
          else toast.success("Đã thu hồi token");
        });
      }}
    >
      Thu hồi
    </Button>
  );
}
