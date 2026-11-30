"use client";

import { useRouter } from "next/navigation";
import { useMemo, useState } from "react";
import {
  flexRender, getCoreRowModel, getFilteredRowModel, getPaginationRowModel, getSortedRowModel, useReactTable,
  type ColumnDef, type ColumnFiltersState, type FilterFn, type SortingState, type VisibilityState,
} from "@tanstack/react-table";
import { ArrowDown, ArrowUp, ChevronsUpDown, Columns3, Search, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu, DropdownMenuCheckboxItem, DropdownMenuContent, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger,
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
}) {
  const router = useRouter();
  const [sorting, setSorting] = useState<SortingState>(initialSorting);
  const [filters, setFilters] = useState<ColumnFiltersState>([]);
  const [visibility, setVisibility] = useState<VisibilityState>(initialHidden);
  const [query, setQuery] = useState("");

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

      <div className="overflow-hidden rounded-lg border">
        <Table>
          <TableHeader className="bg-muted/50">
            {table.getHeaderGroups().map((hg) => (
              <TableRow key={hg.id}>
                {hg.headers.map((h) => {
                  const meta = h.column.columnDef.meta;
                  const sorted = h.column.getIsSorted();
                  return (
                    <TableHead
                      key={h.id}
                      className={cn("whitespace-nowrap", meta?.align === "right" && "text-right", meta?.headerClassName)}
                    >
                      {h.isPlaceholder ? null : h.column.getCanSort() ? (
                        <button
                          type="button"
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
                className={cn(rowHref && "cursor-pointer")}
                onClick={(e) => {
                  if (!rowHref) return;
                  if ((e.target as HTMLElement).closest("a,button,input,[role=menuitem]")) return;
                  router.push(rowHref(row.original));
                }}
              >
                {row.getVisibleCells().map((cell) => {
                  const meta = cell.column.columnDef.meta;
                  return (
                    <TableCell key={cell.id} className={cn(meta?.align === "right" && "text-right tabular-nums", meta?.className)}>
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
                  <TableCell key={c.id} className={cn("font-semibold", c.columnDef.meta?.align === "right" && "text-right tabular-nums")}>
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
