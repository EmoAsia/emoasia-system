import { ExternalLink } from "lucide-react";
import { ToneBadge } from "@/components/status-badge";
import { Button } from "@/components/ui/button";
import { ProgramDocButton } from "./program-doc-button";
import { InfoTip } from "@/components/info-tip";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { fmtDate } from "@/lib/domain/dates";
import { DOCUMENT_KIND_LABEL } from "@/lib/domain/labels";
import type { DocumentLink } from "@/lib/domain/types";

/** Thẻ danh sách link tài liệu (Drive) — dùng cho mục Tài liệu của request và Tổng quan của booking */
export function docsCard({ docs, title, description, form, id, program }: {
  docs: DocumentLink[]; title: string; description: string; form: React.ReactNode; id?: string;
  /** Booking: link chương trình chính hiện tại + có quyền đặt / bỏ không */
  program?: { bookingId: string; docId?: string; canSet: boolean };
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
                {program?.docId === x.id && <ToneBadge t="green">Chương trình chính</ToneBadge>}
              </span>
              <span className="flex shrink-0 items-center gap-1">
                {program?.canSet && x.kind === "PROGRAM" && <ProgramDocButton bookingId={program.bookingId} docId={x.id} main={program.docId === x.id} />}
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

/** File chương trình chính của booking (chương trình làm ngoài app): 1 dòng, mở link */
export function ProgramDocCard({ doc }: { doc: DocumentLink }) {
  return (
    <Card className="gap-0 py-3">
      <CardContent className="flex flex-wrap items-center justify-between gap-2 px-4">
        <span className="text-sm"><span className="font-semibold">Chương trình</span>{doc.label && <span className="ml-1.5 font-mono text-xs">{doc.label}</span>} <span className="text-xs text-muted-foreground">· file · {fmtDate(doc.createdAt)}</span></span>
        <Button asChild size="sm" variant="outline"><a href={doc.url} target="_blank" rel="noreferrer"><ExternalLink /> Mở file chương trình</a></Button>
      </CardContent>
    </Card>
  );
}

/** Link chương trình chính của booking (nếu có) */
export const programDocOf = (b: { programDocId?: string }, docs: DocumentLink[]) => (b.programDocId ? docs.find((x) => x.id === b.programDocId) : undefined);
