"use client";

import { useState } from "react";
import { Chip } from "@/components/chip";
import { Field } from "@/components/form-field";
import { Textarea } from "@/components/ui/textarea";
import { LOST_CODES, LOST_LABEL, type LostCode } from "@/lib/domain/lost";

/** Lý do không chốt: bấm chọn nhóm + ghi chú tuỳ chọn (nhóm Khác thì bắt buộc) — dùng chung mọi chỗ đóng request */
export function LostReasonFields({ code, onCode, note, onNote, errors = {}, id = "lost", noteName = "lostReason" }: {
  code: LostCode | "";
  onCode: (c: LostCode) => void;
  note: string;
  onNote: (v: string) => void;
  errors?: Record<string, string | undefined>;
  id?: string;
  noteName?: string;
}) {
  return (
    <>
      <input type="hidden" name="lostCode" value={code} />
      <Field label="Lý do *" error={errors.lostCode}>
        <div role="group" aria-label="Lý do không chốt" className="flex flex-wrap gap-1.5">
          {LOST_CODES.map((c) => <Chip key={c} on={code === c} onClick={() => onCode(c)}>{LOST_LABEL[c]}</Chip>)}
        </div>
      </Field>
      <Field label={code === "OTHER" ? "Ghi chú *" : "Ghi chú"} htmlFor={`${id}-note`} error={errors.lostReason}>
        <Textarea id={`${id}-note`} name={noteName} rows={2} value={note} onChange={(e) => onNote(e.target.value)} />
      </Field>
    </>
  );
}

export function useLostReason(initial: LostCode | "" = "") {
  const [code, onCode] = useState<LostCode | "">(initial);
  const [note, onNote] = useState("");
  return { code, onCode, note, onNote, ready: !!code && (code !== "OTHER" || !!note.trim()) };
}
