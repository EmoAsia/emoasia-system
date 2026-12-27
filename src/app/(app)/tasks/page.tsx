import { notFound } from "next/navigation";
import { AutoRefresh } from "@/components/live";
import { PageBody, PageHeader } from "@/components/page-header";
import { TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { UrlTabs } from "@/components/url-tabs";
import { markLinkRead } from "@/lib/data/notifications";
import { db } from "@/lib/data/repo";
import { sql } from "@/lib/data/sql";
import { taskItem } from "@/lib/data/task-item";
import { taskBoard } from "@/lib/data/work-tasks";
import { todayISO } from "@/lib/domain/dates";
import { WORK_TEAMS, WORK_TEAM_LABEL, type WorkTeam } from "@/lib/domain/work-task";
import { tasksEnabled } from "@/lib/features";
import { canManageTasks, canTakeTask, canUseTasks, taskTeams } from "@/lib/rbac";
import { requireUser } from "@/lib/session";
import { pickTab } from "@/lib/tabs";
import { AddTaskButton, TaskList } from "./tasks-client";
import type { TaskPeople } from "./task-form";

export const metadata = { title: "Công việc" };

/** Công việc (docs/TASKS.md): việc giao tay hoặc ghi qua API / MCP. Quản lý thấy cả hai team thì chia tab */
export default async function TasksPage({ searchParams }: { searchParams: Promise<{ tab?: string }> }) {
  const user = await requireUser();
  const d = await db();
  if (!tasksEnabled(d.settings) || !canUseTasks(user)) notFound();
  const { query } = await sql();
  const [board] = await Promise.all([taskBoard(query, user), markLinkRead(user.id, "/tasks")]);
  const today = todayISO(), teams = taskTeams(user);
  const open = board.open.map((t) => taskItem({ user, d }, t)), done = board.done.map((t) => taskItem({ user, d }, t));
  const people = (team: WorkTeam) => d.users.filter((u) => canTakeTask(u, team) || (u.id === user.id && teams.includes(team))).map((u) => ({ id: u.id, name: u.name })).sort((a, b) => a.name.localeCompare(b.name, "vi"));
  const p: TaskPeople = { me: user.id, manage: WORK_TEAMS.filter((t) => canManageTasks(user, t)), see: teams, people: { OPS: people("OPS"), SALES: people("SALES") } };
  const tab = pickTab((await searchParams).tab, ["ops", "sales"] as const);
  const mine: WorkTeam = teams.length > 1 ? (tab === "ops" ? "OPS" : "SALES") : teams[0] ?? "SALES";
  return (
    <>
      <PageHeader title="Công việc" info="Việc giao tay hoặc ghi qua API / kết nối AI. Khác Việc cần làm ở Dashboard: danh sách đó app tự tính từ booking." actions={<AddTaskButton key={mine} p={p} team={mine} />} />
      <AutoRefresh watch="tasks" />
      <PageBody>
        {teams.length > 1 ? (
          <UrlTabs value={tab} first="ops" navigate>
            <TabsList>
              {WORK_TEAMS.map((t) => <TabsTrigger key={t} value={t.toLowerCase()}>{WORK_TEAM_LABEL[t]} <span className="text-muted-foreground tabular-nums">{open.filter((x) => x.team === t).length}</span></TabsTrigger>)}
            </TabsList>
            {WORK_TEAMS.map((t) => <TabsContent key={t} value={t.toLowerCase()} className="mt-3"><TaskList open={open.filter((x) => x.team === t)} done={done.filter((x) => x.team === t)} p={p} team={t} today={today} /></TabsContent>)}
          </UrlTabs>
        ) : <TaskList open={open} done={done} p={p} team={mine} today={today} />}
      </PageBody>
    </>
  );
}
