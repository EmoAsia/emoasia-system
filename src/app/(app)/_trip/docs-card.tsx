import { ExternalLink } from "lucide-react";
import { InfoTip } from "@/components/info-tip";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { fmtDate } from "@/lib/domain/dates";
import { DOCUMENT_KIND_LABEL } from "@/lib/domain/labels";
import type { DocumentLink } from "@/lib/domain/types";

/** Thẻ danh sách link tài liệu (Drive) — dùng cho mục Tài liệu của request và Tổng quan của booking */
export function docsCard({ docs, title, description, form, id }: { docs: DocumentLink[]; title: string; description: string; form: React.ReactNode; id?: string }) {
  return (
    <Card id={id} className="gap-3">
      <CardHeader><CardTitle>{title}<InfoTip>{description}</InfoTip></CardTitle></CardHeader>
      <CardContent className="space-y-3">
        {docs.length === 0 && <p className="text-sm text-muted-foreground">Chưa có link nào.</p>}
        <ul className="space-y-1.5 text-sm">
          {docs.map((x) => (
            <li key={x.id} className="flex items-center justify-between gap-2">
              <a href={x.url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1.5 hover:underline"><ExternalLink className="size-3.5" /> {DOCUMENT_KIND_LABEL[x.kind]} {x.label && <b>{x.label}</b>}</a>
              <span className="text-xs text-muted-foreground">{fmtDate(x.createdAt)}</span>
            </li>
          ))}
        </ul>
        {form}
      </CardContent>
    </Card>
  );
}
