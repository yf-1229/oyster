import { sql } from "drizzle-orm";
import {
  index,
  integer,
  primaryKey,
  real,
  sqliteTable,
  text,
  uniqueIndex,
} from "drizzle-orm/sqlite-core";
import { COMMENT_TARGET_TYPES } from "../../shared/comments";
import { FUNNEL_STAGES } from "../../shared/funnel";
import { PRIORITIES, TASK_STATUSES } from "../../shared/tasks";

export const user = sqliteTable("user", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  email: text("email").notNull().unique(),
  emailVerified: integer("email_verified", { mode: "boolean" }).notNull().default(false),
  image: text("image"),
  /** グローバルな立場。owner 以外は guest で、実効権限は組織の役職で決まる。 */
  role: text("role", { enum: ["owner", "guest"] })
    .notNull()
    .default("guest"),
  status: text("status", { enum: ["pending", "active", "suspended"] })
    .notNull()
    .default("pending"),
  aiEnabled: integer("ai_enabled", { mode: "boolean" }).notNull().default(true),
  /** メールダイジェスト: off / daily / weekly。 */
  digestFrequency: text("digest_frequency", { enum: ["off", "daily", "weekly"] })
    .notNull()
    .default("off"),
  /** 配信時刻 (JST 0-23) と曜日 (0=日曜, weekly のみ)。 */
  digestHour: integer("digest_hour").notNull().default(9),
  digestWeekday: integer("digest_weekday").notNull().default(1),
  digestLastSentAt: integer("digest_last_sent_at", { mode: "timestamp" }),
  /** UI とメールの言語。未設定 (null) はブラウザ設定 / メールは ja。 */
  locale: text("locale", { enum: ["ja", "en"] }),
  /** 初回のタスク / イベント作成日時。first_use を 1 ユーザー 1 回にするための印。 */
  firstUseAt: integer("first_use_at", { mode: "timestamp" }),
  createdAt: integer("created_at", { mode: "timestamp" }).notNull(),
  updatedAt: integer("updated_at", { mode: "timestamp" }).notNull(),
});

export const session = sqliteTable("session", {
  id: text("id").primaryKey(),
  expiresAt: integer("expires_at", { mode: "timestamp" }).notNull(),
  token: text("token").notNull().unique(),
  ipAddress: text("ip_address"),
  userAgent: text("user_agent"),
  userId: text("user_id")
    .notNull()
    .references(() => user.id, { onDelete: "cascade" }),
  createdAt: integer("created_at", { mode: "timestamp" }).notNull(),
  updatedAt: integer("updated_at", { mode: "timestamp" }).notNull(),
  /** 複数組織に参加しているユーザーが選んだ組織。未設定は active の最古。 */
  activeOrgId: text("active_org_id"),
});

export const account = sqliteTable("account", {
  id: text("id").primaryKey(),
  accountId: text("account_id").notNull(),
  providerId: text("provider_id").notNull(),
  userId: text("user_id")
    .notNull()
    .references(() => user.id, { onDelete: "cascade" }),
  accessToken: text("access_token"),
  refreshToken: text("refresh_token"),
  idToken: text("id_token"),
  accessTokenExpiresAt: integer("access_token_expires_at", { mode: "timestamp" }),
  refreshTokenExpiresAt: integer("refresh_token_expires_at", { mode: "timestamp" }),
  scope: text("scope"),
  password: text("password"),
  createdAt: integer("created_at", { mode: "timestamp" }).notNull(),
  updatedAt: integer("updated_at", { mode: "timestamp" }).notNull(),
});

export const verification = sqliteTable("verification", {
  id: text("id").primaryKey(),
  identifier: text("identifier").notNull(),
  value: text("value").notNull(),
  expiresAt: integer("expires_at", { mode: "timestamp" }).notNull(),
  createdAt: integer("created_at", { mode: "timestamp" }),
  updatedAt: integer("updated_at", { mode: "timestamp" }),
});

/** テナント。v1 ではコンテンツ側に org_id を持たず、アクセス制御だけを組織に寄せる。 */
export const organizations = sqliteTable("organizations", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  description: text("description"),
  inviteCode: text("invite_code").notNull().unique(),
  createdBy: text("created_by")
    .notNull()
    .references(() => user.id),
  createdAt: integer("created_at", { mode: "timestamp" }).notNull(),
  updatedAt: integer("updated_at", { mode: "timestamp" }).notNull(),
});

/** Admin が自由に作る役職。permissions は PERMISSION_KEYS の JSON 配列。 */
export const organizationRoles = sqliteTable(
  "organization_roles",
  {
    id: text("id").primaryKey(),
    orgId: text("org_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    permissions: text("permissions").notNull().default("[]"),
    position: integer("position").notNull().default(0),
    /** 組織作成時に作る Admin 役職。全権限 + 組織管理を持ち、編集・削除できない。 */
    isAdmin: integer("is_admin", { mode: "boolean" }).notNull().default(false),
    createdAt: integer("created_at", { mode: "timestamp" }).notNull(),
    updatedAt: integer("updated_at", { mode: "timestamp" }).notNull(),
  },
  (table) => [
    index("organization_roles_org_idx").on(table.orgId, table.position),
    uniqueIndex("organization_roles_admin_unique")
      .on(table.orgId)
      .where(sql`${table.isAdmin} = 1`),
  ],
);

/**
 * 組織への参加。status が active のときだけ権限を持つ。
 * role_id が null の行は Guest 扱い (承認待ちなど)。
 */
export const organizationMembers = sqliteTable(
  "organization_members",
  {
    orgId: text("org_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    roleId: text("role_id").references(() => organizationRoles.id, { onDelete: "set null" }),
    status: text("status", { enum: ["pending", "active", "suspended"] })
      .notNull()
      .default("pending"),
    createdAt: integer("created_at", { mode: "timestamp" }).notNull(),
    updatedAt: integer("updated_at", { mode: "timestamp" }).notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.orgId, table.userId] }),
    index("organization_members_user_idx").on(table.userId, table.status),
    index("organization_members_org_idx").on(table.orgId, table.status),
  ],
);

export const decisions = sqliteTable("decisions", {
  id: text("id").primaryKey(),
  title: text("title").notNull(),
  body: text("body").notNull().default(""),
  decidedAt: text("decided_at").notNull(),
  pinned: integer("pinned", { mode: "boolean" }).notNull().default(false),
  labels: text("labels").notNull().default("[]"),
  groupId: text("group_id"),
  /** 所属組織。group_id が NULL の旧行も組織に閉じるために持つ。 */
  orgId: text("org_id").notNull().default("org-default"),
  createdBy: text("created_by")
    .notNull()
    .references(() => user.id),
  createdAt: integer("created_at", { mode: "timestamp" }).notNull(),
  updatedAt: integer("updated_at", { mode: "timestamp" }).notNull(),
  deletedAt: integer("deleted_at", { mode: "timestamp" }),
});

export const events = sqliteTable("events", {
  id: text("id").primaryKey(),
  title: text("title").notNull(),
  startsAt: text("starts_at").notNull(),
  endsAt: text("ends_at"),
  location: text("location"),
  description: text("description"),
  labels: text("labels").notNull().default("[]"),
  groupId: text("group_id"),
  orgId: text("org_id").notNull().default("org-default"),
  createdBy: text("created_by")
    .notNull()
    .references(() => user.id),
  createdAt: integer("created_at", { mode: "timestamp" }).notNull(),
  updatedAt: integer("updated_at", { mode: "timestamp" }).notNull(),
  deletedAt: integer("deleted_at", { mode: "timestamp" }),
});

export const attendance = sqliteTable(
  "attendance",
  {
    eventId: text("event_id")
      .notNull()
      .references(() => events.id, { onDelete: "cascade" }),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    status: text("status", { enum: ["yes", "no", "maybe"] }).notNull(),
    comment: text("comment"),
    updatedAt: integer("updated_at", { mode: "timestamp" }).notNull(),
  },
  (table) => [primaryKey({ columns: [table.eventId, table.userId] })],
);

export const minutes = sqliteTable("minutes", {
  id: text("id").primaryKey(),
  title: text("title").notNull(),
  heldAt: text("held_at").notNull(),
  eventId: text("event_id").references(() => events.id),
  bodyMarkdown: text("body_markdown").notNull().default(""),
  url: text("url"),
  sourceFileKey: text("source_file_key"),
  groupId: text("group_id"),
  orgId: text("org_id").notNull().default("org-default"),
  createdBy: text("created_by")
    .notNull()
    .references(() => user.id),
  createdAt: integer("created_at", { mode: "timestamp" }).notNull(),
  updatedAt: integer("updated_at", { mode: "timestamp" }).notNull(),
  deletedAt: integer("deleted_at", { mode: "timestamp" }),
});

export const attachments = sqliteTable("attachments", {
  id: text("id").primaryKey(),
  r2Key: text("r2_key").notNull(),
  filename: text("filename").notNull(),
  contentType: text("content_type").notNull(),
  size: integer("size").notNull(),
  labels: text("labels").notNull().default("[]"),
  suggestedLabels: text("suggested_labels").notNull().default("[]"),
  bodyMarkdown: text("body_markdown"),
  status: text("status").notNull().default("todo"),
  url: text("url"),
  position: integer("position").notNull().default(0),
  groupId: text("group_id"),
  orgId: text("org_id").notNull().default("org-default"),
  uploadedBy: text("uploaded_by")
    .notNull()
    .references(() => user.id),
  createdAt: integer("created_at", { mode: "timestamp" }).notNull(),
  updatedAt: integer("updated_at", { mode: "timestamp" }),
  deletedAt: integer("deleted_at", { mode: "timestamp" }),
  indexedAt: integer("indexed_at", { mode: "timestamp" }),
});

export const fileChunks = sqliteTable(
  "file_chunks",
  {
    id: text("id").primaryKey(),
    fileId: text("file_id")
      .notNull()
      .references(() => attachments.id, { onDelete: "cascade" }),
    groupId: text("group_id"),
    orgId: text("org_id").notNull().default("org-default"),
    chunkIndex: integer("chunk_index").notNull(),
    text: text("text").notNull(),
    charCount: integer("char_count").notNull(),
    kind: text("kind", { enum: ["body", "metadata"] }).notNull().default("body"),
    createdAt: integer("created_at", { mode: "timestamp" }).notNull(),
  },
  (table) => [
    uniqueIndex("file_chunks_file_chunk_idx").on(table.fileId, table.chunkIndex),
    index("file_chunks_file_idx").on(table.fileId),
    index("file_chunks_group_idx").on(table.groupId),
  ],
);

export const searchCache = sqliteTable(
  "search_cache",
  {
    key: text("key").primaryKey(),
    groupId: text("group_id"),
    payload: text("payload").notNull(),
    createdAt: integer("created_at", { mode: "timestamp" }).notNull(),
  },
  (table) => [
    index("search_cache_group_idx").on(table.groupId),
    index("search_cache_created_idx").on(table.createdAt),
  ],
);

export const surveys = sqliteTable(
  "surveys",
  {
    id: text("id").primaryKey(),
    title: text("title").notNull(),
    fileName: text("file_name").notNull(),
    rowCount: integer("row_count").notNull(),
    columns: text("columns").notNull().default("[]"),
    columnLabels: text("column_labels").notNull().default("[]"),
    r2Key: text("r2_key").notNull(),
    groupId: text("group_id"),
    orgId: text("org_id").notNull().default("org-default"),
    createdBy: text("created_by")
      .notNull()
      .references(() => user.id),
    createdAt: integer("created_at", { mode: "timestamp" }).notNull(),
    deletedAt: integer("deleted_at", { mode: "timestamp" }),
  },
  (table) => [index("surveys_group_idx").on(table.groupId)],
);

export const surveyAnalyses = sqliteTable(
  "survey_analyses",
  {
    id: text("id").primaryKey(),
    surveyId: text("survey_id")
      .notNull()
      .references(() => surveys.id),
    title: text("title").notNull(),
    memo: text("memo").notNull().default(""),
    filters: text("filters").notNull().default("[]"),
    labels: text("labels").notNull().default("[]"),
    createdBy: text("created_by")
      .notNull()
      .references(() => user.id),
    createdAt: integer("created_at", { mode: "timestamp" }).notNull(),
    updatedAt: integer("updated_at", { mode: "timestamp" }).notNull(),
  },
  (table) => [index("survey_analyses_survey_idx").on(table.surveyId)],
);

export const tallyConnections = sqliteTable("tally_connections", {
  userId: text("user_id")
    .primaryKey()
    .references(() => user.id, { onDelete: "cascade" }),
  apiKey: text("api_key").notNull(),
  formId: text("form_id").notNull(),
  createdAt: integer("created_at", { mode: "timestamp" }).notNull(),
  updatedAt: integer("updated_at", { mode: "timestamp" }).notNull(),
});

export const tallySnapshots = sqliteTable(
  "tally_snapshots",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    formId: text("form_id").notNull(),
    fetchedAt: integer("fetched_at", { mode: "timestamp" }).notNull(),
    payload: text("payload").notNull(),
  },
  (table) => [index("tally_snapshots_user_idx").on(table.userId)],
);

/** Google カレンダー連携。アカウントごとに OAuth トークンを保持する。 */
export const calendarConnections = sqliteTable("calendar_connections", {
  userId: text("user_id")
    .primaryKey()
    .references(() => user.id, { onDelete: "cascade" }),
  googleEmail: text("google_email"),
  accessToken: text("access_token").notNull(),
  refreshToken: text("refresh_token").notNull(),
  /** アクセストークンの失効日時 (エポック ms)。 */
  expiresAt: integer("expires_at").notNull(),
  syncedAt: integer("synced_at", { mode: "timestamp" }),
  createdAt: integer("created_at", { mode: "timestamp" }).notNull(),
  updatedAt: integer("updated_at", { mode: "timestamp" }).notNull(),
});

/**
 * ICS フィードの購読トークン。Google OAuth を使わず、カレンダーに URL を追加する。
 * URL を再表示するため平文で保存する。再生成で旧トークンは失効する。
 */
export const calendarFeedTokens = sqliteTable("calendar_feed_tokens", {
  userId: text("user_id")
    .primaryKey()
    .references(() => user.id, { onDelete: "cascade" }),
  token: text("token").notNull().unique(),
  createdAt: integer("created_at", { mode: "timestamp" }).notNull(),
  updatedAt: integer("updated_at", { mode: "timestamp" }).notNull(),
});

export const surveyFeedback = sqliteTable(
  "survey_feedback",
  {
    id: text("id").primaryKey(),
    surveyId: text("survey_id")
      .notNull()
      .references(() => surveys.id),
    columnName: text("column_name").notNull(),
    cardKey: text("card_key").notNull(),
    status: text("status", { enum: ["confirmed", "dismissed"] }).notNull(),
    reason: text("reason"),
    createdBy: text("created_by")
      .notNull()
      .references(() => user.id),
    createdAt: integer("created_at", { mode: "timestamp" }).notNull(),
    updatedAt: integer("updated_at", { mode: "timestamp" }).notNull(),
  },
  (table) => [uniqueIndex("survey_feedback_unique").on(
    table.surveyId,
    table.columnName,
    table.cardKey,
    table.createdBy,
  )],
);

/** 外部 LLM 操作用の個人 API トークン。ハッシュのみ保存し、平文は発行時に一度だけ返す。 */
export const userApiTokens = sqliteTable(
  "user_api_tokens",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    tokenHash: text("token_hash").notNull(),
    createdAt: integer("created_at", { mode: "timestamp" }).notNull(),
    lastUsedAt: integer("last_used_at", { mode: "timestamp" }),
  },
  (table) => [index("user_api_tokens_user_idx").on(table.userId)],
);

/** Web Push の購読情報。端末ごとに 1 行。解除済み (404/410) は削除する。 */
export const pushSubscriptions = sqliteTable(
  "push_subscriptions",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    endpoint: text("endpoint").notNull(),
    p256dh: text("p256dh").notNull(),
    auth: text("auth").notNull(),
    createdAt: integer("created_at", { mode: "timestamp" }).notNull(),
  },
  (table) => [
    uniqueIndex("push_subscriptions_endpoint_idx").on(table.endpoint),
    index("push_subscriptions_user_idx").on(table.userId),
  ],
);

export const notifications = sqliteTable("notifications", {
  id: text("id").primaryKey(),
  userId: text("user_id")
    .notNull()
    .references(() => user.id, { onDelete: "cascade" }),
  type: text("type").notNull(),
  payload: text("payload").notNull(),
  readAt: integer("read_at", { mode: "timestamp" }),
  createdAt: integer("created_at", { mode: "timestamp" }).notNull(),
});

export const auditLogs = sqliteTable("audit_logs", {
  id: text("id").primaryKey(),
  actorId: text("actor_id")
    .notNull()
    .references(() => user.id),
  action: text("action").notNull(),
  entityType: text("entity_type").notNull(),
  entityId: text("entity_id").notNull(),
  before: text("before"),
  after: text("after"),
  createdAt: integer("created_at", { mode: "timestamp" }).notNull(),
});

export const tasks = sqliteTable("tasks", {
  id: text("id").primaryKey(),
  title: text("title").notNull(),
  description: text("description"),
  status: text("status", { enum: TASK_STATUSES }).notNull().default("todo"),
  priority: text("priority", { enum: PRIORITIES }).notNull().default("medium"),
  dueDate: text("due_date"),
  position: real("position").notNull(),
  labels: text("labels").notNull().default("[]"),
  /** 担当者のワイルドカード (JSON 配列: "all"|"owner"|"admin"|"member")。読み出し時に展開する。 */
  assigneeSelectors: text("assignee_selectors").notNull().default("[]"),
  /** 繰り返し: none / daily / weekly / monthly。完了時に次回を作る。 */
  recurrence: text("recurrence", { enum: ["none", "daily", "weekly", "monthly"] })
    .notNull()
    .default("none"),
  recurrenceUntil: text("recurrence_until"),
  /** 生成された回のシリーズ ID (元タスクの ID)。(series_id, due_date) で一意。 */
  recurrenceSeriesId: text("recurrence_series_id"),
  groupId: text("group_id"),
  orgId: text("org_id").notNull().default("org-default"),
  createdBy: text("created_by")
    .notNull()
    .references(() => user.id),
  createdAt: integer("created_at", { mode: "timestamp" }).notNull(),
  updatedAt: integer("updated_at", { mode: "timestamp" }).notNull(),
  deletedAt: integer("deleted_at", { mode: "timestamp" }),
}, (table) => [
  uniqueIndex("tasks_recurrence_unique").on(table.recurrenceSeriesId, table.dueDate),
]);

export const taskAssignees = sqliteTable(
  "task_assignees",
  {
    taskId: text("task_id")
      .notNull()
      .references(() => tasks.id, { onDelete: "cascade" }),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
  },
  (table) => [
    primaryKey({ columns: [table.taskId, table.userId] }),
    index("task_assignees_user_idx").on(table.userId),
  ],
);

export const groups = sqliteTable("groups", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  description: text("description"),
  /** 所属組織。グループは 1 組織にのみ属する。 */
  orgId: text("org_id").notNull().default("org-default"),
  position: integer("position").notNull().default(0),
  /** 全員に公開 (未所属でも一覧に出て閲覧できる) グループかどうか。 */
  isPublic: integer("is_public", { mode: "boolean" }).notNull().default(false),
  /** グループの招待コード。コードを知っている組織メンバーが自分で参加できる。 */
  inviteCode: text("invite_code"),
  createdAt: integer("created_at", { mode: "timestamp" }).notNull(),
  updatedAt: integer("updated_at", { mode: "timestamp" }).notNull(),
});

export const groupMemberLevels = sqliteTable(
  "group_member_levels",
  {
    groupId: text("group_id")
      .notNull()
      .references(() => groups.id, { onDelete: "cascade" }),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    level: text("level", { enum: ["view", "edit", "manage"] }).notNull().default("edit"),
  },
  (table) => [primaryKey({ columns: [table.groupId, table.userId] })],
);

/** グループへの所属だけを持つ。役職は組織の organization_roles に集約した。 */
export const groupMembers = sqliteTable(
  "group_members",
  {
    groupId: text("group_id")
      .notNull()
      .references(() => groups.id, { onDelete: "cascade" }),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
  },
  (table) => [primaryKey({ columns: [table.groupId, table.userId] })],
);

export const news = sqliteTable("news", {
  id: text("id").primaryKey(),
  title: text("title").notNull(),
  body: text("body").notNull().default(""),
  orgId: text("org_id").notNull().default("org-default"),
  createdBy: text("created_by")
    .notNull()
    .references(() => user.id),
  createdAt: integer("created_at", { mode: "timestamp" }).notNull(),
  updatedAt: integer("updated_at", { mode: "timestamp" }).notNull(),
  deletedAt: integer("deleted_at", { mode: "timestamp" }),
});

/**
 * 汎用コメント。対象 (task / decision / minute / attachment) とグループを
 * 持たせ、閲覧権限を対象側と揃える。本文中の `@表示名` は mentions に解決して保存する。
 */
export const comments = sqliteTable(
  "comments",
  {
    id: text("id").primaryKey(),
    targetType: text("target_type", { enum: COMMENT_TARGET_TYPES }).notNull(),
    targetId: text("target_id").notNull(),
    groupId: text("group_id"),
    orgId: text("org_id").notNull().default("org-default"),
    body: text("body").notNull(),
    /** メンションされたユーザー ID の JSON 配列。 */
    mentions: text("mentions").notNull().default("[]"),
    createdBy: text("created_by")
      .notNull()
      .references(() => user.id),
    createdAt: integer("created_at", { mode: "timestamp" }).notNull(),
    updatedAt: integer("updated_at", { mode: "timestamp" }).notNull(),
    deletedAt: integer("deleted_at", { mode: "timestamp" }),
  },
  (table) => [
    index("comments_target_idx").on(table.targetType, table.targetId, table.createdAt),
    index("comments_group_idx").on(table.groupId),
  ],
);

export const commentReactions = sqliteTable(
  "comment_reactions",
  {
    commentId: text("comment_id")
      .notNull()
      .references(() => comments.id, { onDelete: "cascade" }),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    emoji: text("emoji").notNull(),
  },
  (table) => [primaryKey({ columns: [table.commentId, table.userId, table.emoji] })],
);

/** タスクのチェックリスト (Trello の checklist / Asana のサブタスク相当)。 */
export const taskChecklistItems = sqliteTable(
  "task_checklist_items",
  {
    id: text("id").primaryKey(),
    taskId: text("task_id")
      .notNull()
      .references(() => tasks.id, { onDelete: "cascade" }),
    text: text("text").notNull(),
    done: integer("done", { mode: "boolean" }).notNull().default(false),
    position: real("position").notNull().default(0),
    createdAt: integer("created_at", { mode: "timestamp" }).notNull(),
  },
  (table) => [index("task_checklist_task_idx").on(table.taskId, table.position)],
);

/** タスクの依存関係。task_id が depends_on_task_id を待つ (表示・警告のみ)。 */
export const taskDependencies = sqliteTable(
  "task_dependencies",
  {
    taskId: text("task_id")
      .notNull()
      .references(() => tasks.id, { onDelete: "cascade" }),
    dependsOnTaskId: text("depends_on_task_id")
      .notNull()
      .references(() => tasks.id, { onDelete: "cascade" }),
    createdAt: integer("created_at", { mode: "timestamp" }).notNull(),
    createdBy: text("created_by")
      .notNull()
      .references(() => user.id),
  },
  (table) => [
    primaryKey({ columns: [table.taskId, table.dependsOnTaskId] }),
    index("task_dependencies_depends_on_idx").on(table.dependsOnTaskId),
  ],
);


/** グループのテンプレート (タスク・決定事項・議事録)。payload は kind ごとの JSON。 */
export const templates = sqliteTable(
  "templates",
  {
    id: text("id").primaryKey(),
    groupId: text("group_id").notNull(),
    kind: text("kind", { enum: ["task", "decision", "minute"] }).notNull(),
    name: text("name").notNull(),
    payload: text("payload").notNull().default("{}"),
    createdBy: text("created_by")
      .notNull()
      .references(() => user.id),
    createdAt: integer("created_at", { mode: "timestamp" }).notNull(),
    updatedAt: integer("updated_at", { mode: "timestamp" }).notNull(),
    deletedAt: integer("deleted_at", { mode: "timestamp" }),
  },
  (table) => [index("templates_group_idx").on(table.groupId, table.kind)],
);

/** タスクの自動化ルール。trigger/actions は JSON。 */
export const automationRules = sqliteTable(
  "automation_rules",
  {
    id: text("id").primaryKey(),
    groupId: text("group_id").notNull(),
    name: text("name").notNull(),
    enabled: integer("enabled", { mode: "boolean" }).notNull().default(true),
    triggerType: text("trigger_type", {
      enum: ["task.created", "task.status_changed"],
    }).notNull(),
    triggerConfig: text("trigger_config").notNull().default("{}"),
    actions: text("actions").notNull().default("[]"),
    /** 同一グループ内の評価順 (昇順)。同一フィールドへの複数アクションは後勝ち。 */
    position: integer("position").notNull().default(0),
    createdBy: text("created_by")
      .notNull()
      .references(() => user.id),
    createdAt: integer("created_at", { mode: "timestamp" }).notNull(),
    updatedAt: integer("updated_at", { mode: "timestamp" }).notNull(),
    deletedAt: integer("deleted_at", { mode: "timestamp" }),
  },
  (table) => [index("automation_rules_group_idx").on(table.groupId, table.enabled)],
);

/** ボードの保存ビュー。shared = 1 はグループ共有、0 は個人用。 */
export const savedViews = sqliteTable(
  "saved_views",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    groupId: text("group_id").notNull(),
    name: text("name").notNull(),
    config: text("config").notNull().default("{}"),
    shared: integer("shared", { mode: "boolean" }).notNull().default(false),
    createdBy: text("created_by")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    createdAt: integer("created_at", { mode: "timestamp" }).notNull(),
    updatedAt: integer("updated_at", { mode: "timestamp" }).notNull(),
  },
  (table) => [
    uniqueIndex("saved_views_personal_unique")
      .on(table.userId, table.groupId, table.name)
      .where(sql`${table.shared} = 0`),
    uniqueIndex("saved_views_shared_unique")
      .on(table.groupId, table.name)
      .where(sql`${table.shared} = 1`),
    index("saved_views_group_idx").on(table.groupId),
  ],
);

/**
 * サインアップファネル (issue #29)。外部 SaaS に送らず、この 4 段階だけを D1 に残す。
 * subject_id は匿名 cookie の id またはユーザー id で、expires_at 経過後に NULL にする。
 */
export const funnelEvents = sqliteTable(
  "funnel_events",
  {
    id: text("id").primaryKey(),
    eventKey: text("event_key", { enum: FUNNEL_STAGES }).notNull(),
    createdAt: integer("created_at", { mode: "timestamp" }).notNull(),
    subjectId: text("subject_id"),
    orgId: text("org_id"),
    referrer: text("referrer"),
    expiresAt: integer("expires_at", { mode: "timestamp" }).notNull(),
  },
  (table) => [
    index("funnel_events_key_created_idx").on(table.eventKey, table.createdAt),
    uniqueIndex("funnel_events_subject_unique")
      .on(table.eventKey, table.subjectId)
      .where(sql`${table.subjectId} is not null`),
  ],
);
