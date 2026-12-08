import { notFound } from "next/navigation";
import { InfoTip } from "@/components/info-tip";
import { PageBody, PageHeader } from "@/components/page-header";
import { ToneBadge } from "@/components/status-badge";
import { Card, CardAction, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { FIN_ACCOUNT_KIND_LABEL, FIN_DIRECTION_LABEL, PL_GROUP_LABEL } from "@/lib/domain/labels";
import { PL_GROUPS } from "@/lib/domain/accounting";
import { requireFinancePage } from "../guard";
import { AccountDialog, CategoryDialog } from "../finance-client";

export const metadata = { title: "Quỹ & danh mục thu chi" };
export const dynamic = "force-dynamic";

export default async function AccountsPage() {
  const { d, manage } = await requireFinancePage();
  if (!manage) notFound();
  const used = (id: string) => d.payments.filter((p) => p.accountId === id).length + d.supplierPayments.filter((p) => p.accountId === id).length;
  return (
    <>
      <PageHeader title="Quỹ & danh mục thu chi" crumbs={[{ href: "/finance", label: "Tài chính" }]} />
      <PageBody>
        <Card>
          <CardHeader>
            <CardTitle>Quỹ / tài khoản nhận & chi tiền<InfoTip>Dùng khi ghi thanh toán của khách, trả NCC, tạm ứng guide. TK kế toán dùng khi xuất MISA (kế toán xác nhận).</InfoTip></CardTitle>
            <CardAction><AccountDialog /></CardAction>
          </CardHeader>
          <CardContent className="px-0">
            <Table>
              <TableHeader><TableRow><TableHead className="pl-6">Tên</TableHead><TableHead>Loại</TableHead><TableHead>Tiền tệ</TableHead><TableHead>TK kế toán</TableHead><TableHead className="text-right">Số giao dịch</TableHead><TableHead>Trạng thái</TableHead><TableHead className="pr-6" /></TableRow></TableHeader>
              <TableBody>
                {d.finAccounts.map((a) => (
                  <TableRow key={a.id}>
                    <TableCell className="pl-6 font-medium">{a.name}{a.note && <div className="text-xs font-normal text-muted-foreground">{a.note}</div>}</TableCell>
                    <TableCell>{FIN_ACCOUNT_KIND_LABEL[a.kind]}</TableCell>
                    <TableCell>{a.currency}</TableCell>
                    <TableCell>{a.ledgerCode ?? "—"}</TableCell>
                    <TableCell className="text-right">{used(a.id)}</TableCell>
                    <TableCell>{a.active ? <ToneBadge t="green">Đang dùng</ToneBadge> : <ToneBadge t="gray">Ngưng</ToneBadge>}</TableCell>
                    <TableCell className="pr-6 text-right"><AccountDialog a={a} /></TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle>Danh mục thu / chi ngoài tour<InfoTip>Chi phí công ty (văn phòng, marketing, phí ngân hàng…) và thu khác ghi ở Sổ quỹ theo danh mục. Nhóm quyết định dòng trên báo cáo Kết quả kinh doanh; TK dùng khi xuất MISA. Chi phí tour không ghi ở đây.</InfoTip></CardTitle>
            <CardAction><CategoryDialog /></CardAction>
          </CardHeader>
          <CardContent className="px-0">
            <Table>
              <TableHeader><TableRow><TableHead className="pl-6">Tên</TableHead><TableHead>Thu / chi</TableHead><TableHead>TK kế toán</TableHead><TableHead className="text-right">Số bút toán</TableHead><TableHead>Trạng thái</TableHead><TableHead className="pr-6" /></TableRow></TableHeader>
              <TableBody>
                {PL_GROUPS.flatMap((g) => {
                  const xs = d.finCategories.filter((c) => c.plGroup === g);
                  if (!xs.length) return [];
                  return [
                    <TableRow key={g} className="bg-muted/40 hover:bg-muted/40"><TableCell className="pl-6 text-xs font-semibold uppercase text-muted-foreground" colSpan={6}>{PL_GROUP_LABEL[g]}</TableCell></TableRow>,
                    ...xs.map((c) => (
                      <TableRow key={c.id}>
                        <TableCell className="pl-6 font-medium">{c.name}{c.isPayroll && <ToneBadge t="amber" className="ml-2">Lương ghi tay</ToneBadge>}{c.note && <div className="text-xs font-normal text-muted-foreground">{c.note}</div>}</TableCell>
                        <TableCell>{FIN_DIRECTION_LABEL[c.direction]}</TableCell>
                        <TableCell>{c.ledgerCode ?? "—"}</TableCell>
                        <TableCell className="text-right">{d.finEntries.filter((e) => e.categoryId === c.id).length}</TableCell>
                        <TableCell>{c.active ? <ToneBadge t="green">Đang dùng</ToneBadge> : <ToneBadge t="gray">Ngưng</ToneBadge>}</TableCell>
                        <TableCell className="pr-6 text-right"><CategoryDialog c={c} /></TableCell>
                      </TableRow>
                    )),
                  ];
                })}
              </TableBody>
            </Table>
          </CardContent>
        </Card>
        {d.finAccounts.some((a) => a.kind === "PERSONAL" && used(a.id) > 0) && (
          <p className="text-sm text-amber-700">⚠ Có thanh toán vào tài khoản cá nhân — kế toán cần xác định cách hạch toán (docs/SETTLEMENT.md).</p>
        )}
      </PageBody>
    </>
  );
}
