import type { Bindings } from "./types";

/**
 * mutation の fan-out イベント。配信範囲 (scope) の指定は必須で、
 * 受信側はスコープ外のメタデータを一切受け取らない。
 * - groupId: そのグループの承認済みメンバーの接続だけに配信。
 *   null (グループに属さない旧データ) は配信先が無いため送らない
 * - userId: 特定ユーザーの接続だけに配信 (例: user エンティティ)
 * - global: 全アプリユーザーに配信 (例: 全体配信のお知らせ)
 */
export type RealtimeEvent = {
  entity: string;
  id: string;
  action: "create" | "update" | "delete" | "rollback";
} & ({ groupId: string | null } | { userId: string } | { global: true });

/** Fan out a mutation to connected clients. A missing DO must not fail the write. */
export async function broadcast(env: Bindings, event: RealtimeEvent) {
  if (!env.TEAM_ROOM) return;
  // groupId=null は誰にも届けない (DO 側もスコープ無しとして 400 にする fail-safe)。
  if ("groupId" in event && event.groupId === null) return;
  try {
    const room = env.TEAM_ROOM.get(env.TEAM_ROOM.idFromName("team"));
    await room.fetch("https://team-room/broadcast", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(event),
    });
  } catch (error) {
    console.error(JSON.stringify({ event: "broadcast_failed", message: String(error) }));
  }
}
