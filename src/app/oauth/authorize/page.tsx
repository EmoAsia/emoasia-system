import { AlertCircle, Bot } from "lucide-react";
import { redirect } from "next/navigation";
import { answerOAuth } from "@/app/actions/oauth";
import { InfoTip } from "@/components/info-tip";
import { ToneBadge } from "@/components/status-badge";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { checkAuthorize, type AuthorizeParams } from "@/lib/auth/oauth";
import { requestOrigin } from "@/lib/auth/origin";
import { db } from "@/lib/data/repo";
import { sql } from "@/lib/data/sql";
import { ROLE_LABEL } from "@/lib/domain/labels";
import { mcpEnabled } from "@/lib/features";
import { aiAccessFor, aiAccessLabel } from "@/lib/mcp/access";
import { currentUser, impersonation } from "@/lib/session";

export const metadata = { title: "Cho phép kết nối AI" };
export const dynamic = "force-dynamic";

const KEYS = ["response_type", "client_id", "redirect_uri", "code_challenge", "code_challenge_method", "state", "scope", "resource"] as const;

function Shell({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex min-h-svh items-center justify-center bg-muted/40 p-4">
      <div className="w-full max-w-md">{children}</div>
    </div>
  );
}

function Problem({ message }: { message: string }) {
  return (
    <Shell>
      <Alert variant="destructive">
        <AlertCircle />
        <AlertDescription>{message}</AlertDescription>
      </Alert>
    </Shell>
  );
}

/**
 * Trang cho phép OAuth (docs/MCP.md): Claude / ChatGPT mở trang này khi thêm connector tùy chỉnh.
 * Chưa đăng nhập → đăng nhập xong quay lại. Ai có vai trò được AI đọc là tự cho phép được.
 */
export default async function AuthorizePage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const sp = await searchParams;
  const p: AuthorizeParams = Object.fromEntries(KEYS.map((k) => [k, typeof sp[k] === "string" ? (sp[k] as string) : undefined]));
  const origin = await requestOrigin();
  const check = await checkAuthorize((await sql()).query, p, origin);
  if (check.kind === "fatal") return <Problem message={check.message} />;
  // Ai cũng đăng ký được ứng dụng → không tự chuyển sang redirect_uri khi người dùng chưa bấm gì
  if (check.kind === "redirect") return <Problem message={`Yêu cầu kết nối không hợp lệ: ${new URL(check.url).searchParams.get("error_description")}`} />;

  const user = await currentUser();
  if (!user) {
    const qs = new URLSearchParams(Object.entries(p).filter((e): e is [string, string] => e[1] !== undefined)).toString();
    redirect(`/api/oauth/login?next=${encodeURIComponent(`/oauth/authorize?${qs}`)}`);
  }
  const d = await db();
  if (!mcpEnabled(d.settings)) return <Problem message="Kết nối AI (MCP) đang tắt — Quản trị bật ở Quản trị › Tính năng." />;
  if (await impersonation()) return <Problem message="Không kết nối AI khi đang đăng nhập thay người dùng." />;
  const access = aiAccessFor(d.settings, user.role);
  if (!access.read) return <Problem message={`Vai trò ${ROLE_LABEL[user.role]} chưa được dùng AI — liên hệ Quản trị.`} />;

  const back = new URL(check.redirectUri).host;
  const hidden = Object.entries({ ...p, redirect_uri: check.redirectUri }).filter((e): e is [string, string] => e[1] !== undefined);

  return (
    <Shell>
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Bot className="size-5" />
            Cho phép {check.app} truy cập EmoAsia?
            <InfoTip>
              AI sẽ làm việc dưới tên bạn, theo đúng quyền của bạn trong app và mức Quản trị cho phép với vai trò của bạn. Dữ liệu AI đọc được gửi sang
              nhà cung cấp AI. Mỗi lần AI gọi đều ghi nhật ký; thu hồi bất cứ lúc nào ở Kết nối AI.
            </InfoTip>
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 text-sm">
            <dt className="text-muted-foreground">Tài khoản</dt>
            <dd>
              {user.name} <span className="text-muted-foreground">· {ROLE_LABEL[user.role]}</span>
            </dd>
            <dt className="text-muted-foreground">AI được</dt>
            <dd>
              <ToneBadge t={access.write ? "amber" : "blue"}>{aiAccessLabel(access)}</ToneBadge>
            </dd>
            <dt className="text-muted-foreground">Quay về</dt>
            <dd className="break-all font-mono text-xs leading-5">{back}</dd>
          </dl>
          {check.local && (
            <Alert>
              <AlertCircle />
              <AlertDescription>Chỉ cho phép khi bạn vừa tự mở kết nối từ một chương trình trên máy này (vd. Claude Code). Chương trình tự khai tên là “{check.client.name}”.</AlertDescription>
            </Alert>
          )}
          <form action={answerOAuth} className="flex justify-end gap-2">
            {hidden.map(([k, v]) => (
              <input key={k} type="hidden" name={k} value={v} />
            ))}
            <Button type="submit" name="decision" value="deny" variant="outline">
              Từ chối
            </Button>
            <Button type="submit" name="decision" value="allow">
              Cho phép
            </Button>
          </form>
        </CardContent>
      </Card>
    </Shell>
  );
}
