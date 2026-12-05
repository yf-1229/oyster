import { and, eq, isNull, ne } from "drizzle-orm";
import { isOverdue, nowJst } from "../shared/time";
import { getDb } from "./db/client";
import { notifications, taskAssignees, tasks } from "./db/schema";
import { pushMessageFromPayload, pushToUser } from "./push";
import type { Bindings } from "./types";

type Db = ReturnType<typeof getDb>;

export async function notify(
  db: Db,
  env: Bindings,
  userId: string,
  type: string,
  payload: Record<string, unknown>,
) {
  await db.insert(notifications).values({
    id: crypto.randomUUID(),
    userId,
    type,
    payload: JSON.stringify(payload),
    createdAt: new Date(),
  });
  // アプリ内通知の失敗にはしない。Push は pushToUser 内で失敗を握りつぶす。
  await pushToUser(db, env, userId, pushMessageFromPayload(type, payload));
}

/** Create deadline notifications lazily when the user opens their inbox. */
export async function syncDueNotifications(db: Db, env: Bindings, userId: string) {
  const assigned = await db
    .select({ taskId: taskAssignees.taskId })
    .from(taskAssignees)
    .where(eq(taskAssignees.userId, userId));
  const ids = new Set(assigned.map((row) => row.taskId));
  if (ids.size === 0) return;

  const due = await db
    .select({ id: tasks.id, title: tasks.title, dueDate: tasks.dueDate, groupId: tasks.groupId })
    .from(tasks)
    .where(and(isNull(tasks.deletedAt), ne(tasks.status, "done")));

  const existing = await db
    .select({ type: notifications.type, payload: notifications.payload })
    .from(notifications)
    .where(eq(notifications.userId, userId));
  const seen = new Set(
    existing.map((row) => {
      const payload = JSON.parse(row.payload) as { taskId?: string; dueDate?: string };
      return `${row.type}:${payload.taskId ?? ""}:${payload.dueDate ?? ""}`;
    }),
  );

  const now = nowJst();
  for (const task of due) {
    if (!ids.has(task.id) || !task.dueDate) continue;
    // 画面 (isOverdue) と同じ判定を使う。日付だけの期限はその日の 23:59 とみなす。
    const type = isOverdue(task.dueDate, now)
      ? "task_overdue"
      : task.dueDate.slice(0, 10) === now.slice(0, 10)
        ? "task_due"
        : null;
    if (!type) continue;
    const key = `${type}:${task.id}:${task.dueDate}`;
    if (seen.has(key)) continue;
    await notify(db, env, userId, type, {
      taskId: task.id,
      title: task.title,
      dueDate: task.dueDate,
      groupId: task.groupId,
    });
    seen.add(key);
  }
}
