import { Fragment } from "react";
import { findMentions, type Mentionable } from "@/lib/domain/mention";

/** Nội dung note, tô đậm các "@Tên" hợp lệ */
export function NoteBody({ body, people, meId }: { body: string; people: Mentionable[]; meId?: string }) {
  const spans = findMentions(body, people);
  if (spans.length === 0) return <>{body}</>;
  const out: React.ReactNode[] = [];
  let pos = 0;
  spans.forEach((s, i) => {
    out.push(<Fragment key={`t${i}`}>{body.slice(pos, s.start)}</Fragment>);
    out.push(
      <span key={`m${i}`} className={s.user.id === meId ? "rounded bg-amber-200/70 px-0.5 font-semibold text-amber-950 dark:bg-amber-500/30 dark:text-amber-100" : "font-semibold text-primary"}>
        {body.slice(s.start, s.end)}
      </span>,
    );
    pos = s.end;
  });
  out.push(<Fragment key="end">{body.slice(pos)}</Fragment>);
  return <>{out}</>;
}
