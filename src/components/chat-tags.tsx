"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Plus, X } from "lucide-react";
import { toast } from "sonner";
import { restoreChatTags, setChatTag, type TagResult } from "@/app/actions/chat";
import { NativeSelect } from "@/components/form-field";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle, SheetTrigger } from "@/components/ui/sheet";
import { useRun } from "@/components/use-run";
import { TAG_GROUP_LABEL, shortTag, sortTags, tagChange, tagTone, type ChatTag, type TagGroup } from "@/lib/domain/chat-tags";
import { cn } from "@/lib/utils";

/** Nhãn tag theo màu trên Pancake. `onRemove`: có nút × */
export function TagLabel({ t, className, onRemove, disabled }: { t: ChatTag; className?: string; onRemove?: () => void; disabled?: boolean }) {
  const c = tagTone(t.color);
  return (
    <span className={cn("inline-flex max-w-full shrink-0 items-center gap-1 rounded-md px-2 font-semibold whitespace-nowrap", className)} style={{ backgroundColor: c.bg, color: c.fg }}>
      <span className="truncate">{t.text}</span>
      {onRemove && <button type="button" disabled={disabled} onClick={onRemove} aria-label={`Gỡ tag ${t.text}`} title="Gỡ tag" className="-mr-1 flex size-5 items-center justify-center rounded"><X className="size-3" /></button>}
    </span>
  );
}

/**
 * Thanh tag Pancake ở khung chat: Tình trạng, Follow-up bấm thẳng; Lost, Chương trình, Nhãn chọn từ danh sách.
 * Bấm là đổi ngay trên Pancake, có Hoàn tác. Nhóm chọn một mà trên Pancake đang có 2 tag thì hiện cả 2, không tự gỡ.
 */
export function ChatTagBar({ conversationId, tags, options, canEdit }: { conversationId: string; tags: ChatTag[]; options: ChatTag[]; canEdit: boolean }) {
  const router = useRouter();
  const [ids, setIds] = useState(() => tags.map((t) => t.id));
  const [pending, start] = useRun();
  const key = tags.map((t) => t.id).join();
  useEffect(() => setIds(key ? key.split(",").map(Number) : []), [key]);
  const on = sortTags(options.filter((t) => ids.includes(t.id)));
  if (!options.length || (!canEdit && !on.length)) return null;

  const names = (list: number[]) => list.map((id) => options.find((t) => t.id === id)?.text ?? id).join(", ");
  const finish = (r: TagResult, before: number[], undo: boolean) => {
    setIds(r.tagIds ?? before);
    const a = r.added ?? [], b = r.removed ?? [];
    if (r.error) toast.error(r.error);
    else if (undo && a.length + b.length) {
      toast(a.length && b.length ? `Đã đổi tag ${names(b)} → ${names(a)}` : a.length ? `Đã gắn tag ${names(a)}` : `Đã gỡ tag ${names(b)}`, {
        action: { label: "Hoàn tác", onClick: () => start(async () => finish(await restoreChatTags(conversationId, b, a), before, false)) },
      });
    }
    router.refresh();
  };
  const pick = (id: number, want = !ids.includes(id)) => {
    const before = ids, c = tagChange(options, ids, id, want);
    if (!c.add.length && !c.remove.length) return;
    setIds([...ids.filter((x) => !c.remove.includes(x)), ...c.add]);
    start(async () => {
      try {
        finish(await setChatTag(conversationId, id, want), before, true);
      } catch (e) {
        setIds(before);
        throw e;
      }
    });
  };

  const of = (g: TagGroup) => options.filter((t) => t.group === g);
  const buttons = (g: TagGroup, big: boolean) => {
    const list = of(g);
    if (!list.length) return null;
    return (
      <div role="group" aria-label={TAG_GROUP_LABEL[g]} className={cn("flex flex-wrap gap-0.5 rounded-lg bg-background p-0.5", big && "rounded-xl p-1")}>
        {list.map((t) => {
          const active = ids.includes(t.id), c = tagTone(t.color);
          return (
            <button
              key={t.id} type="button" aria-pressed={active} aria-label={t.text} title={t.text} disabled={pending} onClick={() => pick(t.id)}
              className={cn("flex h-7 items-center justify-center rounded-md px-2 text-[13px] font-medium whitespace-nowrap", g === "FOLLOW_UP" && "min-w-8", big && "h-11 flex-1 rounded-lg px-3 text-sm", active ? "font-semibold" : "hover:bg-muted")}
              style={active ? { backgroundColor: c.bg, color: c.fg } : undefined}
            >
              {shortTag(t)}
            </button>
          );
        })}
      </div>
    );
  };
  /** Nhóm chọn một, hiện dạng ô chọn: tag thứ 2 trở đi (gắn bên Pancake) hiện thành nhãn cạnh ô */
  const select = (g: TagGroup, big: boolean) => {
    const list = of(g), mine = on.filter((t) => t.group === g);
    if (!list.length) return null;
    const c = mine[0] && tagTone(mine[0].color);
    return (
      <NativeSelect
        aria-label={TAG_GROUP_LABEL[g]} disabled={pending} value={mine[0]?.id ?? ""} title={mine[0]?.text ?? TAG_GROUP_LABEL[g]} className={cn("h-8 px-2 text-[13px] font-medium", g === "LOST" ? "w-25" : "w-auto max-w-40", mine[0] && "font-semibold", big && "h-11 w-full max-w-none text-base")}
        style={c ? { backgroundColor: c.bg, color: c.fg, borderColor: c.bg } : undefined}
        onChange={(e) => (e.target.value ? pick(Number(e.target.value), true) : mine[0] && pick(mine[0].id, false))}
      >
        <option value="" className="bg-card text-foreground">{big ? "—" : TAG_GROUP_LABEL[g]}</option>
        {list.map((t) => <option key={t.id} value={t.id} className="bg-card text-foreground">{shortTag(t)}</option>)}
      </NativeSelect>
    );
  };
  const extras = on.filter((t, i) => t.group === "LABEL" || ((t.group === "LOST" || t.group === "PROGRAM") && on.findIndex((x) => x.group === t.group) < i));
  const labels = (big: boolean) => (
    <>
      {extras.map((t) => <TagLabel key={t.id} t={t} className={cn("h-7 text-[13px]", big && "h-9 text-sm")} disabled={pending} onRemove={() => pick(t.id, false)} />)}
      {of("LABEL").some((t) => !ids.includes(t.id)) && (
        <NativeSelect aria-label="Thêm nhãn" disabled={pending} value="" className={cn("h-8 w-24 px-2 text-[13px] font-medium", big && "h-11 w-full text-base")} onChange={(e) => e.target.value && pick(Number(e.target.value), true)}>
          <option value="">+ Nhãn</option>
          {of("LABEL").filter((t) => !ids.includes(t.id)).map((t) => <option key={t.id} value={t.id}>{t.text}</option>)}
        </NativeSelect>
      )}
    </>
  );
  const row = (g: TagGroup, rest: React.ReactNode) => (
    <div className="flex flex-wrap items-center gap-2">
      <span className="w-18 shrink-0 text-xs font-medium text-muted-foreground">{TAG_GROUP_LABEL[g]}</span>
      {buttons(g, false)}
      {rest}
    </div>
  );
  const stack = (title: string, node: React.ReactNode) => node && <div className="min-w-0 space-y-1.5"><p className="text-xs font-medium text-muted-foreground">{title}</p>{node}</div>;

  if (!canEdit) return <div className="flex flex-wrap gap-1.5 border-t px-3 py-2 sm:px-4" aria-label="Tag trên Pancake">{on.map((t) => <TagLabel key={t.id} t={t} className="h-6 text-xs" />)}</div>;
  return (
    <div aria-label="Tag trên Pancake" className="border-t px-3 py-2 sm:px-4">
      <div className="hidden space-y-1.5 sm:block">
        {row("STAGE", select("LOST", false))}
        {row("FOLLOW_UP", <>{select("PROGRAM", false)}{labels(false)}</>)}
      </div>
      <div className="flex items-center gap-1.5 sm:hidden">
        <div className="flex min-w-0 flex-1 gap-1.5 overflow-x-auto [scrollbar-width:none]">{on.map((t) => <TagLabel key={t.id} t={t} className="h-8 text-xs" />)}</div>
        <Sheet>
          <SheetTrigger asChild><button type="button" className="inline-flex h-9 shrink-0 items-center gap-1 rounded-lg border border-dashed px-3 text-sm font-medium"><Plus className="size-4" /> Tag</button></SheetTrigger>
          <SheetContent side="bottom" className="max-h-[85svh] gap-0 overflow-y-auto rounded-t-2xl p-4">
            <SheetHeader className="p-0 pb-3"><SheetTitle>Tag</SheetTitle><SheetDescription className="sr-only">Gắn, gỡ tag của hội thoại trên Pancake</SheetDescription></SheetHeader>
            <div className="space-y-3.5">
              {stack(TAG_GROUP_LABEL.STAGE, buttons("STAGE", true))}
              {stack(TAG_GROUP_LABEL.FOLLOW_UP, buttons("FOLLOW_UP", true))}
              <div className="grid grid-cols-2 gap-3">
                {stack(TAG_GROUP_LABEL.PROGRAM, select("PROGRAM", true))}
                {stack(TAG_GROUP_LABEL.LOST, select("LOST", true))}
              </div>
              {stack(TAG_GROUP_LABEL.LABEL, <div className="flex flex-wrap items-center gap-2">{labels(true)}</div>)}
            </div>
          </SheetContent>
        </Sheet>
      </div>
    </div>
  );
}
