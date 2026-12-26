"use client";

import { confirmDialog } from "@/components/confirm-dialog";
import { useRef, useState } from "react";
import { CheckCircle2, FileSpreadsheet, Upload } from "lucide-react";
import { toast } from "sonner";
import { previewTemplateImport, runTemplateImport, type TemplatePreview } from "@/app/actions/catalog-template";
import { previewGuideImport, runGuideImport, type GuidePreview } from "@/app/actions/guide-import";
import { InfoTip } from "@/components/info-tip";
import { ToneBadge } from "@/components/status-badge";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { useRun } from "@/components/use-run";
import { SIMPLE_NAMES, SIMPLE_TABS } from "@/lib/import/catalog-simple";
import { TEMPLATE_TAB_LABEL, TEMPLATE_TABS } from "@/lib/import/catalog-template";
import { cn } from "@/lib/utils";

const TAB_LABEL: Record<string, string> = { ...TEMPLATE_TAB_LABEL, ...SIMPLE_NAMES, SUPPLIER_PRODUCTS: "NCC cung cấp", FILE: "Cả file" };
const ALL_TABS = [...SIMPLE_TABS, ...TEMPLATE_TABS] as const;
/** Tên trường trong bảng chênh lệch (sheet gọn đã ghi sẵn tiếng Việt) */
const FIELD_LABEL: Record<string, string> = {
  name: "tên", unit: "đơn vị", region: "vùng", perPax: "số khách / chiếc", active: "đang dùng", cityIds: "thành phố", supplier_code: "NCC", serviceCode: "mã dịch vụ", optionLabel: "hạng phòng", types: "loại", status: "trạng thái",
  legalName: "tên pháp lý", taxCode: "mã số thuế", cityId: "thành phố", address: "địa chỉ", currency: "tiền tệ", paymentMethod: "cách thanh toán", paymentDays: "số ngày nợ", depositPct: "% cọc", rating: "đánh giá", star: "hạng sao", note: "ghi chú",
  validFrom: "từ ngày", validTo: "đến ngày", title: "tiêu đề",
};
const fieldValue = (v: string) => (v === "true" ? "có" : v === "false" ? "không" : v || "—");
const KIND = { create: ["green", "Tạo"], update: ["blue", "Sửa"], deactivate: ["amber", "Ngưng"] } as const;

type RunResult = Awaited<ReturnType<typeof runTemplateImport>>;

/** Nhập file .xlsx theo mẫu: chạy thử → xem chênh lệch → nhập (D22 GĐ3) */
export function TemplateImport() {
  const form = useRef<HTMLFormElement>(null);
  const [preview, setPreview] = useState<TemplatePreview | null>(null);
  const [done, setDone] = useState<RunResult | null>(null);
  const [showWarn, setShowWarn] = useState(true);
  const [open, setOpen] = useState<string | null>(null);
  const [pending, start] = useRun();

  const run = (kind: "preview" | "import") =>
    start(async () => {
      const fd = new FormData(form.current!);
      if (kind === "preview") {
        const r = await previewTemplateImport(fd);
        if (!r.ok) return void toast.error(r.error);
        setPreview(r);
        setDone(null);
        toast.success("Đã chạy thử — chưa ghi gì vào database");
      } else {
        const r = await runTemplateImport(fd);
        if (!r.ok) return void toast.error(r.error);
        setDone(r);
        setPreview(null);
        form.current?.reset();
        toast.success("Đã nhập danh mục");
      }
    });

  const errors = preview?.issues.filter((i) => i.level === "error") ?? [];
  const warnings = preview?.issues.filter((i) => i.level === "warning") ?? [];
  const shown = [...errors, ...(showWarn ? warnings : [])];
  const total = (k: "create" | "update" | "deactivate") => Object.values(preview?.tabs ?? {}).reduce((t, x) => t + (x?.[k] ?? 0), 0);

  return (
    <Card>
      <CardHeader>
        <CardTitle>
          Nhập file theo mẫu
          <InfoTip>
            Google Sheets: <b>Tệp › Tải xuống › Microsoft Excel (.xlsx)</b>. Phòng & cabin, Dịch vụ khác, Xe: chỉ ghi dòng, ô đã sửa so với lúc xuất; dòng thêm mới nhận ra theo tên; ô trống = giữ nguyên.
            SUPPLIERS, CONTACTS, CONTRACTS: sửa theo mã NCC, ô trống = xoá giá trị cũ; người liên hệ của NCC có trong file được thay toàn bộ. File chỉ được đọc khi bấm nút, không lưu lại.
          </InfoTip>
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        <form ref={form} className="flex flex-wrap items-end gap-3" onSubmit={(e) => e.preventDefault()}>
          <div className="min-w-0 flex-1 basis-64">
            <label htmlFor="tpl-file" className="mb-1.5 block text-sm font-medium">File .xlsx</label>
            <Input id="tpl-file" name="file" type="file" accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" onChange={() => { setPreview(null); setDone(null); }} />
          </div>
          <Button type="button" variant="outline" disabled={pending} onClick={() => run("preview")}>
            <FileSpreadsheet /> {pending && !preview ? "Đang đọc…" : "Chạy thử (không ghi gì)"}
          </Button>
          {preview && (
            <div className="flex w-full flex-wrap items-center gap-3 rounded-lg border p-3">
              {preview.canImport ? (
                <>
                  <label className="flex items-center gap-2 text-sm">
                    <input type="checkbox" name="confirm" className="size-4" /> Đã xem kết quả chạy thử
                  </label>
                  <Button type="button" disabled={pending || total("create") + total("update") + total("deactivate") === 0} onClick={() => confirmDialog(`Nhập ${preview.fileName}: tạo ${total("create")}, sửa ${total("update")}, ngưng ${total("deactivate")} dòng?`, "Nhập").then((ok) => { if (ok) run("import"); })}>
                    <Upload /> {pending ? "Đang nhập…" : `Nhập (tạo ${total("create")} · sửa ${total("update")} · ngưng ${total("deactivate")})`}
                  </Button>
                </>
              ) : (
                <span className="text-sm font-medium text-destructive">Còn {errors.length} lỗi — sửa trên Sheets rồi chạy thử lại. Chưa ghi gì.</span>
              )}
            </div>
          )}
        </form>

        {done?.ok && (
          <Alert>
            <CheckCircle2 />
            <AlertTitle>Đã nhập xong</AlertTitle>
            <AlertDescription>
              {ALL_TABS.filter((t) => t in done.summary).map((t) => {
                const x = done.summary[t as "ROUTES"]!;
                return `${TAB_LABEL[t]}: tạo ${x.create}, sửa ${x.update}${x.deactivate ? `, ngưng ${x.deactivate}` : ""}`;
              }).join(" · ")}
            </AlertDescription>
          </Alert>
        )}

        {preview && (
          <>
            {preview.ignoredSheets.length > 0 && <p className="text-sm text-muted-foreground">Tab bỏ qua (không thuộc mẫu): {preview.ignoredSheets.join(", ")}</p>}
            <div className="overflow-x-auto rounded-md border">
              <Table className="min-w-[36rem]">
                <TableHeader>
                  <TableRow>
                    <TableHead className="pl-4">Sheet</TableHead>
                    <TableHead className="text-right">Đã đọc</TableHead>
                    <TableHead className="text-right">Tạo</TableHead>
                    <TableHead className="text-right">Sửa</TableHead>
                    <TableHead className="text-right">Ngưng</TableHead>
                    <TableHead className="text-right">Không đổi</TableHead>
                    <TableHead className="pr-4 text-right">Lỗi</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {ALL_TABS.filter((t) => preview.tabs[t] || preview.issues.some((i) => i.tab === t)).map((t) => {
                    const x = preview.tabs[t];
                    const err = errors.filter((i) => i.tab === t).length;
                    const hasChanges = !!x?.changes.length;
                    return (
                      <TableRow key={t} className={cn(hasChanges && "cursor-pointer", open === t && "bg-muted/50")} onClick={() => hasChanges && setOpen(open === t ? null : t)}>
                        <TableCell className="pl-4">
                          <span className="font-medium">{TAB_LABEL[t]}</span>
                          {hasChanges && <span className="ml-2 text-xs text-primary">{open === t ? "ẩn" : "xem"} thay đổi</span>}
                        </TableCell>
                        <TableCell className="text-right text-muted-foreground tabular-nums">{x?.read ?? "—"}</TableCell>
                        <TableCell className="text-right tabular-nums">{x?.create ?? 0}</TableCell>
                        <TableCell className="text-right tabular-nums">{x?.update ?? 0}</TableCell>
                        <TableCell className="text-right tabular-nums">{x?.deactivate ?? 0}</TableCell>
                        <TableCell className="text-right text-muted-foreground tabular-nums">{x?.unchanged ?? 0}</TableCell>
                        <TableCell className={cn("pr-4 text-right tabular-nums", err && "font-medium text-destructive")}>{err}</TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
            </div>

            {open && preview.tabs[open] && (
              <div className="rounded-md border">
                <div className="border-b px-4 py-2 text-sm font-medium">Thay đổi — {TAB_LABEL[open]}{preview.tabs[open]!.changes.length >= 50 && " (50 dòng đầu)"}</div>
                <ul className="max-h-96 divide-y overflow-y-auto text-sm">
                  {preview.tabs[open]!.changes.map((ch, i) => (
                    <li key={i} className="px-4 py-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <ToneBadge t={KIND[ch.kind][0]}>{KIND[ch.kind][1]}</ToneBadge>
                        <span className="font-medium">{ch.key}</span>
                        {ch.row ? <span className="text-xs text-muted-foreground">dòng {ch.row}</span> : null}
                      </div>
                      {ch.fields && ch.fields.length > 0 && (
                        <ul className="mt-1 space-y-0.5 text-xs">
                          {ch.fields.map((f, k) => (
                            <li key={k}><span className="text-muted-foreground">{FIELD_LABEL[f.field] ?? f.field}:</span> {f.from && <><s className="text-muted-foreground">{fieldValue(f.from)}</s> → </>}<b>{f.to ? fieldValue(f.to) : "bỏ"}</b></li>
                          ))}
                        </ul>
                      )}
                    </li>
                  ))}
                </ul>
              </div>
            )}

            <div className="rounded-md border">
              <div className="flex flex-wrap items-center gap-3 border-b px-4 py-2 text-sm">
                <span className="font-medium">{errors.length} lỗi · {warnings.length} cảnh báo</span>
                <label className="ml-auto inline-flex items-center gap-2 text-xs"><input type="checkbox" checked={showWarn} onChange={(e) => setShowWarn(e.target.checked)} /> Hiện cảnh báo</label>
              </div>
              {shown.length === 0 ? <p className="px-4 py-3 text-sm text-muted-foreground">Không có lỗi / cảnh báo.</p> : (
                <ul className="max-h-96 divide-y overflow-y-auto text-sm">
                  {shown.map((i, n) => (
                    <li key={n} className="flex gap-2 px-4 py-1.5">
                      <span className={cn("shrink-0 text-xs leading-5", i.level === "error" ? "text-destructive" : "text-amber-700 dark:text-amber-400")}>
                        {TAB_LABEL[i.tab] ?? i.tab}{i.row ? ` · dòng ${i.row}` : ""}
                      </span>
                      <span>{i.message}</span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </>
        )}
      </CardContent>
    </Card>
  );
}

/** Danh bạ guide từ CSV tab GUIDE cũ (không thuộc mẫu danh mục) — không nhập CCCD / ngày sinh / địa chỉ / STK */
export function GuideCsvImport() {
  const form = useRef<HTMLFormElement>(null);
  const [preview, setPreview] = useState<GuidePreview | null>(null);
  const [pending, start] = useRun();
  const run = (kind: "preview" | "import") =>
    start(async () => {
      const fd = new FormData(form.current!);
      if (kind === "preview") {
        const r = await previewGuideImport(fd);
        if (!r.ok) return void toast.error(r.error);
        setPreview(r);
      } else {
        const r = await runGuideImport(fd);
        if (!r.ok) return void toast.error(r.error);
        setPreview(null);
        form.current?.reset();
        toast.success(`Guide: thêm ${r.inserted}, cập nhật ${r.updated}, ngưng ${r.deactivated}`);
      }
    });
  return (
    <Card>
      <CardHeader>
        <CardTitle>Danh bạ guide (CSV tab GUIDE)<InfoTip>Chỉ lấy tên, SĐT, ngôn ngữ, đánh giá, miền. Các ô CCCD / ngày sinh / địa chỉ / số tài khoản bị bỏ, không nhập.</InfoTip></CardTitle>
      </CardHeader>
      <CardContent>
        <form ref={form} className="flex flex-wrap items-end gap-3" onSubmit={(e) => e.preventDefault()}>
          <div className="min-w-0 flex-1 basis-64">
            <label htmlFor="f-guides" className="mb-1.5 block text-sm font-medium">File .csv</label>
            <Input id="f-guides" name="guides" type="file" accept=".csv,text/csv" onChange={() => setPreview(null)} />
          </div>
          <Button type="button" variant="outline" disabled={pending} onClick={() => run("preview")}><FileSpreadsheet /> Chạy thử</Button>
          {preview && (
            <div className="flex w-full flex-wrap items-center gap-3 rounded-lg border p-3 text-sm">
              <span>Thêm {preview.insert} · cập nhật {preview.update} · giữ {preview.keepManual} đã có · ngưng {preview.deactivate} · bỏ {preview.strippedPersonal} ô thông tin cá nhân</span>
              <label className="flex items-center gap-2"><input type="checkbox" name="confirm" className="size-4" /> Đã xem</label>
              <Button type="button" size="sm" disabled={pending} onClick={() => run("import")}><Upload /> Nhập guide</Button>
              {preview.issues.length > 0 && <ul className="max-h-40 w-full overflow-y-auto text-xs text-muted-foreground">{preview.issues.map((i, k) => <li key={k}>Dòng {i.line}: {i.message}</li>)}</ul>}
            </div>
          )}
        </form>
      </CardContent>
    </Card>
  );
}
