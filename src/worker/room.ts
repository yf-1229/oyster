import * as Y from "yjs";
import { and, eq, inArray, isNull } from "drizzle-orm";
import { base64ToBytes, bytesToBase64 } from "../shared/base64";
import { markdownFromYdoc, ydocFromMarkdown } from "./collab";
import { recordAudit } from "./audit";
import { getDb } from "./db/client";
import { attachments, groupMembers, user as userTable } from "./db/schema";
import { canAccessGroup } from "./groups";
import { TEXT_LIMITS } from "../shared/limits";
import { can } from "./permissions";
import { broadcast, type RealtimeEvent } from "./realtime";
import type { Bindings } from "./types";

type Peer = { userId: string; name: string; block: string | null; pos: number | null };

type DocState = {
  ydoc: Y.Doc;
  groupId: string | null;
  r2Key: string | null;
  dirty: boolean;
  lastActorId: string | null;
  persisted: string;
};

type Session = {
  userId: string;
  name: string;
  docId: string | null;
  canEdit: boolean;
};

const PERSIST_DEBOUNCE_MS = 3000;
const INIT_CHUNK_CHARS = 400_000;
/** 1 回の Yjs 更新 (base64) の上限。壊れたクライアントが巨大な更新を送っても適用しない。 */
const MAX_UPDATE_CHARS = 1_000_000;
/** カーソル情報のブロック ID の上限。 */
const MAX_CURSOR_BLOCK_CHARS = 200;

function docIdOfAttachment(attachmentId: string) {
  return `file:${attachmentId}`;
}

function attachmentIdOfDoc(docId: string) {
  return docId.startsWith("file:") ? docId.slice("file:".length) : null;
}

/**
 * Single team room: mutation の fan-out に加え、ドキュメントのブロック単位共同編集
 * (Yjs) を仲介する。D1 は依然として真実の源で、DO は debounce して永続化する。
 */
export class TeamRoom {
  private readonly docs = new Map<string, DocState>();
  private readonly sessions = new Map<WebSocket, Session>();
  private readonly presence = new Map<string, Map<string, Peer>>();

  constructor(
    private readonly state: DurableObjectState,
    private readonly env: Bindings,
  ) {}

  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);

    if (url.pathname === "/broadcast" && request.method === "POST") {
      const event = (await request.json().catch(() => null)) as RealtimeEvent | null;
      if (!event || typeof event.entity !== "string" || typeof event.id !== "string") {
        return Response.json({ error: "invalid_event" }, { status: 400 });
      }
      // 配信範囲の指定が無いイベントは誰にも届けない (fail-safe)。
      const scoped =
        (typeof (event as { groupId?: unknown }).groupId === "string" &&
          (event as { groupId: string }).groupId) ||
        (typeof (event as { userId?: unknown }).userId === "string" &&
          (event as { userId: string }).userId) ||
        (event as { global?: unknown }).global === true;
      if (!scoped) {
        return Response.json({ error: "invalid_event" }, { status: 400 });
      }
      // 所属・段階・アカウント状態の変更は、開いているセッションの権限を無効化しうる。
      // join 時だけ検証していると除外後も本文を受信・編集し続けられるため、
      // このタイミングで全セッションを再検証する。
      if (event.entity === "permission" || event.entity === "group" || event.entity === "user") {
        await this.revalidateSessions();
      }
      // ペイロードは必要最小限 (entity / id / action のみ)。スコープ外の接続には送らない。
      const message = JSON.stringify({ t: "mutation", entity: event.entity, id: event.id, action: event.action });
      const targets = await this.broadcastTargets(event);
      let delivered = 0;
      for (const socket of targets) {
        try {
          socket.send(message);
          delivered += 1;
        } catch {
          socket.close(1011, "send_failed");
        }
      }
      return Response.json({ ok: true, clients: delivered });
    }

    if (request.headers.get("upgrade") !== "websocket") {
      return Response.json({ error: "upgrade_required" }, { status: 426 });
    }

    const pair = new WebSocketPair();
    const client = pair[0];
    const server = pair[1];
    const tags = ["u:anonymous"];
    try {
      const header = request.headers.get("x-collab-user");
      if (header) {
        const parsed = JSON.parse(header) as { id?: string; role?: string };
        if (parsed.id) tags[0] = `u:${parsed.id}`;
      }
    } catch {
      // fall through with anonymous tag
    }
    this.state.acceptWebSocket(server, tags);
    return new Response(null, { status: 101, webSocket: client });
  }

  async webSocketMessage(socket: WebSocket, message: string | ArrayBuffer) {
    if (typeof message !== "string") return;
    let parsed: Record<string, unknown>;
    try {
      parsed = JSON.parse(message) as Record<string, unknown>;
    } catch {
      return;
    }
    const type = parsed.t;
    const claimedUser = parsed.user as { id?: string; name?: string } | undefined;
    const userId = claimedUser?.id ?? null;
    if (!userId) return;
    if (!this.state.getWebSockets(`u:${userId}`).includes(socket)) return;
    const session = this.sessions.get(socket);

    if (type === "join") {
      const docId = typeof parsed.doc === "string" ? parsed.doc : null;
      if (!docId) return;
      const name = claimedUser?.name ?? "unknown";
      await this.join(socket, session, docId, userId, name);
      return;
    }
    if (!session) {
      this.send(socket, { t: "rejoin" });
      return;
    }
    if (type === "upd" && typeof parsed.doc === "string" && typeof parsed.state === "string") {
      if (!session.canEdit || session.docId !== parsed.doc) return;
      if (parsed.state.length > MAX_UPDATE_CHARS) {
        this.send(socket, { t: "error", doc: parsed.doc, code: "update_too_large" });
        return;
      }
      const doc = await this.ensureDoc(parsed.doc);
      if (!doc) return;
      try {
        Y.applyUpdate(doc.ydoc, base64ToBytes(parsed.state), "remote");
      } catch {
        return;
      }
      doc.dirty = true;
      doc.lastActorId = userId;
      this.schedulePersist();
      this.sendToDoc(parsed.doc, { t: "upd", doc: parsed.doc, state: parsed.state, from: userId }, socket);
      return;
    }
    if (type === "cur" && typeof parsed.doc === "string") {
      if (session.docId !== parsed.doc) return;
      const block =
        typeof parsed.block === "string" ? parsed.block.slice(0, MAX_CURSOR_BLOCK_CHARS) : null;
      const pos =
        typeof parsed.pos === "number" && Number.isFinite(parsed.pos)
          ? Math.max(0, Math.min(Math.floor(parsed.pos), 10_000_000))
          : null;
      this.setPresence(parsed.doc, {
        userId,
        name: claimedUser?.name ?? session.name,
        block,
        pos,
      });
      this.sendToDoc(parsed.doc, { t: "peers", doc: parsed.doc, peers: this.peersOf(parsed.doc) }, socket);
    }
  }

  async webSocketClose(socket: WebSocket, code: number, reason: string) {
    this.detach(socket);
    socket.close(code, reason);
  }

  webSocketError(socket: WebSocket) {
    this.detach(socket);
    socket.close(1011, "socket_error");
  }

  async alarm() {
    await this.persistAll();
  }

  /** 在席情報だけを外す (セッションの付け替え時)。 */
  private leaveDoc(session: Session) {
    if (!session.docId) return;
    const peers = this.presence.get(session.docId);
    if (!peers) return;
    peers.delete(session.userId);
    if (peers.size === 0) {
      this.presence.delete(session.docId);
    } else {
      this.sendToDoc(session.docId, { t: "peers", doc: session.docId, peers: this.peersOf(session.docId) }, null);
    }
  }

  private detach(socket: WebSocket) {
    const session = this.sessions.get(socket);
    this.sessions.delete(socket);
    if (!session?.docId) return;
    let remaining = 0;
    for (const other of this.sessions.values()) {
      if (other.docId === session.docId) remaining += 1;
    }
    let hasPresence = false;
    const peers = this.presence.get(session.docId);
    if (peers) {
      peers.delete(session.userId);
      hasPresence = peers.size > 0;
      if (!hasPresence) this.presence.delete(session.docId);
    }
    if (remaining === 0) {
      const docId = session.docId;
      void this.persist(docId).then(() => {
        let stillEmpty = true;
        for (const other of this.sessions.values()) {
          if (other.docId === docId) stillEmpty = false;
        }
        if (stillEmpty) this.docs.delete(docId);
      });
    } else if (hasPresence) {
      this.sendToDoc(
        session.docId,
        { t: "peers", doc: session.docId, peers: this.peersOf(session.docId) },
        null,
      );
    }
  }

  /**
   * イベントのスコープに合う接続だけを返す。ハンドシェイク時に付けた
   * `u:<userId>` タグで絞り込むため、所属していないグループのイベントは
   * 届かない。グループの所属は配信のたびに DB で引き直す (除外・脱退が
   * 即座に反映されるように)。
   */
  private async broadcastTargets(event: RealtimeEvent): Promise<WebSocket[]> {
    const e = event as { groupId?: string; userId?: string; global?: boolean };
    if (e.global === true) return this.state.getWebSockets();
    if (typeof e.userId === "string" && e.userId) return this.state.getWebSockets(`u:${e.userId}`);
    if (typeof e.groupId === "string" && e.groupId) {
      const db = getDb(this.env.DB);
      const rows = await db
        .select({ userId: groupMembers.userId })
        .from(groupMembers)
        .where(and(eq(groupMembers.groupId, e.groupId), eq(groupMembers.status, "active")));
      const sockets: WebSocket[] = [];
      const seen = new Set<WebSocket>();
      for (const row of rows) {
        for (const socket of this.state.getWebSockets(`u:${row.userId}`)) {
          if (!seen.has(socket)) {
            seen.add(socket);
            sockets.push(socket);
          }
        }
      }
      return sockets;
    }
    return [];
  }

  private send(socket: WebSocket, payload: Record<string, unknown>) {
    try {
      socket.send(JSON.stringify(payload));
    } catch {
      // ignore; close handler cleans up
    }
  }

  private sendToDoc(docId: string, payload: Record<string, unknown>, except: WebSocket | null) {
    for (const [socket, session] of this.sessions) {
      if (session.docId !== docId || socket === except) continue;
      this.send(socket, payload);
    }
  }

  private peersOf(docId: string): Peer[] {
    const peers = this.presence.get(docId);
    return peers ? [...peers.values()] : [];
  }

  private setPresence(docId: string, peer: Peer) {
    let peers = this.presence.get(docId);
    if (!peers) {
      peers = new Map();
      this.presence.set(docId, peers);
    }
    peers.set(peer.userId, peer);
  }

  private async join(
    socket: WebSocket,
    session: Session | undefined,
    docId: string,
    userId: string,
    name: string,
  ) {
    const meta = await this.loadDocMeta(docId);
    if (!meta) {
      this.send(socket, { t: "error", doc: docId, code: "not_found" });
      return;
    }
    const db = getDb(this.env.DB);
    // 立場はハンドシェイク時にサーバーが付けたタグから取る (クライアント申告は使わない)。
    const user = { id: userId, role: "guest" as const };
    // どのグループにも属さない旧データの文書は誰にも開かせない
    // (canAccessGroup は groupId=null を「誰でも可」としてしまうため、ここで弾く)。
    if (!meta.groupId) {
      this.send(socket, { t: "error", doc: docId, code: "forbidden" });
      return;
    }
    // 読み取り権限が無ければ本文を 1 バイトも送らない。編集可否だけで判断しない
    // (未所属のグループの添付 ID を知っていても、その文書は開けない)。
    if (!(await canAccessGroup(db, user, meta.groupId))) {
      this.send(socket, { t: "error", doc: docId, code: "forbidden" });
      return;
    }
    const editable = await can(db, user, meta.groupId, "file.edit");

    const doc = await this.ensureDoc(docId);
    if (!doc) {
      this.send(socket, { t: "error", doc: docId, code: "not_found" });
      return;
    }

    // 同じソケットが別の文書から移ってきたら、前の文書の在席を片付ける。
    if (session?.docId && session.docId !== docId) this.leaveDoc(session);

    this.sessions.set(socket, { userId, name, docId, canEdit: editable });
    this.setPresence(docId, { userId, name, block: null, pos: null });

    const state = bytesToBase64(Y.encodeStateAsUpdate(doc.ydoc));
    const total = Math.max(1, Math.ceil(state.length / INIT_CHUNK_CHARS));
    for (let i = 0; i < total; i += 1) {
      this.send(socket, {
        t: "init",
        doc: docId,
        seq: i,
        total,
        state: state.slice(i * INIT_CHUNK_CHARS, (i + 1) * INIT_CHUNK_CHARS),
      });
    }
    this.send(socket, { t: "peers", doc: docId, peers: this.peersOf(docId) });
    this.sendToDoc(docId, { t: "peers", doc: docId, peers: this.peersOf(docId) }, socket);
  }

  /**
   * 所属・段階・アカウント状態の変更後に、開いているセッションの権限を再検証する。
   * 失効したらその場で切断し、編集可否が変わっていたら反映する。
   */
  private async revalidateSessions() {
    const db = getDb(this.env.DB);
    for (const [socket, session] of [...this.sessions]) {
      if (!session.docId) continue;
      const doc = this.docs.get(session.docId);
      const groupId = doc?.groupId ?? null;
      const viewer = { id: session.userId, role: "guest" as const };
      // グループに属さない旧データの文書は誰にも開かせない (join と同じ判定)。
      let allowed = !!groupId;
      if (allowed) allowed = await canAccessGroup(db, viewer, groupId);
      if (allowed) {
        const [account] = await db
          .select({ status: userTable.status, emailVerified: userTable.emailVerified })
          .from(userTable)
          .where(eq(userTable.id, session.userId))
          .limit(1);
        allowed = !!account && account.status === "active" && account.emailVerified;
      }
      if (!allowed) {
        this.send(socket, { t: "error", doc: session.docId, code: "forbidden" });
        this.detach(socket);
        socket.close(1008, "forbidden");
        continue;
      }
      session.canEdit = await can(db, viewer, groupId, "file.edit");
    }
  }

  private async loadDocMeta(docId: string) {
    const attachmentId = attachmentIdOfDoc(docId);
    if (!attachmentId) return null;
    const db = getDb(this.env.DB);
    const [row] = await db
      .select({ groupId: attachments.groupId, r2Key: attachments.r2Key, bodyMarkdown: attachments.bodyMarkdown })
      .from(attachments)
      .where(and(eq(attachments.id, attachmentId), isNull(attachments.deletedAt)))
      .limit(1);
    if (!row) return null;
    return { groupId: row.groupId, r2Key: row.r2Key, bodyMarkdown: row.bodyMarkdown };
  }

  private async ensureDoc(docId: string): Promise<DocState | null> {
    const existing = this.docs.get(docId);
    if (existing) return existing;
    const meta = await this.loadDocMeta(docId);
    if (!meta) return null;
    const doc: DocState = {
      ydoc: ydocFromMarkdown(meta.bodyMarkdown ?? ""),
      groupId: meta.groupId,
      r2Key: meta.r2Key,
      dirty: false,
      lastActorId: null,
      persisted: meta.bodyMarkdown ?? "",
    };
    this.docs.set(docId, doc);
    return doc;
  }

  private schedulePersist() {
    void this.state.storage.setAlarm(Date.now() + PERSIST_DEBOUNCE_MS);
  }

  private async persistAll() {
    for (const docId of [...this.docs.keys()]) {
      await this.persist(docId);
    }
  }

  private async persist(docId: string) {
    const doc = this.docs.get(docId);
    if (!doc || !doc.dirty) return;
    const attachmentId = attachmentIdOfDoc(docId);
    if (!attachmentId) return;
    const markdown = markdownFromYdoc(doc.ydoc);
    if (markdown.length > TEXT_LIMITS.documentBody) {
      // HTTP からの保存と同じ上限。超えた本文は DB/R2 に書かず、画面にも知らせる。
      doc.dirty = false;
      console.error(
        JSON.stringify({ event: "collab_document_too_large", doc: docId, chars: markdown.length }),
      );
      this.sendToDoc(docId, { t: "error", doc: docId, code: "document_too_large" }, null);
      return;
    }
    if (markdown === doc.persisted) {
      doc.dirty = false;
      return;
    }
    const db = getDb(this.env.DB);
    const [before] = await db
      .select()
      .from(attachments)
      .where(eq(attachments.id, attachmentId))
      .limit(1);
    if (!before || before.deletedAt !== null) {
      doc.dirty = false;
      return;
    }
    const [after] = await db
      .update(attachments)
      .set({
        bodyMarkdown: markdown,
        size: new TextEncoder().encode(markdown).length,
        updatedAt: new Date(),
      })
      .where(and(eq(attachments.id, attachmentId), isNull(attachments.deletedAt)))
      .returning();
    if (!after) return;
    if (doc.r2Key) {
      try {
        await this.env.FILES.put(doc.r2Key, new TextEncoder().encode(markdown), {
          httpMetadata: { contentType: "text/markdown; charset=utf-8" },
        });
      } catch (error) {
        console.error(JSON.stringify({ event: "collab_r2_put_failed", message: String(error) }));
      }
    }
    await recordAudit(db, doc.lastActorId ?? "system", "update", "attachment", attachmentId, before, after);
    doc.persisted = markdown;
    doc.dirty = false;
    if (doc.groupId) {
      await broadcast(this.env, { entity: "attachment", id: attachmentId, action: "update", groupId: doc.groupId });
    }
  }
}
