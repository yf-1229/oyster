import { formatBytes, formatChars, MAX_BODY_CHARS, MAX_FILE_BYTES } from "../shared/limits";
import { ApiError } from "./api";

const FIELD_LABELS: Record<string, string> = {
  title: "タイトル",
  filename: "タイトル",
  body: "本文",
  bodyMarkdown: "本文",
  description: "説明",
  comment: "コメント",
  url: "URL",
  labels: "ラベル",
  location: "場所",
};

const MESSAGES: Record<string, string> = {
  file_too_large: `ファイルの上限は ${formatBytes(MAX_FILE_BYTES)} です`,
  unsupported_file_type: "実行ファイルはアップロードできません",
  content_type_mismatch: "画像として開けないファイルです",
  empty_file: "空のファイルです",
  invalid_url: "URL が正しくないか、許可されていない形式です",
  invalid_body: "入力内容を確認してください",
  rate_limited: "操作が多すぎます。少し待ってからやり直してください",
  upload_quota_exceeded: "24時間あたりのアップロード上限に達しました。時間をおいてからやり直してください",
  group_limit_reached: "作成できるグループ数の上限に達しました",
  invalid_csv: "CSVとして読み込めませんでした (ヘッダー行とデータ行が必要です)",
  csv_missing: "CSVの実体が見つかりません。削除済みの可能性があります",
  group_required: "グループを指定してください",
  invalid_assignee: "担当に選べないメンバーが含まれています。グループのメンバーから選び直してください",
  not_found: "対象が見つからないか、削除済みです。最新の状態を読み込み直してください",
  forbidden: "この操作をする権限がありません。グループの管理メンバーに確認してください",
  internal_error: "サーバーで問題が起きました。時間をおいてもう一度試してください",
  last_admin:
    "組織の最後の管理者は退出・退会できません。先に別の人を Admin にするか、組織設定から組織を削除してください",
  org_not_empty: "他のメンバーが残っているため削除できません。先にメンバーを退出させてください",
};

/** API エラーを画面に出せる日本語にする。未知のエラーは fallback。 */
export function describeError(error: unknown, fallback: string): string {
  if (!(error instanceof ApiError)) return fallback;

  const tooLong = error.issues.find((issue) => issue.message.includes("too_big"));
  if (tooLong) {
    const field = String(tooLong.path[0] ?? "");
    const label = FIELD_LABELS[field] ?? "入力";
    return `${label}が長すぎます（上限 ${formatChars(MAX_BODY_CHARS)} 程度）`;
  }

  const known = MESSAGES[error.code];
  if (known) return known;
  return fallback;
}
