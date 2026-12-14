import { and, eq, inArray, sql } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import { z } from "zod";
import { db, schema } from "../db/index.ts";
import { audit } from "./audit.ts";
import { notify } from "./notify.ts";
import { zUuid } from "./validate.ts";
import { ticketSource } from "./ticketSource.ts";
import type { TicketScope } from "./selfManaged.ts";
import { todayQc } from "./timesheets.ts";
import { seenBy, setAssignees } from "./pipelineAssign.ts";
import { resolveList, visibilityOf, type Space } from "./pipelineLists.ts";

/** Creating a to-do / pipeline task: shared by `POST /api/pipeline/tasks` and the process map (idea → task). */
export const zDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
export const zHm = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);
export const zPriority = z.enum(["low", "normal", "high", "urgent"]);
export const zTitle = z.string().trim().min(1).max(200);
export const zNotes = z.string().trim().max(8000);
export const zMinutes = z.number().int().min(5).max(24 * 60);
export const zKind = z.enum(["normal", "continuous", "daily"]);
export const zRemind = z.union([z.literal(1), z.literal(2), z.literal(5), z.literal(10)]);
export const zVisibility = z.enum(["team", "private", "selected"]);
export const zTags = z.array(z.string().trim().min(1).max(30)).max(8);
export const zRecurrence = z.object({
  freq: z.enum(["daily", "weekly", "monthly", "yearly"]),
  interval: z.number().int().min(1).max(365).default(1),
  weekdays: z.array(z.number().int().min(0).max(6)).max(7).optional(),
  until: zDate.nullable().optional(),
});

export const zCreateTask = z.object({
        title: zTitle,
        notes: zNotes.default(""),
        priority: zPriority.default("normal"),
        assigneeId: zUuid.nullable().default(null),
        /** several people: the first is the main one (replaces assigneeId) */
        assigneeIds: z.array(zUuid).max(10).optional(),
        parentId: zUuid.nullable().default(null),
        blockedById: zUuid.nullable().default(null),
        dueDate: zDate.nullable().default(null),
        dueTime: zHm.nullable().default(null),
        startDate: zDate.nullable().default(null),
        startTime: zHm.nullable().default(null),
        checkpointDate: zDate.nullable().default(null),
        checkpointTime: zHm.nullable().default(null),
        kind: zKind.default("normal"),
        remindEveryDays: zRemind.nullable().default(null),
        estimateMinutes: zMinutes.nullable().default(null),
        tags: zTags.default([]),
        /** The list it goes on (a shared one or one's own); the team list when none is named */
        listId: zUuid.nullable().default(null),
        /** tasks = on a shared list (timer, assigned to people); todo = private to me, on no list or one of my personal lists */
        space: z.enum(["tasks", "todo"]).default("tasks"),
        visibility: zVisibility.default("team"),
        viewerIds: z.array(zUuid).max(30).default([]),
        recurrence: zRecurrence.nullable().default(null),
        ticketId: z.number().int().positive().nullable().default(null),
        checklist: z.array(z.union([z.string().trim().min(1).max(300), z.object({ text: z.string().trim().min(1).max(300), priority: zPriority.default("normal"), dueDate: zDate.nullable().default(null), dueTime: zHm.nullable().default(null), assigneeId: zUuid.nullable().default(null), startDate: zDate.nullable().default(null), dependsOn: z.number().int().min(0).nullable().default(null) })])).max(60).default([]),
      })
export type CreateTaskInput = z.infer<typeof zCreateTask>;

export async function activeStaff(id: string | string[]) {
  const ids = [...new Set(Array.isArray(id) ? id : [id])];
  if (!ids.length) return;
  const rows = await db().select({ id: schema.users.id }).from(schema.users).where(and(inArray(schema.users.id, ids), eq(schema.users.kind, "staff"), eq(schema.users.active, true)));
  if (rows.length !== ids.length) throw new HTTPException(400, { message: "invalid_assignee" });
}

export async function ticketRef(id: number, scope: TicketScope = {}) {
  const t = await (await ticketSource(scope)).get(id).catch(() => null);
  if (!t) throw new HTTPException(400, { message: "invalid_ticket" });
  return { ticketId: t.id, ticketNumber: t.number, ticketTitle: t.title };
}

/** The people a "selected" task is shared with (replaced as a whole; active staff only) */
export async function setViewers(taskId: string, ids: string[]) {
  await db().delete(schema.pipelineTaskViewers).where(eq(schema.pipelineTaskViewers.taskId, taskId));
  const keep = ids.length ? await db().select({ id: schema.users.id }).from(schema.users).where(and(inArray(schema.users.id, ids), eq(schema.users.kind, "staff"), eq(schema.users.active, true))) : [];
  if (keep.length) await db().insert(schema.pipelineTaskViewers).values(keep.map((u) => ({ taskId, userId: u.id }))).onConflictDoNothing();
}


/** A task the person may see, or 404 */
async function taskSeen(userId: string, id: string) {
  const [t] = await db().select({ id: schema.pipelineTasks.id }).from(schema.pipelineTasks).where(and(eq(schema.pipelineTasks.id, id), seenBy(userId)));
  if (!t) throw new HTTPException(404, { message: "not_found" });
}

export async function createPipelineTask(actor: { id: string; name: string }, p: CreateTaskInput, ctx: { ticketScope?: TicketScope } = {}) {
    const list = await resolveList(actor.id, p.listId, p.space as Space);
    const visibility = p.space === "todo" ? "private" : visibilityOf(list, p.visibility);
    // a to-do is private: it is the person's own, never assigned to anyone else
    const wanted = p.space === "todo" ? [actor.id] : (p.assigneeIds ?? (p.assigneeId ? [p.assigneeId] : []));
    await activeStaff(wanted);
    for (const it of p.checklist) if (typeof it !== "string" && it.assigneeId) await activeStaff(it.assigneeId);
    if (p.parentId) await taskSeen(actor.id, p.parentId);
    if (p.blockedById) await taskSeen(actor.id, p.blockedById);
    const ticket = p.ticketId ? await ticketRef(p.ticketId, ctx.ticketScope ?? {}) : { ticketId: null, ticketNumber: null, ticketTitle: null };
    const [{ max }] = await db().select({ max: sql<number>`coalesce(max(${schema.pipelineTasks.position}), 0)`.mapWith(Number) }).from(schema.pipelineTasks);
    const [row] = await db()
      .insert(schema.pipelineTasks)
      .values({ listId: list.id, title: p.title, notes: p.notes, priority: p.priority, assigneeId: wanted[0] ?? null, createdBy: actor.id, parentId: p.parentId, blockedById: p.blockedById, dueDate: p.kind === "normal" ? p.dueDate : null, dueTime: p.dueDate && p.kind === "normal" ? p.dueTime : null, kind: p.kind, lastResetOn: p.kind === "daily" ? todayQc() : null, remindEveryDays: p.kind === "continuous" ? p.remindEveryDays : null, lastCheckedOn: p.kind === "continuous" && p.remindEveryDays ? todayQc() : null, startDate: p.startDate, startTime: p.startDate ? p.startTime : null, checkpointDate: p.checkpointDate, checkpointTime: p.checkpointDate ? (p.checkpointTime ?? "17:00") : null, estimateMinutes: p.kind === "continuous" ? null : p.estimateMinutes, tags: [...new Set(p.tags)], visibility, recurrence: p.kind === "normal" ? p.recurrence : null, ...ticket, position: max + 1 })
      .returning();
    if (wanted.length > 1) await setAssignees(row.id, wanted);
    if (visibility === "selected") await setViewers(row.id, p.viewerIds);
    if (row.recurrence) await db().update(schema.pipelineTasks).set({ seriesId: row.id }).where(eq(schema.pipelineTasks.id, row.id));
    if (p.checklist.length) {
      const made = await db()
        .insert(schema.pipelineChecklist)
        .values(p.checklist.map((it, i) => (typeof it === "string" ? { taskId: row.id, text: it, position: i } : { taskId: row.id, text: it.text, priority: it.priority, dueDate: it.dueDate, dueTime: it.dueDate ? (it.dueTime ?? "17:00") : null, startDate: it.startDate, assigneeId: it.assigneeId, position: i })))
        .returning({ id: schema.pipelineChecklist.id });
      // an item can wait for an EARLIER one of the same list
      for (const [i, it] of p.checklist.entries()) if (typeof it !== "string" && it.dependsOn !== null && it.dependsOn < i) await db().update(schema.pipelineChecklist).set({ dependsOnId: made[it.dependsOn].id }).where(eq(schema.pipelineChecklist.id, made[i].id));
    }
    for (const it of p.checklist) if (typeof it !== "string" && it.assigneeId && it.assigneeId !== actor.id && it.assigneeId !== row.assigneeId) await notify([it.assigneeId], { type: "pipeline.assigned", data: { by: actor.name, title: it.text, taskId: row.id }, link: `/pipeline?task=${row.id}` });
    const told = wanted.filter((id) => id !== actor.id);
    if (told.length) await notify(told, { type: "pipeline.assigned", data: { by: actor.name, title: row.title, taskId: row.id }, link: `/pipeline?task=${row.id}` });
    await audit(actor.id, "pipeline.task_created", row.id, { title: row.title, assignees: wanted });
  return row;
}
