import Link from "next/link";
import { notFound } from "next/navigation";
import { InvoiceDocument } from "@/components/invoice-document";
import { ToneBadge } from "@/components/status-badge";
import { Button } from "@/components/ui/button";
import { invoiceEditorData } from "@/lib/data/invoice-editor";
import { getBooking, usersMap } from "@/lib/data/repo";
import { fmtDate, vnDay } from "@/lib/domain/dates";
import { DOC_MODE_LABEL } from "@/lib/domain/invoice";
import { canSeeBooking } from "@/lib/rbac";
import { requireUser } from "@/lib/session";
import { cn } from "@/lib/utils";
import { InvoiceEditor } from "../invoice-client";

export const metadata = { title: "Invoice" };

const timeFmt = new Intl.DateTimeFormat("vi-VN", { timeZone: "Asia/Ho_Chi_Minh", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });

export default async function InvoiceEditPage({ params, searchParams }: { params: Promise<{ id: string; invId: string }>; searchParams: Promise<{ v?: string }> }) {
  const { id, invId } = await params;
  const { v } = await searchParams;
  const user = await requireUser();
  const b = await getBooking(id);
  if (!b || !canSeeBooking(user, b)) notFound();
  const data = await invoiceEditorData(user, b, invId);
  if (!data) notFound();
  const { inv, settings } = data.editor;
  const users = await usersMap();
  const version = v ? inv.versions.find((x) => String(x.n) === v) : undefined;

  return (
    <>
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2 text-sm print:hidden">
          <Link href={data.editor.backHref} className="text-muted-foreground hover:text-foreground hover:underline">← Invoice</Link>
          <span className="font-mono font-semibold">{inv.invoiceNo}</span>
          <ToneBadge t={data.badge.tone}>{data.badge.text}</ToneBadge>
          {inv.viewCount > 0 && <span className="text-muted-foreground">Khách đã mở {inv.viewCount} lần · lần cuối {inv.lastViewedAt ? timeFmt.format(new Date(inv.lastViewedAt)) : ""}</span>}
          {inv.versions.length > 0 && (
            <nav aria-label="Các bản đã gửi" className="flex flex-wrap items-center gap-1.5">
              <span className="text-muted-foreground">Bản đã gửi:</span>
              <Link href={`?`} aria-current={!version ? "page" : undefined} className={cn("rounded-md border px-2 py-0.5 text-xs", !version ? "border-primary bg-primary/10 font-medium text-primary" : "text-muted-foreground hover:bg-muted")}>Hiện tại</Link>
              {inv.versions.map((x) => (
                <Link key={x.n} href={`?v=${x.n}`} aria-current={version?.n === x.n ? "page" : undefined} className={cn("rounded-md border px-2 py-0.5 text-xs", version?.n === x.n ? "border-primary bg-primary/10 font-medium text-primary" : "text-muted-foreground hover:bg-muted")}>
                  v{x.n} · {DOC_MODE_LABEL[x.mode]} · {fmtDate(vnDay(x.sentAt))}
                </Link>
              ))}
            </nav>
          )}
        </div>
        {version ? (
          <div className="space-y-3">
            <p className="text-sm text-muted-foreground print:hidden">
              Bản v{version.n} ({DOC_MODE_LABEL[version.mode]}) gửi lúc {timeFmt.format(new Date(version.sentAt))}{version.sentById ? ` bởi ${users.get(version.sentById)?.name ?? ""}` : ""} — đúng như khách nhận lúc đó.{" "}
              <Button asChild variant="link" size="sm" className="h-auto p-0"><Link href="?">Về bản hiện tại</Link></Button>
            </p>
            <div className="mx-auto max-w-3xl overflow-hidden rounded-xl border bg-white shadow-sm">
              <InvoiceDocument data={version.data} settings={settings} />
            </div>
          </div>
        ) : (
          <InvoiceEditor key={inv.id} {...data.editor} />
        )}
    </>
  );
}
