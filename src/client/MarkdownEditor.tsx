import AddIcon from "@mui/icons-material/Add";
import CheckBoxOutlinedIcon from "@mui/icons-material/CheckBoxOutlined";
import CloudDoneOutlinedIcon from "@mui/icons-material/CloudDoneOutlined";
import CloudOffOutlinedIcon from "@mui/icons-material/CloudOffOutlined";
import CodeIcon from "@mui/icons-material/Code";
import FormatBoldIcon from "@mui/icons-material/FormatBold";
import FormatClearIcon from "@mui/icons-material/FormatClear";
import FormatItalicIcon from "@mui/icons-material/FormatItalic";
import FormatStrikethroughIcon from "@mui/icons-material/FormatStrikethrough";
import FormatQuoteIcon from "@mui/icons-material/FormatQuote";
import FormatListBulletedIcon from "@mui/icons-material/FormatListBulleted";
import FormatListNumberedIcon from "@mui/icons-material/FormatListNumbered";
import LinkIcon from "@mui/icons-material/Link";
import RedoIcon from "@mui/icons-material/Redo";
import TitleIcon from "@mui/icons-material/Title";
import UndoIcon from "@mui/icons-material/Undo";
import {
  Box,
  Button as MuiButton,
  Chip,
  IconButton,
  Menu,
  MenuItem,
  Popover,
  Stack,
  TextField,
  Tooltip,
  Typography,
} from "@mui/material";
import * as Y from "yjs";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  newBlockId,
  parseBlocks,
  serializeBlocks,
  toggleBlockChecked,
  type Block,
  type BlockType,
} from "../shared/docblocks";
import { tokenizeInline } from "../shared/inlinemarkdown";
import { blockFromYMap, clearBlockExtras, newYBlock, type BlockMap } from "../shared/yblocks";
import { useCollabDoc } from "./useCollabDoc";

const BLOCK_TYPES: Array<{ type: BlockType; label: string; icon: typeof TitleIcon }> = [
  { type: "paragraph", label: "テキスト", icon: TitleIcon },
  { type: "h1", label: "見出し1", icon: TitleIcon },
  { type: "h2", label: "見出し2", icon: TitleIcon },
  { type: "h3", label: "見出し3", icon: TitleIcon },
  { type: "bullet", label: "箇条書き", icon: FormatListBulletedIcon },
  { type: "number", label: "番号付き", icon: FormatListNumberedIcon },
  { type: "todo", label: "ToDo", icon: CheckBoxOutlinedIcon },
  { type: "quote", label: "引用", icon: FormatQuoteIcon },
  { type: "code", label: "コード", icon: CodeIcon },
];

const ICONS = Object.fromEntries(BLOCK_TYPES.map((item) => [item.type, item.icon])) as Record<
  BlockType,
  typeof TitleIcon
>;

const fontWeight: Record<BlockType, number> = {
  paragraph: 400,
  h1: 700,
  h2: 700,
  h3: 600,
  bullet: 400,
  number: 400,
  todo: 400,
  quote: 400,
  code: 400,
};

const fontSize: Record<BlockType, number> = {
  paragraph: 15,
  h1: 28,
  h2: 22,
  h3: 18,
  bullet: 15,
  number: 15,
  todo: 15,
  quote: 15,
  code: 13.5,
};

const PEER_COLORS = ["#e8590c", "#1098ad", "#5f3dc4", "#2f9e44", "#d6336c", "#8f5f00"];

function peerColor(userId: string) {
  let hash = 0;
  for (let i = 0; i < userId.length; i += 1) hash = (hash * 31 + userId.charCodeAt(i)) >>> 0;
  return PEER_COLORS[hash % PEER_COLORS.length];
}

/** old → new の差分を Y.Text に適用する。 */
function applyTextDiff(ytext: Y.Text, old: string, next: string) {
  let prefix = 0;
  while (prefix < old.length && prefix < next.length && old[prefix] === next[prefix]) prefix += 1;
  let suffix = 0;
  while (
    suffix < old.length - prefix &&
    suffix < next.length - prefix &&
    old[old.length - 1 - suffix] === next[next.length - 1 - suffix]
  )
    suffix += 1;
  const removed = old.length - prefix - suffix;
  if (removed > 0) ytext.delete(prefix, removed);
  const inserted = next.slice(prefix, next.length - suffix);
  if (inserted) ytext.insert(prefix, inserted);
}

/**
 * Notion 風のブロックエディタ。collab を渡すと TeamRoom DO 経由の
 * ブロック単位共同編集 (Yjs) になり、他ユーザーの変更と編集中の場所が見える。
 */
export function MarkdownEditor({
  value,
  onChange,
  placeholder = "書く…",
  minHeight = 320,
  maxLength,
  collab,
}: {
  value: string;
  onChange: (next: string) => void;
  placeholder?: string;
  minHeight?: number;
  maxLength?: number;
  collab?: { docId: string; userId: string; userName: string };
}) {
  const isCollab = !!collab;
  const session = useCollabDoc({
    docId: collab?.docId ?? null,
    userId: collab?.userId ?? null,
    userName: collab?.userName ?? null,
    enabled: isCollab,
  });
  const ydoc = session.ydoc;

  const [blocks, setBlocks] = useState<Block[]>(() => parseBlocks(value));
  const [focusId, setFocusId] = useState<string | null>(null);
  const [typeMenu, setTypeMenu] = useState<{ id: string; anchor: HTMLElement } | null>(null);
  const [addMenu, setAddMenu] = useState<{ index: number; anchor: HTMLElement } | null>(null);
  const [docLength, setDocLength] = useState(value.length);

  const past = useRef<string[]>([]);
  const future = useRef<string[]>([]);
  const lastEmitted = useRef(value);
  const [, force] = useState(0);
  const blocksRef = useRef(blocks);
  blocksRef.current = blocks;
  const textRefs = useRef(new Map<string, HTMLInputElement | HTMLTextAreaElement>());
  const restoreRef = useRef<{ id: string; start: number; end: number; old: string } | null>(null);
  const undoRef = useRef<Y.UndoManager | null>(null);
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;
  const maxLengthRef = useRef(maxLength);
  maxLengthRef.current = maxLength;

  // 外部から value が差し替わったときだけブロックを再構築する (非共同編集モード)。
  useEffect(() => {
    if (isCollab) return;
    if (value === lastEmitted.current) return;
    lastEmitted.current = value;
    past.current = [];
    future.current = [];
    setBlocks(parseBlocks(value));
    setDocLength(value.length);
    force((n) => n + 1);
  }, [value, isCollab]);

  // 共同編集: Yjs のドキュメントをブロック状態へ反映する。
  useEffect(() => {
    if (!isCollab || !ydoc) return;
    const array = ydoc.getArray<BlockMap>("blocks");
    const manager = new Y.UndoManager(ydoc, { captureTimeout: 400 });
    undoRef.current = manager;
    const rerender = () => force((n) => n + 1);
    for (const event of ["stack-item-added", "stack-item-popped", "stack-item-updated"] as const) {
      manager.on(event, rerender);
    }

    const refresh = (transaction: Y.Transaction) => {
      const active = document.activeElement as HTMLInputElement | HTMLTextAreaElement | null;
      const activeId = active?.getAttribute("data-block-id");
      if (
        activeId &&
        active &&
        document.contains(active) &&
        active.selectionStart !== null &&
        active.selectionEnd !== null
      ) {
        const current = blocksRef.current.find((block) => block.id === activeId);
        if (current) {
          restoreRef.current = {
            id: activeId,
            start: active.selectionStart,
            end: active.selectionEnd,
            old: current.text,
          };
        }
      }
      const next = array.map((map) => {
        const block = blockFromYMap(map);
        return { ...block, id: block.id || newBlockId() };
      });
      blocksRef.current = next;
      setBlocks(next);
      const serialized = serializeBlocks(next);
      setDocLength(serialized.length);
      lastEmitted.current = serialized;
      onChangeRef.current(serialized);
      if (transaction.origin === "remote") force((n) => n + 1);
    };

    ydoc.on("afterTransaction", refresh);
    setBlocks(array.map((map) => {
      const block = blockFromYMap(map);
      return { ...block, id: block.id || newBlockId() };
    }));
    setDocLength(serializeBlocks(array.map((map) => blockFromYMap(map))).length);
    return () => {
      ydoc.off("afterTransaction", refresh);
      manager.destroy();
      if (undoRef.current === manager) undoRef.current = null;
    };
  }, [isCollab, ydoc]);

  // リモート更新でテキストが差し替わってもキャレット位置を保つ。
  useEffect(() => {
    const pending = restoreRef.current;
    if (!pending) return;
    restoreRef.current = null;
    const element = textRefs.current.get(pending.id);
    if (!element || document.activeElement !== element) return;
    const block = blocksRef.current.find((item) => item.id === pending.id);
    if (!block) return;
    const next = block.text;
    let start = pending.start;
    let end = pending.end;
    if (next !== pending.old) {
      let prefix = 0;
      while (prefix < pending.old.length && prefix < next.length && pending.old[prefix] === next[prefix])
        prefix += 1;
      let suffix = 0;
      while (
        suffix < pending.old.length - prefix &&
        suffix < next.length - prefix &&
        pending.old[pending.old.length - 1 - suffix] === next[next.length - 1 - suffix]
      )
        suffix += 1;
      const delta = next.length - pending.old.length;
      const fix = (index: number) => {
        if (index <= prefix) return index;
        if (index >= pending.old.length - suffix) return index + delta;
        return prefix;
      };
      start = fix(start);
      end = fix(end);
    }
    try {
      element.setSelectionRange(Math.min(start, next.length), Math.min(end, next.length));
    } catch {
      // input 種別によっては対応しない
    }
  });

  const yarray = useCallback(() => ydoc?.getArray<BlockMap>("blocks") ?? null, [ydoc]);

  const emit = useCallback(
    (nextBlocks: Block[], record = true) => {
      const next = serializeBlocks(nextBlocks);
      if (maxLengthRef.current !== undefined && next.length > maxLengthRef.current) return;
      if (record) {
        past.current = [...past.current.slice(-99), lastEmitted.current];
        future.current = [];
      }
      lastEmitted.current = next;
      setBlocks(nextBlocks);
      setDocLength(next.length);
      onChangeRef.current(next);
    },
    [],
  );

  const updateText = useCallback(
    (id: string, text: string) => {
      if (!isCollab) {
        emit(blocksRef.current.map((block) => (block.id === id ? { ...block, text } : block)));
        return;
      }
      const array = yarray();
      if (!array) return;
      const index = array.toArray().findIndex((map) => map.get("id") === id);
      if (index < 0) return;
      const map = array.get(index);
      const ytext = map.get("text");
      if (!(ytext instanceof Y.Text)) return;
      const old = ytext.toString();
      if (old === text) return;
      const limit = maxLengthRef.current;
      if (limit !== undefined && docLength - old.length + text.length > limit) return;
      ydoc?.transact(() => applyTextDiff(ytext, old, text));
    },
    [isCollab, yarray, ydoc, docLength, emit],
  );

  const changeType = useCallback(
    (id: string, type: BlockType) => {
      // 種別を変えたら、前の種別の付加情報 (ToDo の完了・コードの言語) は引き継がない。
      if (!isCollab) {
        emit(
          blocksRef.current.map((block) =>
            block.id === id
              ? { ...block, type, checked: undefined, lang: undefined, fence: undefined, start: undefined }
              : block,
          ),
        );
        setFocusId(id);
        return;
      }
      const array = yarray();
      if (!array) return;
      const map = array.toArray().find((item) => item.get("id") === id);
      if (!map) return;
      ydoc?.transact(() => {
        map.set("type", type);
        clearBlockExtras(map);
      });
      setFocusId(id);
    },
    [isCollab, yarray, ydoc, emit],
  );

  const toggleChecked = useCallback(
    (id: string) => {
      if (!isCollab) {
        emit(toggleBlockChecked(blocksRef.current, id));
        return;
      }
      const array = yarray();
      if (!array) return;
      const map = array.toArray().find((item) => item.get("id") === id);
      if (!map) return;
      ydoc?.transact(() => map.set("checked", !blockFromYMap(map).checked));
    },
    [isCollab, yarray, ydoc, emit],
  );

  const addBlock = useCallback(
    (index: number, type: BlockType = "paragraph") => {
      if (!isCollab) {
        const block = { id: newBlockId(), type, text: "" };
        const next = [...blocksRef.current];
        next.splice(index, 0, block);
        emit(next);
        setFocusId(block.id);
        return;
      }
      const array = yarray();
      if (!array) return;
      const id = newBlockId();
      ydoc?.transact(() => array.insert(index, [newYBlock(type, id)]));
      setFocusId(id);
    },
    [isCollab, yarray, ydoc, emit],
  );

  const removeBlock = useCallback(
    (id: string) => {
      if (!isCollab) {
        if (blocksRef.current.length <= 1) {
          emit([{ id: newBlockId(), type: "paragraph", text: "" }]);
          return;
        }
        const index = blocksRef.current.findIndex((block) => block.id === id);
        const next = blocksRef.current.filter((block) => block.id !== id);
        emit(next);
        setFocusId(next[Math.max(0, index - 1)]?.id ?? null);
        return;
      }
      const array = yarray();
      if (!array) return;
      const index = array.toArray().findIndex((map) => map.get("id") === id);
      if (index < 0) return;
      if (array.length <= 1) {
        const fresh = newBlockId();
        ydoc?.transact(() => {
          array.delete(0, 1);
          array.insert(0, [newYBlock("paragraph", fresh)]);
        });
        setFocusId(fresh);
        return;
      }
      const previous = array.get(Math.max(0, index - 1));
      ydoc?.transact(() => array.delete(index, 1));
      setFocusId(String(previous.get("id") ?? null));
    },
    [isCollab, yarray, ydoc, emit],
  );

  const undo = useCallback(() => {
    if (isCollab) {
      undoRef.current?.undo();
      return;
    }
    const previous = past.current.pop();
    if (previous === undefined) return;
    future.current = [...future.current, lastEmitted.current];
    lastEmitted.current = previous;
    setBlocks(parseBlocks(previous));
    setDocLength(previous.length);
    onChangeRef.current(previous);
    force((n) => n + 1);
  }, [isCollab]);

  const redo = useCallback(() => {
    if (isCollab) {
      undoRef.current?.redo();
      return;
    }
    const next = future.current.pop();
    if (next === undefined) return;
    past.current = [...past.current, lastEmitted.current];
    lastEmitted.current = next;
    setBlocks(parseBlocks(next));
    setDocLength(next.length);
    onChangeRef.current(next);
    force((n) => n + 1);
  }, [isCollab]);

  const [linkPopover, setLinkPopover] = useState<{ anchor: HTMLElement } | null>(null);
  const [linkUrl, setLinkUrl] = useState("");
  const linkButtonRef = useRef<HTMLElement | null>(null);

  /** 選択範囲を markdown のインライン記法で囲む (Word の太字ボタン相当)。既に囲まれていれば外す。 */
  const applyInline = useCallback(
    (open: string, close: string) => {
      if (!focusId) return;
      const block = blocksRef.current.find((item) => item.id === focusId);
      const element = textRefs.current.get(focusId);
      if (!block || !element || block.type === "code") return;
      const start = element.selectionStart ?? block.text.length;
      const end = element.selectionEnd ?? start;
      const text = block.text;
      const before = text.slice(0, start);
      const selected = text.slice(start, end);
      const after = text.slice(end);

      let next: string;
      let selStart: number;
      let selEnd: number;
      if (
        selected.length > open.length + close.length &&
        selected.startsWith(open) &&
        selected.endsWith(close)
      ) {
        const inner = selected.slice(open.length, selected.length - close.length);
        next = before + inner + after;
        selStart = start;
        selEnd = start + inner.length;
      } else if (before.endsWith(open) && after.startsWith(close)) {
        next = before.slice(0, -open.length) + selected + after.slice(close.length);
        selStart = start - open.length;
        selEnd = end - open.length;
      } else {
        next = before + open + selected + close + after;
        selStart = start + open.length;
        selEnd = end + open.length;
      }
      if (next === text) return;
      updateText(block.id, next);
      // 再描画後にキャレットを復元する (input は同一の DOM 要素を使い続ける)
      requestAnimationFrame(() => {
        const el = textRefs.current.get(block.id);
        if (!el) return;
        el.focus();
        el.setSelectionRange(selStart, selEnd);
      });
    },
    [focusId, updateText],
  );

  /** 選択範囲 (未選択ならブロック全体) のインライン記法を剥がす。 */
  const clearInline = useCallback(() => {
    if (!focusId) return;
    const block = blocksRef.current.find((item) => item.id === focusId);
    const element = textRefs.current.get(focusId);
    if (!block || !element || block.type === "code") return;
    const start = element.selectionStart ?? 0;
    const end = element.selectionEnd ?? start;
    if (end > start) {
      const selected = block.text.slice(start, end);
      const cleared = tokenizeInline(selected)
        .map((token) => token.text)
        .join("");
      updateText(block.id, block.text.slice(0, start) + cleared + block.text.slice(end));
    } else {
      updateText(block.id, block.text.replace(/\[([^\]]+)\]\([^)\s]+\)/g, "$1").replace(/[*~`]/g, ""));
    }
  }, [focusId, updateText]);

  /** 選択範囲に [テキスト](URL) のリンクを付け、URL 入力ポップオーバーを閉じる。 */
  const applyLink = useCallback(() => {
    if (!focusId) return;
    const block = blocksRef.current.find((item) => item.id === focusId);
    const element = textRefs.current.get(focusId);
    if (!block || !element || block.type === "code") return;
    const start = element.selectionStart ?? block.text.length;
    const end = element.selectionEnd ?? start;
    const url = linkUrl.trim();
    if (!url) return;
    const selected = block.text.slice(start, end) || "リンク";
    const wrapped = `[${selected}](${url})`;
    updateText(block.id, block.text.slice(0, start) + wrapped + block.text.slice(end));
    setLinkPopover(null);
    setLinkUrl("");
    requestAnimationFrame(() => {
      const el = textRefs.current.get(block.id);
      if (!el) return;
      el.focus();
      el.setSelectionRange(start + wrapped.length, start + wrapped.length);
    });
  }, [focusId, linkUrl, updateText]);

  const onKeyDown = useCallback(
    (event: React.KeyboardEvent, block: Block, index: number) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "z") {
        event.preventDefault();
        if (event.shiftKey) redo();
        else undo();
        return;
      }
      if (event.metaKey || event.ctrlKey) {
        const key = event.key.toLowerCase();
        if (key === "b") {
          event.preventDefault();
          setFocusId(block.id);
          applyInline("**", "**");
          return;
        }
        if (key === "i") {
          event.preventDefault();
          setFocusId(block.id);
          applyInline("*", "*");
          return;
        }
        if (key === "k") {
          event.preventDefault();
          setFocusId(block.id);
          setLinkUrl("");
          setLinkPopover((prev) => (prev ? prev : { anchor: linkButtonRef.current! }));
          return;
        }
      }
      if (event.key === "Enter" && !event.shiftKey && block.type !== "code") {
        event.preventDefault();
        addBlock(index + 1, block.type);
        return;
      }
      if (event.key === "Backspace" && block.text === "" && blocksRef.current.length > 1) {
        event.preventDefault();
        removeBlock(block.id);
      }
    },
    [addBlock, removeBlock, undo, redo, applyInline],
  );

  const reportCursor = useCallback(
    (block: Block, element: HTMLInputElement | HTMLTextAreaElement) => {
      if (!isCollab) return;
      session.sendCursor(block.id, element.selectionStart ?? null);
    },
    [isCollab, session],
  );

  const markers = useMemo(
    () =>
      blocks.map((block) => {
        if (block.type === "todo") return block.checked ? "☑" : "☐";
        if (block.type === "bullet") return "•";
        if (block.type === "number") return `${block.start ?? 1}.`;
        if (block.type === "quote") return "❝";
        return "";
      }),
    [blocks],
  );

  const peers = useMemo(
    () => session.peers.filter((peer) => peer.userId && peer.userId !== collab?.userId),
    [session.peers, collab?.userId],
  );

  const canUndo = isCollab ? (undoRef.current?.undoStack.length ?? 0) > 0 : past.current.length > 0;
  const canRedo = isCollab ? (undoRef.current?.redoStack.length ?? 0) > 0 : future.current.length > 0;
  const counter = isCollab ? docLength : value.length;
  const focusBlock = blocks.find((item) => item.id === focusId) ?? null;

  return (
    <Box
      sx={{
        border: "1px solid",
        borderRadius: "var(--oc-radius-surface)",
        borderColor: "divider",
        bgcolor: "background.paper",
        overflow: "hidden",
        p: 1,
      }}
    >
      <Stack
        direction="row"
        spacing={0.5}
        sx={{ mb: 1, alignItems: "center", flexWrap: "wrap", rowGap: 0.5 }}
      >
        <Tooltip title="元に戻す">
          <span>
            <IconButton size="small" aria-label="元に戻す" disabled={!canUndo} onClick={undo}>
              <UndoIcon fontSize="small" />
            </IconButton>
          </span>
        </Tooltip>
        <Tooltip title="やり直す">
          <span>
            <IconButton size="small" aria-label="やり直す" disabled={!canRedo} onClick={redo}>
              <RedoIcon fontSize="small" />
            </IconButton>
          </span>
        </Tooltip>
        {isCollab && (
          <Chip
            size="small"
            variant="outlined"
            sx={{ height: 22, fontSize: 11 }}
            icon={
              session.status === "error" ? <CloudOffOutlinedIcon /> : <CloudDoneOutlinedIcon />
            }
            label={
              session.status === "error"
                ? session.error === "forbidden"
                  ? "閲覧権限がありません"
                  : session.error === "document_too_large"
                    ? "文書が大きすぎて保存できません"
                    : session.error === "update_too_large"
                      ? "変更が大きすぎて同期できません"
                      : "同期できません"
                : session.status === "ready"
                  ? "共同編集中"
                  : "接続中…"
            }
            color={session.status === "error" ? "error" : "default"}
          />
        )}
        {isCollab && peers.length > 0 && (
          <Typography variant="caption" color="text.secondary" sx={{ ml: 0.5 }}>
            {peers.map((peer) => peer.name).join("・")} が編集中
          </Typography>
        )}
        <Box sx={{ flexGrow: 1 }} />
        {/* 文字数とブロック数は 1 組。折り返しても 2 つが離れすぎないよう間隔を固定する。 */}
        <Stack direction="row" spacing={1} sx={{ alignItems: "center" }}>
          {maxLength !== undefined && (
            <Typography variant="caption" color={counter > maxLength ? "error" : "text.secondary"}>
              {counter.toLocaleString()} / {maxLength.toLocaleString()}
            </Typography>
          )}
          <Typography variant="caption" color="text.secondary">
            {blocks.length} ブロック
          </Typography>
        </Stack>
      </Stack>

      {/* Word 風リボン: 編集中のブロックと選択範囲に作用する。
          モバイルでは 1 行に収まらないので、書式の選択を詰めて 2 行に折り返す。 */}
      <Stack
        direction="row"
        spacing={{ xs: 0.25, sm: 0.5 }}
        sx={{ mb: 1, alignItems: "center", flexWrap: "wrap", rowGap: 0.5 }}
      >
        <TextField
          select
          size="small"
          aria-label="段落の書式"
          value={focusBlock?.type ?? "paragraph"}
          disabled={!focusBlock}
          onChange={(event) => {
            if (focusId) changeType(focusId, event.target.value as BlockType);
          }}
          sx={{
            minWidth: { xs: 84, sm: 118 },
            "& .MuiOutlinedInput-root": { py: 0.25, bgcolor: "transparent" },
          }}
        >
          {BLOCK_TYPES.map((item) => (
            <MenuItem key={item.type} value={item.type}>
              {item.label}
            </MenuItem>
          ))}
        </TextField>
        <Tooltip title="太字 (Ctrl+B)">
          <IconButton
            size="small"
            aria-label="太字"
            disabled={!focusBlock}
            onClick={() => applyInline("**", "**")}
          >
            <FormatBoldIcon fontSize="small" />
          </IconButton>
        </Tooltip>
        <Tooltip title="斜体 (Ctrl+I)">
          <IconButton
            size="small"
            aria-label="斜体"
            disabled={!focusBlock}
            onClick={() => applyInline("*", "*")}
          >
            <FormatItalicIcon fontSize="small" />
          </IconButton>
        </Tooltip>
        <Tooltip title="打消し線">
          <IconButton
            size="small"
            aria-label="打消し線"
            disabled={!focusBlock}
            onClick={() => applyInline("~~", "~~")}
          >
            <FormatStrikethroughIcon fontSize="small" />
          </IconButton>
        </Tooltip>
        <Tooltip title="コード">
          <IconButton
            size="small"
            aria-label="インラインコード"
            disabled={!focusBlock}
            onClick={() => applyInline("`", "`")}
          >
            <CodeIcon fontSize="small" />
          </IconButton>
        </Tooltip>
        <Tooltip title="リンク (Ctrl+K)">
          <IconButton
            size="small"
            aria-label="リンク"
            disabled={!focusBlock}
            onClick={() => {
              setLinkUrl("");
              setLinkPopover({ anchor: linkButtonRef.current! });
            }}
            ref={(node: HTMLButtonElement | null) => {
              linkButtonRef.current = node;
            }}
          >
            <LinkIcon fontSize="small" />
          </IconButton>
        </Tooltip>
        <Tooltip title="書式をクリア">
          <IconButton
            size="small"
            aria-label="書式をクリア"
            disabled={!focusBlock}
            onClick={clearInline}
          >
            <FormatClearIcon fontSize="small" />
          </IconButton>
        </Tooltip>
      </Stack>

      <Popover
        open={!!linkPopover}
        anchorEl={linkPopover?.anchor ?? null}
        onClose={() => setLinkPopover(null)}
        anchorOrigin={{ vertical: "bottom", horizontal: "left" }}
        slotProps={{ paper: { sx: { p: 1.5, border: "1px solid", borderRadius: "var(--oc-radius-surface)", borderColor: "divider" } } }}
      >
        <Stack
          direction={{ xs: "column", sm: "row" }}
          spacing={1}
          component="form"
          onSubmit={(event) => { event.preventDefault(); applyLink(); }}
          sx={{ alignItems: { xs: "stretch", sm: "center" } }}
        >
          <TextField
            size="small"
            autoFocus
            label="URL"
            placeholder="https://..."
            value={linkUrl}
            onChange={(event) => setLinkUrl(event.target.value)}
            sx={{ width: { xs: "100%", sm: 300 } }}
          />
          <MuiButton type="submit" variant="contained" size="small" disabled={!linkUrl.trim()}>
            リンクを挿入
          </MuiButton>
        </Stack>
      </Popover>

      <Box sx={{ minHeight, "&:focus-within": { outline: "none" } }}>
        {blocks.map((block, index) => {
          const Icon = ICONS[block.type];
          const blockPeers = peers.filter((peer) => peer.block === block.id);
          return (
            <Box
              key={block.id}
              sx={{
                display: "flex",
                alignItems: "flex-start",
                gap: 0.5,
                "&:hover .block-tools": { opacity: 1 },
                // タッチ端末には hover が無いので、ブロックの操作を常に出す。出さないと
                // 種類の変更と「下に追加」に触れない。
                "@media (hover: none)": { ".block-tools": { opacity: 1 } },
                "&:hover": { bgcolor: "action.hover" },
                outline: blockPeers.length ? "2px solid" : "none",
                outlineOffset: -2,
                outlineColor: blockPeers.length ? peerColor(blockPeers[0]!.userId) : undefined,
              }}
            >
              <Stack
                direction="row"
                sx={{ width: { xs: 52, sm: 76 }, alignItems: "center", pt: 1, flexShrink: 0 }}
              >
                <IconButton
                  size="small"
                  aria-label="ブロックの種類"
                  className="block-tools"
                  sx={{
                    opacity: 0,
                    transition: "opacity 100ms",
                    color: "text.secondary",
                    p: { xs: 0.5, sm: 0.875 },
                  }}
                  onClick={(event) => setTypeMenu({ id: block.id, anchor: event.currentTarget })}
                >
                  <Icon sx={{ fontSize: 16 }} />
                </IconButton>
                {block.type === "todo" ? (
                  <IconButton
                    size="small"
                    aria-label={block.checked ? "未完了に戻す" : "完了にする"}
                    aria-pressed={block.checked === true}
                    onClick={() => toggleChecked(block.id)}
                    sx={{ p: 0, width: 20, minWidth: 20, color: "text.secondary" }}
                  >
                    <Typography component="span" sx={{ fontSize: 14, lineHeight: 1 }}>
                      {markers[index]}
                    </Typography>
                  </IconButton>
                ) : (
                  <Typography sx={{ color: "text.secondary", fontSize: 14, width: 20, textAlign: "center" }}>
                    {markers[index]}
                  </Typography>
                )}
              </Stack>

              <TextField
                value={block.text}
                onChange={(event) => {
                  const element = event.target as HTMLInputElement;
                  updateText(block.id, element.value.replace(/\n/g, ""));
                  reportCursor(block, element);
                }}
                onKeyDown={(event) => onKeyDown(event, block, index)}
                onKeyUp={(event) => reportCursor(block, event.target as HTMLInputElement)}
                placeholder={index === 0 ? placeholder : ""}
                multiline={block.type === "code"}
                minRows={1}
                fullWidth
                autoFocus={focusId === block.id}
                onFocus={(event) => {
                  setFocusId(block.id);
                  reportCursor(block, event.currentTarget);
                }}
                inputRef={(element: HTMLInputElement | null) => {
                  if (element) {
                    element.setAttribute("data-block-id", block.id);
                    textRefs.current.set(block.id, element);
                  } else {
                    textRefs.current.delete(block.id);
                  }
                }}
                slotProps={{
                  htmlInput: {
                    "aria-label": `${BLOCK_TYPES.find((item) => item.type === block.type)?.label} ブロック ${index + 1}`,
                  },
                }}
                sx={{
                  "& .MuiInputLabel-root": { display: "none" },
                  "& .MuiOutlinedInput-root": {
                    bgcolor: "transparent",
                    px: 0.5,
                    alignItems: "flex-start",
                    "& .MuiOutlinedInput-notchedOutline": { border: "none !important" },
                    "&.Mui-focused .MuiOutlinedInput-notchedOutline": { border: "none !important" },
                  },
                  "& textarea, & input": {
                    fontSize: fontSize[block.type],
                    fontWeight: fontWeight[block.type],
                    lineHeight: 1.6,
                    fontFamily:
                      block.type === "code"
                        ? "ui-monospace, SFMono-Regular, Menlo, monospace"
                        : "inherit",
                    p: 0,
                    py: 1,
                  },
                }}
              />

              <Stack direction="row" sx={{ alignItems: "flex-start", flexShrink: 0 }}>
                {blockPeers.slice(0, 3).map((peer) => (
                  <Tooltip key={peer.userId} title={`${peer.name} が編集中`}>
                    <Typography
                      variant="caption"
                      sx={{
                        mt: 0.75,
                        px: 1,
                        borderRadius: "var(--oc-radius-small)",
                        color: "#fff",
                        bgcolor: peerColor(peer.userId),
                        fontSize: 10,
                      }}
                    >
                      {peer.name.slice(0, 4)}
                    </Typography>
                  </Tooltip>
                ))}
                <IconButton
                  size="small"
                  aria-label="下にブロックを追加"
                  className="block-tools"
                  sx={{ opacity: 0, transition: "opacity 100ms", color: "text.secondary", mt: 0.75 }}
                  onClick={(event) => setAddMenu({ index: index + 1, anchor: event.currentTarget })}
                >
                  <AddIcon sx={{ fontSize: 16 }} />
                </IconButton>
              </Stack>
            </Box>
          );
        })}

        <Box
          component="button"
          type="button"
          onClick={(event) => setAddMenu({ index: blocks.length, anchor: event.currentTarget })}
          sx={{
            all: "unset",
            display: "flex",
            alignItems: "center",
            gap: 1,
            color: "text.secondary",
            fontSize: 13,
            fontWeight: 500,
            cursor: "pointer",
            px: 1,
            py: 1,
            "&:hover": { bgcolor: "action.hover" },
          }}
        >
          <AddIcon sx={{ fontSize: 16 }} />
          ブロックを追加
        </Box>
      </Box>

      <Menu
        anchorEl={typeMenu?.anchor ?? null}
        open={!!typeMenu}
        onClose={() => setTypeMenu(null)}
      >
        {BLOCK_TYPES.map((item) => {
          const ItemIcon = item.icon;
          return (
            <MenuItem
              key={item.type}
              onClick={() => {
                if (typeMenu) changeType(typeMenu.id, item.type);
                setTypeMenu(null);
              }}
            >
              <ItemIcon sx={{ fontSize: 18, mr: 1.5, color: "text.secondary" }} />
              {item.label}
            </MenuItem>
          );
        })}
        <MenuItem
          onClick={() => {
            if (typeMenu) removeBlock(typeMenu.id);
            setTypeMenu(null);
          }}
        >
          ブロックを削除
        </MenuItem>
      </Menu>

      <Menu anchorEl={addMenu?.anchor ?? null} open={!!addMenu} onClose={() => setAddMenu(null)}>
        {BLOCK_TYPES.map((item) => {
          const ItemIcon = item.icon;
          return (
            <MenuItem
              key={item.type}
              onClick={() => {
                if (addMenu) addBlock(addMenu.index, item.type);
                setAddMenu(null);
              }}
            >
              <ItemIcon sx={{ fontSize: 18, mr: 1.5, color: "text.secondary" }} />
              {item.label}
            </MenuItem>
          );
        })}
      </Menu>
    </Box>
  );
}
