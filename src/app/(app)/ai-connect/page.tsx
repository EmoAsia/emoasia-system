import Link from "next/link";
import { headers } from "next/headers";
import { InfoTip } from "@/components/info-tip";
import { PageBody, PageHeader } from "@/components/page-header";
import { ToneBadge } from "@/components/status-badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { API_TOKEN_CLAIM_DAYS, API_TOKEN_DAYS, API_TOKEN_MAX_ACTIVE, API_TOKEN_MAX_DAYS, listApiTokens, tokenActive, tokenPending, type ApiTokenRow } from "@/lib/auth/api-token";
import { ROLE_LABEL } from "@/lib/domain/labels";
import { db } from "@/lib/data/repo";
import { sql } from "@/lib/data/sql";
import { mcpEnabled } from "@/lib/features";
import { aiAccessFor, aiAccessLabel } from "@/lib/mcp/access";
import { configSnippets } from "@/lib/mcp/config";
import { isAdmin } from "@/lib/rbac";
import { impersonation, requireUser } from "@/lib/session";
import { ClaimTokenButton, CopyBlock, IssueTokenForm, RevokeButton } from "./token-ui";

export const metadata = { title: "Kết nối AI" };
export const dynamic = "force-dynamic";

const fmtTs = (iso: string | null) => (iso ? new Date(iso).toLocaleString("vi-VN", { timeZone: "Asia/Ho_Chi_Minh", dateStyle: "short", timeStyle: "short" }) : "—");

/** Kết nối AI (MCP): kết nối OAuth (Claude / ChatGPT) + token Quản trị cấp — docs/MCP.md */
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
  const pending = mine.filter((t) => tokenPending(t));
  const nameOf = (id: string) => d.users.find((u) => u.id === id)?.name ?? "—";
  const snip = configSnippets(url);
  const access = aiAccessFor(d.settings, user.role);

  return (
    <>
      <PageHeader
        title="Kết nối AI"
        info="Claude Desktop / Claude Code dùng token của bạn để làm việc thay bạn, theo đúng quyền của bạn trong app và mức Quản trị cho phép với vai trò của bạn (Đọc / Ghi): tìm request / booking, follow-up, việc hôm nay, công nợ; khi được Ghi: làm các việc bạn làm được trong app (request, booking, báo giá, tour mẫu, điều hành…) khi bạn yêu cầu — trừ tiền, xoá / huỷ, quản trị, nhân sự. Không có email, điện thoại, hộ chiếu của khách. Dữ liệu AI đọc được gửi sang nhà cung cấp AI. Mỗi lần AI gọi đều ghi nhật ký. Kết nối: thêm connector tùy chỉnh trong Claude / ChatGPT rồi bấm Cho phép (OAuth), hoặc dùng token Quản trị cấp."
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
            <CardContent className="flex flex-wrap items-center gap-2 text-sm">
              AI của bạn: <ToneBadge t={access.write ? "amber" : access.read ? "blue" : "gray"}>{aiAccessLabel(access)}</ToneBadge>
              {!access.read && <span className="text-muted-foreground">Vai trò của bạn chưa được dùng AI — liên hệ Quản trị.</span>}
            </CardContent>
          </Card>
        )}

        {on && !imp && pending.length > 0 && (
          <Card>
            <CardHeader>
              <CardTitle>Token chờ bạn nhận<InfoTip>Quản trị đã cấp. Bấm Nhận: token chỉ hiện 1 lần — copy cài vào Claude ngay. Token chạy dưới quyền của bạn; mỗi máy / ứng dụng nên dùng 1 token riêng.</InfoTip></CardTitle>
            </CardHeader>
            <CardContent className="space-y-3">
              {pending.map((t) => (
                <div key={t.id} className="flex flex-wrap items-center justify-between gap-3 rounded-md border p-3">
                  <div className="text-sm">
                    <div className="font-medium">{t.name}</div>
                    <div className="text-muted-foreground">Hạn dùng {t.validDays ?? API_TOKEN_DAYS} ngày từ lúc nhận · nhận trước {fmtTs(t.expiresAt)}</div>
                  </div>
                  <div className="w-full sm:w-auto sm:max-w-full"><ClaimTokenButton id={t.id} name={t.name} url={url} /></div>
                </div>
              ))}
            </CardContent>
          </Card>
        )}

        {on && admin && !imp && (
          <Card>
            <CardHeader>
              <CardTitle>Cấp token cho người dùng<InfoTip>Người dùng tự nhận token trong trang Kết nối AI của họ — Quản trị không thấy token. Chưa nhận sau {API_TOKEN_CLAIM_DAYS} ngày thì hết hạn. Mỗi người tối đa {API_TOKEN_MAX_ACTIVE} token còn hiệu lực. Chỉ cấp được cho vai trò được bật Đọc.</InfoTip></CardTitle>
            </CardHeader>
            <CardContent>
              <IssueTokenForm
                users={d.users.filter((u) => u.active && aiAccessFor(d.settings, u.role).read).map((u) => ({ id: u.id, label: `${u.name} · ${ROLE_LABEL[u.role]}` }))}
                defaultDays={API_TOKEN_DAYS}
                maxDays={API_TOKEN_MAX_DAYS}
              />
            </CardContent>
          </Card>
        )}

        <Card>
          <CardHeader>
            <CardTitle>Token &amp; kết nối của bạn<InfoTip>OAuth: kết nối bạn tự cho phép từ Claude / ChatGPT; không dùng quá 90 ngày thì hết hạn, dùng thì tự gia hạn. Kết nối lại cùng ứng dụng thì kết nối cũ tự thu hồi.</InfoTip></CardTitle>
          </CardHeader>
          <CardContent className="px-0">
            <TokenTable rows={mine} />
          </CardContent>
        </Card>

        {on && (
          <Card>
            <CardHeader>
              <CardTitle>Cài vào Claude / ChatGPT<InfoTip>Cách 1 (không cần token): trong Claude (web, Desktop, điện thoại) vào Settings › Connectors › Add custom connector; trong ChatGPT bật Developer mode rồi thêm connector — dán địa chỉ MCP, đăng nhập app và bấm Cho phép. Cách 2 (token Quản trị cấp): thay &lt;token&gt; bằng token của bạn (lúc nhận token đã có sẵn bản điền đủ); Claude Desktop cần Node.js, lưu file cấu hình xong thoát hẳn và mở lại. Hướng dẫn chi tiết: docs/MCP.md.</InfoTip></CardTitle>
            </CardHeader>
            <CardContent className="space-y-3">
              <CopyBlock label="Connector tùy chỉnh (OAuth) — Claude / ChatGPT" text={url} />
              <CopyBlock label="Claude Code — chạy trong terminal" text={snip.claudeCode} />
              <CopyBlock label="Claude Desktop — dán vào claude_desktop_config.json" text={snip.claudeDesktop} />
            </CardContent>
          </Card>
        )}

        {admin && (
          <Card>
            <CardHeader>
              <CardTitle>Token của người khác<InfoTip>Quản trị xem và thu hồi được token của mọi người (200 token mới nhất), kể cả token chờ nhận. Không xem được token.</InfoTip></CardTitle>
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
                <TableCell className="font-mono text-xs">{t.clientId ? <ToneBadge t="violet">OAuth</ToneBadge> : t.prefix ? `${t.prefix}…` : "—"}</TableCell>
                <TableCell className="tabular-nums">{fmtTs(t.createdAt)}</TableCell>
                <TableCell className="tabular-nums">{fmtTs(t.expiresAt)}</TableCell>
                <TableCell className="tabular-nums">{fmtTs(t.lastUsedAt)}</TableCell>
                <TableCell>
                  {t.revokedAt ? <ToneBadge t="gray">Đã thu hồi</ToneBadge> : !active ? <ToneBadge t="amber">Hết hạn</ToneBadge> : t.claimedAt ? <ToneBadge t="green">Đang dùng được</ToneBadge> : <ToneBadge t="blue">Chờ nhận</ToneBadge>}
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
