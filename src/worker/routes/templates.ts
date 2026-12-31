import { and, asc, eq, isNull } from "drizzle-orm";
import { Hono } from "hono";
import type { Template, TemplateKind, TemplatePayload } from "../../shared/templates";
import { templatePermission } from "../../shared/templates";
import { recordAudit } from "../audit";
import { getDb } from "../db/client";
import { templates } from "../db/schema";
import { canAccessGroup, parseGroupId } from "../groups";
import { requireUser } from "../middleware";
import { can } from "../permissions";
import { broadcast } from "../realtime";
import type { App } from "../types";
import { templateInput, templatePatch, templatePayloadSchemas } from "../validation";

export const templateRoutes = new Hono<App>();

templateRoutes.use("*", requireUser);

type Row = typeof templates.$inferSelect;

function toTemplate(row: Row): Template {
  let payload: TemplatePayload;
  try {
    const parsed = templatePayloadSchemas[row.kind].safeParse(JSON.parse(row.payload));
    payload = parsed.success ? (parsed.data as TemplatePayload) : ({} as TemplatePayload);
  } catch {
    payload = {} as TemplatePayload;
  }
  return {
    id: row.id,
    groupId: row.groupId,
    kind: row.kind,
    name: row.name,
    payload,
    createdBy: row.createdBy,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

templateRoutes.get("/", async (c) => {
  const db = getDb(c.env.DB);
  const current = c.get("user");
  const groupId = parseGroupId(c.req.query("groupId"));
  if (!groupId) return c.json({ error: "group_required" }, 400);
  if (!(await canAccessGroup(db, current, groupId))) {
    return c.json({ error: "forbidden" }, 403);
  }
  const kind = c.req.query("kind");
  const rows = await db
    .select()
    .from(templates)
    .where(
      and(
        eq(templates.groupId, groupId),
        isNull(templates.deletedAt),
        kind ? eq(templates.kind, kind as TemplateKind) : undefined,
      ),
    )
    .orderBy(asc(templates.name));
  return c.json({ templates: rows.map(toTemplate) });
});

templateRoutes.post("/", async (c) => {
  const parsed = templateInput.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) {
    return c.json({ error: "invalid_body", issues: parsed.error.issues }, 400);
  }
  const db = getDb(c.env.DB);
  const current = c.get("user");
  if (!(await can(db, current, parsed.data.groupId, templatePermission(parsed.data.kind)))) {
    return c.json({ error: "forbidden" }, 403);
  }
  const [duplicate] = await db
    .select({ id: templates.id })
    .from(templates)
    .where(
      and(
        eq(templates.groupId, parsed.data.groupId),
        eq(templates.kind, parsed.data.kind),
        eq(templates.name, parsed.data.name),
        isNull(templates.deletedAt),
      ),
    )
    .limit(1);
  if (duplicate) return c.json({ error: "duplicate_name" }, 409);

  const now = new Date();
  const [created] = await db
    .insert(templates)
    .values({
      id: crypto.randomUUID(),
      groupId: parsed.data.groupId,
      kind: parsed.data.kind,
      name: parsed.data.name,
      payload: JSON.stringify(parsed.data.payload),
      createdBy: current.id,
      createdAt: now,
      updatedAt: now,
    })
    .returning();
  if (!created) return c.json({ error: "internal_error" }, 500);

  await recordAudit(db, current.id, "create", "template", created.id, null, created);
  await broadcast(c.env, { entity: "template", id: created.id, action: "create", groupId: created.groupId });
  return c.json({ template: toTemplate(created) }, 201);
});

templateRoutes.patch("/:id", async (c) => {
  const parsed = templatePatch.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) {
    return c.json({ error: "invalid_body", issues: parsed.error.issues }, 400);
  }
  const db = getDb(c.env.DB);
  const current = c.get("user");
  const id = c.req.param("id");
  const [before] = await db
    .select()
    .from(templates)
    .where(and(eq(templates.id, id), isNull(templates.deletedAt)))
    .limit(1);
  if (!before) return c.json({ error: "not_found" }, 404);
  if (!(await can(db, current, before.groupId, templatePermission(before.kind)))) {
    return c.json({ error: "forbidden" }, 403);
  }

  let payload = before.payload;
  if (parsed.data.payload !== undefined) {
    const check = templatePayloadSchemas[before.kind].safeParse(parsed.data.payload);
    if (!check.success) {
      return c.json({ error: "invalid_payload", issues: check.error.issues }, 400);
    }
    payload = JSON.stringify(check.data);
  }

  const [updated] = await db
    .update(templates)
    .set({
      ...(parsed.data.name !== undefined ? { name: parsed.data.name } : {}),
      payload,
      updatedAt: new Date(),
    })
    .where(eq(templates.id, id))
    .returning();
  if (!updated) return c.json({ error: "not_found" }, 404);

  await recordAudit(db, current.id, "update", "template", id, before, updated);
  await broadcast(c.env, { entity: "template", id, action: "update", groupId: before.groupId });
  return c.json({ template: toTemplate(updated) });
});

templateRoutes.delete("/:id", async (c) => {
  const db = getDb(c.env.DB);
  const current = c.get("user");
  const id = c.req.param("id");
  const [before] = await db
    .select()
    .from(templates)
    .where(and(eq(templates.id, id), isNull(templates.deletedAt)))
    .limit(1);
  if (!before) return c.json({ error: "not_found" }, 404);
  if (!(await can(db, current, before.groupId, templatePermission(before.kind)))) {
    return c.json({ error: "forbidden" }, 403);
  }

  await db
    .update(templates)
    .set({ deletedAt: new Date(), updatedAt: new Date() })
    .where(eq(templates.id, id));
  await recordAudit(db, current.id, "delete", "template", id, before, null);
  await broadcast(c.env, { entity: "template", id, action: "delete", groupId: before.groupId });
  return c.body(null, 204);
});
