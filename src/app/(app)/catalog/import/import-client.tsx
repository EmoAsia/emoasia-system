"use client";

import { useRef, useState, useTransition } from "react";
import { toast } from "sonner";
import { CheckCircle2, FileSpreadsheet, ShieldCheck, Upload } from "lucide-react";
import { previewCatalogImport, runCatalogImport, type CatalogPreview } from "@/app/actions/catalog-import";
import { Field } from "@/components/form-field";
import { StatCard } from "@/components/stat-card";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { PRODUCT_CATEGORY_LABEL, REGION_LABEL, type ProductCategory, type Region } from "@/lib/domain/catalog";

const FILES = [
  { name: "hotels", label: "Tab KHÁCH SẠN", hint: "→ nhà cung cấp (khách sạn + tour ghép, nhà hàng, cooking class… ở cuối tab)" },
  { name: "tickets", label: "Tab VÉ THẮNG CẢNH", hint: "→ sản phẩm vé + giá từng năm (ngày thường / cuối tuần nếu ghi 2 giá)" },
  { name: "guides", label: "Tab GUIDE", hint: "→ danh bạ guide: tên, SĐT, ngôn ngữ, đánh giá, miền. KHÔNG nhập CCCD / ngày sinh / địa chỉ / STK" },
  { name: "priceList", label: "Bảng giá chuẩn (bang-gia-chuan.csv)", hint: "→ sản phẩm + giá (xe theo loại xe, tour ghép, HDV, bữa ăn, vé…), hiệu lực 21/09/2026 – 31/12/2027" },
] as const;

type Result = Awaited<ReturnType<typeof runCatalogImport>>;

export function CatalogImportClient() {
  const form = useRef<HTMLFormElement>(null);
  const [preview, setPreview] = useState<CatalogPreview | null>(null);
  const [result, setResult] = useState<Result | null>(null);
  const [pending, start] = useTransition();
  const [showInfo, setShowInfo] = useState(false);

  const run = (kind: "preview" | "import") =>
    start(async () => {
      const fd = new FormData(form.current!);
      const r = kind === "preview" ? await previewCatalogImport(fd) : await runCatalogImport(fd);
      if (!r.ok) return void toast.error(r.error);
      if (kind === "preview") {
        setPreview(r as CatalogPreview);
        setResult(null);
        toast.success("Đã chạy thử — chưa ghi gì vào database");
      } else {
        setResult(r as Result);
        toast.success("Đã nhập danh mục");
      }
    });

  const issues = preview?.issues.filter((i) => showInfo || i.level === "warn") ?? [];
  const c = preview?.counts;

  return (
    <div className="space-y-4">
      <Card>
        <CardHeader>
          <CardTitle>1. Tải CSV từ file &quot;Tổng Hợp Báo Giá Ksan, Xe, Vé Thắng Cảnh, Guide&quot;</CardTitle>
          <CardDescription>
            Mở file → chọn đúng tab → <b>File › Download › Comma Separated Values (.csv)</b>. Chọn 1–3 tab. File chỉ được đọc trên server khi bấm nút, không lưu lại.
            Nhập lại nhiều lần được: dòng do import tạo được cập nhật, dòng nhập tay giữ nguyên, dòng import không còn trong file chuyển sang &quot;ngưng dùng&quot;.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <form ref={form} className="grid gap-4 md:grid-cols-2 xl:grid-cols-4" onSubmit={(e) => e.preventDefault()}>
            {FILES.map((f) => (
              <Field key={f.name} label={f.label} htmlFor={`f-${f.name}`} hint={f.hint}>
                <Input id={`f-${f.name}`} name={f.name} type="file" accept=".csv,text/csv" onChange={() => setPreview(null)} />
              </Field>
            ))}
            <div className="col-span-full">
              <Button type="button" variant="outline" disabled={pending} onClick={() => run("preview")}>
                <FileSpreadsheet /> {pending && !preview ? "Đang đọc…" : "Chạy thử (không ghi gì)"}
              </Button>
            </div>
            {preview && (
              <div className="col-span-full space-y-3 rounded-lg border p-4">
                <div className="font-medium">2. Nhập vào database</div>
                <label className="flex items-start gap-2 text-sm">
                  <input type="checkbox" name="confirm" className="mt-1" />
                  <span>Tôi đã xem báo cáo chạy thử. Dòng không đọc được sẽ bị bỏ qua.</span>
                </label>
                <Button type="button" disabled={pending} onClick={() => confirm("Nhập danh mục vào database?") && run("import")}>
                  <Upload /> {pending ? "Đang nhập…" : `Nhập ${c!.suppliers.insert + c!.suppliers.update} NCC · ${c!.tickets.insert + c!.tickets.update} vé · ${c!.guides.insert + c!.guides.update} guide${preview.priceList ? ` · ${preview.priceList.insert + preview.priceList.update} giá chuẩn` : ""}`}
                </Button>
              </div>
            )}
          </form>
        </CardContent>
      </Card>

      {result?.ok && (
        <Alert>
          <CheckCircle2 />
          <AlertTitle>Đã nhập xong</AlertTitle>
          <AlertDescription>
            NCC: thêm {result.suppliers.inserted}, cập nhật {result.suppliers.updated}, ngưng {result.suppliers.deactivated} ·
            Vé: thêm {result.tickets.inserted}, cập nhật {result.tickets.updated}, {result.tickets.prices} giá ·
            Guide: thêm {result.guides.inserted}, cập nhật {result.guides.updated}, ngưng {result.guides.deactivated}.
            {result.priceList && <> · Bảng giá chuẩn: thêm {result.priceList.inserted}, cập nhật {result.priceList.updated}, ngưng {result.priceList.deactivated} sản phẩm.</>}
          </AlertDescription>
        </Alert>
      )}

      {preview && c && (
        <>
          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
            <StatCard label="Nhà cung cấp" value={c.suppliers.insert + c.suppliers.update} hint={`thêm ${c.suppliers.insert} · cập nhật ${c.suppliers.update} · giữ ${c.suppliers.keepManual} nhập tay · ngưng ${c.suppliers.deactivate}`} />
            <StatCard label="Vé thắng cảnh" value={c.tickets.insert + c.tickets.update} hint={`${c.tickets.prices} giá · ${c.tickets.noPrice} chưa có giá · ngưng ${c.tickets.deactivate}`} />
            <StatCard label="Guide" value={c.guides.insert + c.guides.update} hint={`thêm ${c.guides.insert} · cập nhật ${c.guides.update} · giữ ${c.guides.keepManual} đã có`} />
            <StatCard label="Ô thông tin cá nhân đã bỏ" value={preview.strippedPersonal} tone="good" hint="CCCD / ngày sinh / địa chỉ / STK của guide — không nhập" />
          </div>
          <div className="grid gap-4 lg:grid-cols-3">
            <Card>
              <CardHeader><CardTitle>NCC theo loại</CardTitle></CardHeader>
              <CardContent className="space-y-1 text-sm">
                {Object.entries(c.suppliers.byCategory).map(([k, n]) => <div key={k} className="flex justify-between"><span>{PRODUCT_CATEGORY_LABEL[k as ProductCategory] ?? k}</span><b>{n}</b></div>)}
              </CardContent>
            </Card>
            <Card>
              <CardHeader><CardTitle>Guide theo miền</CardTitle></CardHeader>
              <CardContent className="space-y-1 text-sm">
                {Object.entries(c.guides.byRegion).map(([k, n]) => <div key={k} className="flex justify-between"><span>{REGION_LABEL[k as Region] ?? k}</span><b>{n}</b></div>)}
              </CardContent>
            </Card>
            <Card>
              <CardHeader><CardTitle className="flex items-center gap-2"><ShieldCheck className="size-4" /> Mẫu dữ liệu</CardTitle></CardHeader>
              <CardContent className="space-y-2 text-xs">
                {(["suppliers", "tickets", "guides"] as const).map((k) =>
                  preview.samples[k].slice(0, 3).map((s) => <div key={k + s.name}><b>{s.name}</b> <span className="text-muted-foreground">{s.detail}</span></div>),
                )}
              </CardContent>
            </Card>
          </div>
          {preview.priceList && (
            <Card>
              <CardHeader>
                <CardTitle>Bảng giá chuẩn: {preview.priceList.insert + preview.priceList.update} sản phẩm</CardTitle>
                <CardDescription>thêm {preview.priceList.insert} · cập nhật {preview.priceList.update} · ngưng {preview.priceList.deactivate} · mỗi sản phẩm 1 giá, hiệu lực 21/09/2026 – 31/12/2027</CardDescription>
              </CardHeader>
              <CardContent className="grid gap-4 text-sm md:grid-cols-3">
                <div className="space-y-1">{Object.entries(preview.priceList.byCategory).map(([k, n]) => <div key={k} className="flex justify-between"><span>{PRODUCT_CATEGORY_LABEL[k as ProductCategory] ?? k}</span><b>{n}</b></div>)}</div>
                <div className="space-y-1">{Object.entries(preview.priceList.byRegion).map(([k, n]) => <div key={k} className="flex justify-between"><span>{REGION_LABEL[k as Region] ?? "Không theo miền"}</span><b>{n}</b></div>)}</div>
                <div className="space-y-1 text-xs">{preview.priceList.samples.map((x) => <div key={x.name}><b>{x.name}</b> <span className="text-muted-foreground">{x.detail}</span></div>)}</div>
                {preview.priceList.issues.length > 0 && (
                  <ul className="col-span-full divide-y text-xs">{preview.priceList.issues.map((i, n) => <li key={n} className="py-1"><span className={i.level === "warn" ? "text-amber-700" : "text-muted-foreground"}>dòng {i.line}</span> — {i.message}</li>)}</ul>
                )}
              </CardContent>
            </Card>
          )}
          <Card>
            <CardHeader>
              <CardTitle>Báo cáo ({preview.issues.filter((i) => i.level === "warn").length} cảnh báo · {preview.issues.filter((i) => i.level === "info").length} ghi chú)</CardTitle>
              <CardDescription>
                <label className="inline-flex items-center gap-2"><input type="checkbox" checked={showInfo} onChange={(e) => setShowInfo(e.target.checked)} /> Hiện cả ghi chú (trùng tên, chưa xác định miền, không SĐT…)</label>
              </CardDescription>
            </CardHeader>
            <CardContent className="max-h-96 overflow-y-auto text-sm">
              {issues.length === 0 && <p className="text-muted-foreground">Không có cảnh báo.</p>}
              <ul className="divide-y">
                {issues.map((i, n) => (
                  <li key={n} className="py-1"><span className={i.level === "warn" ? "text-amber-700" : "text-muted-foreground"}>{i.sheet} · dòng {i.line}</span> — {i.message}</li>
                ))}
              </ul>
            </CardContent>
          </Card>
        </>
      )}
    </div>
  );
}
