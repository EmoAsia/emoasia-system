"use client";

import { useRouter } from "next/navigation";
import { Fragment, useEffect, useMemo, useRef, useState } from "react";
import {
  flexRender, getCoreRowModel, getFilteredRowModel, getPaginationRowModel, getSortedRowModel, useReactTable,
  type ColumnDef, type ColumnFiltersState, type FilterFn, type SortingState, type VisibilityState,
} from "@tanstack/react-table";
import { ArrowDown, ArrowUp, Bookmark, BookmarkPlus, ChevronDown, ChevronRight, ChevronsUpDown, Columns3, Flag, ListFilter, MoreHorizontal, Search, Trash2, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu, DropdownMenuCheckboxItem, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Sheet, SheetClose, SheetContent, SheetHeader, SheetTitle, SheetTrigger } from "@/components/ui/sheet";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableFooter, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { textMatcher } from "@/lib/search-text";
import { cn } from "@/lib/utils";
import { promptDialog } from "@/components/confirm-dialog";
import { SelectionBar } from "@/components/lean";
import { PIN, PinnedHScroll } from "@/components/sticky-hscroll";
import { inPeriod, periodOptions, periodRange, type PeriodDir, type PeriodKey } from "@/lib/domain/period";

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
  period?: PeriodState;
  quick?: string;
}
interface PeriodState {
  field?: string;
  key?: PeriodKey;
}

/** Lọc theo khoảng thời gian trên một (hoặc vài) cột ngày */
export interface PeriodField<T> {
  key: string;
  label: string;
  date: (row: T) => string | null | undefined;
  dir?: PeriodDir;
}
/** Bộ lọc nhanh (thường gắn với ô số liệu bấm được) */
export interface QuickFilter<T> {
  key: string;
  label: string;
  test: (row: T) => boolean;
}
/** Điều khiển cho khối tổng hợp: bấm ô số liệu để lọc */
/** Một việc trong nút xổ "Cần xử lý" (docs/mockups/topnav/list-toolbar.html — phương án J) */
export interface TodoItem {
  /** = key của quickFilters (bấm là lọc bảng) */
  key: string;
  label: string;
  count: number;
  /** warn = cam, bad = đỏ khi count > 0; trống = trung tính (không tính vào số trên nút) */
  tone?: "warn" | "bad";
  hint?: string;
}
export interface SummaryCtl {
  quick?: string;
  toggleQuick: (key: string) => void;
  period?: PeriodKey;
  setPeriod: (key: PeriodKey | undefined, field?: string) => void;
}
/** Nhóm dòng: dòng tiêu đề nhóm chèn giữa bảng; nhóm xếp theo rank rồi tới key */
export interface RowGroup {
  key: string;
  label: React.ReactNode;
  rank?: number;
  tone?: "red" | "amber" | "violet";
  /** Thứ tự dòng trong nhóm (tăng dần) khi người dùng chưa tự chọn cột sắp xếp */
  order?: string;
  /** Đóng sẵn: chỉ hiện tiêu đề, bấm để mở; đang tìm / lọc thì mở */
  folded?: boolean;
}
interface SavedView {
  name: string;
  state: ViewState;
}
/** Lần bấm Back / Forward gần nhất — chỉ khôi phục trang + vị trí cuộn khi quay lại bằng Back (UX-PLAN 2.6) */
let lastPop = { at: 0, path: "" };
if (typeof window !== "undefined") window.addEventListener("popstate", () => { lastPop = { at: Date.now(), path: window.location.pathname }; });
const justPopped = () => Date.now() - lastPop.at < 3000 && lastPop.path === window.location.pathname;
/** Vừa Back / Forward về đây, hoặc vừa tải lại chính trang này (F5): trả lại đúng danh sách đang xem */
const cameBack = () => {
  if (justPopped()) return true;
  const nav = performance.getEntriesByType("navigation")[0] as PerformanceNavigationTiming | undefined;
  return nav?.type === "reload" && performance.now() < 10_000 && new URL(nav.name).pathname === window.location.pathname;
};
/** Bộ nhớ trình duyệt có thể bị chặn (chế độ riêng tư…) — lỗi thì bỏ qua. "local" = nhớ lâu dài, "session" = trong tab này */
type Store = "localStorage" | "sessionStorage";
function readLS<T>(key: string, store: Store = "localStorage"): T | null {
  try {
    const v = window[store].getItem(key);
    return v ? (JSON.parse(v) as T) : null;
  } catch {
    return null;
  }
}
function writeLS(key: string, value: unknown, store: Store = "localStorage") {
  try {
    window[store].setItem(key, JSON.stringify(value));
  } catch {
    /* bỏ qua */
  }
}
/** Phần bộ lọc được nhớ cho lần vào sau: chỉ ô lọc + thời gian, thứ nhìn thấy ngay trên thanh lọc. Chữ tìm và lọc nhanh chỉ sống trong lần xem đó */
const filterKey = (s: Pick<ViewState, "filters" | "period">) => JSON.stringify([s.filters ?? [], s.period ?? {}]);

/** Bộ lọc truyền qua URL; xoá khỏi thanh địa chỉ sau khi đọc để tải lại không áp lần nữa */
function readUrlFilters(): ViewState | null {
  const sp = new URLSearchParams(window.location.search);
  const filters: ColumnFiltersState = [];
  let hit = false;
  for (const [k, v] of [...sp.entries()]) {
    if (k.startsWith("f.")) filters.push({ id: k.slice(2), value: v });
    if (k.startsWith("f.") || k === "quick" || k === "per" || k === "pf") {
      sp.delete(k);
      hit = true;
    }
  }
  if (!hit) return null;
  const cur = new URLSearchParams(window.location.search);
  const state: ViewState = {
    filters,
    quick: cur.get("quick") ?? undefined,
    period: cur.get("per") ? { key: cur.get("per") as PeriodKey, field: cur.get("pf") ?? undefined } : {},
  };
  const qs = sp.toString();
  window.history.replaceState(window.history.state, "", window.location.pathname + (qs ? `?${qs}` : "") + window.location.hash);
  return state;
}

/** Cột đầu (code / tên) đứng yên khi cuộn ngang bảng */
const STICKY_HEAD = "sticky left-0 z-10 bg-[color-mix(in_oklab,var(--muted)_70%,var(--card))]";
const STICKY_CELL = "sticky left-0 z-10 bg-card group-hover/row:bg-[color-mix(in_oklab,var(--muted)_50%,var(--card))]";
const STICKY_FOOT = "sticky left-0 z-10 bg-[color-mix(in_oklab,var(--muted)_70%,var(--card))]";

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
  period,
  quickFilters = [],
  summaryTop = false,
  groupBy: groupRows,
  autoGroup = false,
  stickyScrollbar = false,
  pagerTop = false,
  pagerStart,
  viewSwitch,
  bulk,
  todo,
  initialQuery,
  searchNote,
  mobileCard,
}: {
  /** Điện thoại (< 768px): mỗi dòng một thẻ thay cho bảng phải kéo ngang. Cùng dòng, bộ lọc, nhóm, phân trang với bảng */
  mobileCard?: (row: T) => React.ReactNode;
  /** Chữ tìm từ địa chỉ (thay chữ đang nhớ) */
  initialQuery?: string;
  /** Dòng dưới thanh lọc theo chữ đang tìm (vd. "Cũng có ở tab khác") */
  searchNote?: (query: string) => React.ReactNode;
  /** Nút xổ "Cần xử lý" bên phải dòng lọc: danh sách việc + số, bấm để lọc (thay hàng chip) */
  todo?: (rows: T[], ctl: SummaryCtl) => TodoItem[];
  /**
   * Giao diện mới (docs/UX-PLAN.md 2.10): cột ô tick + thanh "Đã chọn N" ở đáy với thao tác hàng loạt.
   * `bar` vẽ các nút (gọi action từng dòng — server kiểm quyền từng dòng); `canSelect` loại dòng không áp dụng được.
   */
  bulk?: { rowId: (row: T) => string; canSelect?: (row: T) => boolean; bar: (ids: string[], clear: () => void) => React.ReactNode };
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
  /** Khối tổng hợp phía trên bảng, tính từ các dòng đang lọc (chưa áp bộ lọc nhanh) */
  summary?: (rows: T[], ctl: SummaryCtl) => React.ReactNode;
  /** Bộ lọc thời gian: hôm nay / 7 ngày / tháng này… trên cột ngày */
  period?: { today: string; fields: PeriodField<T>[] };
  quickFilters?: QuickFilter<T>[];
  /** Khối tổng hợp đặt trên thanh lọc (mặc định: dưới) */
  summaryTop?: boolean;
  /** Nhóm dòng (null = không có tiêu đề nhóm, xếp cuối) */
  groupBy?: (row: T) => RowGroup | null;
  /**
   * Nhóm là kiểu xem mặc định: bấm tiêu đề cột thì xếp cả bảng theo cột đó, tiêu đề nhóm ẩn; bỏ sắp xếp thì nhóm hiện lại.
   * Lần vào sau luôn về mặc định. Thứ tự mặc định = thứ tự của `data`, không truyền `initialSorting`.
   */
  autoGroup?: boolean;
  /** Bảng rộng + dài: tiêu đề cột dính dưới header trang, thanh trượt ngang dính đáy màn hình (PinnedHScroll) */
  stickyScrollbar?: boolean;
  /** Hiện dòng đếm + phân trang cả trên bảng */
  pagerTop?: boolean;
  /** Bên trái hàng phân trang trên bảng (vd. Nhóm theo) */
  pagerStart?: React.ReactNode;
  /** Nút kiểu xem (ViewSwitch): đầu hàng phân trang trên bảng (cần `pagerTop`); điện thoại: dòng số lượng dưới ô tìm */
  viewSwitch?: React.ReactNode;
}) {
  const router = useRouter();
  // Giao diện mới: bấm dòng booking / request → ngăn xem nhanh (Ctrl / Cmd + bấm vẫn mở trang)
  const [sel, setSel] = useState<Set<string>>(new Set());
  const [sorting, setSorting] = useState<SortingState>(initialSorting);
  const [filters, setFilters] = useState<ColumnFiltersState>([]);
  /** D25: chỉ 2 ô lọc đầu + ô đang lọc; còn lại sau nút "Lọc thêm" */
  const [moreOpen, setMoreOpen] = useState(false);
  const [visibility, setVisibility] = useState<VisibilityState>(initialHidden);
  const [query, setQuery] = useState("");
  const [per, setPer] = useState<PeriodState>({});
  const [quick, setQuick] = useState<string | undefined>();
  const [views, setViews] = useState<SavedView[]>([]);
  /** Đã khôi phục trạng thái đang nhớ → từ đây mới ghi lại */
  const [ready, setReady] = useState(false);
  const groupBy = autoGroup && sorting.length > 0 ? undefined : groupRows;
  const wrapRef = useRef<HTMLDivElement>(null);
  const tableRef = useRef<HTMLTableElement>(null);

  /** Bộ lọc đến từ link (Dashboard, Tổng quan…): không ghi đè bộ lọc đang nhớ cho tới khi người dùng tự đổi */
  const linked = useRef<string | undefined>(undefined);
  /** Đọc địa chỉ một lần cho mỗi bảng (đọc xong là xoá khỏi địa chỉ) */
  const link = useRef<{ key?: string; state: ViewState | null } | null>(null);
  // Khôi phục trạng thái lần trước (sau khi mount để không lệch hydrate)
  useEffect(() => {
    const fromUrl = link.current && link.current.key === storageKey ? link.current.state : (readUrlFilters() ?? (initialQuery ? { query: initialQuery } : null));
    link.current = { key: storageKey, state: fromUrl };
    const last = storageKey ? readLS<ViewState>(`dt:${storageKey}:last`) : null;
    const back = storageKey && !fromUrl && cameBack() ? readLS<ViewState & { linked?: string }>(`dt:${storageKey}:now`, "sessionStorage") : null;
    const st: ViewState | null = back ?? (fromUrl ? { sorting: autoGroup ? undefined : last?.sorting, visibility: last?.visibility, ...fromUrl } : last && { ...last, query: undefined, quick: undefined, ...(autoGroup && { sorting: undefined }) });
    if (st) {
      setSorting(st.sorting ?? initialSorting);
      setFilters(st.filters ?? []);
      setVisibility(st.visibility ?? initialHidden);
      setQuery(st.query ?? "");
      setPer(st.period ?? {});
      setQuick(st.quick);
    }
    linked.current = back ? back.linked : fromUrl ? filterKey(fromUrl) : undefined;
    if (storageKey) setViews(readLS<SavedView[]>(`dt:${storageKey}:views`) ?? []);
    setReady(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [storageKey]);
  useEffect(() => {
    if (!storageKey || !ready) return;
    const now = { sorting, filters, visibility, period: per };
    if (linked.current !== undefined && linked.current !== filterKey(now)) linked.current = undefined;
    writeLS(`dt:${storageKey}:now`, { ...now, query, quick, linked: linked.current }, "sessionStorage");
    writeLS(`dt:${storageKey}:last`, linked.current === undefined ? now : { ...readLS<ViewState>(`dt:${storageKey}:last`), sorting, visibility });
  }, [storageKey, ready, sorting, filters, visibility, query, per, quick]);
  const applyView = (v: ViewState) => {
    setSorting(v.sorting ?? []);
    setFilters(v.filters ?? []);
    setVisibility(v.visibility ?? initialHidden);
    setQuery(v.query ?? "");
    setPer(v.period ?? {});
    setQuick(v.quick);
  };

  // Lọc thời gian áp trước bảng; bộ lọc nhanh đi cùng ô tìm kiếm (global filter)
  const perField = period?.fields.find((f) => f.key === per.field) ?? period?.fields[0];
  const range = period && perField ? periodRange(per.key, period.today, perField.dir) : undefined;
  const periodRows = useMemo(
    () => (range && perField ? data.filter((r) => inPeriod(perField.date(r), range)) : data),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- perField.date đổi identity mỗi lần render; theo key là đủ
    [data, range?.[0], range?.[1], perField?.key],
  );
  const quickDef = quickFilters.find((q) => q.key === quick);
  const hasQuick = !!quickDef;
  const matches = useMemo(() => textMatcher(query), [query]);
  const matchQuery = (row: T) => !query || matches(searchText(row));
  const saveViews = (next: SavedView[]) => {
    setViews(next);
    if (storageKey) writeLS(`dt:${storageKey}:views`, next);
  };

  const cols = useMemo(
    () => columns.map((c) => ({ filterFn: equalsFilter as FilterFn<T>, ...c })),
    [columns],
  );

  // Giữ identity ổn định — object mới mỗi lần render làm bảng lọc lại + reset trang liên tục
  const globalFilter = useMemo(() => (query || hasQuick ? { query, quick } : undefined), [query, quick, hasQuick]);
  const table = useReactTable({
    data: periodRows,
    columns: cols,
    state: { sorting, columnFilters: filters, columnVisibility: visibility, globalFilter },
    onSortingChange: setSorting,
    onColumnFiltersChange: setFilters,
    onColumnVisibilityChange: setVisibility,
    getColumnCanGlobalFilter: () => true,
    globalFilterFn: (row) => matchQuery(row.original) && (!quickDef || quickDef.test(row.original)),
    getCoreRowModel: getCoreRowModel(),
    getFilteredRowModel: getFilteredRowModel(),
    getSortedRowModel: getSortedRowModel(),
    getPaginationRowModel: getPaginationRowModel(),
    initialState: { pagination: { pageSize } },
    // Tự về trang 1 bằng effect bên dưới. Mặc định của thư viện gọi setState ngay khi đang render: lúc tải trang mà tab / bộ lọc
    // đổi trước khi React render xong thì render bị ngắt → tính lại → lại setState → lặp vô hạn, bộ lọc không bao giờ áp
    autoResetPageIndex: false,
  });
  const firstRows = useRef(true);
  useEffect(() => {
    if (firstRows.current) { firstRows.current = false; return; }
    if (table.getState().pagination.pageIndex !== 0) table.setPageIndex(0);
  }, [periodRows, filters, globalFilter, sorting, table]);

  // Giao diện mới: nhớ trang + vị trí cuộn trong phiên, Back về danh sách thì trả lại đúng chỗ
  const posKey = storageKey ? `dt:${storageKey}:pos` : null;
  const curPage = table.getState().pagination.pageIndex;
  useEffect(() => {
    if (!posKey) return;
    const saved = (() => { try { return JSON.parse(sessionStorage.getItem(posKey) ?? "null") as { page: number; y: number } | null; } catch { return null; } })();
    if (!saved || !justPopped()) return;
    // sau khi bộ lọc đã khôi phục (effect trên) — bảng reset trang khi lọc đổi, nên đặt trang ở lượt sau
    const t = setTimeout(() => {
      table.setPageIndex(saved.page);
      requestAnimationFrame(() => window.scrollTo({ top: saved.y }));
    }, 50);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [posKey]);
  useEffect(() => {
    if (!posKey) return;
    let raf = 0;
    const save = () => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(() => { try { sessionStorage.setItem(posKey, JSON.stringify({ page: table.getState().pagination.pageIndex, y: window.scrollY })); } catch { /* bỏ qua */ } });
    };
    save();
    window.addEventListener("scroll", save, { passive: true });
    return () => { cancelAnimationFrame(raf); window.removeEventListener("scroll", save); };
  }, [posKey, curPage, table]);

  const filteredRows = table.getFilteredRowModel().rows.map((r) => r.original);
  // Dòng cho khối tổng hợp: như bảng nhưng chưa áp bộ lọc nhanh (để các ô số vẫn đếm đúng)
  const baseRows = !summary && !todo
    ? []
    : !quickDef
      ? filteredRows
      : table.getCoreRowModel().rows
          .filter((r) => matchQuery(r.original) && filters.every((f) => {
            if (f.value === undefined || f.value === "__all") return true;
            const fn = table.getColumn(f.id)?.getFilterFn();
            return !fn || fn(r, f.id, f.value, () => undefined);
          }))
          .map((r) => r.original);
  // Bộ lọc của cột chỉ có ở tab khác (vd. Lý do ở tab Không chốt) không tính
  const colIds = new Set(table.getAllLeafColumns().map((c) => c.id));
  const activeFilters = filters.filter((f) => f.value !== "__all" && colIds.has(f.id)).length + (query ? 1 : 0) + (range ? 1 : 0) + (quickDef ? 1 : 0);
  const clearFilters = () => {
    setFilters([]);
    setQuery("");
    setPer((p) => ({ field: p.field }));
    setQuick(undefined);
  };
  /** Không có dòng nào: nói rõ do đang lọc / tìm, bỏ lọc ngay tại chỗ */
  const nothing = activeFilters > 0 && data.length > 0 ? (
    <span className="inline-flex flex-wrap items-center justify-center gap-x-3 gap-y-2">
      {query ? `Không tìm thấy “${query}”${activeFilters > 1 ? " với bộ lọc này" : ""}` : "Không có kết quả với bộ lọc này"}
      <Button variant="outline" size="sm" onClick={clearFilters}>{query && activeFilters === 1 ? "Xoá chữ tìm" : "Xoá lọc"}</Button>
    </span>
  ) : empty;
  const ctl: SummaryCtl = {
    quick,
    toggleQuick: (k) => setQuick((q) => (q === k ? undefined : k)),
    period: per.key,
    setPeriod: (key, field) => setPer((p) => ({ field: field ?? p.field, key })),
  };
  const custom = per.key?.startsWith("custom:") ? per.key.split(":") : undefined;

  // Nhóm dòng: xếp lại theo nhóm (giữ thứ tự sắp xếp trong nhóm) rồi mới chia trang
  const [unfolded, setUnfolded] = useState<ReadonlySet<string>>(new Set());
  const narrowed = !!query || hasQuick || filters.length > 0 || !!range;
  const grouped = useMemo(() => {
    if (!groupBy) return null;
    const sorted = table.getPrePaginationRowModel().rows.map((r, i) => ({ r, i, g: groupBy(r.original) }));
    const byOrder = JSON.stringify(sorting) === JSON.stringify(initialSorting);
    const cmp = (a: RowGroup | null, b: RowGroup | null) => (byOrder && a?.order !== undefined && b?.order !== undefined ? (a.order < b.order ? -1 : a.order > b.order ? 1 : 0) : 0);
    const rank = (g: RowGroup | null) => (g ? (g.rank ?? 0) : Number.POSITIVE_INFINITY);
    sorted.sort((a, b) => rank(a.g) - rank(b.g) || (a.g && b.g ? a.g.key.localeCompare(b.g.key, "vi") : 0) || cmp(a.g, b.g) || a.i - b.i);
    const counts = new Map<string, number>();
    for (const x of sorted) if (x.g) counts.set(x.g.key, (counts.get(x.g.key) ?? 0) + 1);
    // Nhóm đóng: giữ dòng đầu làm chỗ đặt tiêu đề (`shut`), bỏ các dòng còn lại trước khi chia trang
    const all = sorted.map((x) => ({ ...x, shut: !!x.g?.folded && !narrowed && !unfolded.has(x.g.key) })).filter((x, i, xs) => !x.shut || xs[i - 1]?.g?.key !== x.g?.key);
    return { all, counts };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- tính lại theo mô hình dòng của bảng
  }, [groupBy, sorting, narrowed, unfolded, table.getPrePaginationRowModel()]);
  const { pageIndex: wanted, pageSize: size } = table.getState().pagination;
  const pageCount = grouped ? Math.max(1, Math.ceil(grouped.all.length / size)) : table.getPageCount();
  const pageIndex = grouped ? Math.min(wanted, pageCount - 1) : wanted;
  const pageRows = grouped
    ? grouped.all.slice(pageIndex * size, (pageIndex + 1) * size)
    : table.getRowModel().rows.map((r) => ({ r, i: 0, g: null as RowGroup | null, shut: false }));
  /** Tiêu đề nhóm: nhóm đóng sẵn là nút đóng / mở */
  const groupTitle = (g: RowGroup) => {
    const text = <>{g.label} <span className="ml-1 font-normal normal-case tabular-nums">· {grouped?.counts.get(g.key) ?? 0}</span></>;
    if (!g.folded || narrowed) return text;
    const on = unfolded.has(g.key);
    return (
      <button type="button" aria-expanded={on} className="flex items-center uppercase hover:text-foreground max-md:min-h-9" onClick={() => setUnfolded((x) => { const n = new Set(x); if (!n.delete(g.key)) n.add(g.key); return n; })}>
        <ChevronRight aria-hidden className={cn("mr-1 size-3.5 transition-transform", on && "rotate-90")} />{text}
      </button>
    );
  };
  // Giao diện mới: cột ⋯ cuối mỗi dòng có link (Mở trang · Mở tab mới); bấm dòng = mở trang chi tiết — quy ước bảng ở docs/UX-PLAN.md
  const rowMenu = !!rowHref;
  const showMore = facets.length > 2 && !moreOpen;
  const todoItems = todo?.(baseRows, ctl);
  // Số trên nút Cần xử lý = số dòng (một dòng dính hai việc chỉ đếm một)
  const urgent = quickFilters.filter((f) => todoItems?.some((i) => i.key === f.key && i.tone && i.count > 0));
  const todoTotal = urgent.length ? baseRows.filter((r) => urgent.some((f) => f.test(r))).length : 0;
  const savedViews = (trigger: React.ReactNode) => (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>{trigger}</DropdownMenuTrigger>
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
            onSelect={async () => {
              const name = await promptDialog("Tên bộ lọc", "Lưu");
              if (!name) return;
              saveViews([...views.filter((x) => x.name !== name), { name, state: { sorting, filters, visibility, query, period: per, quick } }].slice(-10));
            }}
          >
            <BookmarkPlus /> Lưu bộ lọc
          </DropdownMenuItem>
        </DropdownMenuContent>
    </DropdownMenu>
  );
  const colMenu = (trigger: React.ReactNode) => (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>{trigger}</DropdownMenuTrigger>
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
  );
  const bulkOn = !!bulk;
  const colCount = table.getVisibleLeafColumns().length + (rowMenu ? 1 : 0) + (bulkOn ? 1 : 0);
  const selectable = (r: T) => !!bulk && (bulk.canSelect?.(r) ?? true);
  const idsOf = (rows: T[]) => (bulkOn ? rows.filter(selectable).map((r) => bulk!.rowId(r)) : []);
  // Đúng các dòng đang hiện: khi nhóm dòng, trang xếp lại theo nhóm chứ không theo thứ tự của bảng
  const pageIds = idsOf(pageRows.filter((x) => !x.shut).map((x) => x.r.original));
  const groupIds = (key: string) => idsOf((grouped?.all ?? []).filter((x) => x.g?.key === key).map((x) => x.r.original));
  const allIn = (ids: string[]) => ids.length > 0 && ids.every((id) => sel.has(id));
  const toggleAll = (ids: string[]) => setSel((x) => { const n = new Set(x), off = ids.every((id) => x.has(id)); for (const id of ids) { if (off) n.delete(id); else n.add(id); } return n; });
  const toggle = (id: string) => setSel((x) => { const n = new Set(x); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const selIds = bulkOn ? data.filter((r) => sel.has(bulk!.rowId(r)) && selectable(r)).map((r) => bulk!.rowId(r)) : [];
  const BULK_CELL = cn("w-9 px-2", stickyScrollbar && PIN.first);

  // Dòng đếm + phân trang (dưới bảng; pagerTop: cả trên bảng, bên phải pagerStart)
  const count = (
    <span>
      {filteredRows.length} dòng
      {filteredRows.length !== data.length && ` / ${data.length}`}
    </span>
  );
  const pages = pageCount > 1 && (
    <div className="flex items-center gap-2">
      <span>
        Trang {pageIndex + 1}/{pageCount}
      </span>
      <Button variant="outline" size="sm" onClick={() => table.setPageIndex(pageIndex - 1)} disabled={pageIndex === 0}>
        Trước
      </Button>
      <Button variant="outline" size="sm" onClick={() => table.setPageIndex(pageIndex + 1)} disabled={pageIndex >= pageCount - 1}>
        Sau
      </Button>
    </div>
  );
  const pager = (
    <div className="flex items-center justify-between text-sm text-muted-foreground">
      {count}
      {pages}
    </div>
  );

  /** Ô lọc theo cột + thời gian: hàng ngang trên thanh lọc, hoặc xếp dọc trong ngăn Lọc của điện thoại */
  const perText = !period || !perField ? "" : (([v, l]) => (period.fields.length > 1 ? l : `${perField.label}: ${v === "" ? "mọi lúc" : l.toLowerCase()}`))(
    custom ? ["custom", "Tuỳ chọn…"] : [per.key ?? "", periodOptions(perField.dir ?? "past").find((o) => o.value === per.key)?.label ?? "Mọi lúc"]);
  const filterBar = (stack: boolean) => (
    <>
      {facets.filter((f, i) => stack || i < 2 || moreOpen || (table.getColumn(f.columnId)?.getFilterValue() ?? "__all") !== "__all").map((f) => (
        <Select
          key={f.columnId}
          value={(table.getColumn(f.columnId)?.getFilterValue() as string) ?? "__all"}
          onValueChange={(v) => table.getColumn(f.columnId)?.setFilterValue(v === "__all" ? undefined : v)}
        >
          <SelectTrigger size="sm" aria-label={`Lọc ${f.label}`} className={stack ? "w-full" : "min-w-36"}>
            {/* Chữ truyền sẵn: có ngay trong HTML đầu tiên, không để ô trống tới khi trang chạy xong */}
              <SelectValue>{f.options.find((o) => o.value === table.getColumn(f.columnId)?.getFilterValue())?.label ?? `${f.label}: tất cả`}</SelectValue>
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
      {period && perField && (
        <>
          {period.fields.length > 1 && (
            <Select value={perField.key} onValueChange={(v) => setPer((p) => ({ ...p, field: v }))}>
              <SelectTrigger size="sm" aria-label="Lọc thời gian theo" className={cn(stack && "w-full")}><SelectValue>{perField.label}</SelectValue></SelectTrigger>
              <SelectContent>
                {period.fields.map((f) => <SelectItem key={f.key} value={f.key}>{f.label}</SelectItem>)}
              </SelectContent>
            </Select>
          )}
          <Select
            value={custom ? "custom" : (per.key ?? "__all")}
            onValueChange={(v) => setPer((p) => ({ ...p, key: v === "__all" ? undefined : v === "custom" ? `custom:${period.today}:${period.today}` : (v as PeriodKey) }))}
          >
            <SelectTrigger size="sm" aria-label="Thời gian" className={cn(stack && "w-full")}><SelectValue>{perText}</SelectValue></SelectTrigger>
            <SelectContent>
              <SelectItem value="__all">{period.fields.length > 1 ? "Mọi lúc" : `${perField.label}: mọi lúc`}</SelectItem>
              {periodOptions(perField.dir ?? "past").map((o) => <SelectItem key={o.value} value={o.value}>{period.fields.length > 1 ? o.label : `${perField.label}: ${o.label.toLowerCase()}`}</SelectItem>)}
              <SelectItem value="custom">Tuỳ chọn…</SelectItem>
            </SelectContent>
          </Select>
          {custom && (
            <span className="flex items-center gap-1">
              <Input type="date" aria-label="Từ ngày" value={custom[1]} onChange={(e) => setPer((p) => ({ ...p, key: `custom:${e.target.value}:${custom[2]}` }))} className="h-8 w-36" />
              <span className="text-muted-foreground">–</span>
              <Input type="date" aria-label="Đến ngày" value={custom[2]} onChange={(e) => setPer((p) => ({ ...p, key: `custom:${custom[1]}:${e.target.value}` }))} className="h-8 w-36" />
            </span>
          )}
        </>
      )}
    </>
  );
  const filterCount = activeFilters - (query ? 1 : 0) - (quickDef ? 1 : 0);
  const hasFilters = facets.length > 0 || !!period || !!storageKey || !!pagerStart;

  return (
    <div className="space-y-3">
      {summaryTop && summary?.(baseRows, ctl)}
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative min-w-40 flex-1 sm:w-56 sm:flex-none 2xl:w-72">
          <Search className="absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={searchPlaceholder}
            aria-label={searchPlaceholder}
            className="h-8 pl-8"
          />
        </div>
        {/* Điện thoại: mọi ô lọc nằm trong một ngăn, danh sách hiện ngay dưới ô tìm */}
        {hasFilters && (
          <Sheet>
            <SheetTrigger asChild>
              <Button variant="outline" size="sm" className={cn("md:hidden", filterCount > 0 && "border-primary bg-primary/10 text-primary")}><ListFilter /> Lọc{filterCount > 0 && ` (${filterCount})`}</Button>
            </SheetTrigger>
            <SheetContent side="bottom" className="max-h-[85svh] gap-0 overflow-y-auto rounded-t-xl md:hidden">
              <SheetHeader><SheetTitle>Lọc</SheetTitle></SheetHeader>
              <div className="grid gap-2.5 px-4 pb-4">
                {filterBar(true)}
                {pagerStart && <div className="pt-1">{pagerStart}</div>}
                <div className="flex items-center gap-2 pt-2">
                  {storageKey && savedViews(<Button variant="outline" size="sm"><Bookmark /> Bộ lọc{views.length > 0 && ` ${views.length}`}</Button>)}
                  {activeFilters > 0 && <Button variant="ghost" size="sm" onClick={clearFilters}>Xoá lọc <X /></Button>}
                  <SheetClose asChild><Button size="sm" className="ml-auto">Xem {filteredRows.length} dòng</Button></SheetClose>
                </div>
              </div>
            </SheetContent>
          </Sheet>
        )}
        <div className="hidden md:contents">{filterBar(false)}</div>
        {(showMore || storageKey || !rowMenu) && (
          <div className="flex h-8 items-stretch overflow-hidden rounded-md border bg-card shadow-xs max-md:hidden">
            {showMore && (
              <Button variant="ghost" size="sm" className="h-full rounded-none" onClick={() => setMoreOpen(true)}>
                <ListFilter /> Lọc thêm
              </Button>
            )}
            {storageKey && savedViews(
              <Button variant="ghost" size="sm" className={cn("h-full rounded-none", showMore && "border-l")} title="Bộ lọc đã lưu">
                <Bookmark /> <span>Bộ lọc</span>{views.length > 0 && <span className="tabular-nums">{views.length}</span>}
              </Button>,
            )}
            {/* Giao diện cũ: nút chọn cột chung cụm (giao diện mới: ở tiêu đề cột ⋯ cuối bảng) */}
            {!rowMenu && colMenu(
              <Button variant="ghost" size="sm" className={cn("h-full rounded-none", (showMore || storageKey) && "border-l")} aria-label="Hiện / ẩn cột" title="Hiện / ẩn cột">
                <Columns3 />
              </Button>,
            )}
          </div>
        )}
        {quickDef && !todoItems?.some((i) => i.key === quick) && (
          <Button variant="secondary" size="sm" onClick={() => setQuick(undefined)} aria-label={`Bỏ lọc ${quickDef.label}`}>
            {quickDef.label} <X />
          </Button>
        )}
        {activeFilters > 0 && (
          <Button
            variant="ghost"
            size="sm"
            onClick={clearFilters}
          >
            Xoá lọc <X />
          </Button>
        )}
        <div className={cn("ml-auto flex items-center gap-2", pagerTop && "max-md:w-full", viewSwitch && "max-md:flex-wrap")}>
          {viewSwitch && <div className="flex md:hidden">{viewSwitch}</div>}
          {pagerTop && <span className="mr-auto text-sm text-muted-foreground md:hidden">{count}</span>}
          {todoItems && <TodoMenu items={todoItems} total={todoTotal} active={quick} onPick={(k: string) => ctl.toggleQuick(k)} />}
          {toolbar}
        </div>
      </div>

      {query && searchNote?.(query)}
      {!summaryTop && summary?.(baseRows, ctl)}

      {pagerTop && (
        <div className="flex flex-wrap items-center justify-between gap-2 text-sm text-muted-foreground max-md:hidden">
          <div className="flex items-center gap-3">{viewSwitch}{pagerStart}</div>
          <div className="ml-auto flex items-center gap-3">
            {count}
            {pages}
          </div>
        </div>
      )}
      {mobileCard && (
        <div className="space-y-2 md:hidden">
          {pageRows.length === 0 && <div className="rounded-lg border bg-card px-4 py-8 text-center text-sm text-muted-foreground">{nothing}</div>}
          {pageRows.map(({ r: row, g, shut }, idx) => (
            <Fragment key={row.id}>
              {g && g.key !== pageRows[idx - 1]?.g?.key && (
                <h3 className={cn("px-1 pt-2 text-xs font-semibold tracking-wide uppercase", g.tone === "red" ? "text-rose-700" : g.tone === "amber" ? "text-amber-700" : g.tone === "violet" ? "text-violet-700" : "text-muted-foreground")}>
                  {groupTitle(g)}
                </h3>
              )}
              {!shut && <article
                className={cn("rounded-xl border bg-card p-3 text-sm", rowHref && "cursor-pointer active:bg-muted/50")}
                onClick={(e) => {
                  if (!rowHref || !e.currentTarget.contains(e.target as Node) || (e.target as HTMLElement).closest("a,button,input,[role=menuitem]")) return;
                  router.push(rowHref(row.original));
                }}
              >
                {mobileCard(row.original)}
              </article>}
            </Fragment>
          ))}
        </div>
      )}
      <div ref={wrapRef} className={cn("@container rounded-lg border bg-card", mobileCard && "max-md:hidden", stickyScrollbar ? "overflow-clip" : "overflow-hidden")}>
        <Table ref={tableRef} className={cn(stickyScrollbar && PIN.table)} containerClassName={cn(stickyScrollbar && PIN.container)}>
          <TableHeader className="bg-muted/70">
            {table.getHeaderGroups().map((hg) => (
              <TableRow key={hg.id}>
                {bulkOn && (
                  <TableHead className={cn(BULK_CELL, "bg-muted", stickyScrollbar && cn(PIN.head, "z-30"))}>
                    <input
                      type="checkbox"
                      aria-label="Chọn cả trang"
                      className="size-4 accent-primary align-middle"
                      checked={allIn(pageIds)}
                      disabled={!pageIds.length}
                      onChange={() => toggleAll(pageIds)}
                    />
                  </TableHead>
                )}
                {hg.headers.map((h, hi) => {
                  const meta = h.column.columnDef.meta;
                  const sorted = h.column.getIsSorted();
                  return (
                    <TableHead
                      key={h.id}
                      aria-sort={sorted === "asc" ? "ascending" : sorted === "desc" ? "descending" : undefined}
                      className={cn(
                        "whitespace-nowrap",
                        hi === 0 && STICKY_HEAD,
                        // Thứ tự: PIN.first (relative) trước PIN.head (sticky) để tiêu đề cột đầu vẫn dính
                        stickyScrollbar && hi === 0 && PIN.first,
                        stickyScrollbar && PIN.head,
                        stickyScrollbar && hi === 0 && "z-30",
                        meta?.align === "right" && "text-right",
                        meta?.headerClassName,
                      )}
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
                {rowMenu && <TableHead className={cn("w-10 bg-muted", stickyScrollbar ? cn(PIN.last, PIN.head, "z-30") : "sticky right-0 z-20")}>{colMenu(
                  <Button variant="ghost" size="icon" className="size-7" aria-label="Hiện / ẩn cột" title="Hiện / ẩn cột">
                    <Columns3 className="size-4" />
                  </Button>,
                )}</TableHead>}
              </TableRow>
            ))}
          </TableHeader>
          <TableBody>
            {table.getRowModel().rows.length === 0 && (
              <TableRow>
                <TableCell colSpan={colCount} className="h-24 p-0 text-muted-foreground">
                  {/* Giữa khung nhìn, không phải giữa bảng (bảng rộng hơn màn thì chữ lệch ra ngoài) */}
                  <div className={cn("sticky left-0 flex justify-center px-4 text-center", stickyScrollbar && PIN.first)} style={{ width: "min(100%, 100cqw)" }}>{nothing}</div>
                </TableCell>
              </TableRow>
            )}
            {pageRows.map(({ r: row, g, shut }, idx) => {
              const prev = idx > 0 ? pageRows[idx - 1].g : null;
              const head = g && g.key !== prev?.key ? (
                <TableRow key={`g:${g.key}`} className="hover:bg-transparent">
                  <TableCell
                    colSpan={colCount}
                    className={cn(
                      "p-0 text-xs font-semibold tracking-wide uppercase",
                      g.tone === "red" ? "bg-rose-50 text-rose-700" : g.tone === "amber" ? "bg-amber-50 text-amber-700" : g.tone === "violet" ? "bg-violet-50 text-violet-700" : "bg-muted/60 text-muted-foreground",
                    )}
                  >
                    <div className={cn("sticky left-0 flex w-fit items-center px-3 py-1.5", bulkOn && "pl-2", stickyScrollbar && PIN.first)}>
                      {groupIds(g.key).length > 0 && (
                        <input type="checkbox" aria-label="Chọn cả nhóm" title="Chọn cả nhóm" className="mr-3 size-4 accent-primary" checked={allIn(groupIds(g.key))} onChange={() => toggleAll(groupIds(g.key))} />
                      )}
                      {groupTitle(g)}
                    </div>
                  </TableCell>
                </TableRow>
              ) : null;
              if (shut) return <Fragment key={row.id}>{head}</Fragment>;
              return (
                <Fragment key={row.id}>
                  {head}
                  <TableRow
                    data-peek-href={rowMenu ? rowHref!(row.original) : undefined}
                    className={cn("group/row", rowHref && "cursor-pointer")}
                    onClick={(e) => {
                      if (!rowHref) return;
                      // Click trong dialog / menu (portal) vẫn nổi bọt qua React tới dòng — bỏ qua nếu không nằm trong dòng
                      if (!e.currentTarget.contains(e.target as Node)) return;
                      if ((e.target as HTMLElement).closest("a,button,input,[role=menuitem]")) return;
                      const href = rowHref(row.original);
                      if (e.metaKey || e.ctrlKey) { window.open(href, "_blank"); return; }
                      router.push(href);
                    }}
                  >
                    {bulkOn && (
                      <TableCell className={cn(BULK_CELL, "z-10 bg-card group-hover/row:bg-[color-mix(in_oklab,var(--muted)_50%,var(--card))]")}>
                        {selectable(row.original) && (
                          <input
                            type="checkbox"
                            aria-label="Chọn dòng"
                            className="size-4 accent-primary align-middle"
                            checked={sel.has(bulk!.rowId(row.original))}
                            onChange={() => toggle(bulk!.rowId(row.original))}
                          />
                        )}
                      </TableCell>
                    )}
                    {row.getVisibleCells().map((cell, ci) => {
                      const meta = cell.column.columnDef.meta;
                      return (
                        <TableCell key={cell.id} className={cn(ci === 0 && STICKY_CELL, ci === 0 && stickyScrollbar && PIN.first, meta?.align === "right" && "text-right tabular-nums", meta?.className)}>
                          {flexRender(cell.column.columnDef.cell, cell.getContext())}
                        </TableCell>
                      );
                    })}
                    {rowMenu && <RowMenu pinned={!!stickyScrollbar} href={rowHref!(row.original)} />}
                  </TableRow>
                </Fragment>
              );
            })}
          </TableBody>
          {showTotals && filteredRows.length > 0 && (
            <TableFooter>
              <TableRow>
                {bulkOn && <TableCell className={BULK_CELL} />}
                {table.getVisibleLeafColumns().map((c, i) => (
                  <TableCell key={c.id} className={cn("font-semibold", i === 0 && STICKY_FOOT, i === 0 && stickyScrollbar && PIN.first, c.columnDef.meta?.align === "right" && "text-right tabular-nums")}>
                    {c.columnDef.meta?.total ? c.columnDef.meta.total(filteredRows) : i === 0 ? `Tổng (${filteredRows.length})` : null}
                  </TableCell>
                ))}
                {rowMenu && <TableCell className={cn("bg-muted", stickyScrollbar ? PIN.last : "sticky right-0")} />}
              </TableRow>
            </TableFooter>
          )}
        </Table>
        {stickyScrollbar && <PinnedHScroll wrap={wrapRef} table={tableRef} />}
      </div>
      {bulkOn && (
        <SelectionBar count={selIds.length} onClear={() => setSel(new Set())} className="mx-auto w-fit max-w-full">
          {bulk!.bar(selIds, () => setSel(new Set()))}
        </SelectionBar>
      )}

      {pager}
    </div>
  );
}

/** Menu ⋯ cuối dòng (giao diện mới): luôn hiện (mờ), đậm khi rê chuột dòng */
function RowMenu({ href, pinned }: { href: string; pinned?: boolean }) {
  const router = useRouter();
  return (
    <TableCell className={cn("z-10 w-10 bg-card px-1 text-right shadow-[-6px_0_8px_-8px_rgb(0_0_0/0.25)] group-hover/row:bg-muted", pinned ? PIN.last : "sticky right-0")}>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="ghost" size="icon" className="size-7 text-muted-foreground opacity-60 group-hover/row:opacity-100" aria-label="Thao tác dòng"><MoreHorizontal /></Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-44">
          <DropdownMenuItem onSelect={() => router.push(href)}>Mở trang</DropdownMenuItem>
          <DropdownMenuItem onSelect={() => window.open(href, "_blank")}>Mở tab mới</DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </TableCell>
  );
}

/**
 * Nút xổ "Cần xử lý" (phương án J): số trên nút = số dòng đang dính việc cam / đỏ; nút đỏ khi có việc đỏ.
 * Đang lọc theo 1 việc → nút hiện tên việc + số, có ✕ để bỏ lọc.
 */
function TodoMenu({ items, total, active, onPick }: { items: TodoItem[]; total: number; active?: string; onPick: (key: string) => void }) {
  const cur = items.find((i) => i.key === active);
  const open = items.filter((i) => i.tone && i.count > 0);
  const bad = open.some((i) => i.tone === "bad");
  const toneCls = (i: TodoItem) => (i.count > 0 && i.tone === "bad" ? "text-rose-700" : i.count > 0 && i.tone === "warn" ? "text-amber-700" : "text-muted-foreground");
  return (
    <div className="flex items-center">
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            variant="outline"
            size="sm"
            className={cn(
              cur && "rounded-r-none border-primary bg-primary/10 text-primary hover:bg-primary/15",
              !cur && bad && "border-rose-200 bg-rose-50 text-rose-700 hover:bg-rose-100 dark:border-rose-900 dark:bg-rose-950/40 dark:text-rose-300",
              !cur && !bad && open.length > 0 && "border-amber-200 bg-amber-50 text-amber-800 hover:bg-amber-100 dark:border-amber-900 dark:bg-amber-950/40 dark:text-amber-300",
            )}
          >
            <Flag />
            {cur ? <>{cur.label} · <b className="tabular-nums">{cur.count}</b></> : <>Cần xử lý{total > 0 && <b className="tabular-nums"> · {total}</b>}</>}
            <ChevronDown className="size-3.5 opacity-70" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-72">
          <DropdownMenuLabel className="text-xs font-normal text-muted-foreground">Cần xử lý</DropdownMenuLabel>
          {items.map((i) => (
            <DropdownMenuItem key={i.key} onSelect={() => onPick(i.key)} className={cn("justify-between gap-3", i.key === active && "bg-accent font-medium")}>
              <span className="min-w-0">
                {i.label}
                {i.hint && i.count > 0 && <span className="ml-1.5 text-xs text-muted-foreground">{i.hint}</span>}
              </span>
              <b className={cn("tabular-nums", toneCls(i))}>{i.count}</b>
            </DropdownMenuItem>
          ))}
        </DropdownMenuContent>
      </DropdownMenu>
      {cur && (
        <Button variant="outline" size="sm" className="rounded-l-none border-l-0 border-primary bg-primary/10 px-2 text-primary hover:bg-primary/15" aria-label={`Bỏ lọc ${cur.label}`} onClick={() => onPick(cur.key)}>
          <X />
        </Button>
      )}
    </div>
  );
}
