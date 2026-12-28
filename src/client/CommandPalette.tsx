import AttachFileOutlinedIcon from "@mui/icons-material/AttachFileOutlined";
import BallotOutlinedIcon from "@mui/icons-material/BallotOutlined";
import CampaignOutlinedIcon from "@mui/icons-material/CampaignOutlined";
import ChatBubbleOutlineOutlinedIcon from "@mui/icons-material/ChatBubbleOutlineOutlined";
import EventOutlinedIcon from "@mui/icons-material/EventOutlined";
import ForumOutlinedIcon from "@mui/icons-material/ForumOutlined";
import GroupsOutlinedIcon from "@mui/icons-material/GroupsOutlined";
import HomeOutlinedIcon from "@mui/icons-material/HomeOutlined";
import PushPinOutlinedIcon from "@mui/icons-material/PushPinOutlined";
import SearchIcon from "@mui/icons-material/Search";
import SettingsOutlinedIcon from "@mui/icons-material/SettingsOutlined";
import TaskAltIcon from "@mui/icons-material/TaskAlt";
import {
  Box,
  Chip,
  Dialog,
  DialogContent,
  InputAdornment,
  Skeleton,
  Stack,
  TextField,
  Typography,
} from "@mui/material";
import { useEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from "react";
import {
  SEARCH_TYPES,
  SEARCH_TYPE_LABELS,
  type SearchResult,
  type SearchType,
} from "../shared/search";
import type { SessionUser } from "../shared/tasks";
import { api } from "./api";
import { navigate } from "./router";

const TYPE_ICONS: Record<SearchType, typeof TaskAltIcon> = {
  task: TaskAltIcon,
  decision: PushPinOutlinedIcon,
  event: EventOutlinedIcon,
  minute: ForumOutlinedIcon,
  attachment: AttachFileOutlinedIcon,
  survey: BallotOutlinedIcon,
  news: CampaignOutlinedIcon,
  comment: ChatBubbleOutlineOutlinedIcon,
};

type QuickLink = {
  label: string;
  description: string;
  url: string;
  icon: typeof HomeOutlinedIcon;
};

function quickLinks(): QuickLink[] {
  const links: QuickLink[] = [
    { label: "ホーム", description: "自分のタスクとお知らせ", url: "/home", icon: HomeOutlinedIcon },
    {
      label: "グループ",
      description: "グループの一覧とボード",
      url: "/home?tab=groups",
      icon: GroupsOutlinedIcon,
    },
    {
      label: "設定",
      description: "プロフィール・通知・アカウント",
      url: "/home?tab=settings",
      icon: SettingsOutlinedIcon,
    },
    {
      label: "連携",
      description: "ChatGPT / Claude / カレンダー",
      url: "/home?tab=integrations",
      icon: SettingsOutlinedIcon,
    },
  ];
  return links;
}

/** ⌘K / Ctrl+K で開く横断検索とクイック移動。 */
export function CommandPalette({
  open,
  user,
  onClose,
}: {
  open: boolean;
  user: SessionUser;
  onClose: () => void;
}) {
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<SearchResult[]>([]);
  const [loading, setLoading] = useState(false);
  const [active, setActive] = useState(0);
  const listRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (open) {
      setQuery("");
      setResults([]);
      setActive(0);
    }
  }, [open]);

  useEffect(() => {
    const text = query.trim();
    if (!text) {
      setResults([]);
      setLoading(false);
      setActive(0);
      return;
    }
    let cancelled = false;
    setLoading(true);
    const timer = setTimeout(() => {
      api<{ results: SearchResult[] }>(`/search?q=${encodeURIComponent(text)}`)
        .then((data) => {
          if (cancelled) return;
          setResults(data.results);
          setActive(0);
        })
        .catch(() => {
          if (!cancelled) setResults([]);
        })
        .finally(() => {
          if (!cancelled) setLoading(false);
        });
    }, 180);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [query]);

  const quick = useMemo(() => quickLinks(), []);
  const flat = query.trim().length === 0 ? [] : results;

  const sections = useMemo(() => {
    return SEARCH_TYPES.map((type) => ({
      type,
      items: flat.filter((result) => result.type === type),
    })).filter((section) => section.items.length > 0);
  }, [flat]);

  function openUrl(url: string) {
    onClose();
    navigate(url);
  }

  function onKeyDown(event: ReactKeyboardEvent) {
    if (event.key === "Escape") {
      onClose();
      return;
    }
    if (query.trim().length === 0) return;
    if (event.key === "ArrowDown") {
      event.preventDefault();
      setActive((current) => (flat.length === 0 ? 0 : (current + 1) % flat.length));
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      setActive((current) =>
        flat.length === 0 ? 0 : (current - 1 + flat.length) % flat.length,
      );
    } else if (event.key === "Enter") {
      const target = flat[active];
      if (target) {
        event.preventDefault();
        openUrl(target.url);
      }
    }
  }

  useEffect(() => {
    const node = listRef.current?.querySelector<HTMLElement>(`[data-index="${active}"]`);
    node?.scrollIntoView({ block: "nearest" });
  }, [active]);

  return (
    <Dialog
      open={open}
      onClose={onClose}
      fullWidth
      maxWidth="md"
      onKeyDown={onKeyDown}
      sx={{
        "& .MuiDialog-container": {
          alignItems: "flex-start",
          pt: { xs: 2, sm: 8 },
        },
        "& .MuiDialog-paper": {
          m: 2,
          maxHeight: "min(720px, calc(100dvh - 32px))",
        },
      }}
    >
      <DialogContent sx={{ p: 0 }}>
        <Box sx={{ p: 1.5, pb: 1 }}>
          <TextField
            autoFocus
            fullWidth
            variant="standard"
            placeholder="タスク・決定事項・議事録・ファイルを検索…"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            slotProps={{
              input: {
                disableUnderline: true,
                startAdornment: (
                  <InputAdornment position="start">
                    <SearchIcon fontSize="small" sx={{ color: "text.secondary" }} />
                  </InputAdornment>
                ),
                endAdornment: (
                  <InputAdornment position="end">
                    <Chip
                      size="small"
                      label="⌘K"
                      sx={{ height: 20, fontSize: 10, color: "text.secondary" }}
                    />
                  </InputAdornment>
                ),
                sx: { fontSize: 16 },
              },
            }}
          />
        </Box>

        <Box ref={listRef} sx={{ overflowY: "auto", maxHeight: "min(620px, 70dvh)", py: 1 }}>
          {query.trim().length === 0 ? (
            <Box>
              <Typography
                variant="caption"
                color="text.secondary"
                sx={{ display: "block", px: 2, py: 0.5, fontWeight: 700 }}
              >
                クイック移動
              </Typography>
              {quick.map((link) => {
                const Icon = link.icon;
                return (
                  <Box
                    key={link.url}
                    role="button"
                    tabIndex={0}
                    onClick={() => openUrl(link.url)}
                    onKeyDown={(event) => {
                      if (event.key === "Enter") openUrl(link.url);
                    }}
                    sx={{
                      mx: 1,
                      px: 1,
                      py: 1,
                      borderRadius: "var(--oc-radius-small)",
                      display: "flex",
                      alignItems: "center",
                      gap: 1.5,
                      cursor: "pointer",
                      "&:hover": { bgcolor: "action.hover" },
                    }}
                  >
                    <Icon sx={{ fontSize: 20, color: "text.secondary" }} />
                    <Box sx={{ flexGrow: 1, minWidth: 0 }}>
                      <Typography variant="body2" sx={{ fontWeight: 600 }}>
                        {link.label}
                      </Typography>
                      <Typography variant="caption" color="text.secondary">
                        {link.description}
                      </Typography>
                    </Box>
                  </Box>
                );
              })}
              <Typography variant="caption" color="text.secondary" sx={{ px: 2, mt: 1.5, display: "block" }}>
                入力すると全グループのタスク・決定事項・議事録・ファイル・アンケート・お知らせ・コメントを検索します。
              </Typography>
            </Box>
          ) : loading && results.length === 0 ? (
            <Stack spacing={0.5} sx={{ px: 2, py: 1 }}>
              <Skeleton height={40} />
              <Skeleton height={40} />
              <Skeleton height={40} />
            </Stack>
          ) : sections.length === 0 ? (
            <Box sx={{ px: 2, py: 4, textAlign: "center" }}>
              <Typography variant="body2" color="text.secondary">
                「{query.trim()}」に一致する結果はありません
              </Typography>
            </Box>
          ) : (
            sections.map((section) => {
              const Icon = TYPE_ICONS[section.type];
              return (
                <Box key={section.type} sx={{ mb: 0.5 }}>
                  <Typography
                    variant="caption"
                    color="text.secondary"
                    sx={{ display: "block", px: 2, py: 0.5, fontWeight: 700 }}
                  >
                    {SEARCH_TYPE_LABELS[section.type]}
                  </Typography>
                  {section.items.map((item) => {
                    const index = flat.indexOf(item);
                    return (
                      <Box
                        key={`${item.type}:${item.id}`}
                        data-index={index}
                        role="button"
                        tabIndex={-1}
                        onMouseEnter={() => setActive(index)}
                        onClick={() => openUrl(item.url)}
                        sx={{
                          mx: 1,
                          px: 1,
                          py: 0.9,
                          borderRadius: "var(--oc-radius-small)",
                          display: "flex",
                          alignItems: "flex-start",
                          gap: 1.5,
                          cursor: "pointer",
                          bgcolor: index === active ? "action.hover" : "transparent",
                        }}
                      >
                        <Icon sx={{ fontSize: 19, color: "text.secondary", mt: 0.25 }} />
                        <Box sx={{ flexGrow: 1, minWidth: 0 }}>
                          <Stack direction="row" spacing={1} sx={{ alignItems: "center" }}>
                            <Typography
                              variant="body2"
                              sx={{ fontWeight: 600, overflow: "hidden", textOverflow: "ellipsis" }}
                              noWrap
                            >
                              {item.title}
                            </Typography>
                            {item.groupName && (
                              <Chip
                                size="small"
                                label={item.groupName}
                                sx={{ height: 18, fontSize: 10, flexShrink: 0 }}
                              />
                            )}
                          </Stack>
                          {item.snippet && (
                            <Typography
                              variant="caption"
                              color="text.secondary"
                              sx={{
                                display: "block",
                                overflow: "hidden",
                                textOverflow: "ellipsis",
                                whiteSpace: "nowrap",
                              }}
                            >
                              {item.snippet}
                            </Typography>
                          )}
                        </Box>
                      </Box>
                    );
                  })}
                </Box>
              );
            })
          )}
        </Box>

        <Stack
          direction="row"
          sx={{
            mt: 1,
            px: 2,
            py: 0.75,
            alignItems: "center",
            gap: 2,
            color: "text.secondary",
          }}
        >
          <Typography variant="caption">↑↓ 移動</Typography>
          <Typography variant="caption">Enter 開く</Typography>
          <Typography variant="caption">Esc 閉じる</Typography>
          <Box sx={{ flexGrow: 1 }} />
          <Typography variant="caption">横断検索</Typography>
        </Stack>
      </DialogContent>
    </Dialog>
  );
}
