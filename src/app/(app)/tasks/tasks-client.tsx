"use client";

import type { ColumnDef } from "@tanstack/react-table";
import { MoreHorizontal, Plus } from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { patchTask, removeTask } from "@/app/actions/work-tasks";
import { confirmDialog } from "@/components/confirm-dialog";
import { DataTable, type RowGroup } from "@/components/data-table";
import { InfoTip } from "@/components/info-tip";
import { Seg } from "@/components/lean";
import { ListTabs, OtherTabHits, useListTab } from "@/components/list-tabs";
import { PageBody, PageHeader } from "@/components/page-header";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { useRun } from "@/components/use-run";
import type { TaskItem } from "@/lib/data/task-item";
import { TASK_GROUPS, WORK_STATUS_LABEL, WORK_TEAM_LABEL, taskGroup, taskOrder, type WorkTeam } from "@/lib/domain/work-task";
import { TaskDialog, type TaskPeople } from "./task-form";
import { TaskDue, TaskText, TaskTick, TaskTrip, TaskWho } from "./task-line";

type TabId = "ops" | "sales" | "open" | "done";
type GroupBy = "due" | "trip" | "none";
const GROUPS: GroupBy[] = ["due", "trip", "none"];
const inTab = (t: TaskItem, tab: TabId) => (tab === "done" ? t.status === "DONE" : t.status !== "DONE" && (tab === "open" || t.team === (tab === "ops" ? "OPS" : "SALES")));
const searchText = (t: TaskItem) => [t.title, t.detail, t.trip?.name, t.trip?.ref, ...t.assignees.map((u) => u.name)].filter(Boolean).join(" ");

/** Công việc: bảng dùng chung như Requests / Bookings. Người thấy cả hai team có tab theo team, người khác một tab Còn lại */
export function TasksScreen({ rows, p, today }: { rows: TaskItem[]; p: TaskPeople; today: string }) {
  const both = p.see.length > 1;
  const tabs = useMemo<{ id: TabId; label: string }[]>(() => [...(both ? [{ id: "ops" as const, label: WORK_TEAM_LABEL.OPS }, { id: "sales" as const, label: WORK_TEAM_LABEL.SALES }] : [{ id: "open" as const, label: "Còn lại" }]), { id: "done", label: "Đã xong" }], [both]);
  const [tab, pickTab] = useListTab<TabId>("tasks:tab", tabs.map((t) => t.id), tabs[0].id);
  const [group, setGroup] = useState<GroupBy>("due");
  useEffect(() => { try { const v = localStorage.getItem("tasks:group") as GroupBy | null; if (v && GROUPS.includes(v)) setGroup(v); } catch { /* bỏ qua */ } }, []);
  const pickGroup = (g: GroupBy) => { setGroup(g); try { localStorage.setItem("tasks:group", g); } catch { /* bỏ qua */ } };
  const [edit, setEdit] = useState<TaskItem>();

  const done = tab === "done";
  const own: WorkTeam = tab === "ops" ? "OPS" : tab === "sales" ? "SALES" : p.see[0] ?? "SALES";
  const data = useMemo(() => rows.filter((t) => inTab(t, tab)), [rows, tab]);
  const counts = useMemo(() => Object.fromEntries(tabs.map((x) => [x.id, rows.filter((t) => inTab(t, x.id)).length])) as Record<TabId, number>, [rows, tabs]);
  // Theo đoàn: đoàn có việc gấp nhất lên đầu
  const tripRank = useMemo(() => {
    const m = new Map<string, number>();
    [...data].sort((a, b) => (taskOrder(a) < taskOrder(b) ? -1 : 1)).forEach((t) => { if (t.trip && !m.has(t.trip.id)) m.set(t.trip.id, m.size); });
    return m;
  }, [data]);
  const groupBy = useCallback((t: TaskItem): RowGroup | null => {
    const g = taskGroup(t.dueDate, today), i = TASK_GROUPS.findIndex((x) => x.id === g);
    // Việc còn xa hạn (sau 3 ngày) gom vào một nhóm đóng sẵn ở cuối, cả khi nhóm theo đoàn
    if (g === "LATER") return { key: g, label: TASK_GROUPS[i].label, rank: 1e7, folded: true, order: taskOrder(t) };
    if (group === "trip") return t.trip ? { key: t.trip.id, label: `${t.trip.name} · ${t.trip.ref}`, rank: tripRank.get(t.trip.id), order: taskOrder(t) } : { key: "~", label: "Không gắn đoàn", rank: 1e6, order: taskOrder(t) };
    return { key: g, label: TASK_GROUPS[i].label, rank: i, tone: g === "LATE" ? "red" : g === "TODAY" ? "amber" : undefined, order: taskOrder(t) };
  }, [group, today, tripRank]);

  const teamTag = (t: TaskItem) => ((done && both) || t.team !== own ? WORK_TEAM_LABEL[t.team] : undefined);
  // Dòng của DataTable đánh số theo vị trí: gắn key theo việc để tick / mở chi tiết không nhảy sang dòng khác khi danh sách đổi
  const menu = (t: TaskItem) => <RowMenu key={t.id} t={t} p={p} onEdit={() => setEdit(t)} />;
  const columns: ColumnDef<TaskItem, unknown>[] = [
    {
      id: "trip", accessorFn: (t) => t.trip?.id ?? "none", header: "Đoàn", meta: { label: "Đoàn", className: "align-top" }, enableHiding: false,
      sortingFn: (a, b) => (a.original.trip?.name ?? "\uffff").localeCompare(b.original.trip?.name ?? "\uffff", "vi"),
      cell: ({ row }) => <div className="flex w-64 items-start gap-1"><TaskTick key={row.original.id} t={row.original} className="-mt-1.5" /><TaskTrip t={row.original} /></div>,
    },
    { accessorKey: "title", header: "Việc", meta: { label: "Việc", className: "w-full align-top" }, enableHiding: false, sortingFn: (a, b) => a.original.title.localeCompare(b.original.title, "vi"), cell: ({ row }) => <div className="min-w-72"><TaskText key={row.original.id} t={row.original} team={teamTag(row.original)} /></div> },
    {
      id: "due", accessorFn: (t) => (done ? t.doneAt ?? "" : taskOrder(t)), header: done ? "Ngày xong" : "Hạn", meta: { label: done ? "Ngày xong" : "Hạn", className: "align-top whitespace-nowrap" },
      cell: ({ row }) => <TaskDue t={row.original} today={today} />,
    },
    {
      id: "who", accessorFn: (t) => t.assignees.map((u) => u.name).join(", "), header: "Người phụ trách", meta: { label: "Người phụ trách", className: "align-top" },
      // Lọc một người ra mọi việc có người đó, kể cả việc làm chung
      filterFn: (row, _id, v) => !v || v === "__all" || (v === "none" ? !row.original.assignees.length : row.original.assignees.some((u) => u.id === v)),
      sortingFn: (a, b) => String(a.getValue("who")).localeCompare(String(b.getValue("who")), "vi"),
      cell: ({ row }) => <div className="w-40 whitespace-normal"><TaskWho t={row.original} />{done && row.original.doneBy && <div className="text-xs text-muted-foreground">xong: {row.original.doneBy}</div>}</div>,
    },
    { accessorKey: "status", header: "Trạng thái", meta: { label: "Trạng thái", className: "align-top" }, cell: ({ row }) => WORK_STATUS_LABEL[row.original.status] },
    { id: "menu", header: () => <span className="sr-only">Thao tác</span>, meta: { label: "Thao tác", className: "align-top" }, enableSorting: false, enableHiding: false, cell: ({ row }) => menu(row.original) },
  ];

  /** Lựa chọn lọc lấy từ chính các dòng: chọn cái nào cũng có kết quả */
  const uniq = (of: (t: TaskItem) => [string, string][]) => [...new Map(data.flatMap(of))].map(([value, label]) => ({ value, label })).sort((a, b) => a.label.localeCompare(b.label, "vi"));
  const people = uniq((t) => t.assignees.map((u) => [u.id, u.id === p.me ? `${u.name} (tôi)` : u.name])).sort((a, b) => Number(b.value === p.me) - Number(a.value === p.me));
  const trips = uniq((t) => (t.trip ? [[t.trip.id, `${t.trip.name} · ${t.trip.ref}`]] : []));
  return (
    <>
      <PageHeader title="Công việc" info="Việc giao tay hoặc ghi qua API / kết nối AI. Khác Việc cần làm ở Dashboard: danh sách đó app tự tính từ booking."
        actions={<TaskDialog key={own} p={p} team={own} trigger={<Button size="sm"><Plus /> Thêm việc</Button>} />} />
      <PageBody>
        <ListTabs label="Danh sách việc" tabs={tabs} value={tab} onChange={pickTab} counts={counts} />
        <DataTable
          key={done ? "done" : "open"}
          storageKey={done ? "tasks:done" : "tasks:open"}
          columns={columns}
          data={data}
          mobileCard={(t) => (
            <div key={t.id} className="-my-1 -mr-2 -ml-3 flex items-start">
              <TaskTick t={t} />
              <div className="min-w-0 flex-1 space-y-1.5 py-2.5">
                <TaskTrip t={t} />
                <TaskText t={t} team={teamTag(t)} />
                <div className="flex flex-wrap gap-x-3 text-sm"><TaskDue t={t} today={today} /><TaskWho t={t} /></div>
              </div>
              {menu(t)}
            </div>
          )}
          searchText={searchText}
          searchPlaceholder="Tìm việc, khách, code tour…"
          searchNote={(q) => <OtherTabHits query={q} tabs={tabs.filter((t) => t.id !== tab)} onPick={pickTab} rows={rows} inTab={inTab} text={searchText} />}
          facets={[
            ...(p.see.length > 0 ? [{ columnId: "who", label: "Người phụ trách", options: [...people, { value: "none", label: "Chưa giao" }] }] : []),
            { columnId: "trip", label: "Đoàn", options: [...trips, { value: "none", label: "Không gắn đoàn" }] },
            ...(done ? [] : [{ columnId: "status", label: "Trạng thái", options: (["TODO", "DOING"] as const).map((s) => ({ value: s, label: WORK_STATUS_LABEL[s] })) }]),
          ]}
          period={done ? undefined : { today, fields: [{ key: "due", label: "Hạn", date: (t) => t.dueDate, dir: "future" }] }}
          initialHidden={{ status: false }}
          groupBy={done || group === "none" ? undefined : groupBy}
          pagerTop
          pagerStart={done ? undefined : (
            <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
              <span>Nhóm theo</span>
              <Seg label="Nhóm theo" value={group} onChange={pickGroup} options={[{ id: "due", label: "Hạn" }, { id: "trip", label: "Đoàn" }, { id: "none", label: "Không" }]} />
              <InfoTip>Hạn: Quá hạn → Hôm nay → Ngày mai → 2–3 ngày tới. Đoàn: đoàn có việc gấp nhất trước. Sắp tới (hạn sau 3 ngày) đóng sẵn ở cuối, bấm để mở; khi tìm hoặc lọc thì tự mở. Bấm tiêu đề cột để xếp cách khác trong nhóm.</InfoTip>
            </span>
          )}
          pageSize={50}
          empty={done ? "Chưa có việc nào xong trong 30 ngày qua" : "Không còn việc nào"}
        />
        {edit && <TaskDialog key={edit.id} p={p} t={edit} team={edit.team} open onOpenChange={(o) => { if (!o) setEdit(undefined); }} />}
      </PageBody>
    </>
  );
}

function RowMenu({ t, p, onEdit }: { t: TaskItem; p: TaskPeople; onEdit: () => void }) {
  const [pending, run] = useRun();
  const act = (fn: () => Promise<{ error?: string }>, ok: string) => run(async () => { const r = await fn(); if (r.error) toast.error(r.error); else toast.success(ok); });
  const other: WorkTeam = t.team === "OPS" ? "SALES" : "OPS";
  const mine = t.assignees.some((u) => u.id === p.me);
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild><Button size="icon" variant="ghost" disabled={pending} aria-label={`Thao tác: ${t.title}`} className="size-11 shrink-0 md:size-9"><MoreHorizontal /></Button></DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuItem onSelect={onEdit}>Sửa</DropdownMenuItem>
        {t.status !== "DONE" && !mine && p.see.includes(t.team) && <DropdownMenuItem onSelect={() => act(() => patchTask(t.id, { join: true }), "Đã nhận việc")}>Nhận việc</DropdownMenuItem>}
        {t.status !== "DONE" && mine && t.assignees.length > 1 && <DropdownMenuItem onSelect={() => act(() => patchTask(t.id, { join: false }), "Đã rời việc")}>Rời việc</DropdownMenuItem>}
        {t.status === "TODO" && <DropdownMenuItem onSelect={() => act(() => patchTask(t.id, { status: "DOING" }), "Đang làm")}>Đang làm</DropdownMenuItem>}
        {t.status === "DOING" && <DropdownMenuItem onSelect={() => act(() => patchTask(t.id, { status: "TODO" }), "Cần làm")}>Cần làm</DropdownMenuItem>}
        {t.status !== "DONE" && (
          <DropdownMenuItem onSelect={async () => {
            if (await confirmDialog(`Chuyển sang ${WORK_TEAM_LABEL[other]}? ${t.title}${t.assignees.length ? `\nNgười không thuộc team ${WORK_TEAM_LABEL[other]} sẽ rời việc này.` : ""}`, "Chuyển")) act(() => patchTask(t.id, { team: other }), `Đã chuyển sang ${WORK_TEAM_LABEL[other]}`);
          }}>Chuyển sang {WORK_TEAM_LABEL[other]}</DropdownMenuItem>
        )}
        {t.canDelete && <><DropdownMenuSeparator /><DropdownMenuItem variant="destructive" onSelect={async () => { if (await confirmDialog(`Xoá việc này? ${t.title}`, "Xoá")) act(() => removeTask(t.id), "Đã xoá"); }}>Xoá</DropdownMenuItem></>}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
