"use client";

import { confirmDialog } from "@/components/confirm-dialog";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { toast } from "sonner";
import { useRun } from "@/components/use-run";

/**
 * Gán người cho nhiều dòng đã chọn (docs/UX-PLAN.md 2.10) — chạy action từng dòng như thao tác lẻ (server kiểm quyền từng dòng),
 * báo số dòng xong / lỗi. Câu xác nhận nói rõ hậu quả trước khi chạy.
 */
export function BulkAssign({ ids, label, options, run, consequence, onDone }: {
  ids: string[];
  /** "Chia sales" / "Giao điều hành" */
  label: string;
  options: { value: string; label: string }[];
  run: (id: string, personId: string) => Promise<{ error?: string; notice?: string }>;
  /** Câu báo hậu quả khi xác nhận, vd. "Người nhận được thông báo cho từng booking." */
  consequence?: string;
  onDone: () => void;
}) {
  const router = useRouter();
  const [who, setWho] = useState("");
  const [pending, start] = useRun();
  const name = options.find((o) => o.value === who)?.label;
  return (
    <span className="flex items-center gap-2">
      <select
        aria-label={label}
        value={who}
        onChange={(e) => setWho(e.target.value)}
        className="h-8 rounded-md border border-white/20 bg-white/10 px-2 text-sm text-inherit [&>option]:text-foreground"
      >
        <option value="">{label}…</option>
        {options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
      </select>
      <button
        type="button"
        disabled={!who || pending}
        className="h-8 rounded-md bg-white px-3 text-sm font-medium text-inverse disabled:opacity-50"
        onClick={async () => {
          if (!(await confirmDialog(`${label} ${ids.length} dòng cho ${name}?${consequence ? `\n${consequence}` : ""}`, "Giao"))) return;
          start(async () => {
            let ok = 0;
            const errs: string[] = [], notes: string[] = [];
            for (const id of ids) {
              const r = await run(id, who);
              if (r.error) errs.push(r.error);
              else { ok++; if (r.notice) notes.push(r.notice); }
            }
            router.refresh();
            if (ok) toast.success(`Đã ${label.toLowerCase()} ${ok} dòng cho ${name}`);
            if (notes.length) toast.warning([...new Set(notes)].join("; "));
            if (errs.length) toast.error(`${errs.length} dòng không đổi được: ${[...new Set(errs)].join("; ")}`);
            setWho("");
            onDone();
          });
        }}
      >
        {pending ? "Đang lưu…" : "Áp dụng"}
      </button>
    </span>
  );
}
