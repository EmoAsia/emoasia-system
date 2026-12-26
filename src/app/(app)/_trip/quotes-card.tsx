import { Eye } from "lucide-react";
import Link from "next/link";
import { CopyLinkButton } from "@/components/copy-link-button";
import { InfoTip } from "@/components/info-tip";
import { ToneBadge } from "@/components/status-badge";
import { Button } from "@/components/ui/button";
import { Card, CardAction, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { partyShort } from "@/lib/domain/guests";
import { fmtDate } from "@/lib/domain/dates";
import { BOOKING_QUOTE_STATUS_LABEL, QUOTE_STATUS_LABEL, priceUnit, type Quote } from "@/lib/domain/quote";
import { money } from "@/lib/format";

const shortFmt = new Intl.DateTimeFormat("vi-VN", { timeZone: "Asia/Ho_Chi_Minh", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });

/** Danh sách các bản (RV) của 1 chủ — request: lịch sử chào giá; booking: chương trình (có bản chính) */
export function QuotesCard({ quotes, mainId, title, info, action, empty, href }: {
  quotes: Quote[];
  /** Bản chính của booking */
  mainId?: string;
  title: string;
  info?: React.ReactNode;
  action?: React.ReactNode;
  empty: React.ReactNode;
  href: (revision: number) => string;
}) {
  return (
    <Card>
      <CardHeader>
        <CardTitle>{title}{info && <InfoTip>{info}</InfoTip>}</CardTitle>
        {action && <CardAction>{action}</CardAction>}
      </CardHeader>
      <CardContent className="px-0">
        {quotes.length === 0 ? (
          <p className="px-6 text-sm text-muted-foreground">{empty}</p>
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="pl-6">Bản</TableHead>
                <TableHead>Trạng thái</TableHead>
                <TableHead className="text-right">Giá / khách</TableHead>
                <TableHead className="w-20 pr-6"><span className="sr-only">Thao tác</span></TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {[...quotes].sort((a, c) => c.revision - a.revision).map((x) => (
                <TableRow key={x.id}>
                  <TableCell className="pl-6">
                    <Link href={href(x.revision)} className="font-mono font-semibold hover:underline">RV{x.revision}</Link>
                    {x.revName && <span className="ml-1.5 font-medium">{x.revName}</span>}
                    {x.id === mainId && <ToneBadge t="green" className="ml-1.5">Revision chính</ToneBadge>}
                    {x.pricingMode === "MANUAL" && <ToneBadge t="gray" className="ml-1.5">Giá tay</ToneBadge>}
                    {x.title && <div className="max-w-64 truncate text-xs text-muted-foreground">{x.title}</div>}
                    <div className="text-xs text-muted-foreground">{x.startDate ? fmtDate(x.startDate) : "—"} · {x.children || x.infants ? partyShort(x) : `${x.adults} khách`}</div>
                  </TableCell>
                  <TableCell>
                    <ToneBadge t={x.status === "DRAFT" ? "amber" : x.status === "SENT" ? "blue" : x.status === "ACCEPTED" ? "green" : "gray"}>{(x.bookingId ? BOOKING_QUOTE_STATUS_LABEL : QUOTE_STATUS_LABEL)[x.status]}</ToneBadge>
                    {x.customerConfirmedAt && <ToneBadge t="green" className="ml-1">Khách xác nhận</ToneBadge>}
                    {!!x.viewCount && !x.customerConfirmedAt && <span className="ml-1 text-xs text-muted-foreground">{x.viewCount} lượt mở</span>}
                    <div className="mt-0.5 text-xs whitespace-nowrap text-muted-foreground">{x.sentAt ? "gửi" : "sửa"} {shortFmt.format(new Date(x.sentAt ?? x.updatedAt))}</div>
                  </TableCell>
                  <TableCell className="text-right tabular-nums">{x.pricePerPax ? <>{money(x.pricePerPax)}đ<div className="text-xs text-muted-foreground">USD {x.pricePerPaxUsd}{priceUnit(x) !== "khách" && ` / ${priceUnit(x)}`}</div></> : "—"}</TableCell>
                  <TableCell className="pr-6">
                    <div className="flex justify-end gap-0.5">
                      <Button asChild variant="ghost" size="icon" className="size-8" title="Preview">
                        <a href={`/program-preview/${x.id}`} target="_blank" rel="noreferrer" aria-label={`Preview RV${x.revision}`}><Eye /></a>
                      </Button>
                      {x.shareToken && <CopyLinkButton path={`/p/${x.shareToken}`} label={`Chép link khách RV${x.revision}`} />}
                    </div>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </CardContent>
    </Card>
  );
}
