import { and, desc, eq, inArray, isNotNull, isNull, sql } from "drizzle-orm";
import { Hono } from "hono";
import { recordAudit, currentRow } from "../audit";
import { tallyEnabled } from "../features";
import { getDb } from "../db/client";
import { attachments, surveys, surveyAnalyses, surveyFeedback, tallySnapshots } from "../db/schema";
import {
  activeGroupIds,
  canAccessGroup,
  groupOrgId,
  inOrg,
  orgScope,
  parseGroupId,
} from "../groups";
import { requireUser } from "../middleware";
import { can } from "../permissions";
import { uploadRateLimited } from "../ratelimit";
import { broadcast } from "../realtime";
import type { App } from "../types";
import type {
  SurveyDismissReason,
  SurveyFeedback,
  SurveyFeedbackStatus,
} from "../../shared/domain";
import { SURVEY_DISMISS_REASONS, SURVEY_FEEDBACK_STATUSES } from "../../shared/domain";
import { decodeSurveyBytes, MAX_CSV_COLUMNS, parseSurveyCsv, toCsvText } from "../../shared/csv";
import {
  COLUMN_ROLES,
  QUALITY_FLAGS,
  alignColumnLabels,
  inferColumnLabels,
  validateColumnLabels,
  type ColumnLabel,
} from "../../shared/labels";
import { MAX_SURVEY_BYTES, MAX_SURVEY_TITLE_CHARS } from "../../shared/limits";
import { surveyShareIdFromPath } from "../../shared/files";
import { deleteFileChunks, indexFile } from "../ai/index";

export const surveyRoutes = new Hono<App>();

surveyRoutes.use("*", requireUser);

function parseLabels(raw: string | null): ColumnLabel[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter(
        (item): item is ColumnLabel =>
          !!item &&
          typeof item === "object" &&
          typeof (item as ColumnLabel).name === "string" &&
          COLUMN_ROLES.includes((item as ColumnLabel).role),
      )
      .map((label) => ({
        ...label,
        // 古い行に未知の品質フラグが入っていても画面に漏らさない。
        quality: Array.isArray(label.quality)
          ? label.quality.filter((flag) => QUALITY_FLAGS.includes(flag))
          : [],
      }));
  } catch {
    return [];
  }
}

/** 保存されている列名。壊れた JSON でも 500 にせず空配列にする。 */
function parseColumns(raw: string | null): string[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed) ? parsed.filter((item): item is string => typeof item === "string") : [];
  } catch {
    return [];
  }
}

function serialize(row: typeof surveys.$inferSelect) {
  return {
    id: row.id,
    title: row.title,
    fileName: row.fileName,
    columns: parseColumns(row.columns),
    columnLabels: parseLabels(row.columnLabels),
    rowCount: row.rowCount,
    groupId: row.groupId,
    createdBy: row.createdBy,
    createdAt: row.createdAt.toISOString(),
    deletedAt: row.deletedAt?.toISOString() ?? null,
  };
}

/** Tally の回答値をセル文字列にする。複数選択は ";" 区切りで連結する。 */
function tallyCell(value: unknown): string {
  if (value === null || value === undefined) return "";
  if (typeof value === "string") return value;
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  if (Array.isArray(value)) return value.map(tallyCell).filter(Boolean).join(";");
  if (typeof value === "object") {
    const record = value as Record<string, unknown>;
    for (const key of ["label", "value", "text", "option"]) {
      if (typeof record[key] === "string") return record[key] as string;
    }
  }
  return "";
}

/** Tally スナップショットの payload をテーブル (ヘッダー行なし) に平坦化する。 */
function flattenTallyPayload(payload: unknown): { columns: string[]; rows: string[][] } | null {
  if (!payload || typeof payload !== "object") return null;
  const root = payload as Record<string, unknown>;
  const submissions = (
    Array.isArray(root.data) ? root.data : Array.isArray(root.submissions) ? root.submissions : null
  ) as unknown[] | null;
  if (!submissions) return null;

  const columns = ["回答ID", "回答日時"];
  const rows: string[][] = [];
  let invalid = false;

  for (const entry of submissions) {
    if (!entry || typeof entry !== "object") continue;
    const submission = entry as Record<string, unknown>;
    const responses = Array.isArray(submission.responses)
      ? (submission.responses as unknown[])
      : [];
    const cells = [
      tallyCell(submission.respondentId ?? submission.submissionId ?? rows.length + 1),
      tallyCell(submission.submittedAt ?? ""),
    ];
    for (const response of responses) {
      if (!response || typeof response !== "object") continue;
      const record = response as Record<string, unknown>;
      const question = record.question as Record<string, unknown> | undefined;
      const label =
        typeof question?.label === "string" && question.label
          ? question.label
          : String(record.questionId ?? `設問${columns.length - 1}`);
      let index = columns.indexOf(label, 2);
      if (index === -1) {
        columns.push(label);
        index = columns.length - 1;
      }
      while (cells.length < index) cells.push("");
      cells[index] = tallyCell(record.value);
    }
    if (columns.length > MAX_CSV_COLUMNS) {
      invalid = true;
      break;
    }
    while (cells.length < columns.length) cells.push("");
    rows.push(cells.slice(0, columns.length));
  }
  if (invalid || columns.length > MAX_CSV_COLUMNS) return null;
  return { columns, rows };
}

/** 一覧のグループ絞り込み。未指定なら承認済みの所属グループだけに限る。 */
async function groupCondition(
  db: ReturnType<typeof getDb>,
  user: App["Variables"]["user"],
  groupId: string | null,
) {
  if (groupId) {
    if (!(await canAccessGroup(db, user, groupId))) return null;
    return eq(surveys.groupId, groupId);
  }
  const ids = await activeGroupIds(db, user.id);
  return ids.length ? inArray(surveys.groupId, ids) : eq(surveys.groupId, "__none__");
}

surveyRoutes.get("/", async (c) => {
  const db = getDb(c.env.DB);
  const groupId = parseGroupId(c.req.query("groupId"));
  const group = await groupCondition(db, c.get("user"), groupId);
  if (group === null) return c.json({ error: "forbidden" }, 403);

  const rows = await db
    .select()
    .from(surveys)
    .where(
      and(
        orgScope(surveys.orgId, c.get("orgIds")),
        isNull(surveys.deletedAt),
        group ?? undefined,
      ),
    )
    .orderBy(desc(surveys.createdAt));
  return c.json({ surveys: rows.map(serialize) });
});

surveyRoutes.post("/", async (c) => {
  if (await uploadRateLimited(c)) return c.json({ error: "rate_limited" }, 429);
  const declared = Number(c.req.header("content-length") ?? 0);
  if (declared > MAX_SURVEY_BYTES + 1024 * 1024) return c.json({ error: "file_too_large" }, 413);
  const form = await c.req.formData().catch(() => null);
  const file = form?.get("file");
  if (!(file instanceof File)) return c.json({ error: "file_required" }, 400);
  if (file.size > MAX_SURVEY_BYTES) return c.json({ error: "file_too_large" }, 413);
  if (!/\.(csv|tsv)$/i.test(file.name)) return c.json({ error: "unsupported_file_type" }, 400);

  const groupId = parseGroupId(form?.get("groupId"));
  if (!groupId) return c.json({ error: "group_required" }, 400);
  const db = getDb(c.env.DB);
  if (!(await can(db, c.get("user"), groupId, "survey.import"))) {
    return c.json({ error: "forbidden" }, 403);
  }

  const { text, separator } = decodeSurveyBytes(await file.arrayBuffer());
  // 取り込み時だけは壊れたファイル (閉じられないクォート) を弾く。
  const parsed = parseSurveyCsv(text, separator, { rejectUnterminatedQuote: true });
  if (!parsed) return c.json({ error: "invalid_csv" }, 400);
  const labels = inferColumnLabels(parsed.columns, parsed.rows);

  const title = String(form?.get("title") ?? file.name.replace(/\.(csv|tsv)$/i, ""))
    .trim()
    .slice(0, MAX_SURVEY_TITLE_CHARS);

  const id = crypto.randomUUID();
  const r2Key = `surveys/${id}.csv`;
  await c.env.FILES.put(r2Key, text, {
    httpMetadata: { contentType: "text/csv; charset=utf-8" },
  });
  const [created] = await db
    .insert(surveys)
    .values({
      id,
      title: title || file.name,
      fileName: file.name,
      rowCount: parsed.rows.length,
      columns: JSON.stringify(parsed.columns),
      columnLabels: JSON.stringify(labels),
      r2Key,
      groupId,
      orgId: await groupOrgId(db, groupId),
      createdBy: c.get("user").id,
      createdAt: new Date(),
    })
    .returning();

  await recordAudit(db, c.get("user").id, "create", "survey", id, null, {
    title: created!.title,
    fileName: created!.fileName,
    groupId,
  });
  await broadcast(c.env, { entity: "survey", id, action: "create", groupId });
  return c.json({ survey: serialize(created!) }, 201);
});

surveyRoutes.get("/:id", async (c) => {
  const db = getDb(c.env.DB);
  const id = c.req.param("id");
  const [row] = await db
    .select()
    .from(surveys)
    .where(and(eq(surveys.id, id), isNull(surveys.deletedAt)))
    .limit(1);
  if (!row) return c.json({ error: "not_found" }, 404);
  if (!inOrg(c.get("orgIds"), row.orgId)) return c.json({ error: "forbidden" }, 403);
  if (!(await canAccessGroup(db, c.get("user"), row.groupId))) {
    return c.json({ error: "forbidden" }, 403);
  }

  const object = await c.env.FILES.get(row.r2Key);
  if (!object) return c.json({ error: "csv_missing" }, 410);
  return c.json({ survey: serialize(row), csv: await object.text() });
});

/** ラベルの修正 (集計の前に行う前提のユーザー確認の結果を保存する)。 */
surveyRoutes.patch("/:id/labels", async (c) => {
  const db = getDb(c.env.DB);
  const id = c.req.param("id");
  const body = await c.req.json().catch(() => null);

  const [row] = await db
    .select()
    .from(surveys)
    .where(and(eq(surveys.id, id), isNull(surveys.deletedAt)))
    .limit(1);
  if (!row) return c.json({ error: "not_found" }, 404);
  if (!inOrg(c.get("orgIds"), row.orgId)) return c.json({ error: "forbidden" }, 403);
  if (!(await can(db, c.get("user"), row.groupId, "survey.import"))) {
    return c.json({ error: "forbidden" }, 403);
  }

  // 列名は「取り込み時に保存した列名」と「いまのパーサーで読み直した列名」の和集合。
  // 古い取り込みで columns がずれていても、どちらの名前でもラベルを保存できる
  // (画面は列を位置で表示するので、名前のずれで操作が止まることはない)。
  const storedColumns = parseColumns(row.columns);
  const object = await c.env.FILES.get(row.r2Key).catch(() => null);
  const reparsed = object ? parseSurveyCsv(await object.text().catch(() => "")) : null;
  const accepted = [...new Set([...storedColumns, ...(reparsed?.columns ?? [])])];

  // 列数が一致していれば、列名は位置で現在の名前に付け替える (重複名の採番が
  // 変わった古いデータでも、役割と品質を保ったまま保存できる)。
  const incoming = alignColumnLabels(
    (body as { labels?: unknown } | null)?.labels,
    reparsed?.columns ?? [],
  );

  // 実在する列名・既知の役割・既知の品質フラグだけを保存する。
  const labels = validateColumnLabels(incoming, accepted);
  if (!labels) return c.json({ error: "invalid_labels" }, 400);

  const before = await currentRow(db, "survey", id);
  const [updated] = await db
    .update(surveys)
    .set({ columnLabels: JSON.stringify(labels) })
    .where(and(eq(surveys.id, id), isNull(surveys.deletedAt)))
    .returning();
  if (!updated) return c.json({ error: "not_found" }, 404);

  await recordAudit(db, c.get("user").id, "update", "survey", id, before, {
    columnLabels: labels,
  });
  await broadcast(c.env, { entity: "survey", id, action: "update", groupId: updated.groupId });
  return c.json({ survey: serialize(updated) });
});

/** Tally の取得済み回答をアンケート (CSV) として取り込む。TALLY_ENABLED が無効なら封鎖。 */
surveyRoutes.post("/from-tally", async (c) => {
  if (!tallyEnabled(c.env)) return c.notFound();
  if (await uploadRateLimited(c)) return c.json({ error: "rate_limited" }, 429);
  const body = await c.req.json().catch(() => null);
  const snapshotId = (body as { snapshotId?: unknown } | null)?.snapshotId;
  const groupId = parseGroupId((body as { groupId?: unknown } | null)?.groupId);
  if (typeof snapshotId !== "string" || !groupId) return c.json({ error: "invalid_request" }, 400);

  const db = getDb(c.env.DB);
  if (!(await can(db, c.get("user"), groupId, "survey.import"))) {
    return c.json({ error: "forbidden" }, 403);
  }

  const [snapshot] = await db
    .select()
    .from(tallySnapshots)
    .where(
      and(eq(tallySnapshots.id, snapshotId), eq(tallySnapshots.userId, c.get("user").id)),
    )
    .limit(1);
  if (!snapshot) return c.json({ error: "snapshot_not_found" }, 404);

  let payload: unknown;
  try {
    payload = JSON.parse(snapshot.payload);
  } catch {
    return c.json({ error: "invalid_tally_response" }, 422);
  }
  const table = flattenTallyPayload(payload);
  if (!table || table.rows.length === 0) return c.json({ error: "invalid_tally_response" }, 422);

  const csv = toCsvText(table.columns, table.rows);
  if (csv.length > MAX_SURVEY_BYTES) return c.json({ error: "file_too_large" }, 413);
  const parsed = parseSurveyCsv(csv);
  if (!parsed) return c.json({ error: "invalid_tally_response" }, 422);

  const id = crypto.randomUUID();
  const r2Key = `surveys/${id}.csv`;
  await c.env.FILES.put(r2Key, csv, {
    httpMetadata: { contentType: "text/csv; charset=utf-8" },
  });
  const [created] = await db
    .insert(surveys)
    .values({
      id,
      title: (body as { title?: unknown }).title
        ? String((body as { title: unknown }).title).trim().slice(0, MAX_SURVEY_TITLE_CHARS)
        : `Tally ${snapshot.formId}`,
      fileName: `tally-${snapshot.formId}.csv`,
      rowCount: parsed.rows.length,
      columns: JSON.stringify(parsed.columns),
      columnLabels: JSON.stringify(inferColumnLabels(parsed.columns, parsed.rows)),
      r2Key,
      groupId,
      orgId: await groupOrgId(db, groupId),
      createdBy: c.get("user").id,
      createdAt: new Date(),
    })
    .returning();

  await recordAudit(db, c.get("user").id, "create", "survey", id, null, {
    title: created!.title,
    fileName: created!.fileName,
    groupId,
    source: "tally",
  });
  await broadcast(c.env, { entity: "survey", id, action: "create", groupId });
  return c.json({ survey: serialize(created!) }, 201);
});

function serializeFeedback(row: typeof surveyFeedback.$inferSelect): SurveyFeedback {
  return {
    id: row.id,
    surveyId: row.surveyId,
    columnName: row.columnName,
    cardKey: row.cardKey,
    status: row.status,
    reason: SURVEY_DISMISS_REASONS.includes(row.reason as SurveyDismissReason)
      ? (row.reason as SurveyDismissReason)
      : null,
    createdBy: row.createdBy,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

/** カードの確認/却下は見る人ごとのメモ。グループが見られる人なら記録できる。 */
async function accessibleSurvey(db: ReturnType<typeof getDb>, user: App["Variables"]["user"], id: string) {
  const [row] = await db
    .select()
    .from(surveys)
    .where(and(eq(surveys.id, id), isNull(surveys.deletedAt)))
    .limit(1);
  if (!row) return { error: "not_found" as const };
  
  if (!(await canAccessGroup(db, user, row.groupId))) return { error: "forbidden" as const };
  return { row };
}

surveyRoutes.get("/:id/feedback", async (c) => {
  const db = getDb(c.env.DB);
  const { error } = await accessibleSurvey(db, c.get("user"), c.req.param("id"));
  if (error) return c.json({ error }, error === "not_found" ? 404 : 403);
  const rows = await db
    .select()
    .from(surveyFeedback)
    .where(and(
      eq(surveyFeedback.surveyId, c.req.param("id")),
      eq(surveyFeedback.createdBy, c.get("user").id),
    ));
  return c.json({ feedback: rows.map(serializeFeedback) });
});

surveyRoutes.put("/:id/feedback", async (c) => {
  const db = getDb(c.env.DB);
  const id = c.req.param("id");
  const { error, row } = await accessibleSurvey(db, c.get("user"), id);
  if (error) return c.json({ error }, error === "not_found" ? 404 : 403);

  const body = await c.req.json().catch(() => null);
  const input = body as
    | { columnName?: unknown; cardKey?: unknown; status?: unknown; reason?: unknown }
    | null;
  const columnName = typeof input?.columnName === "string" ? input.columnName : null;
  const cardKey = typeof input?.cardKey === "string" ? input.cardKey : null;
  const status = SURVEY_FEEDBACK_STATUSES.includes(input?.status as SurveyFeedbackStatus)
    ? (input!.status as SurveyFeedbackStatus)
    : null;
  if (!columnName || !cardKey || !status) return c.json({ error: "invalid_request" }, 400);
  if (!(JSON.parse(row!.columns) as string[]).includes(columnName)) {
    return c.json({ error: "unknown_column" }, 400);
  }
  const reason =
    status === "dismissed" && SURVEY_DISMISS_REASONS.includes(input?.reason as SurveyDismissReason)
      ? (input!.reason as SurveyDismissReason)
      : null;
  if (status === "dismissed" && !reason) return c.json({ error: "reason_required" }, 400);

  const now = new Date();
  const [saved] = await db
    .insert(surveyFeedback)
    .values({
      id: crypto.randomUUID(),
      surveyId: id,
      columnName,
      cardKey,
      status,
      reason,
      createdBy: c.get("user").id,
      createdAt: now,
      updatedAt: now,
    })
    .onConflictDoUpdate({
      target: [
        surveyFeedback.surveyId,
        surveyFeedback.columnName,
        surveyFeedback.cardKey,
        surveyFeedback.createdBy,
      ],
      set: { status, reason, updatedAt: now },
    })
    .returning();
  return c.json({ feedback: serializeFeedback(saved!) });
});

surveyRoutes.delete("/:id/feedback", async (c) => {
  const db = getDb(c.env.DB);
  const id = c.req.param("id");
  const { error } = await accessibleSurvey(db, c.get("user"), id);
  if (error) return c.json({ error }, error === "not_found" ? 404 : 403);
  const columnName = c.req.query("columnName");
  const cardKey = c.req.query("cardKey");
  if (!columnName || !cardKey) return c.json({ error: "invalid_request" }, 400);
  await db
    .delete(surveyFeedback)
    .where(and(
      eq(surveyFeedback.surveyId, id),
      eq(surveyFeedback.columnName, columnName),
      eq(surveyFeedback.cardKey, cardKey),
      eq(surveyFeedback.createdBy, c.get("user").id),
    ));
  return c.body(null, 204);
});

// ---------------------------------------------------------------------------
// まとめ (保存された分析ビュー)
// ---------------------------------------------------------------------------

function serializeAnalysis(row: typeof surveyAnalyses.$inferSelect) {
  let filters: unknown = [];
  let labels: ColumnLabel[] = [];
  try {
    filters = JSON.parse(row.filters);
  } catch {
    filters = [];
  }
  labels = parseLabels(row.labels);
  return {
    id: row.id,
    surveyId: row.surveyId,
    title: row.title,
    memo: row.memo,
    filters,
    labels,
    createdBy: row.createdBy,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

/** グループのメンバーが保存した分析ビュー (まとめ) の一覧。 */
surveyRoutes.get("/:id/analyses", async (c) => {
  const db = getDb(c.env.DB);
  const { error } = await accessibleSurvey(db, c.get("user"), c.req.param("id"));
  if (error) return c.json({ error }, error === "not_found" ? 404 : 403);
  const rows = await db
    .select()
    .from(surveyAnalyses)
    .where(eq(surveyAnalyses.surveyId, c.req.param("id")))
    .orderBy(desc(surveyAnalyses.updatedAt));
  return c.json({ analyses: rows.map(serializeAnalysis) });
});

surveyRoutes.post("/:id/analyses", async (c) => {
  const db = getDb(c.env.DB);
  const id = c.req.param("id");
  const { error, row } = await accessibleSurvey(db, c.get("user"), id);
  if (error) return c.json({ error }, error === "not_found" ? 404 : 403);
  if (!(await can(db, c.get("user"), row!.groupId, "survey.saveAnalysis"))) {
    return c.json({ error: "forbidden" }, 403);
  }

  const body = await c.req.json().catch(() => null);
  const input = body as { title?: unknown; memo?: unknown; filters?: unknown } | null;
  const title = typeof input?.title === "string" ? input.title.trim().slice(0, 200) : "";
  if (!title) return c.json({ error: "title_required" }, 400);
  const memo = typeof input?.memo === "string" ? input.memo.slice(0, 2000) : "";
  const filters = JSON.stringify(Array.isArray(input?.filters) ? input!.filters : []);

  const analysisId = crypto.randomUUID();
  const now = new Date();
  const [created] = await db
    .insert(surveyAnalyses)
    .values({
      id: analysisId,
      surveyId: id,
      title,
      memo,
      filters,
      labels: row!.columnLabels,
      createdBy: c.get("user").id,
      createdAt: now,
      updatedAt: now,
    })
    .returning();

  await recordAudit(db, c.get("user").id, "create", "surveyAnalysis", analysisId, null, {
    surveyId: id,
    title,
    memo,
  });
  await broadcast(c.env, { entity: "surveyAnalysis", id: analysisId, action: "create", groupId: row!.groupId });
  return c.json({ analysis: serializeAnalysis(created!) }, 201);
});

surveyRoutes.patch("/:id/analyses/:analysisId", async (c) => {
  const db = getDb(c.env.DB);
  const id = c.req.param("id");
  const { error, row } = await accessibleSurvey(db, c.get("user"), id);
  if (error) return c.json({ error }, error === "not_found" ? 404 : 403);
  if (!(await can(db, c.get("user"), row!.groupId, "survey.saveAnalysis"))) {
    return c.json({ error: "forbidden" }, 403);
  }
  const [analysis] = await db
    .select()
    .from(surveyAnalyses)
    .where(and(eq(surveyAnalyses.id, c.req.param("analysisId")), eq(surveyAnalyses.surveyId, id)))
    .limit(1);
  if (!analysis) return c.json({ error: "not_found" }, 404);

  const body = await c.req.json().catch(() => null);
  const input = body as { title?: unknown; memo?: unknown; filters?: unknown } | null;
  const patch: Partial<typeof surveyAnalyses.$inferInsert> = { updatedAt: new Date() };
  if (typeof input?.title === "string" && input.title.trim()) {
    patch.title = input.title.trim().slice(0, 200);
  }
  if (typeof input?.memo === "string") patch.memo = input.memo.slice(0, 2000);
  if (Array.isArray(input?.filters)) patch.filters = JSON.stringify(input!.filters);

  const before = await currentRow(db, "surveyAnalysis", analysis.id);
  const [updated] = await db
    .update(surveyAnalyses)
    .set(patch)
    .where(eq(surveyAnalyses.id, analysis.id))
    .returning();

  await recordAudit(db, c.get("user").id, "update", "surveyAnalysis", analysis.id, before, {
    title: updated!.title,
    memo: updated!.memo,
  });
  await broadcast(c.env, { entity: "surveyAnalysis", id: analysis.id, action: "update", groupId: row!.groupId });
  return c.json({ analysis: serializeAnalysis(updated!) });
});

surveyRoutes.delete("/:id/analyses/:analysisId", async (c) => {
  const db = getDb(c.env.DB);
  const id = c.req.param("id");
  const { error, row } = await accessibleSurvey(db, c.get("user"), id);
  if (error) return c.json({ error }, error === "not_found" ? 404 : 403);
  if (!(await can(db, c.get("user"), row!.groupId, "survey.saveAnalysis"))) {
    return c.json({ error: "forbidden" }, 403);
  }
  const [analysis] = await db
    .select()
    .from(surveyAnalyses)
    .where(and(eq(surveyAnalyses.id, c.req.param("analysisId")), eq(surveyAnalyses.surveyId, id)))
    .limit(1);
  if (!analysis) return c.json({ error: "not_found" }, 404);

  const before = await currentRow(db, "surveyAnalysis", analysis.id);
  await db.delete(surveyAnalyses).where(eq(surveyAnalyses.id, analysis.id));
  await recordAudit(db, c.get("user").id, "delete", "surveyAnalysis", analysis.id, before, null);
  await broadcast(c.env, { entity: "surveyAnalysis", id: analysis.id, action: "delete", groupId: row!.groupId });
  return c.body(null, 204);
});

surveyRoutes.delete("/:id", async (c) => {
  const db = getDb(c.env.DB);
  const id = c.req.param("id");
  const [row] = await db
    .select()
    .from(surveys)
    .where(and(eq(surveys.id, id), isNull(surveys.deletedAt)))
    .limit(1);
  if (!row) return c.json({ error: "not_found" }, 404);
  if (!inOrg(c.get("orgIds"), row.orgId)) return c.json({ error: "forbidden" }, 403);
  if (!(await can(db, c.get("user"), row.groupId, "survey.delete"))) {
    return c.json({ error: "forbidden" }, 403);
  }

  const before = await currentRow(db, "survey", id);
  const [deleted] = await db
    .update(surveys)
    .set({ deletedAt: new Date() })
    .where(and(eq(surveys.id, id), isNull(surveys.deletedAt)))
    .returning({ id: surveys.id });
  if (!deleted) return c.json({ error: "not_found" }, 404);

  await recordAudit(db, c.get("user").id, "delete", "survey", id, before, null);
  await broadcast(c.env, { entity: "survey", id, action: "delete", groupId: row!.groupId });
  return c.body(null, 204);
});

// ---------------------------------------------------------------------------
// 共有リンク (アンケート結果へのボードカード)。URL は Worker 側で組み立てるので
// checkUrl (外部リンクの検証) ではなく、自分の発行したURLであることを前提に保存する。
// ---------------------------------------------------------------------------

/** 共有 URL を照合するオリジン。設定変更とアクセス中のオリジンの両方を許す。 */
function shareOrigins(c: { env: App["Bindings"]; req: { url: string } }) {
  const requestOrigin = new URL(c.req.url).origin;
  const origins = new Set([requestOrigin]);
  const configured = c.env.BETTER_AUTH_URL;
  if (configured) {
    try {
      origins.add(new URL(configured).origin);
    } catch {
      // 不正な設定は無視して、アクセス中のオリジンだけを使う。
    }
  }
  return { origins, requestOrigin };
}

/** グループのボードに置かれたアンケートへのリンクを取り出す。 */
async function surveyShareLinks(
  db: ReturnType<typeof getDb>,
  groupId: string,
  surveyId: string,
  origins: Set<string>,
  requestOrigin: string,
) {
  const rows = await db
    .select()
    .from(attachments)
    .where(
      and(
        eq(attachments.groupId, groupId),
        isNotNull(attachments.url),
        isNull(attachments.deletedAt),
      ),
    );
  return rows.filter((row) => {
    if (surveyShareIdFromPath(row.url, groupId) !== surveyId) return false;
    // 決定的 ID は Worker が発行した新形式なので、オリジン移行後も追従する。
    if (row.id.startsWith("survey-")) return true;
    try {
      const url = new URL(row.url ?? "", requestOrigin);
      return origins.has(url.origin);
    } catch {
      return false;
    }
  });
}

/** 同じグループ・アンケートの共有カードは、同時 POST でも同じ主キーに収束させる。 */
async function surveyShareAttachmentId(groupId: string, surveyId: string): Promise<string> {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(`${groupId}:${surveyId}`),
  );
  const hex = Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
  return `survey-${hex.slice(0, 32)}`;
}

surveyRoutes.post("/:id/share", async (c) => {
  const db = getDb(c.env.DB);
  const id = c.req.param("id");
  const body = await c.req.json().catch(() => null);
  const groupId = parseGroupId((body as { groupId?: unknown } | null)?.groupId);
  if (!groupId) return c.json({ error: "group_required" }, 400);

  const { error, row } = await accessibleSurvey(db, c.get("user"), id);
  if (error) return c.json({ error }, error === "not_found" ? 404 : 403);
  if (!inOrg(c.get("orgIds"), row!.orgId) || row!.groupId !== groupId) {
    return c.json({ error: "forbidden" }, 403);
  }
  if (!(await can(db, c.get("user"), groupId, "file.delete"))) {
    return c.json({ error: "forbidden" }, 403);
  }

  const url = `/groups/${groupId}?survey=${row!.id}`;
  const { origins, requestOrigin } = shareOrigins(c);
  const [existing] = await surveyShareLinks(db, groupId, row!.id, origins, requestOrigin);
  if (existing) {
    return c.json({ attachmentId: existing.id, url: existing.url ?? url, shared: true });
  }

  const [position] = await db
    .select({ value: sql<number>`coalesce(max(${attachments.position}), -1)` })
    .from(attachments)
    .where(
      and(
        eq(attachments.status, "todo"),
        eq(attachments.groupId, groupId),
        isNull(attachments.deletedAt),
      ),
    );

  const nextPosition = Number(position?.value ?? -1) + 1;
  const orgId = await groupOrgId(db, groupId);
  const now = new Date();
  const attachmentId = await surveyShareAttachmentId(groupId, row!.id);
  const [created] = await db
    .insert(attachments)
    .values({
      id: attachmentId,
      r2Key: "",
      filename: row!.title,
      contentType: "text/uri-list",
      size: 0,
      labels: JSON.stringify(["アンケート"]),
      suggestedLabels: "[]",
      bodyMarkdown: null,
      status: "todo",
      url,
      position: nextPosition,
      groupId,
      orgId,
      uploadedBy: c.get("user").id,
      createdAt: now,
      updatedAt: now,
    })
    .onConflictDoNothing()
    .returning();

  if (created) {
    await recordAudit(db, c.get("user").id, "create", "attachment", attachmentId, null, created);
    await broadcast(c.env, { entity: "attachment", id: attachmentId, action: "create", groupId });
    c.executionCtx.waitUntil(indexFile(c.env, created.id));
    return c.json({ attachmentId, url, shared: true }, 201);
  }

  // 同時 POST または論理削除済みの同 ID。削除済みなら復活させ、
  // 有効な同一 URL なら二重の audit / broadcast を作らず既存を返す。
  const [conflicted] = await db
    .select()
    .from(attachments)
    .where(eq(attachments.id, attachmentId))
    .limit(1);
  if (!conflicted) return c.json({ error: "internal_error" }, 500);
  if (!conflicted.deletedAt && conflicted.url === url) {
    return c.json({ attachmentId, url, shared: true });
  }

  const [saved] = await db
    .update(attachments)
    .set({
      deletedAt: null,
      url,
      filename: row!.title,
      position: nextPosition,
      groupId,
      orgId,
      uploadedBy: c.get("user").id,
      updatedAt: now,
    })
    .where(eq(attachments.id, attachmentId))
    .returning();
  if (!saved) return c.json({ error: "internal_error" }, 500);

  const action = conflicted.deletedAt ? "create" : "update";
  await recordAudit(db, c.get("user").id, action, "attachment", attachmentId, conflicted, saved);
  await broadcast(c.env, { entity: "attachment", id: attachmentId, action, groupId });
  c.executionCtx.waitUntil(indexFile(c.env, saved.id));
  return c.json(
    { attachmentId, url, shared: true },
    conflicted.deletedAt ? 201 : 200,
  );
});

surveyRoutes.delete("/:id/share", async (c) => {
  const db = getDb(c.env.DB);
  const id = c.req.param("id");
  const groupId = parseGroupId(c.req.query("groupId"));
  if (!groupId) return c.json({ error: "group_required" }, 400);

  const { error, row } = await accessibleSurvey(db, c.get("user"), id);
  if (error) return c.json({ error }, error === "not_found" ? 404 : 403);
  if (!inOrg(c.get("orgIds"), row!.orgId) || row!.groupId !== groupId) {
    return c.json({ error: "forbidden" }, 403);
  }
  if (!(await can(db, c.get("user"), groupId, "file.delete"))) {
    return c.json({ error: "forbidden" }, 403);
  }

  const { origins, requestOrigin } = shareOrigins(c);
  const links = await surveyShareLinks(db, groupId, id, origins, requestOrigin);
  for (const link of links) {
    const before = await currentRow(db, "attachment", link.id);
    await db
      .update(attachments)
      .set({ deletedAt: new Date() })
      .where(and(eq(attachments.id, link.id), isNull(attachments.deletedAt)));
    await recordAudit(db, c.get("user").id, "delete", "attachment", link.id, before, null);
    await broadcast(c.env, { entity: "attachment", id: link.id, action: "delete", groupId });
    c.executionCtx.waitUntil(deleteFileChunks(c.env, link.id, groupId));
  }
  return c.json({ shared: false, removed: links.length });
});
