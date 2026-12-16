import { cn } from "@/lib/utils";
import { ExternalLink } from "lucide-react";
import { ToneBadge } from "@/components/status-badge";
import { Button } from "@/components/ui/button";
import { InfoTip } from "@/components/info-tip";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { fmtDate } from "@/lib/domain/dates";
import { DOCUMENT_KIND_LABEL } from "@/lib/domain/labels";
import type { DocumentLink } from "@/lib/domain/types";
import { itineraryLink, type Quote } from "@/lib/domain/quote";

/** Thẻ danh sách link tài liệu (Drive) — dùng cho mục Tài liệu của request và Tổng quan của booking */
export function docsCard({ docs, title, description, form, id }: {
  docs: DocumentLink[]; title: string; description: string; form: React.ReactNode; id?: string;
}) {
  return (
    <Card id={id} className="gap-3">
      <CardHeader><CardTitle>{title}<InfoTip>{description}</InfoTip></CardTitle></CardHeader>
      <CardContent className="space-y-3">
        {docs.length === 0 && <p className="text-sm text-muted-foreground">Chưa có link nào.</p>}
        <ul className="space-y-1.5 text-sm">
          {docs.map((x) => (
            <li key={x.id} className="flex items-center justify-between gap-2">
              <span className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
                <a href={x.url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1.5 hover:underline"><ExternalLink className="size-3.5" /> {DOCUMENT_KIND_LABEL[x.kind]} {x.label && <b>{x.label}</b>}</a>
              </span>
              <span className="flex shrink-0 items-center gap-1">
                <span className="text-xs text-muted-foreground">{fmtDate(x.createdAt)}</span>
              </span>
            </li>
          ))}
        </ul>
        {form}
      </CardContent>
    </Card>
  );
}

/** Itinerary là link ngoài của revision chính hoặc link Tài liệu loại Chương trình: 1 dòng, mở link */
export function ProgramDocCard({ doc }: { doc: ProgramLink }) {
  return (
    <Card className="gap-0 py-3">
      <CardContent className="flex flex-wrap items-center justify-between gap-2 px-4">
        <span className="text-sm"><span className="font-semibold">Itinerary</span>{doc.label && <span className={cn("ml-1.5 text-xs", /^RV\d+$/.test(doc.label) && "font-mono")}>{doc.label}</span>} <span className="text-xs text-muted-foreground">· link ngoài</span></span>
        <Button asChild size="sm" variant="outline"><a href={doc.url} target="_blank" rel="noreferrer"><ExternalLink /> Mở itinerary</a></Button>
      </CardContent>
    </Card>
  );
}

export interface ProgramLink { url: string; label?: string }

/** Link itinerary của booking: revision chính có nguồn link ngoài; không có thì link Tài liệu loại Chương trình mới nhất */
export function programDocOf(
  b: { id?: string; acceptedQuoteId?: string },
  docs: DocumentLink[],
  quotes: Quote[] = [],
): ProgramLink | undefined {
  const main = b.acceptedQuoteId ? quotes.find((x) => x.id === b.acceptedQuoteId) : undefined;
  const url = itineraryLink(main);
  if (url && main) return { url, label: `RV${main.revision}` };
  const doc = latestProgramDoc(docs.filter((x) => !b.id || x.bookingId === b.id));
  return doc ? { url: doc.url, label: doc.label } : undefined;
}

/** Link Tài liệu loại Chương trình mới nhất (thêm sau cùng) */
export function latestProgramDoc(docs: DocumentLink[]): DocumentLink | undefined {
  return docs.filter((x) => x.kind === "PROGRAM").at(-1);
}
