import { eq } from "drizzle-orm";
import type { AppDb } from "./db/client";
import { pushSubscriptions } from "./db/schema";
import { encryptPayload, vapidAuthorization, type VapidKeys } from "./webpush";
import type { Bindings } from "./types";

type Db = AppDb;

export type PushMessage = {
  type: string;
  title: string;
  body?: string | null;
  url: string;
};

/** 通知種別のプッシュ通知向けコピー (クライアントのNotificationsDrawerと同じ文言)。 */
const PUSH_TITLES: Record<string, string> = {
  task_assigned: "担当に設定されました",
  task_due: "期限が今日です",
  task_due_changed: "期限が変更されました",
  task_overdue: "期限を過ぎています",
  task_recurred: "繰り返しタスクの次回が追加されました",
  news_posted: "お知らせが投稿されました",
  group_join_request: "グループへの参加リクエスト",
  group_join_approved: "グループへの参加が承認されました",
  comment_mention: "メンションされました",
  comment_posted: "コメントが投稿されました",
};

export function pushTitle(type: string): string {
  return PUSH_TITLES[type] ?? "通知";
}

/** VAPID 鍵が両方設定されているときだけ Web Push が有効。 */
export function vapidKeys(env: Bindings): VapidKeys | null {
  const publicKey = env.VAPID_PUBLIC_KEY?.trim();
  const privateKey = env.VAPID_PRIVATE_KEY?.trim();
  if (!publicKey || !privateKey) return null;
  let subject = env.VAPID_SUBJECT?.trim();
  if (!subject || !subject.startsWith("mailto:")) {
    let host = "localhost";
    try {
      host = new URL(env.BETTER_AUTH_URL).hostname;
    } catch {
      // BETTER_AUTH_URL が壊れている場合はフォールバックの連絡先を使う
    }
    subject = `mailto:noreply@${host}`;
  }
  return { publicKey, privateKey, subject };
}

export async function sendWebPush(
  keys: VapidKeys,
  endpoint: string,
  p256dh: string,
  auth: string,
  payload: unknown,
): Promise<Response> {
  const { body } = await encryptPayload(
    p256dh,
    auth,
    new TextEncoder().encode(JSON.stringify(payload)),
  );
  const authorization = await vapidAuthorization(keys, new URL(endpoint).origin);
  return fetch(endpoint, {
    method: "POST",
    // リダイレクトは追従しない。3xx は呼び出し側で失敗として扱う。
    redirect: "manual",
    headers: {
      Authorization: authorization,
      "Content-Encoding": "aes128gcm",
      "Content-Type": "application/octet-stream",
      TTL: "86400",
      Urgency: "normal",
    },
    body,
  });
}

/**
 * 対象ユーザーの全端末にプッシュ通知を送る。購読が切れていたら行を削除する。
 * ここでの失敗は呼び出し側に伝搬させない。
 */
export async function pushToUser(db: Db, env: Bindings, userId: string, message: PushMessage) {
  try {
    const keys = vapidKeys(env);
    if (!keys) return;
    const subs = await db
      .select()
      .from(pushSubscriptions)
      .where(eq(pushSubscriptions.userId, userId));
    if (subs.length === 0) return;
    const payload = {
      type: message.type,
      title: message.title,
      body: message.body ?? "",
      url: message.url,
    };
    await Promise.allSettled(
      subs.map(async (sub) => {
        try {
          const res = await sendWebPush(keys, sub.endpoint, sub.p256dh, sub.auth, payload);
          const gone = res.status === 404 || res.status === 410 || (res.status >= 300 && res.status < 400);
          if (gone) {
            await db.delete(pushSubscriptions).where(eq(pushSubscriptions.id, sub.id));
          }
        } catch {
          // ネットワーク障害でも他の端末への送信は続ける
        }
      }),
    );
  } catch {
    // 通知失敗で本体の処理を失敗させない
  }
}

/** 通知 payload (JSON 文字列) からプッシュ通知の内容を組み立てる。 */
export function pushMessageFromPayload(type: string, payload: Record<string, unknown>): PushMessage {
  const taskId = typeof payload.taskId === "string" ? payload.taskId : null;
  const groupId = typeof payload.groupId === "string" ? payload.groupId : null;
  const title = typeof payload.title === "string" ? payload.title : null;
  const explicitUrl = typeof payload.url === "string" ? payload.url : null;

  // コメントは対象へのディープリンクと、誰が何を書いたかを本文に出す。
  if (type.startsWith("comment_")) {
    const author = typeof payload.authorName === "string" ? payload.authorName : null;
    const preview = typeof payload.preview === "string" ? payload.preview : null;
    return {
      type,
      title: pushTitle(type),
      body: [author, preview].filter(Boolean).join(": ") || title,
      url: explicitUrl ?? "/home",
    };
  }

  return {
    type,
    title: pushTitle(type),
    body: title,
    url:
      explicitUrl ??
      (taskId
        ? groupId
          ? `/groups/${groupId}?task=${encodeURIComponent(taskId)}`
          : `/home?task=${encodeURIComponent(taskId)}`
        : "/home"),
  };
}
