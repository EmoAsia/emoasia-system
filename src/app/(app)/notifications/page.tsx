import Link from "next/link";
import { InfoTip } from "@/components/info-tip";
import { NoteBody } from "@/components/note-body";
import { PageBody, PageHeader } from "@/components/page-header";
import { Card, CardContent } from "@/components/ui/card";
import { listNotifications, notificationHref } from "@/lib/data/notifications";
import { db } from "@/lib/data/repo";
import { ROLE_LABEL } from "@/lib/domain/labels";
import { requireUser } from "@/lib/session";
import { cn } from "@/lib/utils";
import { MarkAllReadButton } from "./mark-read-button";

export const metadata = { title: "Thông báo" };
export const dynamic = "force-dynamic";

const timeFmt = new Intl.DateTimeFormat("vi-VN", { timeZone: "Asia/Ho_Chi_Minh", day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" });

export default async function NotificationsPage() {
  const user = await requireUser();
  const d = await db();
  const list = await listNotifications(user.id, { limit: 200 });
  const users = new Map(d.users.map((u) => [u.id, u]));
  const people = d.users.map((u) => ({ id: u.id, name: u.name }));
  const unread = list.filter((n) => !n.readAt).length;
  return (
    <>
      <PageHeader title="Thông báo" actions={unread > 0 ? <MarkAllReadButton /> : undefined} />
      <PageBody>
        <p className="text-sm text-muted-foreground">
          {unread} chưa đọc<InfoTip>Mở chuyến đi sẽ tự đánh dấu đã đọc các tin của chuyến đó.</InfoTip>
        </p>
        <Card className="py-0">
          <CardContent className="divide-y px-0">
            {list.length === 0 && <p className="p-8 text-center text-sm text-muted-foreground">Chưa có thông báo. Khi đồng nghiệp @nhắc tên bạn, hoặc khách mở chương trình bạn gửi, tin sẽ hiện ở đây.</p>}
            {list.map((n) => {
              const actor = n.actorId ? users.get(n.actorId) : undefined;
              const r = n.requestId ? d.requests.find((x) => x.id === n.requestId) : undefined;
              const b = n.bookingId ? d.bookings.find((x) => x.id === n.bookingId) : undefined;
              const href = notificationHref(n);
              const cls = cn("flex gap-3 px-4 py-3 text-sm", href && "hover:bg-muted/50", !n.readAt && "bg-primary/5");
              const row = (
                <>
                  <span className={cn("mt-1.5 size-2 shrink-0 rounded-full", n.readAt ? "bg-transparent" : "bg-primary")} />
                  <div className="min-w-0 flex-1">
                    <div className="text-xs text-muted-foreground">
                      {n.kind === "SYSTEM" || n.kind === "LEAD_ASSIGNED" || n.kind === "QUOTE_MESSAGE" ? <>{n.text} ·{" "}</> : n.kind === "OPS_ASSIGNED" ? <>{n.text} ·{" "}</> : n.kind === "SETTLEMENT" ? <>{n.text} ·{" "}</> : n.kind === "BOOKING_CHANGED" ? <>{n.text} ·{" "}</> : n.kind === "SUPPLIER_REPLY" ? <>{n.text ?? "Nhà cung cấp đã trả lời yêu cầu đặt dịch vụ"} ·{" "}</> : n.kind === "QUOTE_CONFIRMED" ? <>Khách đã xác nhận chương trình RV{d.quotes.find((x) => x.id === n.quoteId)?.revision ?? ""} ·{" "}</> : n.kind === "QUOTE_VIEWED" ? <>Khách đã mở chương trình RV{d.quotes.find((x) => x.id === n.quoteId)?.revision ?? ""} ·{" "}</> : <><b className="text-foreground">{actor?.name ?? "?"}</b> {actor && ROLE_LABEL[actor.role]} nhắc bạn ở{" "}</>}
                      {(b || r) && <><b className="text-foreground">{b?.customerName ?? r?.customerName}</b> <span className="font-mono">{b?.code ?? r?.code}</span> ·{" "}</>}{timeFmt.format(new Date(n.createdAt))}
                    </div>
                    <p className="mt-1 line-clamp-3 whitespace-pre-wrap">{n.body ? <NoteBody body={n.body} people={people} meId={user.id} /> : null}</p>
                  </div>
                </>
              );
              return href ? <Link key={n.id} href={href} className={cls}>{row}</Link> : <div key={n.id} className={cls}>{row}</div>;
            })}
          </CardContent>
        </Card>
      </PageBody>
    </>
  );
}
