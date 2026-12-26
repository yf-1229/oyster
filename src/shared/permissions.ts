/**
 * 権限キーと段階の共有定義。Worker とクライアントの両方から参照する。
 *
 * 実効権限はグループの段階 (view / edit / manage) だけで決まる。
 * お知らせは owner 専用、参加の承認とメンバー管理はグループの manage が持つ。
 */

export const PERMISSION_KEYS = [
  "task.create", "task.edit", "task.delete",
  "comment.create", "comment.delete",
  "decision.create", "decision.edit", "decision.delete",
  "event.create", "event.edit", "event.delete", "event.attend",
  "log.edit", "log.delete", "minute.extract",
  "file.upload", "file.edit", "file.delete",
  "goWithMe.search", "goWithMe.reindex", "goWithMe.label",
  "survey.import", "survey.delete", "survey.saveAnalysis",
  "export.run",
] as const;
export type PermissionKey = (typeof PERMISSION_KEYS)[number];

export const PERMISSION_LABELS: Record<PermissionKey, string> = {
  "task.create": "タスク作成",
  "task.edit": "タスク編集",
  "task.delete": "タスク削除",
  "comment.create": "コメント投稿",
  "comment.delete": "コメント削除",
  "decision.create": "決定事項作成",
  "decision.edit": "決定事項編集",
  "decision.delete": "決定事項削除",
  "event.create": "イベント作成",
  "event.edit": "イベント編集",
  "event.delete": "イベント削除",
  "event.attend": "出欠回答",
  "log.edit": "議事録編集",
  "log.delete": "議事録削除",
  "minute.extract": "議事録からAI抽出",
  "survey.import": "アンケート取り込み",
  "survey.delete": "アンケート削除",
  "survey.saveAnalysis": "アンケートまとめ保存",
  "file.upload": "ファイルアップロード",
  "file.edit": "ファイル編集",
  "file.delete": "ファイル削除",
  "goWithMe.search": "GoWithMe 検索",
  "goWithMe.reindex": "GoWithMe 再インデックス",
  "goWithMe.label": "GoWithMe ラベル候補",
  "export.run": "エクスポート実行",
};

export const PERMISSION_GROUPS: Array<{ label: string; keys: PermissionKey[] }> = [
  { label: "タスク", keys: ["task.create", "task.edit", "task.delete"] },
  { label: "コメント", keys: ["comment.create", "comment.delete"] },
  { label: "決定事項", keys: ["decision.create", "decision.edit", "decision.delete"] },
  { label: "イベント", keys: ["event.create", "event.edit", "event.delete", "event.attend"] },
  { label: "議事録", keys: ["log.edit", "log.delete", "minute.extract"] },
  { label: "アンケート", keys: ["survey.import", "survey.delete", "survey.saveAnalysis"] },
  { label: "ファイル", keys: ["file.upload", "file.edit", "file.delete"] },
  { label: "GoWithMe", keys: ["goWithMe.search", "goWithMe.reindex", "goWithMe.label"] },
  { label: "エクスポート", keys: ["export.run"] },
];

export const LEVELS = ["view", "edit", "manage"] as const;
export type PermissionLevel = (typeof LEVELS)[number];

export const LEVEL_LABELS: Record<PermissionLevel, string> = {
  view: "閲覧のみ",
  edit: "編集可",
  manage: "管理可",
};

const VIEW_PERMISSIONS: PermissionKey[] = ["event.attend", "goWithMe.search"];

export const LEVEL_PERMISSIONS: Record<PermissionLevel, PermissionKey[]> = {
  view: VIEW_PERMISSIONS,
  edit: [
    ...VIEW_PERMISSIONS,
    "task.create", "task.edit",
    "comment.create",
    "decision.create", "decision.edit",
    "event.create", "event.edit",
    "log.edit",
    "minute.extract",
    "file.upload", "file.edit",
    "survey.import", "survey.saveAnalysis",
  ],
  manage: [
    ...VIEW_PERMISSIONS,
    "task.create", "task.edit", "task.delete",
    "comment.create", "comment.delete",
    "decision.create", "decision.edit", "decision.delete",
    "event.create", "event.edit", "event.delete",
    "log.edit", "log.delete", "minute.extract",
    "file.upload", "file.edit", "file.delete",
    "survey.import", "survey.delete", "survey.saveAnalysis",
    "goWithMe.reindex", "goWithMe.label",
    "export.run",
  ],
};

export function levelAllows(level: PermissionLevel, key: PermissionKey): boolean {
  return LEVEL_PERMISSIONS[level].includes(key);
}

/**
 * 実効権限 = 段階の固定マップ。owner は全キー、段階が無い (未所属) なら空。
 * グループの manage はメンバー管理と承認も持つ (キーではなく canManageGroup で判定)。
 */
export function resolvePermissions(input: {
  role: "owner" | "guest";
  level?: PermissionLevel | null;
}): PermissionKey[] {
  const { role, level } = input;
  if (role === "owner") return [...PERMISSION_KEYS];
  if (!level) return [];
  return [...LEVEL_PERMISSIONS[level]];
}
