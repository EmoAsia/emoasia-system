import Link from "next/link";
import { headers } from "next/headers";
import { InfoTip } from "@/components/info-tip";
import { PageBody, PageHeader } from "@/components/page-header";
import { ToneBadge } from "@/components/status-badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { API_TOKEN_DAYS, API_TOKEN_MAX_DAYS, listApiTokens, tokenActive, type ApiTokenRow } from "@/lib/auth/api-token";
import { db } from "@/lib/data/repo";
import { sql } from "@/lib/data/sql";
import { mcpEnabled } from "@/lib/features";
import { configSnippets } from "@/lib/mcp/config";
import { AI_SCOPE_LABEL, AI_WRITE_SCOPES, aiScopesFor } from "@/lib/mcp/scopes";
import { isAdmin } from "@/lib/rbac";
import { impersonation, requireUser } from "@/lib/session";
import { CopyBlock, CreateTokenForm, RevokeButton } from "./token-ui";

export const metadata = { title: "Kết nối AI" };
export const dynamic = "force-dynamic";

const fmtTs = (iso: string | null) => (iso ? new Date(iso).toLocaleString("vi-VN", { timeZone: "Asia/Ho_Chi_Minh", dateStyle: "short", timeStyle: "short" }) : "—");

/** Kết nối AI (MCP): token cá nhân cho Claude Desktop / Claude Code — docs/MCP.md */
export default async function AiConnectPage() {
  const user = await requireUser();
  const d = await db();
  const on = mcpEnabled(d.settings);
  const admin = isAdmin(user);
  const imp = await impersonation();
  const h = await headers();
  const host = h.get("x-forwarded-host") ?? h.get("host") ?? "localhost";
  const proto = h.get("x-forwarded-proto") ?? (host.startsWith("localhost") ? "http" : "https");
  const url = `${proto}://${host}/api/mcp`;
  const q = (await sql()).query;
  const mine = await listApiTokens(q, user.id);
  const all = admin ? (await listApiTokens(q)).filter((t) => t.userId !== user.id) : [];
  const nameOf = (id: string) => d.users.find((u) => u.id === id)?.name ?? "—";
  const snip = configSnippets(url);
  const scopes = aiScopesFor(d.settings, user.role);

  return (
    <>
      <PageHeader
        title="Kết nối AI"
        info="Claude Desktop / Claude Code dùng token của bạn để làm việc thay bạn, trong phạm vi Quản trị cấp cho vai trò của bạn và không vượt quyền của bạn trong app. Không có email, điện thoại, hộ chiếu của khách. Dữ liệu AI đọc được gửi sang nhà cung cấp AI. Mỗi lần AI gọi đều ghi nhật ký."
      />
      <PageBody>
        {!on && (
          <Card>
            <CardContent className="text-sm">
              Kết nối AI (MCP) đang tắt.{" "}
              {admin ? <Link href="/admin/features" className="underline">Bật ở Quản trị › Tính năng</Link> : "Liên hệ Quản trị để bật."}
            </CardContent>
          </Card>
        )}

        {on && (
          <Card>
            <CardHeader>
              <CardTitle>AI của bạn được làm<InfoTip>Theo vai trò của bạn — Quản trị đặt ở Quản trị › Tính năng.</InfoTip></CardTitle>
            </CardHeader>
            <CardContent className="flex flex-wrap gap-1.5">
              {scopes.length === 0 && <span className="text-sm text-muted-foreground">Chưa được cấp nhóm nào — AI chỉ xem được bạn là ai.</span>}
              {scopes.map((x) => (
                <ToneBadge key={x} t={AI_WRITE_SCOPES.includes(x) ? "amber" : "blue"}>
                  {AI_SCOPE_LABEL[x]}{AI_WRITE_SCOPES.includes(x) ? " (ghi)" : ""}
                </ToneBadge>
              ))}
            </CardContent>
          </Card>
        )}

        {on && !imp && (
          <Card>
            <CardHeader>
              <CardTitle>Tạo token<InfoTip>Token chạy dưới quyền của bạn: AI thấy đúng những gì bạn thấy trong app. Mỗi người tối đa 5 token còn hiệu lực; mỗi máy / ứng dụng nên dùng 1 token riêng để thu hồi riêng được.</InfoTip></CardTitle>
            </CardHeader>
            <CardContent>
              <CreateTokenForm url={url} defaultDays={API_TOKEN_DAYS} maxDays={API_TOKEN_MAX_DAYS} />
            </CardContent>
          </Card>
        )}

        <Card>
          <CardHeader>
            <CardTitle>Token của bạn</CardTitle>
          </CardHeader>
          <CardContent className="px-0">
            <TokenTable rows={mine} />
          </CardContent>
        </Card>

        {on && (
          <Card>
            <CardHeader>
              <CardTitle>Cài vào Claude<InfoTip>Thay &lt;token&gt; bằng token vừa tạo (ô ngay sau khi tạo đã điền sẵn). Claude Desktop cần Node.js; sau khi lưu file cấu hình, thoát hẳn và mở lại Claude Desktop. Hướng dẫn chi tiết: docs/MCP.md.</InfoTip></CardTitle>
            </CardHeader>
            <CardContent className="space-y-3">
              <p className="text-sm">Địa chỉ MCP: <code className="rounded bg-muted px-1.5 py-0.5">{url}</code></p>
              <CopyBlock label="Claude Code — chạy trong terminal" text={snip.claudeCode} />
              <CopyBlock label="Claude Desktop — dán vào claude_desktop_config.json" text={snip.claudeDesktop} />
            </CardContent>
          </Card>
        )}

        {admin && (
          <Card>
            <CardHeader>
              <CardTitle>Token của người khác<InfoTip>Quản trị xem và thu hồi được token của mọi người (200 token mới nhất).</InfoTip></CardTitle>
            </CardHeader>
            <CardContent className="px-0">
              <TokenTable rows={all} owner={nameOf} />
            </CardContent>
          </Card>
        )}
      </PageBody>
    </>
  );
}

function TokenTable({ rows, owner }: { rows: ApiTokenRow[]; owner?: (id: string) => string }) {
  if (!rows.length) return <p className="px-6 text-sm text-muted-foreground">Chưa có token nào.</p>;
  const now = new Date();
  return (
    <div className="overflow-x-auto">
      <Table>
        <TableHeader>
          <TableRow>
            {owner && <TableHead className="px-6">Người dùng</TableHead>}
            <TableHead className={owner ? "" : "px-6"}>Tên</TableHead>
            <TableHead>Token</TableHead>
            <TableHead>Tạo lúc</TableHead>
            <TableHead>Hết hạn</TableHead>
            <TableHead>Dùng lần cuối</TableHead>
            <TableHead>Trạng thái</TableHead>
            <TableHead className="pr-6 text-right"><span className="sr-only">Thao tác</span></TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map((t) => {
            const active = tokenActive(t, now);
            return (
              <TableRow key={t.id}>
                {owner && <TableCell className="px-6">{owner(t.userId)}</TableCell>}
                <TableCell className={owner ? "font-medium" : "px-6 font-medium"}>{t.name}</TableCell>
                <TableCell className="font-mono text-xs">{t.prefix}…</TableCell>
                <TableCell className="tabular-nums">{fmtTs(t.createdAt)}</TableCell>
                <TableCell className="tabular-nums">{fmtTs(t.expiresAt)}</TableCell>
                <TableCell className="tabular-nums">{fmtTs(t.lastUsedAt)}</TableCell>
                <TableCell>
                  {t.revokedAt ? <ToneBadge t="gray">Đã thu hồi</ToneBadge> : active ? <ToneBadge t="green">Đang dùng được</ToneBadge> : <ToneBadge t="amber">Hết hạn</ToneBadge>}
                </TableCell>
                <TableCell className="pr-6 text-right">{active && <RevokeButton id={t.id} name={t.name} />}</TableCell>
              </TableRow>
            );
          })}
        </TableBody>
      </Table>
    </div>
  );
}
