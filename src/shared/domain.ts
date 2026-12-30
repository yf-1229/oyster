import type { ColumnLabel } from "./labels";
import type { PermissionLevel } from "./permissions";
import type { GroupMemberStatus, TaskStatus } from "./tasks";

export const ATTENDANCE_STATUSES = ["yes", "no", "maybe"] as const;
export type AttendanceStatus = (typeof ATTENDANCE_STATUSES)[number];

export const ATTENDANCE_LABELS: Record<AttendanceStatus, string> = {
  yes: "出席",
  no: "欠席",
  maybe: "未定",
};

export const AUDIT_ENTITY_TYPES = [
  "task",
  "decision",
  "event",
  "attendance",
  "attachment",
  "survey",
  "surveyAnalysis",
  "minute",
  "user",
  "organization",
  "organizationMember",
  "organizationRole",
] as const;
export type AuditEntityType = (typeof AUDIT_ENTITY_TYPES)[number];

/**
 * 監査ログに記録できるすべての entity 種別。
 * AUDIT_ENTITY_TYPES (ロールバック可能) 以外は記録専用で、履歴からの
 * ロールバックはできない。owner 専用の管理者操作に使う。
 */
export const AUDIT_LOG_ENTITY_TYPES = [
  ...AUDIT_ENTITY_TYPES,
  "group",
  "groupMember",
  "permission",
  "apiToken",
  "calendarFeedToken",
  "comment",
  "checklist",
  "dependency",
  "template",
  "automation",
  "news",
] as const;
export type AuditLogEntityType = (typeof AUDIT_LOG_ENTITY_TYPES)[number];

/** 退会済みユーザーのメールアドレスの接尾辞 (到達不能・一意)。 */
export const DELETED_USER_EMAIL_SUFFIX = "@deleted.invalid";

export function deletedUserEmail(id: string) {
  return `deleted-${id}${DELETED_USER_EMAIL_SUFFIX}`;
}

export function isDeletedUserEmail(email: string) {
  return email.endsWith(DELETED_USER_EMAIL_SUFFIX);
}

export const EXPORT_TYPES = ["tasks", "decisions", "events", "minutes"] as const;
export type ExportType = (typeof EXPORT_TYPES)[number];

export const EXPORT_LABELS: Record<ExportType, string> = {
  tasks: "タスク",
  decisions: "決定事項",
  events: "イベント・出欠",
  minutes: "議事録",
};

export type Decision = {
  id: string;
  title: string;
  body: string;
  decidedAt: string;
  pinned: boolean;
  labels: string[];
  groupId: string | null;
  createdBy: string | null;
  createdAt: string;
  updatedAt: string;
  deletedAt: string | null;
};

export type Event = {
  id: string;
  title: string;
  startsAt: string;
  endsAt: string | null;
  location: string | null;
  description: string | null;
  labels: string[];
  groupId: string | null;
  createdBy: string | null;
  createdAt: string;
  updatedAt: string;
  deletedAt: string | null;
};

export type Attendance = {
  eventId: string;
  userId: string;
  status: AttendanceStatus;
  comment: string | null;
  updatedAt: string;
};

export type Minute = {
  id: string;
  title: string;
  heldAt: string;
  eventId: string | null;
  bodyMarkdown: string;
  url: string | null;
  sourceFileKey: string | null;
  groupId: string | null;
  createdBy: string | null;
  createdAt: string;
  updatedAt: string;
  deletedAt: string | null;
};

export type Attachment = {
  id: string;
  filename: string;
  contentType: string;
  size: number;
  labels: string[];
  suggestedLabels: string[];
  status: TaskStatus;
  url: string | null;
  position: number;
  groupId: string | null;
  editable: boolean;
  uploadedBy: string | null;
  createdAt: string;
  updatedAt: string | null;
  deletedAt: string | null;
};

export type AttachmentDetail = Attachment & {
  bodyMarkdown: string | null;
  /** 抽出時に上限で切り詰められた場合 true。既存レコードは undefined。 */
  bodyTruncated?: boolean;
};

export type Notification = {
  id: string;
  type: string;
  payload: Record<string, unknown>;
  readAt: string | null;
  createdAt: string;
};

export type AuditLog = {
  id: string;
  actorId: string;
  action: string;
  entityType: AuditLogEntityType;
  entityId: string;
  before: unknown;
  after: unknown;
  createdAt: string;
};

export type MemberSummary = {
  id: string;
  name: string;
  role: "owner" | "admin" | "member";
};

export type Group = {
  id: string;
  name: string;
  description: string | null;
  position: number;
  /** グループの招待コード。グループを管理できる人にだけ返る。 */
  inviteCode?: string | null;
  /** リクエストしたユーザーの参加状態。未所属は null。 */
  memberStatus?: GroupMemberStatus | null;
  /** リクエストしたユーザーが承認済みで所属しているか。 */
  isMember?: boolean;
};

/** グループのメンバー。段階 (level) と参加状態 (status) を持つ。 */
export type GroupMember = {
  userId: string;
  name: string;
  email: string;
  /** アカウントの立場。owner は運営、それ以外はゲスト。 */
  globalRole: "owner" | "guest";
  /** 表示中のユーザーの段階 (view / edit / manage)。 */
  level: PermissionLevel;
  status: GroupMemberStatus;
  /** 自分自身の行か (段階・除外の操作を出さない)。 */
  editable: boolean;
};

export type News = {
  id: string;
  title: string;
  body: string;
  createdBy: string | null;
  createdAt: string;
  updatedAt: string;
  deletedAt: string | null;
};

export type Survey = {
  id: string;
  title: string;
  fileName: string;
  columns: string[];
  columnLabels: ColumnLabel[];
  rowCount: number;
  groupId: string | null;
  createdBy: string | null;
  createdAt: string;
  deletedAt: string | null;
};

export type TallySnapshot = {
  id: string;
  formId: string;
  fetchedAt: string;
  payload: unknown;
};

export const SURVEY_FEEDBACK_STATUSES = ["confirmed", "dismissed"] as const;
export type SurveyFeedbackStatus = (typeof SURVEY_FEEDBACK_STATUSES)[number];

export const SURVEY_DISMISS_REASONS = ["outliers", "period", "wrong_label", "other"] as const;
export type SurveyDismissReason = (typeof SURVEY_DISMISS_REASONS)[number];

export const SURVEY_DISMISS_REASON_LABELS: Record<SurveyDismissReason, string> = {
  outliers: "外れ値込み",
  period: "期間が違う",
  wrong_label: "ラベル誤り",
  other: "その他",
};

export type SurveyFeedback = {
  id: string;
  surveyId: string;
  columnName: string;
  cardKey: string;
  status: SurveyFeedbackStatus;
  reason: SurveyDismissReason | null;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
};

/** まとめ機能: 条件とラベル時点の分析結果をメモ付きで保存したもの。 */
export type SurveyAnalysis = {
  id: string;
  surveyId: string;
  title: string;
  memo: string;
  /** 保存時の条件 (StudyFilter[] の JSON。型はクライアントで解釈する)。 */
  filters: unknown;
  labels: ColumnLabel[];
  createdBy: string;
  createdAt: string;
  updatedAt: string;
};
