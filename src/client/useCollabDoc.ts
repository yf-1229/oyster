import * as Y from "yjs";
import { useCallback, useEffect, useRef, useState } from "react";
import { base64ToBytes, bytesToBase64 } from "../shared/base64";

export type CollabStatus = "connecting" | "ready" | "error";

/** サーバーが返す同期エラーの理由。画面の文言を分けるために持つ。 */
export type CollabErrorCode =
  | "forbidden"
  | "not_found"
  | "document_too_large"
  | "update_too_large"
  | "unknown";

export type CollabPeer = {
  userId: string;
  name: string;
  block: string | null;
  pos: number | null;
};

export type CollabSession = {
  userId: string;
  userName: string;
  status: CollabStatus;
  /** status が error のときの理由。 */
  error: CollabErrorCode | null;
  ydoc: Y.Doc | null;
  peers: CollabPeer[];
  sendCursor: (block: string | null, pos: number | null) => void;
};

/**
 * ドキュメント共同編集の WebSocket セッション。サーバー (TeamRoom DO) が Yjs の
 * 状態を管理し、ローカルの更新は差分だけ送信する。
 */
export function useCollabDoc({
  docId,
  userId,
  userName,
  enabled,
}: {
  docId: string | null;
  userId: string | null;
  userName: string | null;
  enabled: boolean;
}): CollabSession {
  const [status, setStatus] = useState<CollabStatus>("connecting");
  const [error, setError] = useState<CollabErrorCode | null>(null);
  const [ydoc, setYdoc] = useState<Y.Doc | null>(null);
  const [peers, setPeers] = useState<CollabPeer[]>([]);
  const socketRef = useRef<WebSocket | null>(null);
  const docRef = useRef<Y.Doc | null>(null);
  const cursorTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const pendingCursor = useRef<{ block: string | null; pos: number | null } | null>(null);

  const send = useCallback((payload: Record<string, unknown>) => {
    const socket = socketRef.current;
    if (socket && socket.readyState === WebSocket.OPEN) {
      socket.send(JSON.stringify(payload));
    }
  }, []);

  const sendCursor = useCallback(
    (block: string | null, pos: number | null) => {
      pendingCursor.current = { block, pos };
      if (cursorTimer.current) return;
      cursorTimer.current = setTimeout(() => {
        cursorTimer.current = undefined;
        const cursor = pendingCursor.current;
        if (!cursor || !docRef.current) return;
        send({ t: "cur", doc: docId, user: { id: userId, name: userName }, ...cursor });
      }, 150);
    },
    [docId, userId, userName, send],
  );

  useEffect(() => {
    if (!enabled || !docId || !userId) return;
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const doc = new Y.Doc();
    docRef.current = doc;
    setYdoc(doc);
    setStatus("connecting");
    setError(null);
    setPeers([]);

    // ローカルの変更だけを差分送信する。
    doc.on("update", (update: Uint8Array, origin: unknown) => {
      if (origin === "remote") return;
      send({ t: "upd", doc: docId, state: bytesToBase64(update), user: { id: userId, name: userName } });
    });

    function join() {
      send({ t: "join", doc: docId, user: { id: userId, name: userName } });
    }

    function connect() {
      const scheme = window.location.protocol === "https:" ? "wss" : "ws";
      const socket = new WebSocket(`${scheme}://${window.location.host}/api/ws`);
      socketRef.current = socket;
      let init = { chunks: [] as string[], total: 0 };

      socket.onopen = () => {
        init = { chunks: [], total: 0 };
        join();
      };
      socket.onmessage = (event) => {
        let parsed: Record<string, unknown>;
        try {
          parsed = JSON.parse(String(event.data)) as Record<string, unknown>;
        } catch {
          return;
        }
        if (parsed.t === "init" && parsed.doc === docId) {
          const total = Number(parsed.total ?? 1);
          const seq = Number(parsed.seq ?? 0);
          const state = String(parsed.state ?? "");
          init.total = total;
          init.chunks[seq] = state;
          if (init.chunks.filter(Boolean).length === total) {
            try {
              Y.applyUpdate(doc, base64ToBytes(init.chunks.join("")), "remote");
            } catch {
              setStatus("error");
              return;
            }
            init = { chunks: [], total: 0 };
            setStatus("ready");
          }
          return;
        }
        if (parsed.t === "upd" && parsed.doc === docId && typeof parsed.state === "string") {
          try {
            Y.applyUpdate(doc, base64ToBytes(parsed.state), "remote");
          } catch {
            // ignore malformed update
          }
          return;
        }
        if (parsed.t === "peers" && parsed.doc === docId) {
          setPeers((parsed.peers as CollabPeer[] | undefined) ?? []);
          return;
        }
        if (parsed.t === "rejoin") {
          join();
          return;
        }
        if (parsed.t === "error") {
          const code = typeof parsed.code === "string" ? parsed.code : "";
          const known: CollabErrorCode[] = [
            "forbidden",
            "not_found",
            "document_too_large",
            "update_too_large",
          ];
          setError(known.includes(code as CollabErrorCode) ? (code as CollabErrorCode) : "unknown");
          setStatus("error");
        }
      };
      socket.onclose = () => {
        if (stopped) return;
        setStatus("connecting");
        timer = setTimeout(connect, 1500);
      };
    }

    connect();
    return () => {
      stopped = true;
      if (timer) clearTimeout(timer);
      if (cursorTimer.current) clearTimeout(cursorTimer.current);
      socketRef.current?.close();
      socketRef.current = null;
      doc.destroy();
      if (docRef.current === doc) docRef.current = null;
      setYdoc(null);
    };
  }, [enabled, docId, userId, userName, send]);

  return {
    userId: userId ?? "",
    userName: userName ?? "",
    status,
    error,
    ydoc,
    peers,
    sendCursor,
  };
}
