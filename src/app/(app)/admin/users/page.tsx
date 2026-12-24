import { notFound } from "next/navigation";
import { InfoTip } from "@/components/info-tip";
import { PageBody, PageHeader } from "@/components/page-header";
import { ToneBadge } from "@/components/status-badge";
import { Card, CardAction, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { db } from "@/lib/data/repo";
import { sql } from "@/lib/data/sql";
import { isRetiredEmail, seatWork } from "@/lib/domain/account-handover";
import { todayISO } from "@/lib/domain/dates";
import { ROLE_LABEL, TEAM_LABEL } from "@/lib/domain/labels";
import { money, pct } from "@/lib/format";
import { isAdmin, isSalesTeam } from "@/lib/rbac";
import { impersonation, requireUser } from "@/lib/session";
import { HandoverDialog } from "./handover-dialog";
import { ImpersonateButton, TempPasswordButton, UserDialog } from "./user-forms";

export const metadata = { title: "Người dùng & phân quyền" };

/** Quản trị › Người dùng & phân quyền (chỉ Quản trị): tài khoản, vai trò, mật khẩu tạm, đăng nhập thay + nhật ký */
export default async function AdminUsersPage() {
  const user = await requireUser();
  if (!isAdmin(user)) notFound();
  const d = await db();
  const canImpersonate = !(await impersonation());
  const impLog = canImpersonate ? await impersonationLog() : [];
  const nameOf = (id: string) => d.users.find((u) => u.id === id)?.name ?? "—";
  const staff = await (await sql()).query<{ name: string; userId: string }>(`SELECT name, user_id AS "userId" FROM app.pancake_staff WHERE user_id IS NOT NULL ORDER BY name`);
  const salesList = d.users.filter(isSalesTeam).map((u) => ({ id: u.id, name: u.name }));
  const today = todayISO();
  return (
    <>
      <PageHeader title="Người dùng & phân quyền" crumbs={[{ href: "/admin/users", label: "Quản trị" }]} />
      <PageBody>
        <Card>
          <CardHeader>
            <CardTitle>Người dùng & phân quyền<InfoTip>Chỉ email có trong danh sách và đang hoạt động mới đăng nhập được. Tỷ lệ hoa hồng tính trên lợi nhuận.</InfoTip></CardTitle>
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
                    <TableCell className="text-right tabular-nums">{(u.teams ?? []).includes("SALES") ? `${pct(u.rateSolo * 100)} / ${pct(u.ratePairMain * 100)} / ${pct(u.ratePairSub * 100)}` : "—"}</TableCell>
                    <TableCell className="text-right tabular-nums">{(u.teams ?? []).includes("SALES") ? money(u.kpiTarget) : "—"}</TableCell>
                    <TableCell>{u.active ? <ToneBadge t="green">Hoạt động</ToneBadge> : <ToneBadge t="gray">Đã khoá</ToneBadge>}</TableCell>
                    <TableCell className="pr-6 text-right whitespace-nowrap">
                      {canImpersonate && u.active && u.role !== "ADMIN" && u.id !== user.id && <ImpersonateButton userId={u.id} name={u.name} />}
                      <TempPasswordButton userId={u.id} name={u.name} />
                      {canImpersonate && u.role !== "ADMIN" && u.id !== user.id && (
                        <HandoverDialog
                          u={{ id: u.id, name: u.name, email: u.email, salesCode: u.salesCode }}
                          retired={isRetiredEmail(u.email)}
                          work={seatWork(u.id, d, today)}
                          staff={staff.filter((s) => s.userId === u.id).map((s) => s.name)}
                          sales={salesList}
                        />
                      )}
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
              <CardTitle>Nhật ký đăng nhập thay<InfoTip>Quản trị đăng nhập thay người dùng (50 lần gần nhất). Người dùng không nhận thông báo; thao tác trong phiên được ghi kèm tên quản trị.</InfoTip></CardTitle>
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
