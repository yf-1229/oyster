import AccountTreeOutlinedIcon from "@mui/icons-material/AccountTreeOutlined";
import AddIcon from "@mui/icons-material/Add";
import ArticleOutlinedIcon from "@mui/icons-material/ArticleOutlined";
import BallotOutlinedIcon from "@mui/icons-material/BallotOutlined";
import CalendarTodayIcon from "@mui/icons-material/CalendarToday";
import CheckCircleOutlinedIcon from "@mui/icons-material/CheckCircleOutlined";
import ChecklistOutlinedIcon from "@mui/icons-material/ChecklistOutlined";
import CloseIcon from "@mui/icons-material/Close";
import CloudUploadOutlinedIcon from "@mui/icons-material/CloudUploadOutlined";
import DeleteOutlinedIcon from "@mui/icons-material/DeleteOutlined";
import DragIndicatorOutlinedIcon from "@mui/icons-material/DragIndicatorOutlined";
import EditOutlinedIcon from "@mui/icons-material/EditOutlined";
import ExpandLessIcon from "@mui/icons-material/ExpandLess";
import ExpandMoreIcon from "@mui/icons-material/ExpandMore";
import InsertDriveFileOutlinedIcon from "@mui/icons-material/InsertDriveFileOutlined";
import LabelOutlinedIcon from "@mui/icons-material/LabelOutlined";
import LinkOutlinedIcon from "@mui/icons-material/LinkOutlined";
import MoreHorizIcon from "@mui/icons-material/MoreHoriz";
import OpenInNewIcon from "@mui/icons-material/OpenInNew";
import PersonOutlinedIcon from "@mui/icons-material/PersonOutlined";
import PlayCircleOutlinedIcon from "@mui/icons-material/PlayCircleOutlined";
import RadioButtonUncheckedOutlinedIcon from "@mui/icons-material/RadioButtonUncheckedOutlined";
import RepeatIcon from "@mui/icons-material/Repeat";
import RestoreOutlinedIcon from "@mui/icons-material/RestoreOutlined";
import SaveOutlinedIcon from "@mui/icons-material/SaveOutlined";
import TableChartOutlinedIcon from "@mui/icons-material/TableChartOutlined";
import TaskAltIcon from "@mui/icons-material/TaskAlt";
import {
  Alert,
  Box,
  Button,
  Card,
  Checkbox,
  Chip,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  FormControlLabel,
  FormGroup,
  IconButton,
  ListItemIcon,
  Menu,
  MenuItem,
  Snackbar,
  Stack,
  TextField,
  Tooltip,
  Typography,
} from "@mui/material";
import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { createPortal } from "react-dom";
import type { Attachment, MemberSummary, Survey } from "../shared/domain";
import { sameDropTarget, type DragPoint } from "../shared/drag";
import { hostOf, isSpreadsheetFile, reorderIds, surveyShareIdForClient } from "../shared/files";
import { formatBytes, MAX_FILE_BYTES } from "../shared/limits";
import {
  ASSIGNEE_SELECTORS,
  ASSIGNEE_SELECTOR_LABELS,
  PRIORITIES,
  PRIORITY_LABELS,
  RECURRENCE_LABELS,
  RECURRENCE_RULES,
  TASK_STATUSES,
  TASK_STATUS_LABELS,
  compareDuePriority,
  openDependencyCount,
  type AssigneeSelector,
  type Priority,
  type RecurrenceRule,
  type Task,
  type TaskChecklistItem,
  type TaskDependencyRef,
  type TaskStatus,
} from "../shared/tasks";
import {
  EMPTY_BOARD_FILTER,
  collectBoardLabels,
  filterBoardFiles,
  filterTasks,
  isFilterActive,
  readFilterParams,
  writeFilterParams,
  type BoardFilter,
} from "../shared/views";
import { formatDueWithWeekday, isOverdue, nowJst, toDateTimeInput } from "../shared/time";
import { api, ApiError, cacheGet } from "./api";
import { DateTimeField } from "./DateTimeField";
import { CommentThread } from "./Comments";
import { describeError } from "./errors";
import { LabelChips, LabelEditor } from "./Labels";
import { LinkifyText } from "./LinkifyText";
import { LinkFavicon } from "./LinkFavicon";
import { Empty, PageHeader } from "./PageHeader";
import { boxedInput as sharedBoxedInput, PropertyGrid } from "./PropertyGrid";
import { navigate } from "./router";
import { useCardOpen } from "./useCardOpen";
import { useDirtyClose } from "./useDirtyClose";
import { useCardDrag, type CardDragPayload } from "./useCardDrag";
import { borderTokens, controlHeight, glassSurface, quietText, toolbarField } from "./theme";
import { usePermissions } from "./permissions";
import { useConfirm } from "./confirm";
import { TemplateBar } from "./Templates";
import type { TaskTemplatePayload } from "../shared/templates";

const priorityColor: Record<Priority, string> = {
  high: "#B3453A",
  medium: "#B4771E",
  low: "#8E8B7E",
};

const STATUS_ICONS: Record<TaskStatus, typeof CheckCircleOutlinedIcon> = {
  todo: RadioButtonUncheckedOutlinedIcon,
  doing: PlayCircleOutlinedIcon,
  done: CheckCircleOutlinedIcon,
};

/** 担当者の表示ラベル。ワイルドカード (全員・役割) は後に参加したメンバーにも適用されるため、
 *  登録時の名前一覧ではなく選択内容として表示する。 */
function assigneeLabel(task: Task, names: Record<string, string>): string {
  const parts = [
    ...task.assigneeSelectors.map((selector) => ASSIGNEE_SELECTOR_LABELS[selector]),
    ...task.assigneeIds.flatMap((id) => names[id] ?? []),
  ];
  const unique = [...new Set(parts)];
  if (unique.includes("全員")) return "全員";
  return unique.join("、") || "未割当";
}

/** Notion 風の罫線なし入力。ラベルは placeholder で示す。 */
const plainInput = {
  "& .MuiInputLabel-root": { display: "none" },
  "& .MuiOutlinedInput-root": {
    bgcolor: "transparent",
    px: 0,
    "& .MuiOutlinedInput-notchedOutline": { border: "none !important" },
    "&.Mui-focused": { boxShadow: "inset 0 -1px 0 0 var(--mui-palette-primary-main)" },
  },
} as const;

/** 角型の入力。PropertyGrid と同じ見た目に統一する。 */
const boxedInput = sharedBoxedInput;

/** ドラッグ中のカードをポインターへ追従させる。HTML draggable は使わない。 */
function CardDragGhost({ point, title }: { point: DragPoint | null; title: string }) {
  if (!point) return null;
  return createPortal(
    <Box
      aria-hidden
      sx={{
        ...glassSurface,
        position: "fixed",
        left: point.x + 12,
        top: point.y + 12,
        zIndex: 1500,
        maxWidth: 280,
        p: 1.25,
        borderRadius: "var(--oc-radius-surface)",
        bgcolor: "background.paper",
        pointerEvents: "none",
        opacity: 0.96,
      }}
    >
      <Typography variant="body2" sx={{ fontWeight: 600, wordBreak: "break-word" }}>
        {title}
      </Typography>
    </Box>,
    document.body,
  );
}

type DialogState =
  | { mode: "create"; status: TaskStatus }
  | { mode: "view"; task: Task }
  | { mode: "edit"; task: Task }
  | null;

type LinkDialogState = { mode: "create" } | { mode: "edit"; file: Attachment } | null;

/** ドラッグ中のカードを落とす先。列と、その手前に入れるファイル (末尾なら null)。 */
type DropTarget = { status: TaskStatus; beforeId: string | null };

/** ボード全体で 1 つ持っているドラッグの受け口。カードはここへ自分の位置を渡す。 */
type CardDragApi = {
  move: (payload: CardDragPayload, point: DragPoint) => void;
  drop: (payload: CardDragPayload, point: DragPoint) => void;
  cancel: () => void;
};

export function Board({
  version,
  groupId,
  currentUserId,
  onOpenFile,
  onOpenHistory,
}: {
  version: number;
  groupId?: string | null;
  currentUserId?: string | null;
  onOpenFile: (id: string) => void;
  /** このタスクの履歴を開く (グループの manage だけに渡される)。 */
  onOpenHistory?: (entityType: string, entityId: string) => void;
}) {
  const [tasks, setTasks] = useState<Task[]>([]);
  const confirmDialog = useConfirm();
  const [members, setMembers] = useState<MemberSummary[]>([]);
  const [files, setFiles] = useState<Attachment[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [dialog, setDialog] = useState<DialogState>(null);
  const [editReturnId, setEditReturnId] = useState<string | null>(null);
  const [linkDialog, setLinkDialog] = useState<LinkDialogState>(null);
  const [addMenu, setAddMenu] = useState<HTMLElement | null>(null);
  const [surveyDialog, setSurveyDialog] = useState(false);
  const [surveys, setSurveys] = useState<Survey[]>([]);
  const [surveyLoading, setSurveyLoading] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);
  const [removingId, setRemovingId] = useState<string | null>(null);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [search, setSearch] = useState(() => window.location.search);
  // 絞り込みは URL に載せる (共有・再読込・戻るで同じ面に戻る)。
  const [filter, setFilter] = useState<BoardFilter>(() =>
    readFilterParams(new URLSearchParams(window.location.search)),
  );
  const [dropTarget, setDropTarget] = useState<DropTarget | null>(null);
  const { can } = usePermissions();

  const query = groupId ? `?groupId=${encodeURIComponent(groupId)}` : "";

  const load = useCallback(async () => {
    // タブ復帰時に前回のデータを即表示してから取り直す (SWR)。
    const cachedTasks = cacheGet<{ tasks: Task[] }>(`/tasks${query}`);
    const cachedMembers = cacheGet<{ members: MemberSummary[] }>(`/members${query}`);
    const cachedFiles = cacheGet<{ attachments: Attachment[] }>(`/files${query}`);
    if (cachedTasks && cachedMembers && cachedFiles) {
      setTasks(cachedTasks.tasks);
      setMembers(cachedMembers.members);
      setFiles(cachedFiles.attachments);
      setError(null);
      setLoading(false);
    }
    try {
      const [taskData, memberData, fileData] = await Promise.all([
        api<{ tasks: Task[] }>(`/tasks${query}`),
        api<{ members: MemberSummary[] }>(`/members${query}`),
        api<{ attachments: Attachment[] }>(`/files${query}`),
      ]);
      setTasks(taskData.tasks);
      setMembers(memberData.members);
      setFiles(fileData.attachments);
      setError(null);
      setLoadError(null);
    } catch (err) {
      setLoadError(describeError(err, "タスクを取得できませんでした"));
    } finally {
      setLoading(false);
    }
  }, [query]);

  useEffect(() => {
    void load();
  }, [load, version]);

  // 一覧を取り直したら、開いている詳細の内容も差し替える (依存の追加・解除を反映)。
  useEffect(() => {
    setDialog((current) => {
      if (current?.mode !== "view") return current;
      const fresh = tasks.find((task) => task.id === current.task.id);
      return fresh && fresh !== current.task ? { mode: "view", task: fresh } : current;
    });
  }, [tasks]);

  // 通知から /groups/:id?task=:taskId で来たとき、そのタスクの詳細を開く。
  // 同時に、戻る/進むで届いた絞り込みも読み直す。
  useEffect(() => {
    const onPop = () => {
      setSearch(window.location.search);
      setFilter(readFilterParams(new URLSearchParams(window.location.search)));
    };
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);

  // 絞り込みを URL に写す。タブや開いているファイルのクエリはそのまま残す。
  useEffect(() => {
    const params = writeFilterParams(filter, new URLSearchParams(window.location.search));
    const search = params.toString();
    const next = `${window.location.pathname}${search ? `?${search}` : ""}`;
    if (next !== `${window.location.pathname}${window.location.search}`) {
      window.history.replaceState(null, "", next);
    }
  }, [filter]);

  useEffect(() => {
    const taskId = new URLSearchParams(search).get("task");
    if (!taskId || tasks.length === 0) return;
    const task = tasks.find((item) => item.id === taskId);
    if (!task) return;
    setDialog({ mode: "view", task });
    const params = new URLSearchParams(window.location.search);
    params.delete("task");
    const remaining = params.toString();
    window.history.replaceState(
      null,
      "",
      `${window.location.pathname}${remaining ? `?${remaining}` : ""}`,
    );
    setSearch("");
  }, [search, tasks]);

  async function move(id: string, status: TaskStatus) {
    const original = tasks.find((task) => task.id === id);
    if (!original || original.status === status) return;
    // 楽観更新: サーバーを待たずに列を移し、結果が戻ってから確定する。
    setTasks((current) => current.map((task) => (task.id === id ? { ...task, status } : task)));
    try {
      const data = await api<{ task: Task }>(`/tasks/${id}`, {
        method: "PATCH",
        body: JSON.stringify({ status }),
      });
      setTasks((current) => current.map((task) => (task.id === data.task.id ? data.task : task)));
    } catch (err) {
      setTasks((current) => current.map((task) => (task.id === id ? original : task)));
      setError(describeError(err, "移動できませんでした"));
    }
  }

  async function reorderFile(id: string, status: TaskStatus, beforeId: string | null) {
    const column = files.filter((file) => file.status === status && file.id !== id).map((file) => file.id);
    const ids = reorderIds(column, id, beforeId);
    const previous = files;
    const byId = new Map(files.map((file) => [file.id, file] as const));
    const moved = byId.get(id);
    if (moved) {
      // 楽観更新: 対象列だけ新しい順序に組み替える。他列の並びは変えない。
      const segment = ids.map((fileId) => {
        const file = byId.get(fileId);
        return fileId === id && file ? { ...file, status } : file;
      });
      setFiles((current) => [
        ...current.filter((file) => file.status !== status && file.id !== id),
        ...segment.filter((file): file is Attachment => !!file),
      ]);
    }
    try {
      await api("/files/order", { method: "PATCH", body: JSON.stringify({ status, ids }) });
    } catch {
      setFiles(previous);
      setError("並べ替えを保存できませんでした");
    }
  }

  /** ポインタの下にある列 (ファイルならその行も) から、落とす先を決める。 */
  function dropTargetAt(payload: CardDragPayload, point: DragPoint): DropTarget | null {
    const element = document.elementFromPoint(point.x, point.y) as HTMLElement | null;
    const column = element?.closest<HTMLElement>("[data-drop-status]");
    const status = column?.dataset.dropStatus;
    if (!TASK_STATUSES.some((value) => value === status)) return null;
    if (payload.kind !== "file") return { status: status as TaskStatus, beforeId: null };
    // ファイルは列の中で並び順を持つので「どの行の手前か」まで見る。
    const rowId = element?.closest<HTMLElement>("[data-drop-file]")?.dataset.dropFile ?? null;
    // 掴んでいる行の上に戻したときは何もしない (null = 末尾、と混同しない)。
    if (rowId === payload.id) return null;
    return { status: status as TaskStatus, beforeId: rowId };
  }

  /** ドラッグ中のハイライト。同じ場所なら state を作り直さない。 */
  function handleCardDragMove(payload: CardDragPayload, point: DragPoint) {
    const next = dropTargetAt(payload, point);
    setDropTarget((current) => (sameDropTarget(current, next) ? current : next));
  }

  function handleCardDrop(payload: CardDragPayload, point: DragPoint) {
    const target = dropTargetAt(payload, point);
    setDropTarget(null);
    if (!target) return;
    if (payload.kind === "task") void move(payload.id, target.status);
    else void reorderFile(payload.id, target.status, target.beforeId);
  }

  function handleCardDragCancel() {
    setDropTarget(null);
  }

  async function removeFile(id: string) {
    if (removingId) return;
    const accepted = await confirmDialog({
      title: "このファイルを削除しますか",
      message: "削除しても、履歴から戻せます (管理メンバー)。",
      confirmLabel: "削除",
      danger: true,
    });
    if (!accepted) return;
    setError(null);
    setNotice(null);
    setRemovingId(id);
    try {
      await api(`/files/${id}`, { method: "DELETE" });
      await load();
    } catch (err) {
      setError(describeError(err, "ファイルを削除できませんでした"));
    } finally {
      setRemovingId(null);
    }
  }

  async function createDocument() {
    setError(null);
    setNotice(null);
    try {
      const data = await api<{ attachment: Attachment }>("/files/document", {
        method: "POST",
        body: JSON.stringify({ filename: "無題のドキュメント", bodyMarkdown: "", groupId: groupId ?? null }),
      });
      await load();
      onOpenFile(data.attachment.id);
    } catch {
      setError("文書を作成できませんでした");
    }
  }

  async function remove(id: string) {
    if (removingId) return;
    const accepted = await confirmDialog({
      title: "このタスクを削除しますか",
      message: "削除しても、履歴から戻せます (管理メンバー)。",
      confirmLabel: "削除",
      danger: true,
    });
    if (!accepted) return;
    setError(null);
    setNotice(null);
    setRemovingId(id);
    try {
      await api(`/tasks/${id}`, { method: "DELETE" });
      await load();
    } catch (err) {
      setError(describeError(err, "タスクを削除できませんでした"));
    } finally {
      setRemovingId(null);
    }
  }

  async function uploadFile(file: File) {
    setError(null);
    setNotice(null);
    if (file.size > MAX_FILE_BYTES) {
      setError(`ファイルの上限は ${formatBytes(MAX_FILE_BYTES)} です`);
      return;
    }
    const form = new FormData();
    form.append("file", file);
    if (groupId) form.append("groupId", groupId);
    try {
      await api("/files", { method: "POST", body: form });
      setNotice(`${file.name} をボードに追加しました`);
      await load();
    } catch (err) {
      setError(describeError(err, "ファイルをアップロードできませんでした"));
    }
  }

  /** 「追加」のアンケート: 要素にある既存アンケートを選び、その結果へのリンクをボードに置く。 */
  async function openSurveyPicker() {
    setAddMenu(null);
    setSurveyDialog(true);
    setSurveyLoading(true);
    try {
      const data = await api<{ surveys: Survey[] }>(
        `/surveys?groupId=${encodeURIComponent(groupId ?? "")}`,
      );
      setSurveys(data.surveys);
    } catch (err) {
      setSurveyDialog(false);
      setError(describeError(err, "アンケートを取得できませんでした"));
    } finally {
      setSurveyLoading(false);
    }
  }

  /** 共有リンク (アンケート結果ヘのカード) をボードに置く。URL は Worker 側で作られる。 */
  async function shareSurvey(survey: Survey) {
    setSurveyDialog(false);
    setError(null);
    setNotice(null);
    try {
      await api<{ attachmentId: string; url: string; shared: boolean }>(
        `/surveys/${survey.id}/share`,
        { method: "POST", body: JSON.stringify({ groupId }) },
      );
      setNotice(`「${survey.title}」をボードに共有しました`);
      await load();
    } catch (err) {
      setError(describeError(err, "アンケートを共有できませんでした"));
    }
  }

  /** 共有を停止して、ボードからリンクカードを外す。 */
  async function unshareSurvey(survey: Survey) {
    setSurveyDialog(false);
    setError(null);
    setNotice(null);
    try {
      await api(`/surveys/${survey.id}/share?groupId=${encodeURIComponent(groupId ?? "")}`, {
        method: "DELETE",
      });
      setNotice(`「${survey.title}」の共有を停止しました`);
      await load();
    } catch (err) {
      setError(describeError(err, "共有を停止できませんでした"));
    }
  }

  const names = Object.fromEntries(members.map((member) => [member.id, member.name]));

  const canCreateTask = can("task.create");
  const canUploadFile = can("file.upload");
  const canAddSurvey = can("file.delete") && !!groupId;

  // ボードに既に共有リンクが置かれているアンケート (?survey= の宛先)。
  const sharedSurveyIds = new Set(
    files
      .map((file) => surveyShareIdForClient(file.url, file.id, groupId ?? "", window.location.origin))
      .filter((value): value is string => !!value),
  );
  const labelOptions = collectBoardLabels(tasks, files);
  const visibleTasks = filterTasks(tasks, filter);
  const visibleFiles = filterBoardFiles(files, filter);

  const addAction =
    canCreateTask || canUploadFile ? (
      <>
        <input
          ref={fileInput}
          type="file"
          hidden
          onChange={(event) => {
            const file = event.target.files?.[0];
            if (file) void uploadFile(file);
            event.target.value = "";
          }}
        />
        <Button
          variant="contained"
          startIcon={<AddIcon />}
          onClick={(event) => setAddMenu(event.currentTarget)}
          sx={{ height: controlHeight, px: 2 }}
        >
          追加
        </Button>
        <Menu anchorEl={addMenu} open={!!addMenu} onClose={() => setAddMenu(null)} disableRestoreFocus>
          {canCreateTask && (
            <MenuItem
              onClick={() => {
                setAddMenu(null);
                setDialog({ mode: "create", status: "todo" });
              }}
            >
              <ListItemIcon>
                <TaskAltIcon fontSize="small" />
              </ListItemIcon>
              タスク
            </MenuItem>
          )}
          {canUploadFile && (
            <MenuItem
              onClick={() => {
                setAddMenu(null);
                fileInput.current?.click();
              }}
            >
              <ListItemIcon>
                <CloudUploadOutlinedIcon fontSize="small" />
              </ListItemIcon>
              アップロード
            </MenuItem>
          )}
          {canUploadFile && (
            <MenuItem
              onClick={() => {
                setAddMenu(null);
                void createDocument();
              }}
            >
              <ListItemIcon>
                <ArticleOutlinedIcon fontSize="small" />
              </ListItemIcon>
              文書
            </MenuItem>
          )}
          {canUploadFile && (
            <MenuItem
              onClick={() => {
                setAddMenu(null);
                setLinkDialog({ mode: "create" });
              }}
            >
              <ListItemIcon>
                <LinkOutlinedIcon fontSize="small" />
              </ListItemIcon>
              リンク
            </MenuItem>
          )}
          {canAddSurvey && (
            <MenuItem
              onClick={() => {
                setAddMenu(null);
                void openSurveyPicker();
              }}
            >
              <ListItemIcon>
                <BallotOutlinedIcon fontSize="small" />
              </ListItemIcon>
              アンケート
            </MenuItem>
          )}
        </Menu>
      </>
    ) : null;

  return (
    <Box>
      <PageHeader
        title="ボード"
        description="自分のタスク → 期限 → 優先度の順（期限なしは最後）です"
        action={addAction}
      />

      {loadError && (
        <Alert
          severity="error"
          sx={{ mb: 2 }}
          action={
            <Button color="inherit" size="small" onClick={() => void load()}>
              再読み込み
            </Button>
          }
        >
          {loadError}
        </Alert>
      )}
      {error && (
        <Alert severity="error" sx={{ mb: 2 }} onClose={() => setError(null)}>
          {error}
        </Alert>
      )}
      <Snackbar
        open={!!notice}
        autoHideDuration={6000}
        onClose={() => setNotice(null)}
        anchorOrigin={{ vertical: "bottom", horizontal: "center" }}
      >
        <Alert severity="success" onClose={() => setNotice(null)} sx={{ width: "100%" }}>
          {notice}
        </Alert>
      </Snackbar>

      <Box sx={{ mb: 2 }}>
        <Stack
          direction="row"
          sx={{ flexWrap: "wrap", alignItems: "center", columnGap: 1, rowGap: 1 }}
        >
          <TextField
            size="small"
            placeholder="検索"
            value={filter.text}
            onChange={(event) => setFilter({ ...filter, text: event.target.value })}
            sx={{ ...toolbarField, width: 160 }}
            slotProps={{ htmlInput: { "aria-label": "ボードを検索" } }}
          />
          {/* 390px では絞り込み 6 個が 3 行を占める。検索だけ常設し、残りは開閉する。 */}
          <Button
            size="small"
            onClick={() => setFiltersOpen((open) => !open)}
            aria-expanded={filtersOpen}
            endIcon={filtersOpen ? <ExpandLessIcon /> : <ExpandMoreIcon />}
            sx={{ display: { md: "none" }, height: controlHeight, color: "text.secondary" }}
          >
            絞り込み{isFilterActive(filter) ? "（適用中）" : ""}
          </Button>
          <Box
            sx={{
              display: { xs: filtersOpen ? "flex" : "none", md: "flex" },
              flexWrap: "wrap",
              alignItems: "center",
              columnGap: 1,
              rowGap: 1,
              width: { xs: "100%", md: "auto" },
            }}
          >
            <TextField
              select
              size="small"
              value={filter.assigneeId}
              onChange={(event) => setFilter({ ...filter, assigneeId: event.target.value })}
              sx={{ ...toolbarField, minWidth: 140 }}
              slotProps={{
                select: {
                  displayEmpty: true,
                  renderValue: (value: unknown) =>
                    value === ""
                      ? "担当: 全員"
                      : (members.find((member) => member.id === value)?.name ?? "担当"),
                  inputProps: { "aria-label": "担当で絞り込む" },
                },
              }}
            >
              <MenuItem value="">全員</MenuItem>
              {members.map((member) => (
                <MenuItem key={member.id} value={member.id}>
                  {member.name}
                </MenuItem>
              ))}
            </TextField>
            <TextField
              select
              size="small"
              value={filter.priority}
              onChange={(event) =>
                setFilter({ ...filter, priority: event.target.value as Priority | "all" })
              }
              sx={{ ...toolbarField, minWidth: 130 }}
              slotProps={{
                select: {
                  displayEmpty: true,
                  renderValue: (value: unknown) =>
                    value === "all"
                      ? "優先度: すべて"
                      : `優先度: ${PRIORITY_LABELS[value as Priority]}`,
                  inputProps: { "aria-label": "優先度で絞り込む" },
                },
              }}
            >
              <MenuItem value="all">すべて</MenuItem>
              {PRIORITIES.map((value) => (
                <MenuItem key={value} value={value}>
                  {PRIORITY_LABELS[value]}
                </MenuItem>
              ))}
            </TextField>
            <TextField
              size="small"
              placeholder="ラベル"
              value={filter.label}
              onChange={(event) => setFilter({ ...filter, label: event.target.value })}
              sx={{ ...toolbarField, width: 130 }}
              slotProps={{
                htmlInput: { "aria-label": "ラベルで絞り込む", list: "board-label-options" },
              }}
            />
            <datalist id="board-label-options">
              {labelOptions.map((label) => (
                <option key={label} value={label} />
              ))}
            </datalist>
            <FormControlLabel
              sx={{ height: controlHeight, m: 0, pl: 0.5 }}
              control={
                <Checkbox
                  size="small"
                  checked={filter.overdueOnly}
                  onChange={(event) => setFilter({ ...filter, overdueOnly: event.target.checked })}
                />
              }
              label="期限切れのみ"
            />
            {isFilterActive(filter) && (
              <Button
                size="small"
                sx={{ height: controlHeight }}
                onClick={() => setFilter(EMPTY_BOARD_FILTER)}
              >
                クリア
              </Button>
            )}
          </Box>
        </Stack>
        {(filter.priority !== "all" || filter.overdueOnly) && (
          <Typography variant="caption" sx={{ ...quietText, display: "block", mt: 0.75 }}>
            優先度・期限切れの条件では、ファイルは表示されません
          </Typography>
        )}
      </Box>

      {loading ? (
        <Typography sx={quietText}>読み込み中...</Typography>
      ) : loadError && tasks.length === 0 && files.length === 0 ? null : visibleTasks.length === 0 &&
        visibleFiles.length === 0 ? (
        <Empty
          action={
            isFilterActive(filter) ? (
              <Button size="small" onClick={() => setFilter(EMPTY_BOARD_FILTER)}>
                絞り込みをクリア
              </Button>
            ) : canCreateTask ? (
              <Button
                variant="contained"
                startIcon={<AddIcon />}
                onClick={() => {
                  setEditReturnId(null);
                  setDialog({ mode: "create", status: "todo" });
                }}
              >
                タスクを追加
              </Button>
            ) : undefined
          }
        >
          {isFilterActive(filter)
            ? "条件に一致するタスク・ファイルがありません。"
            : "まだ何もありません。「追加」からタスクやファイルを置けます。"}
        </Empty>
      ) : (
        <Box
          data-board-columns
          sx={{
            display: { xs: "block", md: "flex" },
            gap: 1.5,
            // 列は一番高い列まで伸ばす。落とせる場所を列の下端まで広げるため
            // (flex-start だと、カードが少ない列は下の余白に落とせない)。
            alignItems: "stretch",
            // モバイルでは横スクロールさせず、各ステータス列を縦に並べる。横方向のスワイプはデスクトップのみ。
            overflowX: { xs: "visible", md: "auto" },
            pb: 2,
            scrollSnapType: { xs: "none", md: "none" },
          }}
        >
          {TASK_STATUSES.map((status) => (
            <Column
              key={status}
              status={status}
              groupId={groupId}
              tasks={visibleTasks.filter((task) => task.status === status)}
              currentUserId={currentUserId}
              files={visibleFiles.filter((file) => file.status === status)}
              names={names}
              over={dropTarget?.status === status}
              dropBefore={dropTarget?.status === status ? dropTarget.beforeId : null}
              dragApi={{
                move: handleCardDragMove,
                drop: handleCardDrop,
                cancel: handleCardDragCancel,
              }}
              onMove={move}
              onReorderFile={reorderFile}
              onOpenFile={onOpenFile}
              onEditFile={(file) => setLinkDialog({ mode: "edit", file })}
              onDeleteFile={removeFile}
              onOpen={(task) => setDialog({ mode: "view", task })}
              onEdit={(task) => {
                setEditReturnId(null);
                setDialog({ mode: "edit", task });
              }}
              onDelete={remove}
              onAdd={() => {
                setEditReturnId(null);
                setDialog({ mode: "create", status });
              }}
            />
          ))}
        </Box>
      )}

      <TaskDetailDialog
        task={dialog?.mode === "view" ? dialog.task : null}
        assignee={
          dialog?.mode === "view" ? assigneeLabel(dialog.task, names) : "未割当"
        }
        tasks={tasks}
        version={version}
        onClose={() => {
          setEditReturnId(null);
          setDialog(null);
        }}
        onEdit={(task) => {
          setEditReturnId(task.id);
          setDialog({ mode: "edit", task });
        }}
        onOpenTask={(id) => {
          const target = tasks.find((task) => task.id === id);
          if (target) setDialog({ mode: "view", task: target });
        }}
        onChanged={load}
        onOpenHistory={onOpenHistory}
      />

      <TaskDialog
        state={dialog}
        members={members}
        groupId={groupId ?? null}
        currentUserId={currentUserId ?? null}
        onClose={() => {
          const returnId = editReturnId;
          setEditReturnId(null);
          const fresh = returnId ? tasks.find((task) => task.id === returnId) : null;
          if (fresh) {
            setDialog({ mode: "view", task: fresh });
            return;
          }
          setDialog(null);
        }}
        onSaved={async () => {
          setEditReturnId(null);
          setDialog(null);
          await load();
        }}
      />

      <LinkDialog
        state={linkDialog}
        groupId={groupId ?? null}
        onClose={() => setLinkDialog(null)}
        onSaved={async () => {
          setLinkDialog(null);
          await load();
        }}
      />

      <SurveyPickerDialog
        open={surveyDialog}
        loading={surveyLoading}
        surveys={surveys}
        sharedIds={sharedSurveyIds}
        canUnshare={can("file.delete")}
        onClose={() => setSurveyDialog(false)}
        onSelect={(survey) => void shareSurvey(survey)}
        onUnshare={async (survey) => {
          if (
            await confirmDialog({
              title: "共有を停止しますか?",
              message: `「${survey.title}」のボード上のカードが消えます。`,
              confirmLabel: "停止",
            })
          ) {
            void unshareSurvey(survey);
          }
        }}
      />
    </Box>
  );
}

function Column({
  status,
  groupId,
  tasks,
  files,
  names,
  currentUserId,
  over,
  dropBefore,
  dragApi,
  onMove,
  onReorderFile,
  onOpenFile,
  onEditFile,
  onDeleteFile,
  onOpen,
  onEdit,
  onDelete,
  onAdd,
}: {
  status: TaskStatus;
  groupId?: string | null;
  tasks: Task[];
  files: Attachment[];
  names: Record<string, string>;
  currentUserId?: string | null;
  /** いまこの列が落とす先になっているか。 */
  over: boolean;
  /** この列の中で、どの行の手前に入るか (末尾なら null)。 */
  dropBefore: string | null;
  dragApi: CardDragApi;
  onMove: (id: string, status: TaskStatus) => void;
  onReorderFile: (id: string, status: TaskStatus, beforeId: string | null) => void;
  onOpenFile: (id: string) => void;
  onEditFile: (file: Attachment) => void;
  onDeleteFile: (id: string) => void;
  onOpen: (task: Task) => void;
  onEdit: (task: Task) => void;
  onDelete: (id: string) => void;
  onAdd: () => void;
}) {
  const { can } = usePermissions();

  // 自分のタスクを一番上に、残りは期限の日時→優先度の順に並べる。
  const orderedTasks = [...tasks].sort((a, b) => {
    const mineA = !!currentUserId && a.assigneeIds.includes(currentUserId) ? 0 : 1;
    const mineB = !!currentUserId && b.assigneeIds.includes(currentUserId) ? 0 : 1;
    return mineA !== mineB ? mineA - mineB : compareDuePriority(a, b);
  });
  const mineIds = new Set(
    currentUserId ? tasks.filter((task) => task.assigneeIds.includes(currentUserId)).map((task) => task.id) : [],
  );
  const StatusIcon = STATUS_ICONS[status];

  return (
    // data-drop-status: ポインタの下の列を Board が見つけるための目印。
    <Box
      data-drop-status={status}
      sx={{
        flex: { md: "0 0 320px" },
        width: { xs: "100%", md: "auto" },
        scrollSnapAlign: { md: "start" },
        ...glassSurface,
        borderRadius: "var(--oc-radius-surface)",
        bgcolor: over ? "action.selected" : "background.paper",
        px: { xs: 1.5, sm: 1.75 },
        pt: { xs: 1.5, sm: 1.75 },
        pb: 1,
        mb: { xs: 1.5, md: 0 },
        display: "flex",
        flexDirection: "column",
        transition: "background-color 120ms",
      }}
    >
      <Stack
        direction="row"
        sx={{
          alignItems: "center",
          justifyContent: "space-between",
          mb: 1.5,
        }}
      >
        <Stack direction="row" spacing={0.75} sx={{ alignItems: "center" }}>
          <StatusIcon sx={{ fontSize: 17, color: "text.secondary" }} />
          <Typography sx={{ fontSize: 14, fontWeight: 600 }}>
            {TASK_STATUS_LABELS[status]}
          </Typography>
        </Stack>
        <Stack direction="row" spacing={1} sx={{ alignItems: "center" }}>
          <Typography variant="caption" sx={quietText}>
            タスク {tasks.length}
          </Typography>
          {files.length > 0 && (
            <Typography variant="caption" sx={quietText}>
              ファイル {files.length}
            </Typography>
          )}
        </Stack>
      </Stack>

      <Stack spacing={1} sx={{ minHeight: 8 }}>
        {orderedTasks.map((task, index) => (
          <TaskCard
            key={task.id}
            task={task}
            assigneeText={assigneeLabel(task, names)}
            mine={mineIds.has(task.id)}
            revealDelay={Math.min(index, 8) * 40}
            dragApi={dragApi}
            onMove={onMove}
            onOpen={onOpen}
            onEdit={onEdit}
            onDelete={onDelete}
          />
        ))}
        {files.length > 0 && (
          <Box sx={{ pt: 0.5 }}>
            <Box sx={{ height: 8 }} />
            <Typography
              variant="caption"
              sx={{ ...quietText, fontWeight: 600, px: 0.5, display: "block", mb: 0.75 }}
            >
              ファイル
            </Typography>
            <Stack spacing={1}>
              {files.map((file) => (
                <FileCard
                  key={file.id}
                  file={file}
                  groupId={groupId}
                  before={dropBefore === file.id}
                  dragApi={dragApi}
                  onOpen={onOpenFile}
                  onEdit={onEditFile}
                  onDelete={onDeleteFile}
                  onMove={(id, next) => onReorderFile(id, next, null)}
                />
              ))}
            </Stack>
          </Box>
        )}
      </Stack>

      {can("task.create") && (
        <Button
          startIcon={<AddIcon sx={{ fontSize: 18 }} />}
          onClick={onAdd}
          sx={{
            mt: 1,
            justifyContent: "flex-start",
            color: "text.secondary",
            fontSize: 13,
            fontWeight: 500,
            px: 1.5,
          }}
        >
          タスクを追加
        </Button>
      )}
    </Box>
  );
}

function FileCard({
  file,
  groupId,
  before,
  dragApi,
  onOpen,
  onEdit,
  onDelete,
  onMove,
}: {
  file: Attachment;
  groupId?: string | null;
  before: boolean;
  dragApi: CardDragApi;
  onOpen: (id: string) => void;
  onEdit: (file: Attachment) => void;
  onDelete: (id: string) => void;
  onMove: (id: string, status: TaskStatus) => void;
}) {
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  const { can } = usePermissions();
  const canEdit = can("file.edit");
  const canDelete = can("file.delete");
  const isLink = file.url !== null;
  const surveyShare = surveyShareIdForClient(file.url, file.id, groupId ?? "", window.location.origin) !== null;
  const spreadsheet = isSpreadsheetFile(file.filename, file.contentType);

  function open() {
    if (file.url) {
      try {
        const url = new URL(file.url, window.location.origin);
        if (url.origin === window.location.origin) {
          navigate(`${url.pathname}${url.search}${url.hash}`);
          return;
        }
      } catch {
        // 不正な URL は従来どおり window.open に任せて、失敗を隠さない。
      }
      window.open(file.url, "_blank", "noopener,noreferrer");
      return;
    }
    onOpen(file.id);
  }

  const Icon = spreadsheet
    ? TableChartOutlinedIcon
    : file.editable
      ? ArticleOutlinedIcon
      : InsertDriveFileOutlinedIcon;
  // 外部リンクは setTimeout 経由の window.open がポップアップブロックされるため、
  // クリックと同じ処理の中で開く。テキスト選択中のガードはそのまま効く。
  const openCard = useCardOpen(open, !file.url);
  // HTML の draggable は使わない (カードの中の文字を選択できなくなる)。
  const drag = useCardDrag({
    enabled: canEdit,
    payload: { kind: "file", id: file.id, title: file.filename },
    onMove: dragApi.move,
    onDrop: dragApi.drop,
    onCancel: dragApi.cancel,
  });

  return (
    <>
      <Card
        {...openCard}
        // data-drop-file: この行の手前に落とす、と Board が判断するための目印。
        data-drop-file={file.id}
        // openCard の判定 (動いた量・ダブルクリック) とドラッグの両方を動かす。
        onPointerDown={(event) => {
          openCard.onPointerDown(event);
          drag.onPointerDown(event);
        }}
        onClickCapture={drag.onClickCapture}
        sx={{
          p: 1.25,
          cursor: "pointer",
          opacity: drag.dragging ? 0.4 : 1,
          transition: "background-color 120ms, opacity 120ms, outline-color 120ms",
          outline: before ? "2px solid" : "none",
          outlineColor: "primary.main",
          outlineOffset: -1,
          "&:hover": { bgcolor: "action.hover" },
          "& button, & a, & input, & textarea, & select": { cursor: "pointer" },
        }}
      >
        <Stack direction="row" spacing={1} sx={{ alignItems: "flex-start" }}>
          {canEdit && (
            <DragIndicatorOutlinedIcon
              aria-hidden
              sx={{ fontSize: 18, color: "text.secondary", cursor: "grab", mt: "2px", flexShrink: 0 }}
            />
          )}
          {isLink ? (
            <Box sx={{ mt: "2px", display: "inline-flex" }}>
              <LinkFavicon url={file.url ?? ""} size={18} />
            </Box>
          ) : (
            <Icon fontSize="small" sx={{ color: "text.secondary", mt: "2px" }} />
          )}
          <Box sx={{ flexGrow: 1, minWidth: 0 }}>
            <Typography sx={{ fontSize: 14, lineHeight: 1.45, wordBreak: "break-word" }}>
              {file.filename}
            </Typography>
            <Typography variant="caption" noWrap sx={{ ...quietText, display: "block", mt: 0.5 }}>
              {isLink
                ? surveyShare
                  ? "アンケート"
                  : hostOf(file.url ?? "")
                : spreadsheet
                  ? "表"
                  : file.editable
                    ? "Markdown"
                    : "添付"}
            </Typography>
            {file.labels.length > 0 && (
              <Box sx={{ mt: 0.75 }}>
                <LabelChips labels={file.labels} />
              </Box>
            )}
          </Box>
          <Stack direction="row" spacing={0.25} sx={{ flexShrink: 0 }}>
            <Tooltip title="開く">
              <IconButton
                size="small"
                aria-label={`${file.filename}を開く`}
                onClick={(event) => {
                  event.stopPropagation();
                  open();
                }}
                sx={{ mt: -0.5, color: "text.secondary" }}
              >
                <OpenInNewIcon fontSize="small" />
              </IconButton>
            </Tooltip>
            {(canEdit || canDelete) && (
              <IconButton
                size="small"
                aria-label="ファイルメニュー"
                onClick={(event) => setAnchor(event.currentTarget)}
                sx={{ mt: -0.5, mr: -0.5, color: "text.secondary" }}
              >
                <MoreHorizIcon fontSize="small" />
              </IconButton>
            )}
          </Stack>
        </Stack>

        {(canEdit || canDelete) && (
          <Menu anchorEl={anchor} open={!!anchor} onClose={() => setAnchor(null)} disableRestoreFocus>
            {canEdit && !surveyShare && (
              <MenuItem
                onClick={() => {
                  setAnchor(null);
                  if (isLink) onEdit(file);
                  else onOpen(file.id);
                }}
              >
                <ListItemIcon>
                  <EditOutlinedIcon fontSize="small" />
                </ListItemIcon>
                編集
              </MenuItem>
            )}
            {canEdit &&
              TASK_STATUSES.map((status) => {
                const StatusIcon = STATUS_ICONS[status];
                return (
                  <MenuItem
                    key={status}
                    disabled={status === file.status}
                    onClick={() => {
                      setAnchor(null);
                      onMove(file.id, status);
                    }}
                  >
                    <ListItemIcon>
                      <StatusIcon fontSize="small" />
                    </ListItemIcon>
                    「{TASK_STATUS_LABELS[status]}」へ移動
                  </MenuItem>
                );
              })}
            {canDelete && (
              <MenuItem
                onClick={() => {
                  setAnchor(null);
                  onDelete(file.id);
                }}
              >
                <ListItemIcon>
                  <DeleteOutlinedIcon fontSize="small" />
                </ListItemIcon>
                削除
              </MenuItem>
            )}
          </Menu>
        )}
      </Card>
      <CardDragGhost point={drag.point} title={file.filename} />
    </>
  );
}

function LinkDialog({
  state,
  groupId,
  onClose,
  onSaved,
}: {
  state: LinkDialogState;
  groupId: string | null;
  onClose: () => void;
  onSaved: () => Promise<void>;
}) {
  const [title, setTitle] = useState("");
  const [url, setUrl] = useState("");
  const [status, setStatus] = useState<TaskStatus>("todo");
  const [labels, setLabels] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!state) return;
    setError(null);
    if (state.mode === "edit") {
      setTitle(state.file.filename);
      setUrl(state.file.url ?? "");
      setStatus(state.file.status);
      setLabels(state.file.labels);
    } else {
      setTitle("");
      setUrl("");
      setStatus("todo");
      setLabels([]);
    }
  }, [state]);

  const preview = url.trim();

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!state) return;
    try {
      if (state.mode === "create") {
        await api("/files/link", {
          method: "POST",
          body: JSON.stringify({ title: title || preview, url, status, labels, groupId }),
        });
      } else {
        await api(`/files/${state.file.id}`, {
          method: "PATCH",
          body: JSON.stringify({ filename: title, url, status, labels }),
        });
      }
      await onSaved();
    } catch (err) {
      setError(describeError(err, "保存できませんでした。URL を確認してください。"));
    }
  }

  const dirty =
    state?.mode === "edit"
      ? title !== state.file.filename ||
        url !== (state.file.url ?? "") ||
        status !== state.file.status ||
        [...labels].sort().join(",") !== [...state.file.labels].sort().join(",")
      : title.trim().length > 0 || url.trim().length > 0 || status !== "todo" || labels.length > 0;
  const handleClose = useDirtyClose(dirty, onClose);

  return (
    <Dialog open={!!state} onClose={handleClose} fullWidth maxWidth="sm">
      <Box
        sx={{
          px: 3,
          pt: 3,
          pb: 1.5,
          display: "flex",
          alignItems: "center",
          gap: 2,
        }}
      >
        {preview ? (
          <Box
            sx={{
              width: 44,
              height: 44,
              border: "1px solid",
              borderRadius: "var(--oc-radius-control)",
              borderColor: "divider",
              bgcolor: "action.hover",
              display: "grid",
              placeItems: "center",
              flexShrink: 0,
            }}
          >
            <LinkFavicon url={preview} size={24} />
          </Box>
        ) : (
          <Box
            sx={{
              width: 44,
              height: 44,
              border: "1px solid",
              borderRadius: "var(--oc-radius-control)",
              borderColor: "divider",
              bgcolor: "action.hover",
              display: "grid",
              placeItems: "center",
              flexShrink: 0,
              color: "text.secondary",
            }}
          >
            <LinkOutlinedIcon />
          </Box>
        )}
        <Box sx={{ minWidth: 0 }}>
          <Typography sx={{ fontSize: 17, fontWeight: 700 }}>
            {state?.mode === "edit" ? "リンクを編集" : "リンクを追加"}
          </Typography>
          <Typography variant="caption" noWrap sx={{ ...quietText, display: "block" }}>
            {preview ? hostOf(preview) : "ボードに URL をピン留めします"}
          </Typography>
        </Box>
        <Box sx={{ flexGrow: 1 }} />
        <IconButton size="small" aria-label="閉じる" onClick={() => void handleClose()} sx={{ color: "text.secondary" }}>
          <CloseIcon fontSize="small" />
        </IconButton>
      </Box>

      <Box component="form" onSubmit={submit}>
        <DialogContent sx={{ pt: 0 }}>
          <Stack spacing={2.5}>
            {error && <Alert severity="error">{error}</Alert>}
            <TextField
              label="URL"
              value={url}
              onChange={(event) => {
                setUrl(event.target.value);
                if (!state || state.mode === "create") {
                  try {
                    const next = new URL(event.target.value);
                    if (!title || title === hostOf(url)) {
                      setTitle(hostOf(next.href));
                    }
                  } catch {
                    // 入力途中は無視する
                  }
                }
              }}
              placeholder="https://example.com"
              autoFocus
              required
              fullWidth
            />
            <TextField
              label="タイトル"
              value={title}
              onChange={(event) => setTitle(event.target.value)}
              placeholder={preview ? hostOf(preview) : "表示名"}
              fullWidth
            />
            <Box>
              <Typography
                variant="caption"
                color="text.secondary"
                sx={{ fontWeight: 600, display: "block", mb: 1 }}
              >
                ステータス
              </Typography>
              <Stack direction="row" spacing={1}>
                {TASK_STATUSES.map((value) => (
                  <Button
                    key={value}
                    size="small"
                    variant={status === value ? "contained" : "outlined"}
                    onClick={() => setStatus(value)}
                    sx={{ flexGrow: 1, borderColor: "divider" }}
                  >
                    {TASK_STATUS_LABELS[value]}
                  </Button>
                ))}
              </Stack>
            </Box>
            <Box>
              <Typography
                variant="caption"
                color="text.secondary"
                sx={{ fontWeight: 600, display: "block", mb: 1 }}
              >
                ラベル
              </Typography>
              <LabelEditor
                value={labels}
                onChange={setLabels}
                suggestText={() => `${title} ${preview}`}
              />
            </Box>
          </Stack>
        </DialogContent>
        <DialogActions sx={{ px: 3, pb: 2.5 }}>
          <Button onClick={() => void handleClose()} sx={{ color: "text.secondary" }}>
            キャンセル
          </Button>
          <Button type="submit" variant="contained" startIcon={<OpenInNewIcon />} disabled={!url.trim()}>
            {state?.mode === "edit" ? "保存" : "追加"}
          </Button>
        </DialogActions>
      </Box>
    </Dialog>
  );
}

/** 「追加」のアンケート: 要素にある既存アンケートから選んでボードに置く。 */
function SurveyPickerDialog({
  open,
  loading,
  surveys,
  sharedIds,
  canUnshare,
  onClose,
  onSelect,
  onUnshare,
}: {
  open: boolean;
  loading: boolean;
  surveys: Survey[];
  sharedIds: Set<string>;
  canUnshare: boolean;
  onClose: () => void;
  onSelect: (survey: Survey) => void;
  onUnshare: (survey: Survey) => void;
}) {
  return (
    <Dialog open={open} onClose={onClose} fullWidth maxWidth="sm" aria-labelledby="survey-picker-title">
      <Stack direction="row" sx={{ alignItems: "center", px: 3, pt: 2.5, gap: 1 }}>
        <Typography id="survey-picker-title" sx={{ fontSize: 17, fontWeight: 700, flexGrow: 1 }}>
          アンケートを選択
        </Typography>
        <IconButton size="small" aria-label="閉じる" onClick={onClose} sx={{ color: "text.secondary" }}>
          <CloseIcon fontSize="small" />
        </IconButton>
      </Stack>
      <DialogContent sx={{ px: 3, pt: 1.5, pb: 1 }}>
        <Typography variant="caption" sx={{ ...quietText, display: "block", mb: 1.5 }}>
          「共有」を押すと、そのアンケート結果へのリンクがボードに追加されます。
        </Typography>
        <Stack spacing={1}>
          {surveys.map((survey) => {
            const shared = sharedIds.has(survey.id);
            return (
              <Card
                key={survey.id}
                sx={{
                  p: 1.5,
                  display: "flex",
                  alignItems: "center",
                  gap: 1.5,
                }}
              >
                <BallotOutlinedIcon fontSize="small" sx={{ color: "text.secondary" }} />
                <Box sx={{ flexGrow: 1, minWidth: 0 }}>
                  <Typography sx={{ fontSize: 14, fontWeight: 600, wordBreak: "break-word" }}>
                    {survey.title}
                  </Typography>
                  <Typography variant="caption" noWrap sx={{ ...quietText, display: "block" }}>
                    {survey.rowCount}行・{survey.columns.length}列・{survey.fileName}
                  </Typography>
                </Box>
                {shared ? (
                  <Stack direction="row" spacing={1} sx={{ alignItems: "center", flexShrink: 0 }}>
                    <Chip size="small" color="primary" variant="outlined" label="共有中" />
                    {canUnshare && (
                      <Button size="small" color="error" onClick={() => onUnshare(survey)}>
                        共有停止
                      </Button>
                    )}
                  </Stack>
                ) : (
                  <Button
                    size="small"
                    variant="outlined"
                    aria-label={`「${survey.title}」を共有`}
                    onClick={() => onSelect(survey)}
                    sx={{ flexShrink: 0 }}
                  >
                    共有
                  </Button>
                )}
              </Card>
            );
          })}
          {surveys.length === 0 && (
            <Typography variant="body2" sx={{ ...quietText, py: 2 }}>
              {loading ? "読み込み中..." : "アンケートがありません。「資料」タブからCSVをアップロードできます。"}
            </Typography>
          )}
        </Stack>
      </DialogContent>
    </Dialog>
  );
}

function TaskCard({
  task,
  assigneeText,
  mine,
  revealDelay = 0,
  dragApi,
  onMove,
  onOpen,
  onEdit,
  onDelete,
}: {
  task: Task;
  assigneeText: string;
  mine?: boolean;
  revealDelay?: number;
  dragApi: CardDragApi;
  onMove: (id: string, status: TaskStatus) => void;
  onOpen: (task: Task) => void;
  onEdit: (task: Task) => void;
  onDelete: (id: string) => void;
}) {
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  const { can } = usePermissions();
  const canEdit = can("task.edit");
  const canDelete = can("task.delete");
  const overdue = isOverdue(task.dueDate) && task.status !== "done";
  const waiting = openDependencyCount(task.blockedBy);
  const openCard = useCardOpen(() => onOpen(task));
  // HTML の draggable は使わない (カードの中の文字を選択できなくなる)。
  const drag = useCardDrag({
    enabled: canEdit,
    payload: { kind: "task", id: task.id, title: task.title },
    onMove: dragApi.move,
    onDrop: dragApi.drop,
    onCancel: dragApi.cancel,
  });

  return (
    <>
      <Card
        {...openCard}
        // openCard の判定 (動いた量・ダブルクリック) とドラッグの両方を動かす。
        onPointerDown={(event) => {
          openCard.onPointerDown(event);
          drag.onPointerDown(event);
        }}
        onClickCapture={drag.onClickCapture}
        sx={{
          p: 1.25,
          cursor: "pointer",
          opacity: drag.dragging ? 0.4 : 1,
          transition: "background-color 120ms, opacity 120ms",
          animation: `ocFadeUp 320ms cubic-bezier(0.22, 1, 0.36, 1) ${revealDelay}ms backwards`,
          "&:hover": { bgcolor: "action.hover" },
          "& button, & a, & input, & textarea, & select": { cursor: "pointer" },
          ...(mine && {
            bgcolor: "action.selected",
            border: "1px solid",
            borderRadius: "var(--oc-radius-surface)",
            borderColor: "primary.main",
            "&:hover": { bgcolor: "action.selected" },
          }),
        }}
      >
        <Stack direction="row" spacing={0.5} sx={{ alignItems: "flex-start" }}>
          {canEdit && (
            <DragIndicatorOutlinedIcon
              aria-hidden
              sx={{ fontSize: 18, color: "text.secondary", cursor: "grab", mt: "2px", flexShrink: 0 }}
            />
          )}
          <Box sx={{ flexGrow: 1, minWidth: 0 }}>
            <Typography
              sx={{
                fontSize: 14,
                lineHeight: 1.45,
                fontWeight: 600,
                wordBreak: "break-word",
                ...(task.status === "done" && {
                  textDecoration: "line-through",
                  fontWeight: 400,
                  ...quietText,
                }),
              }}
            >
              {task.title}
            </Typography>
            <Stack
              direction="row"
              sx={{ mt: 1, alignItems: "center", flexWrap: "wrap", columnGap: 1.25, rowGap: 0.5 }}
            >
              <Box sx={{ display: "inline-flex", alignItems: "center", gap: 0.5 }}>
                <PersonOutlinedIcon sx={{ fontSize: 14, color: "text.secondary" }} />
                <Typography variant="caption" sx={quietText}>
                  {assigneeText}
                </Typography>
              </Box>
              {task.dueDate &&
                (overdue ? (
                  <Box
                    sx={{
                      display: "inline-flex",
                      alignItems: "center",
                      gap: 0.4,
                      px: 0.75,
                      py: 0.25,
                      border: borderTokens.strong,
                      bgcolor: "background.paper",
                      color: "text.primary",
                      borderRadius: "var(--oc-radius-small)",
                    }}
                  >
                    <CalendarTodayIcon sx={{ fontSize: 13 }} />
                    <Typography variant="caption" sx={{ fontWeight: 700, color: "inherit" }}>
                      期限切れ {formatDueWithWeekday(task.dueDate)}
                    </Typography>
                  </Box>
                ) : (
                  <Box sx={{ display: "inline-flex", alignItems: "center", gap: 0.4 }}>
                    <CalendarTodayIcon sx={{ fontSize: 13, color: "text.secondary" }} />
                    <Typography variant="caption" sx={quietText}>
                      {formatDueWithWeekday(task.dueDate)}
                    </Typography>
                  </Box>
                ))}
              <Box sx={{ display: "inline-flex", alignItems: "center", gap: 0.5 }}>
                <Box sx={{ width: 8, height: 8, bgcolor: priorityColor[task.priority], flexShrink: 0 }} />
                <Typography variant="caption" sx={quietText}>
                  {PRIORITY_LABELS[task.priority]}
                </Typography>
              </Box>
              {task.recurrence !== "none" && (
                <Box sx={{ display: "inline-flex", alignItems: "center", gap: 0.5 }}>
                  <RepeatIcon sx={{ fontSize: 14, color: "text.secondary" }} />
                  <Typography variant="caption" sx={quietText}>
                    {RECURRENCE_LABELS[task.recurrence]}
                  </Typography>
                </Box>
              )}
              {waiting > 0 && (
                <Tooltip title={`未完了の依存先が ${waiting} 件あります (移動は制限されません)`} arrow>
                  <Box
                    sx={{
                      display: "inline-flex",
                      alignItems: "center",
                      gap: 0.4,
                      px: 0.75,
                      py: 0.25,
                      border: borderTokens.line,
                      bgcolor: "action.hover",
                      borderRadius: "var(--oc-radius-small)",
                    }}
                  >
                    <AccountTreeOutlinedIcon sx={{ fontSize: 13, color: "text.secondary" }} />
                    <Typography variant="caption" sx={{ fontWeight: 700 }}>
                      依存待ち {waiting}
                    </Typography>
                  </Box>
                </Tooltip>
              )}
            </Stack>
            {(task.checklist?.total ?? 0) > 0 && (
              <Box sx={{ display: "inline-flex", alignItems: "center", gap: 0.5, mt: 0.75 }}>
                <ChecklistOutlinedIcon sx={{ fontSize: 14, color: "text.secondary" }} />
                <Typography
                  variant="caption"
                  sx={{
                    fontWeight: 600,
                    ...(task.checklist?.done === task.checklist?.total
                      ? { color: "text.primary" }
                      : quietText),
                  }}
                >
                  {task.checklist?.done ?? 0}/{task.checklist?.total ?? 0}
                </Typography>
              </Box>
            )}
            {task.labels.length > 0 && (
              <Box sx={{ mt: 0.75 }}>
                <LabelChips labels={task.labels} />
              </Box>
            )}
          </Box>
          <Stack direction="row" spacing={0.25} sx={{ flexShrink: 0 }}>
            <Tooltip title="詳細を開く">
              <IconButton
                size="small"
                aria-label={`${task.title}の詳細を開く`}
                onClick={(event) => {
                  event.stopPropagation();
                  onOpen(task);
                }}
                sx={{ mt: -0.5, color: "text.secondary" }}
              >
                <OpenInNewIcon fontSize="small" />
              </IconButton>
            </Tooltip>
            {(canEdit || canDelete) && (
              <IconButton
                size="small"
                aria-label="タスクメニュー"
                onClick={(event) => setAnchor(event.currentTarget)}
                sx={{ mt: -0.5, mr: -0.5, color: "text.secondary" }}
              >
                <MoreHorizIcon fontSize="small" />
              </IconButton>
            )}
          </Stack>
        </Stack>

        <Menu anchorEl={anchor} open={!!anchor} onClose={() => setAnchor(null)} disableRestoreFocus>
          {canEdit && (
            <MenuItem
              onClick={() => {
                setAnchor(null);
                onEdit(task);
              }}
            >
              <ListItemIcon>
                <EditOutlinedIcon fontSize="small" />
              </ListItemIcon>
              編集
            </MenuItem>
          )}
          {canEdit &&
            TASK_STATUSES.map((status) => {
              const StatusIcon = STATUS_ICONS[status];
              return (
                <MenuItem
                  key={status}
                  disabled={status === task.status}
                  onClick={() => {
                    setAnchor(null);
                    onMove(task.id, status);
                  }}
                >
                  <ListItemIcon>
                    <StatusIcon fontSize="small" />
                  </ListItemIcon>
                  「{TASK_STATUS_LABELS[status]}」へ移動
                </MenuItem>
              );
            })}
          {canDelete && (
            <MenuItem
              sx={{ color: "error.main" }}
              onClick={() => {
                setAnchor(null);
                onDelete(task.id);
              }}
            >
              <ListItemIcon>
                <DeleteOutlinedIcon fontSize="small" sx={{ color: "error.main" }} />
              </ListItemIcon>
              削除
            </MenuItem>
          )}
        </Menu>
      </Card>
      <CardDragGhost point={drag.point} title={task.title} />
    </>
  );
}

/** タスク詳細のチェックリスト。追加・完了・削除をその場で行う。 */
function TaskChecklist({
  task,
  version,
  onChanged,
}: {
  task: Task;
  version: number;
  onChanged: () => Promise<void>;
}) {
  const [items, setItems] = useState<TaskChecklistItem[]>([]);
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { can } = usePermissions();
  const canEdit = can("task.edit");

  const load = useCallback(async () => {
    try {
      const data = await api<{ items: TaskChecklistItem[] }>(`/tasks/${task.id}/checklist`);
      setItems(data.items);
      setError(null);
    } catch {
      setError("チェックリストを取得できませんでした");
    }
  }, [task.id]);

  useEffect(() => {
    void load();
  }, [load, version]);

  const total = items.length;
  const done = items.filter((item) => item.done).length;
  const percent = total === 0 ? 0 : Math.round((done / total) * 100);

  async function add() {
    const text = draft.trim();
    if (!text || busy) return;
    setBusy(true);
    try {
      const data = await api<{ item: TaskChecklistItem }>(`/tasks/${task.id}/checklist`, {
        method: "POST",
        body: JSON.stringify({ text }),
      });
      setItems((current) => [...current, data.item]);
      setDraft("");
      await onChanged();
    } catch {
      setError("項目を追加できませんでした");
    } finally {
      setBusy(false);
    }
  }

  async function toggle(item: TaskChecklistItem) {
    setItems((current) =>
      current.map((row) => (row.id === item.id ? { ...row, done: !row.done } : row)),
    );
    try {
      await api(`/tasks/${task.id}/checklist/${item.id}`, {
        method: "PATCH",
        body: JSON.stringify({ done: !item.done }),
      });
      await onChanged();
    } catch {
      setItems((current) =>
        current.map((row) => (row.id === item.id ? { ...row, done: item.done } : row)),
      );
      setError("項目を更新できませんでした");
    }
  }

  async function remove(item: TaskChecklistItem) {
    setItems((current) => current.filter((row) => row.id !== item.id));
    try {
      await api(`/tasks/${task.id}/checklist/${item.id}`, { method: "DELETE" });
      await onChanged();
    } catch {
      setItems((current) => [...current, item]);
      setError("項目を削除できませんでした");
    }
  }

  return (
    <Box>
      <Stack direction="row" sx={{ alignItems: "center", gap: 1, mb: 1 }}>
        <ChecklistOutlinedIcon sx={{ fontSize: 18, color: "text.secondary" }} />
        <Typography sx={{ fontSize: 14, fontWeight: 700, flexGrow: 1 }}>
          チェックリスト
        </Typography>
        {total > 0 && (
          <Typography variant="caption" sx={quietText}>
            {done}/{total}
          </Typography>
        )}
      </Stack>

      {error && (
        <Alert severity="error" sx={{ mb: 1 }} onClose={() => setError(null)}>
          {error}
        </Alert>
      )}

      {total > 0 && (
        <Box
          sx={{
            height: 6,
            mb: 1.25,
            bgcolor: "action.hover",
            overflow: "hidden",
          }}
          role="progressbar"
          aria-valuenow={percent}
          aria-valuemin={0}
          aria-valuemax={100}
        >
          <Box sx={{ width: `${percent}%`, height: "100%", bgcolor: "primary.main" }} />
        </Box>
      )}

      <Stack spacing={0.25}>
        {items.map((item) => (
          <Stack
            key={item.id}
            direction="row"
            sx={{ alignItems: "center", gap: 0.5, "&:hover .checklist-delete": { opacity: 1 } }}
          >
            <Checkbox
              size="small"
              checked={item.done}
              disabled={!canEdit}
              onChange={() => void toggle(item)}
              slotProps={{ input: { "aria-label": item.text } }}
            />
            <Typography
              variant="body2"
              sx={{
                flexGrow: 1,
                minWidth: 0,
                wordBreak: "break-word",
                ...(item.done && {
                  textDecoration: "line-through",
                  color: "text.secondary",
                }),
              }}
            >
              {item.text}
            </Typography>
            {canEdit && (
              <IconButton
                className="checklist-delete"
                size="small"
                aria-label="項目を削除"
                onClick={() => void remove(item)}
                sx={{ color: "text.secondary", opacity: { xs: 1, md: 0 }, transition: "opacity 120ms" }}
              >
                <CloseIcon sx={{ fontSize: 15 }} />
              </IconButton>
            )}
          </Stack>
        ))}
      </Stack>

      {canEdit && (
        <Stack direction="row" spacing={1} sx={{ mt: 1 }}>
          <TextField
            size="small"
            fullWidth
            placeholder="項目を追加 (例: 資料を共有する)"
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter" && !event.nativeEvent.isComposing) {
                event.preventDefault();
                void add();
              }
            }}
            slotProps={{ htmlInput: { maxLength: 200 } }}
          />
          <Button
            variant="outlined"
            size="small"
            startIcon={<AddIcon sx={{ fontSize: 16 }} />}
            disabled={busy || !draft.trim()}
            onClick={() => void add()}
            sx={{ flexShrink: 0 }}
          >
            追加
          </Button>
        </Stack>
      )}
    </Box>
  );
}

/** タスクの依存 (待っている / 待たれている)。追加・解除と、依存先タスクへのリンク。 */
function TaskDependencies({
  task,
  tasks,
  onChanged,
  onOpenTask,
}: {
  task: Task;
  tasks: Task[];
  onChanged: () => Promise<void>;
  onOpenTask: (id: string) => void;
}) {
  const { can } = usePermissions();
  const canEdit = can("task.edit");
  const [pick, setPick] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const blockedBy = task.blockedBy;
  const waiting = openDependencyCount(blockedBy);
  const taken = new Set([task.id, ...blockedBy.map((ref) => ref.id)]);
  const options = tasks
    .filter((candidate) => !taken.has(candidate.id) && candidate.groupId === task.groupId)
    .sort((a, b) => a.title.localeCompare(b.title, "ja"));

  async function add() {
    if (!pick || busy) return;
    setBusy(true);
    try {
      await api(`/tasks/${task.id}/dependencies`, {
        method: "POST",
        body: JSON.stringify({ dependsOnTaskId: pick }),
      });
      setPick("");
      setError(null);
      await onChanged();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "依存を追加できませんでした");
    } finally {
      setBusy(false);
    }
  }

  async function remove(dependsOnTaskId: string) {
    if (busy) return;
    setBusy(true);
    try {
      await api(`/tasks/${task.id}/dependencies/${dependsOnTaskId}`, { method: "DELETE" });
      setError(null);
      await onChanged();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "依存を解除できませんでした");
    } finally {
      setBusy(false);
    }
  }

  function row(ref: TaskDependencyRef, removable: boolean) {
    return (
      <Stack key={ref.id} direction="row" sx={{ alignItems: "center", gap: 0.5 }}>
        <Chip size="small" label={TASK_STATUS_LABELS[ref.status]} sx={{ flexShrink: 0 }} />
        <Button
          size="small"
          onClick={() => onOpenTask(ref.id)}
          sx={{
            flexGrow: 1,
            minWidth: 0,
            justifyContent: "flex-start",
            textAlign: "left",
            py: 0.25,
            color: "text.primary",
          }}
        >
          <Typography
            variant="body2"
            sx={{
              wordBreak: "break-word",
              ...(ref.status === "done" && {
                color: "text.secondary",
                textDecoration: "line-through",
              }),
            }}
          >
            {ref.title}
          </Typography>
        </Button>
        {removable && (
          <IconButton
            size="small"
            aria-label="依存を解除"
            disabled={busy}
            onClick={() => void remove(ref.id)}
            sx={{ color: "text.secondary" }}
          >
            <CloseIcon sx={{ fontSize: 15 }} />
          </IconButton>
        )}
      </Stack>
    );
  }

  return (
    <Box>
      <Stack direction="row" sx={{ alignItems: "center", gap: 1, mb: 1 }}>
        <AccountTreeOutlinedIcon sx={{ fontSize: 18, color: "text.secondary" }} />
        <Typography sx={{ fontSize: 14, fontWeight: 700, flexGrow: 1 }}>依存</Typography>
        {waiting > 0 && <Chip size="small" label={`依存待ち ${waiting}`} />}
      </Stack>

      {error && (
        <Alert severity="error" sx={{ mb: 1 }} onClose={() => setError(null)}>
          {error}
        </Alert>
      )}
      {waiting > 0 && (
        <Alert severity="warning" sx={{ mb: 1 }}>
          未完了の依存が {waiting} 件あります (移動は制限されません)
        </Alert>
      )}

      <Typography variant="caption" sx={{ ...quietText, fontWeight: 600 }}>
        待っているタスク
      </Typography>
      {blockedBy.length === 0 ? (
        <Typography variant="body2" color="text.secondary">
          なし
        </Typography>
      ) : (
        <Stack spacing={0.25}>{blockedBy.map((ref) => row(ref, canEdit))}</Stack>
      )}

      <Typography variant="caption" sx={{ ...quietText, fontWeight: 600, mt: 1 }}>
        このタスクを待っているタスク
      </Typography>
      {task.blocks.length === 0 ? (
        <Typography variant="body2" color="text.secondary">
          なし
        </Typography>
      ) : (
        <Stack spacing={0.25}>{task.blocks.map((ref) => row(ref, false))}</Stack>
      )}

      {canEdit && (
        <Stack direction="row" spacing={1} sx={{ mt: 1, alignItems: "flex-start" }}>
          <TextField
            select
            size="small"
            fullWidth
            label="依存先のタスク"
            value={pick}
            onChange={(event) => setPick(event.target.value)}
            disabled={busy || options.length === 0}
            helperText={options.length === 0 ? "追加できるタスクがありません" : undefined}
            slotProps={{
              select: {
                // 未選択でもプレースホルダが読めるようにする (ボード上部の絞り込みと同じ作法)。
                displayEmpty: true,
                renderValue: (value: unknown) =>
                  value === ""
                    ? "選択してください"
                    : (options.find((candidate) => candidate.id === value)?.title ??
                      "選択してください"),
                inputProps: { "aria-label": "依存先のタスク" },
              },
            }}
          >
            <MenuItem value="" disabled>
              選択してください
            </MenuItem>
            {options.map((candidate) => (
              <MenuItem key={candidate.id} value={candidate.id}>
                {candidate.title}
              </MenuItem>
            ))}
          </TextField>
          <Button
            variant="outlined"
            size="small"
            startIcon={<AddIcon sx={{ fontSize: 16 }} />}
            disabled={busy || !pick}
            onClick={() => void add()}
            sx={{ flexShrink: 0, mt: 0.25 }}
          >
            追加
          </Button>
        </Stack>
      )}
    </Box>
  );
}

function TaskDetailDialog({
  task,
  assignee,
  tasks,
  version,
  onClose,
  onEdit,
  onOpenTask,
  onChanged,
  onOpenHistory,
}: {
  task: Task | null;
  assignee: string;
  tasks: Task[];
  version: number;
  onClose: () => void;
  onEdit: (task: Task) => void;
  onOpenTask: (id: string) => void;
  onChanged: () => Promise<void>;
  onOpenHistory?: (entityType: string, entityId: string) => void;
}) {
  const { can } = usePermissions();
  const StatusIcon = task ? STATUS_ICONS[task.status] : CheckCircleOutlinedIcon;
  return (
    <Dialog open={!!task} onClose={onClose} fullWidth maxWidth="sm">
      <Stack direction="row" sx={{ alignItems: "flex-start", px: 3, pt: 2.5, gap: 1 }}>
        <Typography sx={{ fontSize: 20, fontWeight: 700, lineHeight: 1.35, flexGrow: 1 }}>
          {task?.title}
        </Typography>
        <IconButton
          size="small"
          aria-label="閉じる"
          onClick={onClose}
          sx={{ color: "text.secondary", mt: -0.5, mr: -0.5 }}
        >
          <CloseIcon fontSize="small" />
        </IconButton>
      </Stack>
      <DialogContent sx={{ pt: 1.5 }}>
        <Stack spacing={2}>
          <Typography
            variant="body2"
            color={task?.description ? "text.primary" : "text.secondary"}
            sx={{ whiteSpace: "pre-wrap", lineHeight: 1.7 }}
          >
            {task?.description ? (
              <LinkifyText text={task.description} />
            ) : (
              "詳細はありません"
            )}
          </Typography>
          {task && task.labels.length > 0 && <LabelChips labels={task.labels} />}
          <Stack direction="row" sx={{ flexWrap: "wrap", gap: 1 }}>
            {task && (
              <Chip
                size="small"
                icon={<StatusIcon />}
                label={TASK_STATUS_LABELS[task.status]}
              />
            )}
            {task && (
              <Chip
                size="small"
                icon={
                  <Box
                    sx={{
                      width: 8,
                      height: 8,
                      borderRadius: "999px",
                      bgcolor: priorityColor[task.priority],
                      ml: 1,
                    }}
                  />
                }
                label={PRIORITY_LABELS[task.priority]}
              />
            )}
            {task?.dueDate && (
              <Chip size="small" icon={<CalendarTodayIcon />} label={formatDueWithWeekday(task.dueDate)} />
            )}
            {task && task.recurrence !== "none" && (
              <Chip
                size="small"
                icon={<RepeatIcon />}
                label={`${RECURRENCE_LABELS[task.recurrence]}${
                  task.recurrenceUntil ? ` (${task.recurrenceUntil.slice(0, 10).replaceAll("-", "/")} まで)` : ""
                }`}
              />
            )}
            <Chip
              size="small"
              icon={<PersonOutlinedIcon />}
              label={assignee}
            />
          </Stack>
          {task && (
            <>
              <Box sx={{ ...glassSurface, borderRadius: "var(--oc-radius-surface)", p: 1.5 }}>
                <TaskDependencies
                  task={task}
                  tasks={tasks}
                  onChanged={onChanged}
                  onOpenTask={onOpenTask}
                />
              </Box>
              <Box sx={{ ...glassSurface, borderRadius: "var(--oc-radius-surface)", p: 1.5 }}>
                <TaskChecklist task={task} version={version} onChanged={onChanged} />
              </Box>
              <Box sx={{ ...glassSurface, borderRadius: "var(--oc-radius-surface)", p: 1.5 }}>
                <CommentThread
                  targetType="task"
                  targetId={task.id}
                  version={version}
                  dense
                />
              </Box>
            </>
          )}
        </Stack>
      </DialogContent>
      <DialogActions sx={{ px: 3, pb: 2.5 }}>
        {task && onOpenHistory && (
          <Button
            size="small"
            startIcon={<RestoreOutlinedIcon fontSize="small" />}
            onClick={() => onOpenHistory("task", task.id)}
            sx={{ color: "text.secondary", mr: "auto" }}
          >
            この項目の履歴
          </Button>
        )}
        <Button onClick={onClose} sx={{ color: "text.secondary" }}>
          閉じる
        </Button>
        {task && can("task.edit") && (
          <Button
            variant="contained"
            startIcon={<EditOutlinedIcon />}
            onClick={() => onEdit(task)}
          >
            編集
          </Button>
        )}
      </DialogActions>
    </Dialog>
  );
}

/** Todoist 風のタスク追加・編集。タイトル→詳細→属性の順に上から積む。 */
function TaskDialog({
  state,
  members,
  groupId,
  currentUserId,
  onClose,
  onSaved,
}: {
  state: DialogState;
  members: MemberSummary[];
  groupId: string | null;
  currentUserId: string | null;
  onClose: () => void;
  onSaved: () => Promise<void>;
}) {
  const editing = state?.mode === "edit" ? state.task : null;
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [priority, setPriority] = useState<Priority>("medium");
  const [status, setStatus] = useState<TaskStatus>("todo");
  const [dueDate, setDueDate] = useState("");
  const [assigneeIds, setAssigneeIds] = useState<string[]>([]);
  const [assigneeSelectors, setAssigneeSelectors] = useState<AssigneeSelector[]>([]);
  const [candidates, setCandidates] = useState<MemberSummary[]>([]);
  const [loadingCandidates, setLoadingCandidates] = useState(true);
  const [fallbackCandidates, setFallbackCandidates] = useState(false);
  const [labels, setLabels] = useState<string[]>([]);
  const [recurrence, setRecurrence] = useState<RecurrenceRule>("none");
  const [recurrenceUntil, setRecurrenceUntil] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // 追加の場で毎回使うのは 題・期限・担当 の 3 つ。残りは 1 段に畳む。
  const [more, setMore] = useState(false);
  const [wildcardsOpen, setWildcardsOpen] = useState(false);

  // 畳んだ設定の現在値を 1 行で出す。開かなくても「何が入っているか」が分かる。
  const moreSummary =
    [
      priority !== "medium" ? `優先度: ${PRIORITY_LABELS[priority]}` : "",
      status !== "todo" ? `状態: ${TASK_STATUS_LABELS[status]}` : "",
      recurrence !== "none" ? `繰り返し: ${RECURRENCE_LABELS[recurrence]}` : "",
      labels.length > 0 ? `ラベル ${labels.length}` : "",
    ]
      .filter(Boolean)
      .join("・") || "優先度・状態・繰り返し・ラベル";

  useEffect(() => {
    if (!state || state.mode === "view") return;
    const task = state.mode === "edit" ? state.task : null;
    setTitle(task?.title ?? "");
    setDescription(task?.description ?? "");
    setPriority(task?.priority ?? "medium");
    setStatus(task?.status ?? (state.mode === "create" ? state.status : "todo"));
    setDueDate(task?.dueDate ?? "");
    // 編集時はワイルドカード展開を除いた明示的な担当だけをフォームに載せる。
    // 追加時は担当を自分にしておく (10 人のチームでは大半が自分のタスク)。
    setAssigneeIds(
      task ? (task.directAssigneeIds ?? task.assigneeIds) : currentUserId ? [currentUserId] : [],
    );
    setAssigneeSelectors(task?.assigneeSelectors ?? []);
    setWildcardsOpen(Boolean(task?.assigneeSelectors.length));
    setMore(
      Boolean(
        task &&
          (task.recurrence !== "none" || task.priority !== "medium" || task.labels.length > 0),
      ),
    );
    setLabels(task?.labels ?? []);
    setRecurrence(task?.recurrence ?? "none");
    setRecurrenceUntil(task?.recurrenceUntil ?? "");
    setError(null);
  }, [state]);

  useEffect(() => {
    if (!state || state.mode === "view") return;
    let cancelled = false;
    setCandidates([]);
    setLoadingCandidates(true);
    setFallbackCandidates(false);
    api<{ members: MemberSummary[] }>(
      `/members${groupId ? `?groupId=${encodeURIComponent(groupId)}` : ""}`,
    )
      .then((data) => {
        if (!cancelled) setCandidates(data.members);
      })
      .catch(() => {
        if (cancelled) return;
        // グループの取得に失敗したらボードのメンバー一覧で代替する
        setCandidates(members);
        setFallbackCandidates(true);
      })
      .finally(() => {
        if (!cancelled) setLoadingCandidates(false);
      });
    return () => {
      cancelled = true;
    };
    // members は失敗時のフォールバック専用。再取得で一覧を巻き戻さないよう依存に含めない。
  }, [state, groupId]);

  function toggleSelector(selector: AssigneeSelector) {
    setAssigneeSelectors((prev) =>
      prev.includes(selector)
        ? prev.filter((item) => item !== selector)
        : [...prev, selector],
    );
  }

  /** ワイルドカードで対象になるメンバー。選択の即時フィードバック用で、
   *  保存するのはセレクタ側 (参照時に展開される) 。 */
  const coveredIds = new Set<string>();
  for (const selector of assigneeSelectors) {
    for (const member of candidates) {
      if (selector === "all" || member.role === selector) {
        coveredIds.add(member.id);
      }
    }
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!state) return;
    setBusy(true);
    setError(null);
    const body = JSON.stringify({
      title,
      description: description || null,
      priority,
      status,
      dueDate: dueDate || null,
      assigneeIds,
      assigneeSelectors,
      labels,
      recurrence,
      recurrenceUntil: recurrence === "none" ? null : recurrenceUntil || null,
      ...(state.mode === "create" ? { groupId } : {}),
    });
    try {
      if (state.mode === "edit") {
        await api(`/tasks/${state.task.id}`, { method: "PATCH", body });
      } else {
        await api("/tasks", { method: "POST", body });
      }
      await onSaved();
    } catch (err) {
      setError(describeError(err, "保存できませんでした。入力内容と権限を確認して、もう一度試してください"));
    } finally {
      setBusy(false);
    }
  }

  // 書きかけがあるまま背景タップ・Esc で消えないように、閉じる前に確認する。
  const baseStatus = state?.mode === "create" ? state.status : "todo";
  const sameSet = (a: string[], b: string[]) => [...a].sort().join(",") === [...b].sort().join(",");
  const dirty =
    title.trim() !== (editing?.title ?? "") ||
    description.trim() !== (editing?.description ?? "") ||
    priority !== (editing?.priority ?? "medium") ||
    status !== (editing?.status ?? baseStatus) ||
    dueDate !== (editing?.dueDate ?? "") ||
    assigneeIds.slice().sort().join(",") !==
      (editing
        ? (editing.directAssigneeIds ?? editing.assigneeIds).slice().sort().join(",")
        : currentUserId
          ? currentUserId
          : "") ||
    !sameSet(assigneeSelectors, editing?.assigneeSelectors ?? []) ||
    !sameSet(labels, editing?.labels ?? []) ||
    recurrence !== (editing?.recurrence ?? "none") ||
    recurrenceUntil !== (editing?.recurrenceUntil ?? "");
  const handleClose = useDirtyClose(dirty, onClose);
  const StatusIcon = STATUS_ICONS[status];

  return (
    <Dialog
      open={!!state && state.mode !== "view"}
      onClose={handleClose}
      fullWidth
      maxWidth="sm"
    >
      <Box component="form" onSubmit={submit}>
        <Stack direction="row" sx={{ alignItems: "center", px: 2.5, pt: 2, gap: 1 }}>
          <Typography sx={{ fontSize: 13, fontWeight: 700, color: "text.secondary", flexGrow: 1 }}>
            {editing ? "タスクを編集" : "タスクを追加"}
          </Typography>
          <IconButton
            size="small"
            aria-label="閉じる"
            onClick={() => void handleClose()}
            sx={{ color: "text.secondary" }}
          >
            <CloseIcon fontSize="small" />
          </IconButton>
        </Stack>

        <DialogContent sx={{ px: 2.5, pt: 1 }}>
          <Stack spacing={1.5}>
            {error && <Alert severity="error">{error}</Alert>}
            <TextField
              value={title}
              onChange={(event) => setTitle(event.target.value)}
              placeholder="タスク名"
              required
              autoFocus
              fullWidth
              multiline
              slotProps={{ htmlInput: { "aria-label": "タイトル" } }}
              sx={{ ...plainInput, "& textarea, & input": { fontSize: 20, fontWeight: 700 } }}
            />
            <TextField
              value={description}
              onChange={(event) => setDescription(event.target.value)}
              placeholder="詳細を追加…"
              multiline
              minRows={3}
              fullWidth
              slotProps={{ htmlInput: { "aria-label": "詳細" } }}
              sx={plainInput}
            />

            {/* 雛形から始めたい人だけが使う。入力の前に置くと最初の一歩が重い。 */}
            <TemplateBar
              groupId={groupId}
              kind="task"
              buildPayload={() =>
                ({
                  title,
                  description: description || null,
                  priority,
                  status,
                  labels,
                  assigneeIds,
                  assigneeSelectors,
                  dueTime: dueDate.includes("T") ? dueDate.slice(11, 16) : null,
                }) satisfies TaskTemplatePayload
              }
              onApply={(payload) => {
                const task = payload as TaskTemplatePayload;
                setTitle(task.title);
                setDescription(task.description ?? "");
                setPriority(task.priority);
                setStatus(task.status);
                setLabels(task.labels);
                setAssigneeIds(task.assigneeIds);
                setAssigneeSelectors(task.assigneeSelectors);
                if (task.dueTime) setDueDate(`${nowJst().slice(0, 10)}T${task.dueTime}`);
              }}
            />

            <Box sx={{ height: 12 }} />

            <PropertyGrid
              cells={[
                {
                  span: 2,
                  content: (
                    <DateTimeField
                      value={dueDate}
                      onChange={setDueDate}
                      label="期限"
                      quick
                    />
                  ),
                },
              ]}
            />

            <Box>
              <Button
                size="small"
                onClick={() => setMore((value) => !value)}
                aria-expanded={more}
                aria-controls="task-more"
                startIcon={<MoreHorizIcon sx={{ fontSize: 18 }} />}
                sx={{ minWidth: 0, px: 1, color: "text.secondary" }}
              >
                {more ? "追加の設定を閉じる" : `追加の設定 (${moreSummary})`}
              </Button>
            </Box>

            {more && (
            <Box id="task-more">
            <PropertyGrid
              cells={[
                {
                  span: 2,
                  content: (
                    <Stack direction="row" spacing={1}>
                      <TextField
                        select
                        value={priority}
                        onChange={(event) => setPriority(event.target.value as Priority)}
                        sx={{ ...boxedInput, flex: 1 }}
                        slotProps={{
                          select: {
                            renderValue: (value) => `優先度: ${PRIORITY_LABELS[value as Priority]}`,
                            inputProps: { "aria-label": "優先度" },
                          },
                          input: {
                            startAdornment: (
                              <Box
                                sx={{
                                  width: 8,
                                  height: 8,
                                  bgcolor: priorityColor[priority],
                                  mr: 1,
                                }}
                              />
                            ),
                          },
                        }}
                      >
                        {PRIORITIES.map((value) => (
                          <MenuItem key={value} value={value}>
                            {PRIORITY_LABELS[value]}
                          </MenuItem>
                        ))}
                      </TextField>
                      <TextField
                        select
                        value={status}
                        onChange={(event) => setStatus(event.target.value as TaskStatus)}
                        sx={{ ...boxedInput, flex: 1 }}
                        slotProps={{
                          select: {
                            renderValue: (value) => `状態: ${TASK_STATUS_LABELS[value as TaskStatus]}`,
                            inputProps: { "aria-label": "状態" },
                          },
                          input: {
                            startAdornment: (
                              <StatusIcon
                                sx={{ fontSize: 18, mr: 1, color: "text.secondary" }}
                              />
                            ),
                          },
                        }}
                      >
                        {TASK_STATUSES.map((value) => (
                          <MenuItem key={value} value={value}>
                            {TASK_STATUS_LABELS[value]}
                          </MenuItem>
                        ))}
                      </TextField>
                    </Stack>
                  ),
                },
                {
                  span: 2,
                  content: (
                    <Stack direction="row" spacing={1} sx={{ alignItems: "center" }}>
                      <TextField
                        select
                        value={recurrence}
                        onChange={(event) => setRecurrence(event.target.value as RecurrenceRule)}
                        sx={{ ...boxedInput, flex: 1 }}
                        slotProps={{
                          select: {
                            renderValue: (value) =>
                              `繰り返し: ${RECURRENCE_LABELS[value as RecurrenceRule]}`,
                            inputProps: { "aria-label": "繰り返し" },
                          },
                          input: {
                            startAdornment: (
                              <RepeatIcon sx={{ fontSize: 18, mr: 1, color: "text.secondary" }} />
                            ),
                          },
                        }}
                      >
                        {RECURRENCE_RULES.map((value) => (
                          <MenuItem key={value} value={value}>
                            {RECURRENCE_LABELS[value]}
                          </MenuItem>
                        ))}
                      </TextField>
                      {recurrence !== "none" && (
                        <DateTimeField
                          value={recurrenceUntil}
                          onChange={setRecurrenceUntil}
                          label="繰り返し終了"
                          dateOnly
                            />
                      )}
                    </Stack>
                  ),
                },
              ]}
            />
            {recurrence !== "none" && (
              <Typography variant="caption" sx={quietText}>
                完了にすると、期限を基準に次のタスクを自動で作成します (期限の設定が必要です)。
              </Typography>
            )}
            </Box>
            )}

            <Box>
              <Stack
                direction="row"
                sx={{ alignItems: "center", flexWrap: "wrap", columnGap: 1, rowGap: 0.5, mb: 0.75 }}
              >
                <Typography
                  id="task-assignee-label"
                  variant="caption"
                  sx={{ ...quietText, fontWeight: 600 }}
                >
                  担当
                </Typography>
                <Button
                  size="small"
                  onClick={() => setWildcardsOpen((value) => !value)}
                  aria-expanded={wildcardsOpen}
                  aria-controls="task-assignee-wildcards"
                  endIcon={wildcardsOpen ? <ExpandLessIcon /> : <ExpandMoreIcon />}
                  sx={{ minWidth: 0, px: 1, color: "text.secondary" }}
                >
                  まとめて担当{assigneeSelectors.length > 0 ? ` (${assigneeSelectors.length})` : ""}
                </Button>
                {(assigneeIds.length > 0 || assigneeSelectors.length > 0) && (
                  <Button
                    size="small"
                    variant="outlined"
                    color="error"
                    sx={{ minWidth: 0, px: 1 }}
                    onClick={() => {
                      setAssigneeIds([]);
                      setAssigneeSelectors([]);
                    }}
                  >
                    クリア
                  </Button>
                )}
              </Stack>
              {wildcardsOpen && (
                <Box id="task-assignee-wildcards" sx={{ mb: 1 }}>
                  <Stack direction="row" sx={{ flexWrap: "wrap", gap: 0.75, mb: 0.75 }}>
                    {ASSIGNEE_SELECTORS.map((selector) => (
                      <Button
                        key={selector}
                        size="small"
                        variant={assigneeSelectors.includes(selector) ? "contained" : "outlined"}
                        sx={{ minWidth: 0, px: 1, borderColor: "divider" }}
                        onClick={() => toggleSelector(selector)}
                      >
                        {ASSIGNEE_SELECTOR_LABELS[selector]}
                      </Button>
                    ))}
                  </Stack>
                  <Typography variant="caption" sx={{ ...quietText, display: "block" }}>
                    全員・運営・管理メンバー・メンバーで選ぶと、あとから参加したメンバーにも自動で適用されます
                  </Typography>
                </Box>
              )}
              {coveredIds.size > 0 && (wildcardsOpen || assigneeSelectors.length > 0) && (
                <Typography variant="caption" sx={{ ...quietText, display: "block", mb: 0.75 }}>
                  該当: {candidates
                    .filter((member) => coveredIds.has(member.id))
                    .map((member) => member.name)
                    .join("、")}
                </Typography>
              )}
              <Box
                sx={{
                  border: "1px solid",
                  borderRadius: "var(--oc-radius-surface)",
                  borderColor: "divider",
                  maxHeight: 200,
                  overflow: "auto",
                  px: 1,
                  py: 0.5,
                }}
              >
                {candidates.length === 0 ? (
                  <Typography variant="caption" sx={quietText}>
                    {loadingCandidates ? "読み込み中..." : "候補がありません"}
                  </Typography>
                ) : (
                  <FormGroup aria-labelledby="task-assignee-label">
                    {candidates.map((member) => (
                      <FormControlLabel
                        key={member.id}
                        sx={{ display: "flex", ml: 0 }}
                        control={
                          <Checkbox
                            size="small"
                            checked={assigneeIds.includes(member.id) || coveredIds.has(member.id)}
                            disabled={coveredIds.has(member.id)}
                            onChange={(event) =>
                              setAssigneeIds((prev) =>
                                event.target.checked
                                  ? [...prev, member.id]
                                  : prev.filter((id) => id !== member.id),
                              )
                            }
                          />
                        }
                        label={member.name}
                      />
                    ))}
                  </FormGroup>
                )}
              </Box>
              {fallbackCandidates && (
                <Typography
                  variant="caption"
                  sx={{ ...quietText, display: "block", mt: 0.5 }}
                >
                  他のグループのメンバーを含む可能性があります
                </Typography>
              )}
            </Box>

            {more && (
            <Box>
              <Stack direction="row" spacing={0.75} sx={{ alignItems: "center", mb: 1 }}>
                <LabelOutlinedIcon sx={{ fontSize: 16, color: "text.secondary" }} />
                <Typography variant="caption" sx={{ ...quietText, fontWeight: 600 }}>
                  ラベル
                </Typography>
              </Stack>
              <LabelEditor
                value={labels}
                onChange={setLabels}
                suggestText={() => `${title} ${description}`}
              />
            </Box>
            )}
          </Stack>
        </DialogContent>

        <DialogActions sx={{ px: 2.5, pb: 2.5 }}>
          <Button onClick={() => void handleClose()} sx={{ color: "text.secondary" }}>
            キャンセル
          </Button>
          <Button
            type="submit"
            variant="contained"
            startIcon={<SaveOutlinedIcon />}
            disabled={busy || !title.trim()}
          >
            {editing ? "保存" : "追加"}
          </Button>
        </DialogActions>
      </Box>
    </Dialog>
  );
}
