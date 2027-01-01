import Link from "next/link";
import { notFound } from "next/navigation";
import { ScrollText } from "lucide-react";
import { InfoTip } from "@/components/info-tip";
import { PageBody, PageHeader } from "@/components/page-header";
import { ToneBadge } from "@/components/status-badge";
import { Button } from "@/components/ui/button";
import { Card, CardAction, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { db } from "@/lib/data/repo";
import { sql } from "@/lib/data/sql";
import { isRetiredEmail, seatWork } from "@/lib/domain/account-handover";
import { todayISO, fmtDate, fmtDateTime } from "@/lib/domain/dates";
import { ROLE_LABEL, TEAM_LABEL } from "@/lib/domain/labels";
import { money, pct } from "@/lib/format";
import { isAdmin, isSalesTeam } from "@/lib/rbac";
import { impersonation, requireUser } from "@/lib/session";
import { HandoverDialog } from "./handover-dialog";
import { ImpersonateButton, SignInDialog, UserDialog } from "./user-forms";

export const metadata = { title: "Người dùng & phân quyền" };

/** Quản trị › Người dùng & phân quyền (chỉ Quản trị): tài khoản, vai trò, mật khẩu tạm, đăng nhập thay (nhật ký ở /admin/log) */
export default async function AdminUsersPage() {
  const user = await requireUser();
  if (!isAdmin(user)) notFound();
  const d = await db();
  const canImpersonate = !(await impersonation());
  const staff = await (await sql()).query<{ name: string; userId: string }>(`SELECT name, user_id AS "userId" FROM app.pancake_staff WHERE user_id IS NOT NULL ORDER BY name`);
  const salesList = d.users.filter(isSalesTeam).map((u) => ({ id: u.id, name: u.name }));
  const today = todayISO();
  return (
    <>
      <PageHeader title="Người dùng & phân quyền" crumbs={[{ href: "/admin/users", label: "Quản trị" }]} actions={<Button asChild size="sm" variant="outline"><Link href="/admin/log"><ScrollText /> Nhật ký</Link></Button>} />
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
                    <TableCell className="px-6"><div className="font-medium">{u.name}{u.nickname && <span className="font-normal text-muted-foreground"> · {u.nickname}</span>}</div><div className="text-xs text-muted-foreground">{u.email}</div></TableCell>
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
                      {u.lastLoginAt && <div className="mt-1 text-xs text-muted-foreground">Đăng nhập {fmtDateTime(u.lastLoginAt)}</div>}
                    </TableCell>
                    <TableCell className="text-right tabular-nums">{(u.teams ?? []).includes("SALES") ? `${pct(u.rateSolo * 100)} / ${pct(u.ratePairMain * 100)} / ${pct(u.ratePairSub * 100)}` : "—"}{(u.teams ?? []).includes("SALES") && !!u.rateHistory?.length && <div className="text-xs text-muted-foreground">tour về từ {fmtDate(u.rateHistory.at(-1)!.before)}</div>}</TableCell>
                    <TableCell className="text-right tabular-nums">{(u.teams ?? []).includes("SALES") ? money(u.kpiTarget) : "—"}</TableCell>
                    <TableCell>{u.active ? <ToneBadge t="green">Hoạt động</ToneBadge> : <ToneBadge t="gray">Đã khoá</ToneBadge>}</TableCell>
                    <TableCell className="pr-6 text-right whitespace-nowrap">
                      {canImpersonate && u.active && u.role !== "ADMIN" && u.id !== user.id && <ImpersonateButton userId={u.id} name={u.name} />}
                      <SignInDialog userId={u.id} name={u.name} />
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
      </PageBody>
    </>
  );
}
