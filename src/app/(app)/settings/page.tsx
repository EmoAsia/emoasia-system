import Link from "next/link";
import { notFound } from "next/navigation";
import { Button } from "@/components/ui/button";
import { PageBody, PageHeader } from "@/components/page-header";
import { ToneBadge } from "@/components/status-badge";
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { db } from "@/lib/data/repo";
import { sql } from "@/lib/data/sql";
import { ROLE_LABEL, TEAM_LABEL } from "@/lib/domain/labels";
import { money, pct } from "@/lib/format";
import { can } from "@/lib/rbac";
import { impersonation, requireUser } from "@/lib/session";
import { ImpersonateButton, SettingsForm, TempPasswordButton, UserDialog } from "./settings-forms";
import { ChannelDialog, IntegrationsPanel } from "./integrations";
import { listChannels } from "@/lib/integrations/store";
import { encryptionAvailable } from "@/lib/crypto";

export const metadata = { title: "Cài đặt" };

export default async function SettingsPage() {
  const user = await requireUser();
  if (!can(user, "settings.manage")) notFound();
  const d = await db();
  const channels = user.role === "ADMIN" ? await listChannels() : [];
  const canStoreToken = encryptionAvailable();
  const canImpersonate = user.role === "ADMIN" && !(await impersonation());
  const impLog = canImpersonate ? await impersonationLog() : [];
  const nameOf = (id: string) => d.users.find((u) => u.id === id)?.name ?? "—";
  return (
    <>
      <PageHeader
        title="Cài đặt"
        actions={user.role === "ADMIN" ? <Button asChild size="sm" variant="outline"><Link href="/settings/import">Import từ Google Sheets</Link></Button> : undefined}
      />
      <PageBody>
        <Tabs defaultValue="users">
          <TabsList>
            <TabsTrigger value="users">Người dùng</TabsTrigger>
            <TabsTrigger value="params">Thông số</TabsTrigger>
            <TabsTrigger value="kpi">Bậc KPI</TabsTrigger>
            {user.role === "ADMIN" && <TabsTrigger value="integrations">Tích hợp</TabsTrigger>}
          </TabsList>

          <TabsContent value="users">
            <Card>
              <CardHeader>
                <CardTitle>Người dùng & phân quyền</CardTitle>
                <CardDescription>Chỉ email có trong danh sách và đang hoạt động mới đăng nhập được. Tỷ lệ hoa hồng tính trên lợi nhuận.</CardDescription>
                <CardAction><UserDialog /></CardAction>
              </CardHeader>
              <CardContent className="px-0">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead className="px-6">Người dùng</TableHead>
                      <TableHead>Vai trò / team</TableHead>
                      <TableHead>Mã sales</TableHead>
                      <TableHead>Đăng nhập</TableHead>
                      <TableHead className="text-right">Solo / Cặp chính / Cặp phụ</TableHead>
                      <TableHead className="text-right">KPI tháng</TableHead>
                      <TableHead>Trạng thái</TableHead>
                      <TableHead className="pr-6" />
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {d.users.map((u) => (
                      <TableRow key={u.id} className={u.active ? undefined : "opacity-50"}>
                        <TableCell className="px-6"><div className="font-medium">{u.name}</div><div className="text-xs text-muted-foreground">{u.email}</div></TableCell>
                        <TableCell>
                          {ROLE_LABEL[u.role]}
                          {u.teams?.length > 0 && <div className="mt-1 flex flex-wrap gap-1">{u.teams.map((t) => <ToneBadge key={t} t={t === "OPS" ? "amber" : "gray"}>{TEAM_LABEL[t]}</ToneBadge>)}</div>}
                        </TableCell>
                        <TableCell className="font-mono text-xs">{u.salesCode}{u.codeTag && ` (${u.codeTag})`}</TableCell>
                        <TableCell className="space-x-1">
                          {u.loginMethods.includes("google") && <ToneBadge t="blue">Google</ToneBadge>}
                          {u.loginMethods.includes("password") && (
                            <ToneBadge t={u.hasPassword ? "violet" : "amber"}>{u.hasPassword ? (u.mustChangePassword ? "Mật khẩu tạm" : "Mật khẩu") : "Chưa đặt mật khẩu"}</ToneBadge>
                          )}
                          {u.lastLoginAt && <div className="mt-1 text-xs text-muted-foreground">Đăng nhập {new Date(u.lastLoginAt).toLocaleString("vi-VN", { timeZone: "Asia/Ho_Chi_Minh" })}</div>}
                        </TableCell>
                        <TableCell className="text-right tabular-nums">{u.role === "SALES" ? `${pct(u.rateSolo * 100)} / ${pct(u.ratePairMain * 100)} / ${pct(u.ratePairSub * 100)}` : "—"}</TableCell>
                        <TableCell className="text-right tabular-nums">{u.role === "SALES" ? money(u.kpiTarget) : "—"}</TableCell>
                        <TableCell>{u.active ? <ToneBadge t="green">Hoạt động</ToneBadge> : <ToneBadge t="gray">Đã khoá</ToneBadge>}</TableCell>
                        <TableCell className="pr-6 text-right whitespace-nowrap">
                          {canImpersonate && u.active && u.role !== "ADMIN" && u.id !== user.id && <ImpersonateButton userId={u.id} name={u.name} />}
                          <TempPasswordButton userId={u.id} name={u.name} />
                          <UserDialog u={u} />
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </CardContent>
            </Card>
            {canImpersonate && (
              <Card className="mt-4">
                <CardHeader>
                  <CardTitle>Nhật ký đăng nhập thay</CardTitle>
                  <CardDescription>Quản trị đăng nhập thay người dùng (50 lần gần nhất). Người dùng không nhận thông báo; thao tác trong phiên được ghi kèm tên quản trị.</CardDescription>
                </CardHeader>
                <CardContent className="px-0">
                  {impLog.length === 0 ? (
                    <p className="px-6 text-sm text-muted-foreground">Chưa có.</p>
                  ) : (
                    <Table>
                      <TableHeader>
                        <TableRow>
                          <TableHead className="px-6">Bắt đầu</TableHead>
                          <TableHead>Quản trị</TableHead>
                          <TableHead>Người dùng</TableHead>
                          <TableHead>Kết thúc</TableHead>
                          <TableHead className="pr-6 text-right">Số thao tác</TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {impLog.map((x) => (
                          <TableRow key={x.id}>
                            <TableCell className="px-6 tabular-nums">{fmtTs(x.startedAt)}</TableCell>
                            <TableCell>{nameOf(x.adminId)}</TableCell>
                            <TableCell>{nameOf(x.userId)}</TableCell>
                            <TableCell className="tabular-nums">{x.stoppedAt ? fmtTs(x.stoppedAt) : <span className="text-muted-foreground">tự hết hạn / chưa thoát</span>}</TableCell>
                            <TableCell className="pr-6 text-right tabular-nums">{x.actions}</TableCell>
                          </TableRow>
                        ))}
                      </TableBody>
                    </Table>
                  )}
                </CardContent>
              </Card>
            )}
          </TabsContent>

          <TabsContent value="params">
            <Card>
              <CardHeader><CardTitle>Thông số chung</CardTitle></CardHeader>
              <CardContent><SettingsForm s={d.settings} /></CardContent>
            </Card>
          </TabsContent>

          <TabsContent value="kpi">
            <Card>
              <CardHeader>
                <CardTitle>Bậc thưởng KPI theo doanh thu tháng</CardTitle>
                <CardDescription>Doanh thu = tổng giá bán các booking chốt trong tháng. Điều kiện: khách completed tour, không major complaint, công nợ thu đủ, markup không âm.</CardDescription>
              </CardHeader>
              <CardContent className="px-0">
                <Table>
                  <TableHeader>
                    <TableRow><TableHead className="px-6">Mức</TableHead><TableHead className="text-right">Doanh thu từ</TableHead><TableHead className="pr-6 text-right">Thưởng</TableHead></TableRow>
                  </TableHeader>
                  <TableBody>
                    {d.kpiTiers.map((t) => (
                      <TableRow key={t.name}>
                        <TableCell className="px-6">{t.name}</TableCell>
                        <TableCell className="text-right tabular-nums">{money(t.minRevenue)}</TableCell>
                        <TableCell className="pr-6 text-right tabular-nums">{t.bonusPercent ? `${t.bonusPercent}% doanh thu` : money(t.bonus)}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </CardContent>
            </Card>
          </TabsContent>
          {user.role === "ADMIN" && (
            <TabsContent value="integrations">
              <Card>
                <CardHeader>
                  <CardTitle>Pancake (chat Facebook / Instagram…)</CardTitle>
                  <CardDescription>Nối trang trên Pancake để nhận tin nhắn / comment mới qua webhook. Chỉ Quản trị thấy mục này; token được mã hoá.</CardDescription>
                  <CardAction><ChannelDialog canStoreToken={canStoreToken} /></CardAction>
                </CardHeader>
                <CardContent><IntegrationsPanel channels={channels} canStoreToken={canStoreToken} /></CardContent>
              </Card>
            </TabsContent>
          )}
        </Tabs>
      </PageBody>
    </>
  );
}

const fmtTs = (iso: string) => new Date(iso).toLocaleString("vi-VN", { timeZone: "Asia/Ho_Chi_Minh" });

/** Mỗi lần "start" + lần "stop" kế tiếp cùng quản trị / người dùng + số thao tác ở giữa */
async function impersonationLog() {
  return (await sql()).query<{ id: string; adminId: string; userId: string; startedAt: string; stoppedAt: string | null; actions: number }>(
    `SELECT s.id, s.user_id AS "adminId", s.entity_id AS "userId",
            to_char(s.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS "startedAt",
            to_char(e.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS "stoppedAt",
            (SELECT count(*)::int FROM app.audit_log a WHERE a.entity = 'impersonation' AND a.action = 'action' AND a.user_id = s.user_id
               AND a.entity_id = s.entity_id AND a.created_at >= s.created_at AND a.created_at <= coalesce(e.created_at, s.created_at + interval '1 hour')) AS actions
       FROM app.audit_log s
       LEFT JOIN LATERAL (
         SELECT created_at FROM app.audit_log x
          WHERE x.entity = 'impersonation' AND x.action = 'stop' AND x.user_id = s.user_id AND x.entity_id = s.entity_id
            AND x.created_at >= s.created_at AND x.created_at <= s.created_at + interval '1 hour'
          ORDER BY x.created_at LIMIT 1
       ) e ON true
      WHERE s.entity = 'impersonation' AND s.action = 'start'
      ORDER BY s.created_at DESC LIMIT 50`,
  );
}
