"use client";

import { ChevronDown } from "lucide-react";
import { useMemo, useState } from "react";
import type { FormState } from "@/app/actions/hr-contracts";
import { ActionDialog } from "@/components/action-dialog";
import { Field, NativeSelect } from "@/components/form-field";
import { InfoTip } from "@/components/info-tip";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Textarea } from "@/components/ui/textarea";
import { useTextFormat } from "@/components/use-text-format";
import { CONTRACT_VARS, VAR_GROUP_LABEL, sameText, wordDiff, type SectionText, type VarGroup, type Values } from "@/lib/hr/contract";
import { textMatcher } from "@/lib/search-text";
import { ContractDocument } from "./document";

export type SectionInput = { title: string; body: string; align?: string };

/** Chèn biến: tìm theo tên, nhóm theo nơi lấy dữ liệu */
function VarPicker({ onPick, className }: { onPick: (key: string) => void; className: string }) {
  const [open, setOpen] = useState(false), [find, setFind] = useState("");
  const hit = textMatcher(find), shown = CONTRACT_VARS.filter((v) => hit(`${v.label} ${v.key}`));
  return (
    <Popover open={open} onOpenChange={(o) => { setOpen(o); setFind(""); }}>
      <PopoverTrigger asChild><button type="button" className={className}>+ Biến <ChevronDown className="inline size-3.5" /></button></PopoverTrigger>
      <PopoverContent align="start" className="max-h-80 w-72 gap-1 overflow-auto p-1.5">
        <Input autoFocus aria-label="Tìm biến" placeholder="Tìm…" value={find} onChange={(e) => setFind(e.target.value)} />
        {(Object.keys(VAR_GROUP_LABEL) as VarGroup[]).map((g) => {
          const of = shown.filter((v) => v.group === g);
          return of.length > 0 && (
            <div key={g}>
              <p className="px-2 pt-2 pb-1 text-xs font-semibold text-muted-foreground">{VAR_GROUP_LABEL[g]}</p>
              {of.map((v) => <button key={v.key} type="button" className="block w-full rounded-md px-2 py-1 text-left hover:bg-muted" onClick={() => { onPick(v.key); setOpen(false); }}>{v.label}</button>)}
            </div>
          );
        })}
      </PopoverContent>
    </Popover>
  );
}

function Editor({ section, original, values, align, err }: { section: SectionText & { align?: string }; original?: SectionText; values: Values; align?: boolean; err: Record<string, string> }) {
  const [title, setTitle] = useState(section.title ?? ""), [body, setBody] = useState(section.body), [side, setSide] = useState(section.align ?? "");
  const { ref, wrap, list, insert, put } = useTextFormat(body, setBody);
  const now = { title: title || undefined, body }, differs = !!original && !sameText(original, now);
  const diff = useMemo(() => (differs ? wordDiff(`${original.title ?? ""}\n${original.body}`, `${title}\n${body}`) : []), [differs, original, title, body]);
  const btn = "rounded px-2 py-1 text-sm hover:bg-muted";
  return (
    <>
      <div className="space-y-4">
        <div className={align ? "grid gap-3 sm:grid-cols-[1fr_9rem]" : undefined}>
          <Field label="Tiêu đề" htmlFor="sec-title" error={err.title}><Input id="sec-title" name="title" value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Điều …" /></Field>
          {align && (
            <Field label="Căn lề" htmlFor="sec-align" error={err.align}>
              <NativeSelect id="sec-align" name="align" value={side} onChange={(e) => setSide(e.target.value)}><option value="">Hai bên</option><option value="center">Giữa</option><option value="right">Phải</option></NativeSelect>
            </Field>
          )}
        </div>
        <Field label="Nội dung" htmlFor="sec-body" error={err.body} info="Mỗi dòng là một đoạn. Dòng bắt đầu bằng “1.” tự đánh số lại theo thứ tự. Hàng của bảng viết | ô 1 | ô 2 |, hàng đầu in đậm; bảng có một hàng trống thì là chỗ ký tên, không kẻ khung.">
          <div className="rounded-lg border">
            <div className="flex flex-wrap items-center gap-0.5 border-b bg-muted/30 px-2 py-1">
              <button type="button" className={`${btn} font-bold`} onClick={() => wrap("**", "chữ")} aria-label="Đậm" title="Đậm">B</button>
              <button type="button" className={`${btn} italic`} onClick={() => wrap("*", "chữ")} aria-label="Nghiêng" title="Nghiêng">I</button>
              <button type="button" className={btn} onClick={() => list(true)}>1. Đánh số</button>
              <button type="button" className={btn} onClick={() => list()}>• Danh sách</button>
              <button type="button" className={btn} onClick={() => insert("| Cột 1 | Cột 2 |\n| Nội dung | Nội dung |")}>Bảng</button>
              <VarPicker className={btn} onPick={(k) => put(`{{${k}}}`)} />
            </div>
            <Textarea ref={ref} id="sec-body" name="body" rows={14} value={body} onChange={(e) => setBody(e.target.value)} className="min-h-64 rounded-none border-0 text-sm leading-relaxed shadow-none focus-visible:ring-0" />
          </div>
        </Field>
      </div>
      <div className="min-w-0 space-y-3">
        <p className="flex min-h-5 items-center text-sm font-medium">Xem trước</p>
        <div className="max-h-[26rem] overflow-y-auto rounded-lg border [&>article]:border-0 [&>article]:!px-4 [&>article]:!py-3 [&>article]:!text-sm"><ContractDocument template={!original} sections={[{ id: "xem-truoc", ...now, ...(side ? { align: side as "center" | "right" } : {}) }]} values={values} /></div>
        {original && (
          <div className="space-y-1.5 text-sm">
            <div className="flex items-center justify-between gap-2">
              <span className="flex items-center font-medium">So với mẫu<InfoTip>Gạch ngang: chữ của mẫu đã bỏ. Nền xanh: chữ thêm riêng cho người này.</InfoTip></span>
              {differs && <Button type="button" size="sm" variant="outline" onClick={() => { setTitle(original.title ?? ""); setBody(original.body); }}>Lấy lại lời mẫu</Button>}
            </div>
            {differs ? <p className="max-h-60 overflow-y-auto rounded-lg border p-3 whitespace-pre-wrap">{diff.map((d, i) => (d.op === "add" ? <ins key={i} className="bg-emerald-100 no-underline">{d.text}</ins> : d.op === "del" ? <del key={i} className="text-rose-700">{d.text}</del> : <span key={i}>{d.text}</span>))}</p> : <p className="text-muted-foreground">Giống mẫu.</p>}
          </div>
        )}
      </div>
    </>
  );
}

/** Sửa lời văn một điều khoản: của mẫu (có căn lề) hoặc riêng một hợp đồng (có so với mẫu) */
export function SectionDialog({ trigger, open, onOpenChange, title, description, section, original, values, align, onSave }: {
  trigger?: React.ReactNode;
  /** Mở từ menu của điều khoản */
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  title: string;
  description?: string;
  section: SectionText & { align?: string };
  original?: SectionText;
  values: Values;
  align?: boolean;
  onSave: (data: SectionInput) => Promise<FormState>;
}) {
  return (
    <ActionDialog trigger={trigger} open={open} onOpenChange={onOpenChange} title={title} description={description} className="sm:max-w-5xl" formClassName="lg:grid-cols-2" action={(_, f) => onSave({ title: String(f.get("title") ?? ""), body: String(f.get("body") ?? ""), ...(align ? { align: String(f.get("align") ?? "") } : {}) })}>
      {(err) => <Editor section={section} original={original} values={values} align={align} err={err} />}
    </ActionDialog>
  );
}
