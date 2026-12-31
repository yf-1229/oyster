import { and, asc, desc, eq, inArray, isNull, sql } from "drizzle-orm";
import { Hono } from "hono";
import { deleteFileChunks, indexFile } from "../ai/index";
import { currentRow, recordAudit } from "../audit";
import { getDb } from "../db/client";
import { attachments } from "../db/schema";
import { extractBody } from "../files/extract";
import { suggestLabels } from "../files/labels";
import { isExecutable, sniffType } from "../files/sniff";
import {
  activeGroupIds,
  canAccessGroup,
  groupOrgId,
  inOrg,
  orgScope,
  parseGroupId,
  scrubUserId,
  visibleUserIdSet,
} from "../groups";
import { consumeAiRequest, consumeUploadBytes } from "../cost-limits";
import { requireUser } from "../middleware";
import { can } from "../permissions";
import { uploadRateLimited } from "../ratelimit";
import { broadcast } from "../realtime";
import type { App } from "../types";
import { fileDocumentInput, fileLinkInput, fileOrderInput, filePatch } from "../validation";
import { MAX_FILE_BYTES } from "../../shared/limits";

function parseLabels(value: string): string[] {
  try {
    const parsed = JSON.parse(value);
    return Array.isArray(parsed) ? parsed.filter((item) => typeof item === "string") : [];
  } catch {
    return [];
  }
}

type Row = typeof attachments.$inferSelect;

function toSummary(row: Row, visible: Set<string> | null) {
  return {
    id: row.id,
    filename: row.filename,
    contentType: row.contentType,
    size: row.size,
    labels: parseLabels(row.labels),
    suggestedLabels: parseLabels(row.suggestedLabels),
    status: row.status,
    url: row.url,
    position: row.position,
    groupId: row.groupId,
    editable: row.bodyMarkdown !== null,
    uploadedBy: scrubUserId(row.uploadedBy, visible),
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    deletedAt: row.deletedAt,
  };
}

function toDetail(row: Row, visible: Set<string> | null) {
  return { ...toSummary(row, visible), bodyMarkdown: row.bodyMarkdown };
}

async function putBody(env: App["Bindings"], r2Key: string, body: string) {
  await env.FILES.put(r2Key, new TextEncoder().encode(body), {
    httpMetadata: { contentType: "text/markdown; charset=utf-8" },
  });
}

/** 列の末尾に置くための position。同じグループ・状態の中だけで採番する
 * (全体の件数の序数が漏れるのを避ける)。 */
async function nextPosition(db: ReturnType<typeof getDb>, status: string, groupId: string) {
  const [row] = await db
    .select({ value: sql<number>`coalesce(max(${attachments.position}), -1)` })
    .from(attachments)
    .where(
      and(
        eq(attachments.status, status),
        isNull(attachments.deletedAt),
        eq(attachments.groupId, groupId),
      ),
    );
  return Number(row?.value ?? -1) + 1;
}

export const fileRoutes = new Hono<App>();

fileRoutes.use("*", requireUser);

fileRoutes.get("/", async (c) => {
  const db = getDb(c.env.DB);
  const groupId = parseGroupId(c.req.query("groupId"));
  let group;
  if (groupId) {
    if (!(await canAccessGroup(db, c.get("user"), groupId))) {
      return c.json({ error: "forbidden" }, 403);
    }
    group = eq(attachments.groupId, groupId);
  } else {
    const ids = await activeGroupIds(db, c.get("user").id);
    group = ids.length ? inArray(attachments.groupId, ids) : eq(attachments.groupId, "__none__");
  }

  const filters = [isNull(attachments.deletedAt), orgScope(attachments.orgId, c.get("orgIds"))];
  if (group) filters.push(group);
  const rows = await db
    .select()
    .from(attachments)
    .where(and(...filters))
    .orderBy(asc(attachments.position), desc(attachments.createdAt));
  const visible = await visibleUserIdSet(db, c.get("user"));
  return c.json({ attachments: rows.map((row) => toSummary(row, visible)) });
});

fileRoutes.get("/:id", async (c) => {
  const db = getDb(c.env.DB);
  const [row] = await db
    .select()
    .from(attachments)
    .where(and(eq(attachments.id, c.req.param("id")), isNull(attachments.deletedAt)))
    .limit(1);
  if (!row) return c.json({ error: "not_found" }, 404);
  if (!inOrg(c.get("orgIds"), row.orgId)) return c.json({ error: "forbidden" }, 403);
  if (!(await canAccessGroup(db, c.get("user"), row.groupId))) {
    return c.json({ error: "forbidden" }, 403);
  }
  const visible = await visibleUserIdSet(db, c.get("user"));
  return c.json({ attachment: toDetail(row, visible) });
});

fileRoutes.post("/", async (c) => {
  if (await uploadRateLimited(c)) return c.json({ error: "rate_limited" }, 429);
  const declared = Number(c.req.header("content-length") ?? 0);
  if (declared > MAX_FILE_BYTES + 1024 * 1024) return c.json({ error: "file_too_large" }, 413);
  const form = await c.req.formData().catch(() => null);
  const file = form?.get("file");
  if (!(file instanceof File)) return c.json({ error: "file_required" }, 400);
  if (file.size > MAX_FILE_BYTES) return c.json({ error: "file_too_large" }, 413);
  if (file.size === 0) return c.json({ error: "empty_file" }, 400);

  const filename = (file.name || "file").replace(/[\\/]/g, "_").slice(0, 255);
  const declaredType = file.type || "application/octet-stream";

  // 申告 MIME ではなく先頭バイトで実体を判定する。
  const head = new Uint8Array(await file.slice(0, 16).arrayBuffer());
  if (isExecutable(head)) return c.json({ error: "unsupported_file_type" }, 400);
  const sniffed = sniffType(head);
  // 画像を名乗るファイルは実体も画像であること。SVG は先頭バイトで判定できないので通す。
  if (declaredType.startsWith("image/") && declaredType !== "image/svg+xml") {
    if (sniffed !== declaredType) return c.json({ error: "content_type_mismatch" }, 400);
  }
  const contentType = sniffed ?? declaredType;

  const id = crypto.randomUUID();
  const r2Key = `attachments/${id}`;
  const groupId = parseGroupId(form?.get("groupId"));
  if (!groupId) return c.json({ error: "group_required" }, 400);
  const db = getDb(c.env.DB);
  if (!(await can(db, c.get("user"), groupId, "file.upload"))) {
    return c.json({ error: "forbidden" }, 403);
  }
  // 容量枠は R2 put の前に予約消費する。予約方式のため、この後の処理が失敗しても
  // 消費した枠は戻らない (成功時のみ課金したいなら消費を成功後にずらす必要があるが、
  // そうすると連続失敗で実際には保存されていない容量を無制限に通せてしまう)。
  const quota = await consumeUploadBytes(c.env, c.get("user").id, file.size);
  if (!quota.allowed) {
    return c.json({ error: "upload_quota_exceeded" }, 429, {
      "Retry-After": String(quota.retryAfter),
    });
  }
  await c.env.FILES.put(r2Key, file.stream(), {
    httpMetadata: { contentType },
  });

  let aiEnabled = c.get("user").aiEnabled !== false;
  // 外部 LLM に送るのは LLM_API_URL 設定時だけなので、そのときだけ AI コスト上限を
  // 重み 1 で消費する。超過時はラベル提案なしで続行し、アップロード自体は成功させる。
  if (aiEnabled && c.env.LLM_API_URL) {
    const ai = await consumeAiRequest(c.env, c.get("user").id, 1);
    if (!ai.allowed) aiEnabled = false;
  }
  const suggested = await suggestLabels(c.env, aiEnabled, filename, contentType);
  const extracted = await extractBody(file, `${new URL(c.req.url).origin}/cmaps/`);
  const bodyMarkdown = extracted.bodyMarkdown;
  const now = new Date();
  const [created] = await db
    .insert(attachments)
    .values({
      id,
      r2Key,
      filename,
      contentType,
      size: file.size,
      labels: "[]",
      suggestedLabels: JSON.stringify(suggested),
      bodyMarkdown,
      status: "todo",
      url: null,
      position: await nextPosition(db, "todo", groupId),
      groupId,
      orgId: await groupOrgId(db, groupId),
      uploadedBy: c.get("user").id,
      createdAt: now,
      updatedAt: now,
    })
    .returning();

  await recordAudit(db, c.get("user").id, "create", "attachment", id, null, created);
  await broadcast(c.env, { entity: "attachment", id, action: "create", groupId });
  c.executionCtx.waitUntil(indexFile(c.env, created!.id));
  return c.json({ attachment: toSummary(created!, null), bodyTruncated: extracted.truncated }, 201);
});

fileRoutes.post("/document", async (c) => {
  const parsed = fileDocumentInput.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) {
    return c.json({ error: "invalid_body", issues: parsed.error.issues }, 400);
  }
  const id = crypto.randomUUID();
  const r2Key = `attachments/${id}`;

  const now = new Date();
  const db = getDb(c.env.DB);
  if (!(await can(db, c.get("user"), parsed.data.groupId, "file.upload"))) {
    return c.json({ error: "forbidden" }, 403);
  }
  const bodyBytes = new TextEncoder().encode(parsed.data.bodyMarkdown).length;
  // 容量枠は R2 put の前に予約消費する。予約方式のため、この後の処理が失敗しても
  // 消費した枠は戻らない。空文書 (bodyBytes=0) でも消費は 1 バイト以上必要なので
  // Math.max で補正する (amount<=0 はエラーになるため)。
  const quota = await consumeUploadBytes(c.env, c.get("user").id, Math.max(1, bodyBytes));
  if (!quota.allowed) {
    return c.json({ error: "upload_quota_exceeded" }, 429, {
      "Retry-After": String(quota.retryAfter),
    });
  }
  await putBody(c.env, r2Key, parsed.data.bodyMarkdown);
  const [created] = await db
    .insert(attachments)
    .values({
      id,
      r2Key,
      filename: parsed.data.filename,
      contentType: "text/markdown",
      size: bodyBytes,
      labels: "[]",
      suggestedLabels: "[]",
      bodyMarkdown: parsed.data.bodyMarkdown,
      status: "todo",
      url: null,
      position: await nextPosition(db, "todo", parsed.data.groupId),
      groupId: parsed.data.groupId,
      orgId: await groupOrgId(db, parsed.data.groupId),
      uploadedBy: c.get("user").id,
      createdAt: now,
      updatedAt: now,
    })
    .returning();

  await recordAudit(db, c.get("user").id, "create", "attachment", id, null, created);
  await broadcast(c.env, { entity: "attachment", id, action: "create", groupId: parsed.data.groupId });
  c.executionCtx.waitUntil(indexFile(c.env, created!.id));
  return c.json({ attachment: toDetail(created!, null) }, 201);
});

fileRoutes.post("/link", async (c) => {
  const parsed = fileLinkInput.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) {
    return c.json({ error: "invalid_body", issues: parsed.error.issues }, 400);
  }
  const now = new Date();
  const db = getDb(c.env.DB);
  if (!(await can(db, c.get("user"), parsed.data.groupId, "file.upload"))) {
    return c.json({ error: "forbidden" }, 403);
  }
  const [created] = await db
    .insert(attachments)
    .values({
      id: crypto.randomUUID(),
      r2Key: "",
      filename: parsed.data.title,
      contentType: "text/uri-list",
      size: 0,
      labels: JSON.stringify(parsed.data.labels),
      suggestedLabels: "[]",
      bodyMarkdown: null,
      status: parsed.data.status,
      url: parsed.data.url,
      position: await nextPosition(db, parsed.data.status, parsed.data.groupId),
      groupId: parsed.data.groupId,
      orgId: await groupOrgId(db, parsed.data.groupId),
      uploadedBy: c.get("user").id,
      createdAt: now,
      updatedAt: now,
    })
    .returning();

  await recordAudit(db, c.get("user").id, "create", "attachment", created!.id, null, created);
  await broadcast(c.env, { entity: "attachment", id: created!.id, action: "create", groupId: parsed.data.groupId });
  c.executionCtx.waitUntil(indexFile(c.env, created!.id));
  return c.json({ attachment: toDetail(created!, null) }, 201);
});

fileRoutes.patch("/order", async (c) => {
  const parsed = fileOrderInput.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) {
    return c.json({ error: "invalid_body", issues: parsed.error.issues }, 400);
  }
  const db = getDb(c.env.DB);
  // D1 は 1 文 100 パラメータまでなので、id を 100 件ずつに分けてグループを引く。
  // 権限判定と UPDATE の対象を同じ集合にする。クライアントが渡した id をそのまま
  // UPDATE すると、組織の外の id を混ぜられたときに orgScope を素通りする。
  const byGroup = new Map<string | null, string[]>();
  for (let index = 0; index < parsed.data.ids.length; index += 100) {
    const rows = await db
      .select({ id: attachments.id, groupId: attachments.groupId })
      .from(attachments)
      .where(
        and(
          inArray(attachments.id, parsed.data.ids.slice(index, index + 100)),
          isNull(attachments.deletedAt),
          orgScope(attachments.orgId, c.get("orgIds")),
        ),
      );
    for (const row of rows) {
      byGroup.set(row.groupId, [...(byGroup.get(row.groupId) ?? []), row.id]);
    }
  }
  // 同じグループの id が並ぶので、グループ単位で 1 回だけ権限を見る。
  const allowed = new Set<string>();
  for (const [groupId, ids] of byGroup) {
    if (!(await can(db, c.get("user"), groupId, "file.edit"))) {
      return c.json({ error: "forbidden" }, 403);
    }
    for (const id of ids) allowed.add(id);
  }
  const now = new Date();
  // 1 枚ずつ UPDATE すると列の枚数 × DB 往復がかかるため、batch にまとめる。
  // D1 は 1 バッチ 100 ステートメントまでなので分割する。
  const updates = parsed.data.ids.flatMap((id, index) =>
    allowed.has(id)
      ? [
          db
            .update(attachments)
            .set({ position: index, status: parsed.data.status, updatedAt: now })
            .where(and(eq(attachments.id, id), isNull(attachments.deletedAt))),
        ]
      : [],
  );
  for (let start = 0; start < updates.length; start += 100) {
    const chunk = updates.slice(start, start + 100) as [
      typeof updates[number],
      ...typeof updates[number][],
    ];
    await db.batch(chunk);
  }
  for (const [groupId, ids] of byGroup) {
    if (groupId && ids.some((id) => allowed.has(id))) {
      await broadcast(c.env, { entity: "attachment", id: "order", action: "update", groupId });
    }
  }
  return c.body(null, 204);
});

fileRoutes.patch("/:id", async (c) => {
  const parsed = filePatch.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) {
    return c.json({ error: "invalid_body", issues: parsed.error.issues }, 400);
  }
  const db = getDb(c.env.DB);
  const id = c.req.param("id");
  const before = (await currentRow(db, "attachment", id)) as
    | (typeof attachments.$inferSelect)
    | undefined;
  if (!before) return c.json({ error: "not_found" }, 404);
  if (!inOrg(c.get("orgIds"), before.orgId)) return c.json({ error: "forbidden" }, 403);
  if (!(await can(db, c.get("user"), before.groupId, "file.edit"))) {
    return c.json({ error: "forbidden" }, 403);
  }

  const patch = parsed.data;
  const values: Partial<typeof attachments.$inferInsert> = { updatedAt: new Date() };
  if (patch.filename !== undefined) values.filename = patch.filename;
  if (patch.status !== undefined) values.status = patch.status;
  if (patch.url !== undefined) values.url = patch.url;
  if (patch.labels !== undefined) values.labels = JSON.stringify(patch.labels);
  if (patch.bodyMarkdown !== undefined) {
    values.bodyMarkdown = patch.bodyMarkdown;
    values.size = new TextEncoder().encode(patch.bodyMarkdown).length;
    const r2Key = String(before.r2Key ?? "");
    if (r2Key) await putBody(c.env, r2Key, patch.bodyMarkdown);
  }

  const [updated] = await db
    .update(attachments)
    .set(values)
    .where(and(eq(attachments.id, id), isNull(attachments.deletedAt)))
    .returning();
  if (!updated) return c.json({ error: "not_found" }, 404);

  await recordAudit(db, c.get("user").id, "update", "attachment", id, before, updated);
  await broadcast(c.env, { entity: "attachment", id, action: "update", groupId: before.groupId });
  c.executionCtx.waitUntil(indexFile(c.env, id));
  const visible = await visibleUserIdSet(db, c.get("user"));
  return c.json({ attachment: toDetail(updated, visible) });
});

fileRoutes.get("/:id/download", async (c) => {
  const db = getDb(c.env.DB);
  const [row] = await db
    .select()
    .from(attachments)
    .where(and(eq(attachments.id, c.req.param("id")), isNull(attachments.deletedAt)))
    .limit(1);
  if (!row) return c.json({ error: "not_found" }, 404);
  if (!inOrg(c.get("orgIds"), row.orgId)) return c.json({ error: "forbidden" }, 403);
  if (!(await canAccessGroup(db, c.get("user"), row.groupId))) {
    return c.json({ error: "forbidden" }, 403);
  }
  if (row.url !== null || row.r2Key === "") return c.json({ error: "not_found" }, 404);

  const object = await c.env.FILES.get(row.r2Key);
  if (!object) return c.json({ error: "not_found" }, 404);

  const markdown = row.contentType.includes("text/markdown");
  const downloadName =
    markdown && !/\.(md|markdown)$/i.test(row.filename) ? `${row.filename}.md` : row.filename;
  // 保存済みの contentType はアップロード時に実体から判定したもの。万一ブラウザが
  // 解釈してもスクリプトを実行させないよう sandbox を付ける。
  return new Response(object.body, {
    headers: {
      "content-type": row.contentType,
      "content-disposition": `attachment; filename*=UTF-8''${encodeURIComponent(downloadName)}`,
      "content-security-policy": "default-src 'none'; sandbox",
      "x-content-type-options": "nosniff",
      "cache-control": "private, no-store",
    },
  });
});

fileRoutes.delete("/:id", async (c) => {
  const db = getDb(c.env.DB);
  const id = c.req.param("id");
  const before = (await currentRow(db, "attachment", id)) as
    | (typeof attachments.$inferSelect)
    | undefined;
  if (!before) return c.json({ error: "not_found" }, 404);
  const groupId = before.groupId ?? null;
  if (!inOrg(c.get("orgIds"), before.orgId)) {
    return c.json({ error: "forbidden" }, 403);
  }
  if (!(await can(db, c.get("user"), groupId, "file.delete"))) {
    return c.json({ error: "forbidden" }, 403);
  }

  await db.update(attachments).set({ deletedAt: new Date() }).where(eq(attachments.id, id));
  await recordAudit(db, c.get("user").id, "delete", "attachment", id, before, null);
  await deleteFileChunks(c.env, id, groupId);
  if (groupId) {
    await broadcast(c.env, { entity: "attachment", id, action: "delete", groupId });
  }
  return c.body(null, 204);
});
