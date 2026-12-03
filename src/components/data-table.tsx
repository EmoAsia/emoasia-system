"use client";

import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  flexRender, getCoreRowModel, getFilteredRowModel, getPaginationRowModel, getSortedRowModel, useReactTable,
  type ColumnDef, type ColumnFiltersState, type FilterFn, type SortingState, type VisibilityState,
} from "@tanstack/react-table";
import { ArrowDown, ArrowUp, Bookmark, BookmarkPlus, ChevronsUpDown, Columns3, Search, Trash2, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu, DropdownMenuCheckboxItem, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableFooter, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { cn } from "@/lib/utils";

export interface Facet {
  columnId: string;
  label: string;
  options: { value: string; label: string }[];
}

declare module "@tanstack/react-table" {
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  interface ColumnMeta<TData, TValue> {
    align?: "right" | "center";
    /** Hàm tính dòng tổng từ các dòng đang lọc */
    total?: (rows: TData[]) => React.ReactNode;
    headerClassName?: string;
    className?: string;
    label?: string;
  }
}

interface ViewState {
  sorting?: SortingState;
  filters?: ColumnFiltersState;
  visibility?: VisibilityState;
  query?: string;
}
interface SavedView {
  name: string;
  state: ViewState;
}
/** localStorage có thể bị chặn (chế độ riêng tư…) — lỗi thì bỏ qua */
function readLS<T>(key: string): T | null {
  try {
    const v = window.localStorage.getItem(key);
    return v ? (JSON.parse(v) as T) : null;
  } catch {
    return null;
  }
}
function writeLS(key: string, value: unknown) {
  try {
    window.localStorage.setItem(key, JSON.stringify(value));
  } catch {
    /* bỏ qua */
  }
}

/** Cột đầu (code / tên) đứng yên khi cuộn ngang bảng */
const STICKY_HEAD = "sticky left-0 z-10 bg-[color-mix(in_oklab,var(--muted)_50%,var(--background))]";
const STICKY_CELL = "sticky left-0 z-10 bg-background group-hover/row:bg-[color-mix(in_oklab,var(--muted)_50%,var(--background))]";
const STICKY_FOOT = "sticky left-0 z-10 bg-[color-mix(in_oklab,var(--muted)_50%,var(--background))]";

const equalsFilter: FilterFn<unknown> = (row, columnId, value) => {
  if (value === undefined || value === "__all") return true;
  return String(row.getValue(columnId) ?? "") === value;
};

export function DataTable<T>({
  columns,
  data,
  searchPlaceholder = "Tìm kiếm…",
  searchText,
  facets = [],
  initialSorting = [],
  initialHidden = {},
  rowHref,
  toolbar,
  pageSize = 25,
  showTotals = false,
  empty = "Không có dữ liệu",
  storageKey,
  summary,
}: {
  columns: ColumnDef<T, unknown>[];
  data: T[];
  searchPlaceholder?: string;
  /** Chuỗi để tìm kiếm cho mỗi dòng */
  searchText: (row: T) => string;
  facets?: Facet[];
  initialSorting?: SortingState;
  initialHidden?: VisibilityState;
  rowHref?: (row: T) => string;
  toolbar?: React.ReactNode;
  pageSize?: number;
  showTotals?: boolean;
  empty?: string;
  /** Nhớ bộ lọc / sắp xếp / cột của bảng trên trình duyệt này, và cho lưu bộ lọc có tên */
  storageKey?: string;
  /** Khối tổng hợp phía trên bảng, tính từ các dòng đang lọc */
  summary?: (rows: T[]) => React.ReactNode;
}) {
  const router = useRouter();
  const [sorting, setSorting] = useState<SortingState>(initialSorting);
  const [filters, setFilters] = useState<ColumnFiltersState>([]);
  const [visibility, setVisibility] = useState<VisibilityState>(initialHidden);
  const [query, setQuery] = useState("");
  const [views, setViews] = useState<SavedView[]>([]);
  const loaded = useRef(false);

  // Khôi phục trạng thái lần trước (sau khi mount để không lệch hydrate)
  useEffect(() => {
    if (!storageKey) return;
    const last = readLS<ViewState>(`dt:${storageKey}:last`);
    if (last) {
      setSorting(last.sorting ?? initialSorting);
      setFilters(last.filters ?? []);
      setVisibility(last.visibility ?? initialHidden);
      setQuery(last.query ?? "");
    }
    setViews(readLS<SavedView[]>(`dt:${storageKey}:views`) ?? []);
    loaded.current = true;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [storageKey]);
  useEffect(() => {
    if (storageKey && loaded.current) writeLS(`dt:${storageKey}:last`, { sorting, filters, visibility, query });
  }, [storageKey, sorting, filters, visibility, query]);
  const applyView = (v: ViewState) => {
    setSorting(v.sorting ?? []);
    setFilters(v.filters ?? []);
    setVisibility(v.visibility ?? initialHidden);
    setQuery(v.query ?? "");
  };
  const saveViews = (next: SavedView[]) => {
    setViews(next);
    if (storageKey) writeLS(`dt:${storageKey}:views`, next);
  };

  const cols = useMemo(
    () => columns.map((c) => ({ filterFn: equalsFilter as FilterFn<T>, ...c })),
    [columns],
  );

  const table = useReactTable({
    data,
    columns: cols,
    state: { sorting, columnFilters: filters, columnVisibility: visibility, globalFilter: query },
    onSortingChange: setSorting,
    onColumnFiltersChange: setFilters,
    onColumnVisibilityChange: setVisibility,
    onGlobalFilterChange: setQuery,
    globalFilterFn: (row, _id, value: string) => {
      if (!value) return true;
      const hay = searchText(row.original)
        .normalize("NFD")
        .replace(/[̀-ͯ]/g, "")
        .toLowerCase();
      const needle = value.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().trim();
      return needle.split(/\s+/).every((w) => hay.includes(w));
    },
    getCoreRowModel: getCoreRowModel(),
    getFilteredRowModel: getFilteredRowModel(),
    getSortedRowModel: getSortedRowModel(),
    getPaginationRowModel: getPaginationRowModel(),
    initialState: { pagination: { pageSize } },
  });

  const filteredRows = table.getFilteredRowModel().rows.map((r) => r.original);
  const activeFilters = filters.filter((f) => f.value !== "__all").length + (query ? 1 : 0);

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative w-full sm:w-72">
          <Search className="absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={searchPlaceholder}
            className="h-8 pl-8"
          />
        </div>
        {facets.map((f) => (
          <Select
            key={f.columnId}
            value={(table.getColumn(f.columnId)?.getFilterValue() as string) ?? "__all"}
            onValueChange={(v) => table.getColumn(f.columnId)?.setFilterValue(v === "__all" ? undefined : v)}
          >
            <SelectTrigger size="sm" className="min-w-36">
              <SelectValue placeholder={f.label} />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="__all">{f.label}: tất cả</SelectItem>
              {f.options.map((o) => (
                <SelectItem key={o.value} value={o.value}>
                  {o.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        ))}
        {activeFilters > 0 && (
          <Button
            variant="ghost"
            size="sm"
            onClick={() => {
              setFilters([]);
              setQuery("");
            }}
          >
            Xoá lọc <X />
          </Button>
        )}
        <div className="ml-auto flex items-center gap-2">
          {storageKey && (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button variant="outline" size="sm">
                  <Bookmark /> Bộ lọc{views.length > 0 && ` (${views.length})`}
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-60">
                <DropdownMenuLabel>Bộ lọc đã lưu</DropdownMenuLabel>
                {views.length === 0 && <div className="px-2 py-1.5 text-xs text-muted-foreground">Chưa có. Lọc bảng rồi bấm lưu bên dưới.</div>}
                {views.map((v) => (
                  <DropdownMenuItem key={v.name} onSelect={() => applyView(v.state)} className="justify-between">
                    <span className="truncate">{v.name}</span>
                    <button
                      type="button"
                      aria-label={`Xoá bộ lọc ${v.name}`}
                      className="rounded p-0.5 text-muted-foreground hover:text-destructive"
                      onClick={(e) => {
                        e.stopPropagation();
                        e.preventDefault();
                        saveViews(views.filter((x) => x.name !== v.name));
                      }}
                    >
                      <Trash2 className="size-3.5" />
                    </button>
                  </DropdownMenuItem>
                ))}
                <DropdownMenuSeparator />
                <DropdownMenuItem
                  onSelect={() => {
                    const name = window.prompt("Tên bộ lọc (vd: Quá hạn follow-up của tôi)")?.trim();
                    if (!name) return;
                    saveViews([...views.filter((x) => x.name !== name), { name, state: { sorting, filters, visibility, query } }].slice(-10));
                  }}
                >
                  <BookmarkPlus /> Lưu bộ lọc hiện tại…
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          )}
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="outline" size="sm">
                <Columns3 /> Cột
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-52">
              <DropdownMenuLabel>Hiện / ẩn cột</DropdownMenuLabel>
              <DropdownMenuSeparator />
              {table
                .getAllLeafColumns()
                .filter((c) => c.getCanHide())
                .map((c) => (
                  <DropdownMenuCheckboxItem
                    key={c.id}
                    checked={c.getIsVisible()}
                    onCheckedChange={(v) => c.toggleVisibility(!!v)}
                    onSelect={(e) => e.preventDefault()}
                  >
                    {c.columnDef.meta?.label ?? c.id}
                  </DropdownMenuCheckboxItem>
                ))}
            </DropdownMenuContent>
          </DropdownMenu>
          {toolbar}
        </div>
      </div>

      {summary?.(filteredRows)}

      <div className="overflow-hidden rounded-lg border">
        <Table>
          <TableHeader className="bg-muted/50">
            {table.getHeaderGroups().map((hg) => (
              <TableRow key={hg.id}>
                {hg.headers.map((h, hi) => {
                  const meta = h.column.columnDef.meta;
                  const sorted = h.column.getIsSorted();
                  return (
                    <TableHead
                      key={h.id}
                      className={cn("whitespace-nowrap", hi === 0 && STICKY_HEAD, meta?.align === "right" && "text-right", meta?.headerClassName)}
                    >
                      {h.isPlaceholder ? null : h.column.getCanSort() ? (
                        <button
                          type="button"
                          aria-label={`Sắp xếp theo ${meta?.label ?? h.column.id}`}
                          onClick={h.column.getToggleSortingHandler()}
                          className={cn("inline-flex items-center gap-1 hover:text-foreground", meta?.align === "right" && "flex-row-reverse")}
                        >
                          {flexRender(h.column.columnDef.header, h.getContext())}
                          {sorted === "asc" ? <ArrowUp className="size-3" /> : sorted === "desc" ? <ArrowDown className="size-3" /> : <ChevronsUpDown className="size-3 opacity-40" />}
                        </button>
                      ) : (
                        flexRender(h.column.columnDef.header, h.getContext())
                      )}
                    </TableHead>
                  );
                })}
              </TableRow>
            ))}
          </TableHeader>
          <TableBody>
            {table.getRowModel().rows.length === 0 && (
              <TableRow>
                <TableCell colSpan={table.getVisibleLeafColumns().length} className="h-24 text-center text-muted-foreground">
                  {empty}
                </TableCell>
              </TableRow>
            )}
            {table.getRowModel().rows.map((row) => (
              <TableRow
                key={row.id}
                className={cn("group/row", rowHref && "cursor-pointer")}
                onClick={(e) => {
                  if (!rowHref) return;
                  if ((e.target as HTMLElement).closest("a,button,input,[role=menuitem]")) return;
                  router.push(rowHref(row.original));
                }}
              >
                {row.getVisibleCells().map((cell, ci) => {
                  const meta = cell.column.columnDef.meta;
                  return (
                    <TableCell key={cell.id} className={cn(ci === 0 && STICKY_CELL, meta?.align === "right" && "text-right tabular-nums", meta?.className)}>
                      {flexRender(cell.column.columnDef.cell, cell.getContext())}
                    </TableCell>
                  );
                })}
              </TableRow>
            ))}
          </TableBody>
          {showTotals && filteredRows.length > 0 && (
            <TableFooter>
              <TableRow>
                {table.getVisibleLeafColumns().map((c, i) => (
                  <TableCell key={c.id} className={cn("font-semibold", i === 0 && STICKY_FOOT, c.columnDef.meta?.align === "right" && "text-right tabular-nums")}>
                    {c.columnDef.meta?.total ? c.columnDef.meta.total(filteredRows) : i === 0 ? `Tổng (${filteredRows.length})` : null}
                  </TableCell>
                ))}
              </TableRow>
            </TableFooter>
          )}
        </Table>
      </div>

      <div className="flex items-center justify-between text-sm text-muted-foreground">
        <span>
          {filteredRows.length} dòng
          {filteredRows.length !== data.length && ` / ${data.length}`}
        </span>
        {table.getPageCount() > 1 && (
          <div className="flex items-center gap-2">
            <span>
              Trang {table.getState().pagination.pageIndex + 1}/{table.getPageCount()}
            </span>
            <Button variant="outline" size="sm" onClick={() => table.previousPage()} disabled={!table.getCanPreviousPage()}>
              Trước
            </Button>
            <Button variant="outline" size="sm" onClick={() => table.nextPage()} disabled={!table.getCanNextPage()}>
              Sau
            </Button>
          </div>
        )}
      </div>
    </div>
  );
}
