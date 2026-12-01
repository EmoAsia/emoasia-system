import Link from "next/link";
import { notFound } from "next/navigation";
import { Button } from "@/components/ui/button";
import { PageBody, PageHeader } from "@/components/page-header";
import { ToneBadge } from "@/components/status-badge";
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { db } from "@/lib/data/repo";
import { ROLE_LABEL } from "@/lib/domain/labels";
import { money, pct } from "@/lib/format";
import { can } from "@/lib/rbac";
import { requireUser } from "@/lib/session";
import { SettingsForm, TempPasswordButton, UserDialog } from "./settings-forms";

export const metadata = { title: "Cài đặt" };

export default async function SettingsPage() {
  const user = await requireUser();
  if (!can(user, "settings.manage")) notFound();
  const d = await db();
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
                      <TableHead>Vai trò</TableHead>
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
                        <TableCell>{ROLE_LABEL[u.role]}</TableCell>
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
                        <TableCell className="pr-6 text-right whitespace-nowrap"><TempPasswordButton userId={u.id} name={u.name} /><UserDialog u={u} /></TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </CardContent>
            </Card>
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
        </Tabs>
      </PageBody>
    </>
  );
}
