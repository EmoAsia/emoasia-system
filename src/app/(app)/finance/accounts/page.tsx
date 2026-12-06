import { notFound } from "next/navigation";
import { InfoTip } from "@/components/info-tip";
import { PageBody, PageHeader } from "@/components/page-header";
import { ToneBadge } from "@/components/status-badge";
import { Card, CardAction, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { FIN_ACCOUNT_KIND_LABEL } from "@/lib/domain/labels";
import { requireFinancePage } from "../guard";
import { AccountDialog } from "../finance-client";

export const metadata = { title: "Quỹ & tài khoản" };
export const dynamic = "force-dynamic";

export default async function AccountsPage() {
  const { d, manage } = await requireFinancePage();
  if (!manage) notFound();
  const used = (id: string) => d.payments.filter((p) => p.accountId === id).length + d.supplierPayments.filter((p) => p.accountId === id).length;
  return (
    <>
      <PageHeader title="Quỹ & tài khoản" crumbs={[{ href: "/finance", label: "Tài chính" }]} />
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
        {d.finAccounts.some((a) => a.kind === "PERSONAL" && used(a.id) > 0) && (
          <p className="text-sm text-amber-700">⚠ Có thanh toán vào tài khoản cá nhân — kế toán cần xác định cách hạch toán (docs/SETTLEMENT.md).</p>
        )}
      </PageBody>
    </>
  );
}
