"use client";

import Link from "next/link";
import { useEffect, useMemo, useRef, useState } from "react";
import { Plus } from "lucide-react";
import { quickCreateSupplier } from "@/app/actions/suppliers";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useRun } from "@/components/use-run";
import { GUIDE_PREFIX, SUPPLIER_STATUS_LABEL, SUPPLIER_TYPE_LABEL, SUPPLIER_TYPES, supplierKey, type SupplierStatus, type SupplierType } from "@/lib/domain/suppliers";
import { cn } from "@/lib/utils";

export interface SupplierOption {
  id: string;
  name: string;
  code: string;
  types: SupplierType[];
  city?: string;
  status: SupplierStatus;
  /** Người liên hệ · SĐT — tự điền ô Liên hệ ở phiếu điều tour */
  contact?: string;
}

/** Sự kiện để chỗ khác trong form (vd chọn từ danh mục) đặt NCC cho ô chọn */
export const SUPPLIER_PICK_EVENT = "supplierpick";
export function pickSupplierIn(form: HTMLFormElement | null | undefined, s: { id: string; name: string }) {
  form?.dispatchEvent(new CustomEvent(SUPPLIER_PICK_EVENT, { detail: s }));
}

/**
 * Ô chọn NCC có tìm kiếm (D22): gợi ý NCC đúng loại trước, tìm theo tên / mã, "Tạo NCC nhanh" (nháp).
 * Gửi trong form: `supplierId` (hồ sơ) + `supplierName` (chữ hiển thị — tên gõ tay nếu chưa chọn).
 */
export function SupplierPicker({
  id = "supplierName", options, types = [], defaultId, defaultName, canCreate, error, onPick, autoFocus,
}: {
  /** Mở ra là gõ tìm được ngay (chữ cũ được bôi đen) */
  autoFocus?: boolean;
  id?: string;
  options: SupplierOption[];
  /** Loại NCC hợp với dịch vụ — xếp lên đầu, loại mặc định khi tạo nhanh */
  types?: SupplierType[];
  defaultId?: string;
  defaultName?: string;
  canCreate?: boolean;
  error?: string;
  /** Người dùng chọn NCC (không gọi khi chọn từ danh mục qua pickSupplierIn) */
  onPick?: (supplierId: string, form: HTMLFormElement | null) => void;
}) {
  const [list, setList] = useState(options);
  // Danh sách tải sau (phiếu điều tour tải danh mục khi mở hộp thoại) → nhận danh sách mới, giữ NCC vừa tạo nhanh
  useEffect(() => {
    setList((cur) => (cur === options ? cur : [...options, ...cur.filter((x) => !options.some((o) => o.id === x.id))]));
  }, [options]);
  const [q, setQ] = useState(defaultName ?? "");
  const [sel, setSel] = useState<string | undefined>(defaultId);
  const [open, setOpen] = useState(false);
  const [hi, setHi] = useState(0);
  const [create, setCreate] = useState<{ type: SupplierType; similar?: { id: string; name: string; code: string } }>();
  const [msg, setMsg] = useState<string>();
  const [pending, start] = useRun();
  const ref = useRef<HTMLInputElement>(null);
  const selected = list.find((x) => x.id === sel);

  // Chọn từ danh mục ở form cha → cập nhật ô này
  useEffect(() => {
    const f = ref.current?.form;
    if (!f) return;
    const on = (e: Event) => {
      const d = (e as CustomEvent<{ id: string; name: string }>).detail;
      setSel(d.id);
      setQ(d.name);
      setCreate(undefined);
    };
    f.addEventListener(SUPPLIER_PICK_EVENT, on);
    return () => f.removeEventListener(SUPPLIER_PICK_EVENT, on);
  }, []);

  const matches = useMemo(() => {
    const k = supplierKey(q);
    const fits = (s: SupplierOption) => s.types.some((t) => types.includes(t));
    const xs = list.filter((s) => s.status === "ACTIVE" || s.status === "DRAFT" || s.id === sel).filter((s) => {
      if (!k || (selected && q === selected.name)) return !types.length || fits(s);
      return supplierKey(s.name).includes(k) || s.code.toLowerCase().includes(q.trim().toLowerCase());
    });
    return xs.sort((a, b) => Number(fits(b)) - Number(fits(a)) || Number(b.status === "ACTIVE") - Number(a.status === "ACTIVE") || a.name.localeCompare(b.name)).slice(0, 8);
  }, [list, q, types, sel, selected]);

  const exact = list.some((s) => supplierKey(s.name) === supplierKey(q));
  const showCreate = canCreate && q.trim().length >= 2 && !exact;
  const count = matches.length + (showCreate ? 1 : 0);

  const choose = (s: SupplierOption) => {
    setSel(s.id);
    onPick?.(s.id, ref.current?.form ?? null);
    setQ(s.name);
    setOpen(false);
    setCreate(undefined);
    setMsg(undefined);
  };

  const doCreate = (type: SupplierType, force = false) =>
    start(async () => {
      const r = await quickCreateSupplier({ name: q, type, force });
      if (r.id) {
        const s: SupplierOption = { id: r.id, name: r.name!, code: r.code!, types: [type], status: "DRAFT" };
        setList((xs) => [...xs, s]);
        choose(s);
        setMsg("vừa tạo");
      } else if (r.similar) setCreate({ type, similar: r.similar });
      else setMsg(r.error);
    });

  return (
    <div className="relative">
      <input type="hidden" name="supplierId" value={sel ?? ""} />
      <Input
        ref={ref}
        id={id}
        name="supplierName"
        value={q}
        autoComplete="off"
        role="combobox"
        aria-expanded={open}
        aria-controls={`${id}-list`}
        aria-invalid={!!error || undefined}
        placeholder={list.some((s) => s.id.startsWith(GUIDE_PREFIX)) ? "Tìm NCC hoặc guide…" : "Tìm tên / mã NCC…"}
        autoFocus={autoFocus}
        onFocus={(e) => { setOpen(true); if (autoFocus) e.target.select(); }}
        onBlur={() => setTimeout(() => setOpen(false), 150)}
        onChange={(e) => {
          setQ(e.target.value);
          setOpen(true);
          setHi(0);
          setCreate(undefined);
          setMsg(undefined);
          if (selected && e.target.value !== selected.name) setSel(undefined);
        }}
        onKeyDown={(e) => {
          if (!open || !count) return;
          if (e.key === "ArrowDown") { e.preventDefault(); setHi((h) => (h + 1) % count); }
          else if (e.key === "ArrowUp") { e.preventDefault(); setHi((h) => (h - 1 + count) % count); }
          else if (e.key === "Enter") {
            e.preventDefault();
            if (hi < matches.length) choose(matches[hi]);
            else setCreate({ type: types[0] ?? "OTHER" });
          } else if (e.key === "Escape") setOpen(false);
        }}
      />
      {open && count > 0 && (
        <ul id={`${id}-list`} role="listbox" className="absolute z-50 mt-1 max-h-72 w-full min-w-72 overflow-auto rounded-md border bg-popover p-1 text-sm shadow-md">
          {matches.map((s, i) => (
            <li
              key={s.id}
              role="option"
              aria-selected={s.id === sel}
              className={cn("cursor-pointer rounded px-2 py-1.5", i === hi && "bg-accent")}
              onMouseDown={(e) => { e.preventDefault(); choose(s); }}
              onMouseEnter={() => setHi(i)}
            >
              <div className="font-medium">{s.name}{s.status !== "ACTIVE" && <span className="ml-1 text-xs font-normal text-amber-700 dark:text-amber-300">({SUPPLIER_STATUS_LABEL[s.status]})</span>}</div>
              <div className="text-xs text-muted-foreground">{[s.code, s.types.map((t) => SUPPLIER_TYPE_LABEL[t]).join(", "), s.city].filter(Boolean).join(" · ")}</div>
            </li>
          ))}
          {showCreate && (
            <li
              role="option"
              aria-selected={false}
              className={cn("flex cursor-pointer items-center gap-1 rounded px-2 py-1.5 text-primary", hi === matches.length && "bg-accent")}
              onMouseDown={(e) => { e.preventDefault(); setOpen(false); setCreate({ type: types[0] ?? "OTHER" }); }}
              onMouseEnter={() => setHi(matches.length)}
            >
              <Plus className="size-3.5" /> Tạo NCC nhanh “{q.trim()}”
            </li>
          )}
        </ul>
      )}
      {create && (
        <div className="mt-2 space-y-2 rounded-md border bg-muted/40 p-2 text-xs">
          {create.similar ? (
            <>
              <p className="text-amber-800 dark:text-amber-200">Có thể trùng NCC đã có: <b>{create.similar.name}</b> ({create.similar.code})</p>
              <div className="flex flex-wrap gap-2">
                <Button type="button" size="sm" variant="outline" onClick={() => { const s = list.find((x) => x.id === create.similar!.id); if (s) choose(s); else { setSel(create.similar!.id); setQ(create.similar!.name); setCreate(undefined); } }}>Dùng “{create.similar.name}”</Button>
                <Button type="button" size="sm" variant="ghost" disabled={pending} onClick={() => doCreate(create.type, true)}>Vẫn tạo mới</Button>
              </div>
            </>
          ) : (
            <div className="flex flex-wrap items-center gap-2">
              <label htmlFor={`${id}-type`}>Loại</label>
              <select id={`${id}-type`} className="h-8 rounded-md border bg-card px-2" value={create.type} onChange={(e) => setCreate({ type: e.target.value as SupplierType })}>
                {SUPPLIER_TYPES.map((t) => <option key={t} value={t}>{SUPPLIER_TYPE_LABEL[t]}</option>)}
              </select>
              <Button type="button" size="sm" disabled={pending} onClick={() => doCreate(create.type)}>Tạo NCC nháp</Button>
              <Button type="button" size="sm" variant="ghost" onClick={() => setCreate(undefined)}>Huỷ</Button>
            </div>
          )}
        </div>
      )}
      {selected ? (
        <p className="mt-1 text-xs text-muted-foreground">
          {selected.id.startsWith(GUIDE_PREFIX)
            ? <Link href="/operations/resources" target="_blank" className="hover:underline">Guide trong danh bạ</Link>
            : <Link href={`/suppliers/${selected.id}`} target="_blank" className="font-mono hover:underline">{selected.code}</Link>}
          {selected.status !== "ACTIVE" && <> · {SUPPLIER_STATUS_LABEL[selected.status]}</>}
          {msg && <> · {msg}</>}
        </p>
      ) : q.trim() ? (
        <p className="mt-1 text-xs text-amber-700 dark:text-amber-300">{msg ?? "Chưa gắn hồ sơ NCC — cần chọn trước khi gửi yêu cầu / xác nhận"}</p>
      ) : null}
    </div>
  );
}
