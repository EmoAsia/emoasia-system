"use client";

import { confirmDialog } from "@/components/confirm-dialog";
import { keepValues } from "@/components/action-dialog";
import { Check, Copy } from "lucide-react";
import { useActionState, useState } from "react";
import { toast } from "sonner";
import { claimMyApiToken, issueApiTokenAction, revokeApiTokenAction, type ClaimTokenState, type IssueTokenState } from "@/app/actions/api-tokens";
import { Field } from "@/components/form-field";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { guard, useRun } from "@/components/use-run";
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

export interface UserOption {
  id: string;
  label: string;
}

/** Quản trị cấp token cho người dùng (chờ người đó nhận) */
export function IssueTokenForm({ users, defaultDays, maxDays }: { users: UserOption[]; defaultDays: number; maxDays: number }) {
  const [state, action, pending] = useActionState<IssueTokenState, FormData>(guard(issueApiTokenAction), {});
  return (
    <div className="space-y-3">
      <form onSubmit={keepValues(action)} className="grid gap-3 md:grid-cols-[minmax(0,14rem)_minmax(0,1fr)_8rem_auto] md:items-end">
        <Field label="Người dùng" htmlFor="token-user">
          <select id="token-user" name="userId" required defaultValue="" className="h-9 w-full rounded-md border bg-card px-2 text-sm">
            <option value="" disabled>Chọn người dùng</option>
            {users.map((u) => <option key={u.id} value={u.id}>{u.label}</option>)}
          </select>
        </Field>
        <Field label="Tên token" htmlFor="token-name">
          <Input id="token-name" name="name" placeholder="vd. Claude Desktop máy công ty" maxLength={80} required />
        </Field>
        <Field label="Hạn dùng (ngày)" htmlFor="token-days">
          <Input id="token-days" name="days" type="number" min={1} max={maxDays} defaultValue={defaultDays} required />
        </Field>
        <Button type="submit" disabled={pending}>{pending ? "Đang cấp…" : "Cấp token"}</Button>
      </form>
      {state.error && (
        <Alert variant="destructive">
          <AlertDescription>{state.error}</AlertDescription>
        </Alert>
      )}
      {state.ok && <p className="text-sm text-emerald-700 dark:text-emerald-400">Đã cấp token cho {state.userName} — chờ người đó nhận trong trang Kết nối AI.</p>}
    </div>
  );
}

/** Người dùng nhận token được cấp: token hiện 1 lần kèm cấu hình Claude điền sẵn */
export function ClaimTokenButton({ id, name, url }: { id: string; name: string; url: string }) {
  const [state, setState] = useState<ClaimTokenState>({});
  const [pending, start] = useRun();
  const snip = state.token ? configSnippets(url, state.token) : null;
  if (snip) {
    return (
      <div className="space-y-3 rounded-md border border-amber-300 bg-amber-50 p-3 text-left dark:border-amber-700 dark:bg-amber-950/40">
        <p className="text-sm font-medium">Token “{state.name}” chỉ hiện 1 lần — copy ngay, không gửi cho người khác. Mất thì nhờ Quản trị cấp token mới.</p>
        <CopyBlock label="Token" text={state.token!} />
        <CopyBlock label="Claude Code — chạy trong terminal" text={snip.claudeCode} />
        <CopyBlock label="Claude Desktop — dán vào claude_desktop_config.json" text={snip.claudeDesktop} />
      </div>
    );
  }
  return (
    <Button
      size="sm"
      disabled={pending}
      aria-label={`Nhận token ${name}`}
      onClick={() =>
        start(async () => {
          const r = await claimMyApiToken(id);
          if (r.error) toast.error(r.error);
          else setState(r);
        })
      }
    >
      Nhận token
    </Button>
  );
}

export function RevokeButton({ id, name }: { id: string; name: string }) {
  const [pending, start] = useRun();
  return (
    <Button
      size="sm"
      variant="outline"
      disabled={pending}
      aria-label={`Thu hồi token ${name}`}
      onClick={async () => {
        if (!(await confirmDialog(`Thu hồi token “${name}”? Máy đang dùng token này sẽ mất kết nối ngay.`, "Thu hồi"))) return;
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
