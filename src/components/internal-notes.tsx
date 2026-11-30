import { Lock, MessageSquare } from "lucide-react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { ROLE_LABEL } from "@/lib/domain/labels";
import type { InternalNote, User } from "@/lib/domain/types";
import { cn } from "@/lib/utils";
import { NoteComposer, NotesAutoRefresh } from "./internal-notes-client";
import { NoteBody } from "./note-body";

const fmt = new Intl.DateTimeFormat("vi-VN", {
  timeZone: "Asia/Ho_Chi_Minh",
  day: "2-digit",
  month: "2-digit",
  year: "numeric",
  hour: "2-digit",
  minute: "2-digit",
});

function initials(name: string) {
  return name
    .replace(/\(.*\)/, "")
    .trim()
    .split(/\s+/)
    .slice(-2)
    .map((w) => w[0])
    .join("")
    .toUpperCase();
}

/**
 * Luồng trao đổi nội bộ (dạng chat) của 1 request / booking.
 * Gồm cả note viết ở request gốc và ở booking (cùng 1 chuyến đi).
 */
export function InternalNotes({
  notes,
  users,
  me,
  target,
  mentionables = [],
  className,
}: {
  notes: InternalNote[];
  users: Map<string, User>;
  me: User;
  target: { requestId?: string; bookingId?: string };
  /** Người xem được chuyến đi (để @nhắc tên) */
  mentionables?: User[];
  className?: string;
}) {
  const people = [...users.values()].map((u) => ({ id: u.id, name: u.name }));
  const sorted = [...notes].sort((a, b) => (a.createdAt < b.createdAt ? -1 : 1));
  return (
    <Card className={cn("gap-3", className)}>
      <NotesAutoRefresh />
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <MessageSquare className="size-4" /> Internal note ({sorted.length})
        </CardTitle>
        <CardDescription className="flex items-center gap-1">
          <Lock className="size-3" /> Chỉ nội bộ thấy. Ghi chú đã gửi không sửa, không xoá được.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        <div className="flex max-h-[28rem] flex-col-reverse overflow-y-auto rounded-lg border bg-muted/30 p-3">
          <ol className="space-y-3">
            {sorted.length === 0 && <li className="py-6 text-center text-sm text-muted-foreground">Chưa có ghi chú nào.</li>}
            {sorted.map((n) => {
              const u = users.get(n.authorId);
              const mine = n.authorId === me.id;
              return (
                <li key={n.id} className={cn("flex gap-2", mine && "flex-row-reverse")}>
                  <span
                    className={cn(
                      "flex size-8 shrink-0 items-center justify-center rounded-full text-xs font-semibold",
                      mine ? "bg-primary text-primary-foreground" : "bg-secondary text-secondary-foreground",
                    )}
                    title={u?.name}
                  >
                    {initials(u?.name ?? "?")}
                  </span>
                  <div className={cn("max-w-[80%] space-y-1", mine && "items-end text-right")}>
                    <div className={cn("flex flex-wrap items-baseline gap-x-2 text-xs text-muted-foreground", mine && "justify-end")}>
                      <span className="font-medium text-foreground">{u?.name ?? "Người dùng đã xoá"}</span>
                      {u && <span>{ROLE_LABEL[u.role]}</span>}
                      <time dateTime={n.createdAt}>{fmt.format(new Date(n.createdAt))}</time>
                      {n.requestId && target.bookingId && <span className="italic">· từ request</span>}
                    </div>
                    <div
                      className={cn(
                        "inline-block rounded-2xl px-3 py-2 text-left text-sm whitespace-pre-wrap break-words",
                        mine ? "rounded-tr-sm bg-primary/10" : "rounded-tl-sm border bg-background",
                      )}
                    >
                      <NoteBody body={n.body} people={people} meId={me.id} />
                    </div>
                  </div>
                </li>
              );
            })}
          </ol>
        </div>
        <NoteComposer target={target} mentionables={mentionables.filter((u) => u.id !== me.id).map((u) => ({ id: u.id, name: u.name, role: ROLE_LABEL[u.role] }))} />
      </CardContent>
    </Card>
  );
}
