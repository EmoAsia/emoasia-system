import Link from "next/link";
import { notFound } from "next/navigation";
import { chipCls, ListBox } from "@/components/lean";
import { PageBody, PageHeader } from "@/components/page-header";
import { ParamFilter } from "@/components/param-filter";
import { ToneBadge } from "@/components/status-badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { auditLog } from "@/lib/data/audit-log";
import { db } from "@/lib/data/repo";
import { LOG_TYPES, logText, type LogRow } from "@/lib/domain/audit-log";
import { isAdmin } from "@/lib/rbac";
import { requireUser } from "@/lib/session";

export const metadata = { title: "Nhật ký" };
export const dynamic = "force-dynamic";

const fmtTs = new Intl.DateTimeFormat("vi-VN", { timeZone: "Asia/Ho_Chi_Minh", day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" });
const day = (v: unknown) => (typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : undefined);

/** Quản trị › Nhật ký (chỉ Quản trị): đăng nhập, phân quyền, đăng nhập thay, cài đặt, xuất dữ liệu, ngân hàng NCC, link công khai, AI */
export default async function AdminLogPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const user = await requireUser();
  if (!isAdmin(user)) notFound();
  const sp = await searchParams, d = await db();
  const type = LOG_TYPES.find((t) => t.id === sp.type)?.id;
  const who = d.users.find((u) => u.id === sp.u)?.id;
  const from = day(sp.from), to = day(sp.to), page = Math.max(1, Math.floor(Number(sp.page)) || 1);
  const { rows, more } = await auditLog({ type, userId: who, from, to, page });
  const href = (over: Record<string, string | number | undefined>) => {
    const qs = new URLSearchParams(Object.entries({ type, u: who, from, to, ...over }).flatMap(([k, v]) => (v ? [[k, String(v)]] : [])));
    return `/admin/log${qs.size ? `?${qs}` : ""}`;
  };
  const targetOf = (r: LogRow) =>
    !r.entityId || r.entity === "auth" ? undefined
    : r.entity === "supplier" ? d.suppliers.find((x) => x.id === r.entityId)?.name
    : r.entity === "booking" ? d.bookings.find((x) => x.id === r.entityId)?.bookingNo
    : r.entity === "fin_account" ? d.finAccounts.find((x) => x.id === r.entityId)?.name
    : d.users.find((x) => x.id === r.entityId)?.name;
  // Đăng nhập sai: chưa biết ai ngồi trước máy, tên là tài khoản bị thử
  const nameOf = (id?: string) => (id ? d.users.find((u) => u.id === id)?.name : undefined) ?? "—";
  const kind = (r: LogRow) =>
    r.entity === "auth" ? "auth" : r.entity === "app_user" ? "users" : r.entity === "impersonation" ? "as" : r.entity === "supplier" ? "bank" : r.entity === "booking" ? "links"
    : r.entity === "mcp" || r.entity === "api_token" ? "ai" : ["import", "export", "catalog"].includes(r.entity) ? "data" : "settings";
  const label = (r: LogRow) => LOG_TYPES.find((t) => t.id === kind(r))!.label;
  const alarm = (r: LogRow) => ["locked", "ip_blocked", "google_denied"].includes(r.action);
  return (
    <>
      <PageHeader title="Nhật ký" crumbs={[{ href: "/admin/users", label: "Quản trị" }]}
        info="Đăng nhập, tài khoản & quyền, đăng nhập thay, cài đặt, xuất / nhập dữ liệu, ngân hàng NCC, link công khai, kết nối AI. Thay đổi trong từng request, booking, NCC xem ở Activity log tại chỗ. Từng lần AI gọi chỉ hiện khi chọn AI." />
      <PageBody>
        <div className="flex flex-wrap items-center gap-2">
          <Link href={href({ type: undefined })} className={chipCls(!type)}>Tất cả</Link>
          {LOG_TYPES.map((t) => <Link key={t.id} href={href({ type: t.id })} className={chipCls(type === t.id)}>{t.label}</Link>)}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <ParamFilter param="u" label="Lọc theo người" all="Mọi người" options={d.users.map((u) => ({ value: u.id, label: u.name }))} value={who ?? ""} />
          <form action="/admin/log" className="flex flex-wrap items-center gap-2 text-sm">
            {type && <input type="hidden" name="type" value={type} />}
            {who && <input type="hidden" name="u" value={who} />}
            <Input key={`f${from}`} type="date" name="from" aria-label="Từ ngày" defaultValue={from} className="h-8 w-36" />
            <span className="text-muted-foreground">–</span>
            <Input key={`t${to}`} type="date" name="to" aria-label="Đến ngày" defaultValue={to} className="h-8 w-36" />
            <Button type="submit" size="sm" variant="outline">Lọc</Button>
            {(from || to) && <Button asChild size="sm" variant="ghost"><Link href={href({ from: undefined, to: undefined })}>Bỏ lọc ngày</Link></Button>}
          </form>
        </div>
        <ListBox>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="pl-4">Thời gian</TableHead>
                <TableHead>Người</TableHead>
                <TableHead className="hidden md:table-cell">Loại</TableHead>
                <TableHead>Việc</TableHead>
                <TableHead className="hidden pr-4 lg:table-cell">IP</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.length === 0 && <TableRow><TableCell colSpan={5} className="py-8 text-center text-muted-foreground">Không có dòng nào.</TableCell></TableRow>}
              {rows.map((r) => (
                <TableRow key={r.id}>
                  <TableCell className="pl-4 align-top text-xs whitespace-normal text-muted-foreground tabular-nums md:whitespace-nowrap">{fmtTs.format(new Date(r.at))}</TableCell>
                  <TableCell className="align-top whitespace-normal">{nameOf(r.userId)}</TableCell>
                  <TableCell className="hidden align-top md:table-cell"><ToneBadge t={alarm(r) ? "red" : "gray"}>{label(r)}</ToneBadge></TableCell>
                  <TableCell className="align-top whitespace-normal">
                    {logText(r, targetOf(r))}
                    {typeof r.detail?.impersonatedBy === "string" && <span className="text-muted-foreground"> · do {nameOf(r.detail.impersonatedBy)} đăng nhập thay</span>}
                  </TableCell>
                  <TableCell className="hidden pr-4 align-top font-mono text-xs text-muted-foreground lg:table-cell">{typeof r.detail?.ip === "string" ? r.detail.ip : ""}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </ListBox>
        {(page > 1 || more) && (
          <div className="flex items-center justify-end gap-2 text-sm">
            {page > 1 && <Button asChild size="sm" variant="outline"><Link href={href({ page: page - 1 })}>Trước</Link></Button>}
            <span className="text-muted-foreground">Trang {page}</span>
            {more && <Button asChild size="sm" variant="outline"><Link href={href({ page: page + 1 })}>Sau</Link></Button>}
          </div>
        )}
      </PageBody>
    </>
  );
}
