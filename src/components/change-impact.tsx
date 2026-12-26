"use client";

import { useEffect, useRef, useState } from "react";
import type { ChangePreview } from "@/app/actions/bookings";
import { Checkbox } from "@/components/ui/checkbox";
import { cn } from "@/lib/utils";

/**
 * Hậu quả của thay đổi đang nhập, cập nhật theo form chứa nó, hiện trước khi bấm Lưu. Đổi ngày đến thì có ô tick
 * dời dịch vụ theo hay giữ ngày (gửi lên dưới tên `shift`).
 */
export function ChangeImpact({ load }: { load: (form: FormData) => Promise<ChangePreview | null> }) {
  const box = useRef<HTMLDivElement>(null);
  const loader = useRef(load);
  loader.current = load;
  /** Người dùng đã tự chọn dời / giữ; chưa chọn thì theo gợi ý của server */
  const [choice, setChoice] = useState<boolean>();
  const [view, setView] = useState<ChangePreview | null>(null);
  const refresh = useRef<(delay: number) => void>(() => {});

  useEffect(() => {
    const form = box.current?.closest("form");
    if (!form) return;
    let timer: ReturnType<typeof setTimeout> | undefined, run = 0;
    refresh.current = (delay) => {
      clearTimeout(timer);
      timer = setTimeout(async () => {
        const mine = ++run;
        const next = await loader.current(new FormData(form)).catch(() => null);
        if (mine === run) setView(next);
      }, delay);
    };
    const changed = () => refresh.current(350);
    form.addEventListener("input", changed);
    form.addEventListener("change", changed);
    return () => { clearTimeout(timer); run++; form.removeEventListener("input", changed); form.removeEventListener("change", changed); };
  }, []);

  const lines = view?.lines ?? [];
  const ask = view?.shift !== undefined;
  return (
    <div ref={box} aria-live="polite" className={cn("col-span-full", !ask && !lines.length && "hidden")}>
      <div className="space-y-2 rounded-lg border border-amber-300 bg-amber-50 px-3 py-2.5 text-sm text-amber-950 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-100">
        <div className="font-medium">Thay đổi kèm theo</div>
        {ask && (
          <label className="flex items-center gap-2">
            <Checkbox checked={choice ?? view!.shift} onCheckedChange={(v) => { setChoice(v === true); refresh.current(50); }} className="bg-card" />
            Dời dịch vụ, chương trình theo ngày đến
          </label>
        )}
        <input type="hidden" name="told" value={lines.map((x) => x.text).join("\n")} />
        {choice !== undefined && <input type="hidden" name="shift" value={choice ? "1" : "0"} />}
        <ul className="space-y-1">
          {lines.map((x) => (
            <li key={x.text} className={cn("flex gap-2", !x.warn && "text-amber-900/75 dark:text-amber-100/70")}>
              <span aria-hidden className="select-none">{x.warn ? "⚠" : "·"}</span><span className="min-w-0">{x.text}</span>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}
