"use client";

import { Pencil, Plus } from "lucide-react";
import { saveContentBlock } from "@/app/actions/catalog";
import { ActionDialog } from "@/components/action-dialog";
import { Field, NativeSelect } from "@/components/form-field";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { BLOCK_KINDS, BLOCK_KIND_LABEL, type ContentBlock } from "@/lib/domain/program";

/** Đoạn nội dung chương trình (thư viện tiếng Anh dùng lại khi soạn chương trình gửi khách) */
export function ContentBlockDialog({ b }: { b?: ContentBlock }) {
  return (
    <ActionDialog
      trigger={b ? <Button variant="ghost" size="icon" aria-label={`Sửa ${b.title}`}><Pencil /></Button> : <Button size="sm"><Plus /> Thêm đoạn nội dung</Button>}
      title={b ? `Sửa: ${b.title}` : "Thêm đoạn nội dung"}
      info="Đoạn tiếng Anh dùng lại trong chương trình gửi khách. Đánh dấu “Mặc định” để tự gắn vào báo giá mới."
      action={saveContentBlock.bind(null, b?.id)}
      className="sm:max-w-2xl"
      formClassName="sm:grid-cols-[1fr_8rem]"
    >
      {(e) => (
        <>
          <Field label="Phần" htmlFor="kind">
            <NativeSelect id="kind" name="kind" defaultValue={b?.kind ?? "INCLUDED"}>
              {BLOCK_KINDS.map((k) => <option key={k} value={k}>{BLOCK_KIND_LABEL[k]}</option>)}
            </NativeSelect>
          </Field>
          <Field label="Thứ tự" htmlFor="sort" error={e.sort}><Input id="sort" name="sort" inputMode="numeric" defaultValue={b?.sort ?? 100} /></Field>
          <Field label="Tiêu đề (tiếng Anh) *" htmlFor="title" error={e.title} className="sm:col-span-2"><Input id="title" name="title" defaultValue={b?.title} /></Field>
          <Field label="Nội dung (tiếng Anh) *" htmlFor="bodyEn" error={e.bodyEn} className="sm:col-span-2"><Textarea id="bodyEn" name="bodyEn" rows={5} defaultValue={b?.bodyEn} /></Field>
          <div className="flex items-center gap-2"><Checkbox id="isDefault" name="isDefault" defaultChecked={b?.isDefault ?? false} /><Label htmlFor="isDefault">Mặc định</Label></div>
          <div className="flex items-center gap-2"><Checkbox id="active" name="active" defaultChecked={b?.active ?? true} /><Label htmlFor="active">Đang dùng</Label></div>
        </>
      )}
    </ActionDialog>
  );
}
