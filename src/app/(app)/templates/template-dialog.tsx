"use client";

import { Pencil, Plus } from "lucide-react";
import { saveTemplate } from "@/app/actions/messages";
import { ActionDialog } from "@/components/action-dialog";
import { Field, NativeSelect } from "@/components/form-field";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { MESSAGE_VARS, type MessageTemplate } from "@/lib/domain/message";

const STAGES = [
  ["", "Mọi lúc"],
  ["LEAD", "Lead"],
  ["QUOTE", "Chương trình & báo giá"],
  ["WON", "Đã chốt"],
  ["OPS", "Điều hành"],
  ["TRAVELING", "Đang đi"],
  ["DONE", "Hoàn tất"],
] as const;

export function TemplateDialog({ t }: { t?: MessageTemplate }) {
  return (
    <ActionDialog
      trigger={
        t ? (
          <Button variant="ghost" size="icon" aria-label={`Sửa ${t.name}`}><Pencil /></Button>
        ) : (
          <Button size="sm"><Plus /> Thêm mẫu</Button>
        )
      }
      title={t ? `Sửa mẫu: ${t.name}` : "Thêm mẫu tin"}
      action={saveTemplate.bind(null, t?.id)}
      className="sm:max-w-3xl"
      formClassName="sm:grid-cols-[1fr_14rem]"
    >
      {(e) => (
        <>
          <div className="grid gap-4">
            <div className="grid grid-cols-[1fr_auto] gap-3">
              <Field label="Tên mẫu *" htmlFor="name" error={e.name}>
                <Input id="name" name="name" defaultValue={t?.name} />
              </Field>
              <Field label="Thứ tự" htmlFor="sort" error={e.sort}>
                <Input id="sort" name="sort" type="number" className="w-20" defaultValue={t?.sort ?? 100} />
              </Field>
            </div>
            <Field label="Gợi ý ở giai đoạn" htmlFor="stage">
              <NativeSelect id="stage" name="stage" defaultValue={t?.stage ?? ""}>
                {STAGES.map(([v, l]) => (
                  <option key={v} value={v}>{l}</option>
                ))}
              </NativeSelect>
            </Field>
            <Field label="Tiêu đề email" htmlFor="subject" error={e.subject}>
              <Input id="subject" name="subject" defaultValue={t?.subject} />
            </Field>
            <Field label="Nội dung *" htmlFor="body" error={e.body}>
              <Textarea id="body" name="body" rows={14} defaultValue={t?.body} className="text-sm" />
            </Field>
            <div className="flex items-center gap-2">
              <Checkbox id="active" name="active" defaultChecked={t?.active ?? true} />
              <Label htmlFor="active">Đang dùng</Label>
            </div>
          </div>
          <aside className="space-y-1 rounded-lg bg-muted/50 p-3 text-xs">
            <p className="mb-2 font-medium">Biến có thể dùng</p>
            {MESSAGE_VARS.map((v) => (
              <div key={v.key}>
                <code className="text-primary">{`{{${v.key}}}`}</code>
                <div className="text-muted-foreground">{v.label}</div>
              </div>
            ))}
          </aside>
        </>
      )}
    </ActionDialog>
  );
}
