import { notFound } from "next/navigation";
import { AutoRefresh } from "@/components/live";
import { markLinkRead } from "@/lib/data/notifications";
import { db } from "@/lib/data/repo";
import { sql } from "@/lib/data/sql";
import { taskItem } from "@/lib/data/task-item";
import { taskBoard } from "@/lib/data/work-tasks";
import { todayISO } from "@/lib/domain/dates";
import { WORK_TEAMS, type WorkTeam } from "@/lib/domain/work-task";
import { tasksEnabled } from "@/lib/features";
import { canManageTasks, canTakeTask, canUseTasks, taskTeams } from "@/lib/rbac";
import { requireUser } from "@/lib/session";
import type { TaskPeople } from "./task-form";
import { TasksScreen } from "./tasks-client";

export const metadata = { title: "Công việc" };

/** Công việc (docs/TASKS.md): việc giao tay hoặc ghi qua API / MCP */
export default async function TasksPage() {
  const user = await requireUser();
  const d = await db();
  if (!tasksEnabled(d.settings) || !canUseTasks(user)) notFound();
  const { query } = await sql();
  const [board] = await Promise.all([taskBoard(query, user), markLinkRead(user.id, "/tasks")]);
  const teams = taskTeams(user);
  const people = (team: WorkTeam) => d.users.filter((u) => canTakeTask(u, team) || (u.id === user.id && teams.includes(team))).map((u) => ({ id: u.id, name: u.name })).sort((a, b) => a.name.localeCompare(b.name, "vi"));
  const p: TaskPeople = { me: user.id, manage: WORK_TEAMS.filter((t) => canManageTasks(user, t)), see: teams, people: { OPS: people("OPS"), SALES: people("SALES") } };
  return (
    <>
      <AutoRefresh watch="tasks" />
      <TasksScreen rows={[...board.open, ...board.done].map((t, i) => ({ ...taskItem({ user, d }, t), n: i }))} p={p} today={todayISO()} />
    </>
  );
}
