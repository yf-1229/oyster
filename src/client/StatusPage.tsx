import BlockOutlinedIcon from "@mui/icons-material/BlockOutlined";
import MarkEmailReadOutlinedIcon from "@mui/icons-material/MarkEmailReadOutlined";
import { Alert, Box, Button, Stack, Typography } from "@mui/material";
import { useState } from "react";
import type { SessionUser } from "../shared/tasks";
import { authClient } from "./auth-client";

/**
 * メール未確認 / アカウント停止中 / 承認待ち (旧データ) のときに表示する。
 * 利用できない理由とログアウト・再確認の導線だけを持つ。
 */
export function StatusPage({
  user,
  onLogout,
  onRefresh,
}: {
  user: SessionUser;
  onLogout: () => void;
  onRefresh: () => void;
}) {
  const [notice, setNotice] = useState<string | null>(null);
  const [noticeKind, setNoticeKind] = useState<"ok" | "error">("ok");
  const [busy, setBusy] = useState(false);

  const unverified = !user.emailVerified;

  const content = unverified
    ? {
        icon: <MarkEmailReadOutlinedIcon sx={{ fontSize: 30 }} />,
        title: "メールを確認してください",
        body: "このアカウントはメール未確認です。Google でログインし直すか、確認メールを再送してください。",
      }
    : {
        icon: <BlockOutlinedIcon sx={{ fontSize: 30 }} />,
        title: "このアカウントは利用できません",
        body: "アカウントが停止中か、承認待ちのままです。再開はオーナーにご依頼ください。",
      };

  async function resend() {
    setBusy(true);
    const result = await authClient.sendVerificationEmail({
      email: user.email,
      callbackURL: window.location.origin,
    });
    setBusy(false);
    setNotice(
      result.error ? "送信できませんでした。時間をおいて再試行してください。" : "確認メールを送信しました。",
    );
    setNoticeKind(result.error ? "error" : "ok");
  }

  return (
    <Box sx={{ minHeight: "100dvh", display: "grid", placeItems: "center", p: 3 }}>
      <Box sx={{ width: "100%", maxWidth: 440, textAlign: "center" }}>
        <Box
          sx={{
            width: 60,
            height: 60,
            border: "1px solid",
            borderRadius: "16px",
            borderColor: "divider",
            bgcolor: "background.paper",
            color: "primary.main",
            display: "grid",
            placeItems: "center",
            mx: "auto",
            mb: 2.5,
          }}
        >
          {content.icon}
        </Box>
        <Typography variant="h5" gutterBottom>
          {content.title}
        </Typography>
        <Typography variant="body2" color="text.secondary" sx={{ mb: 3, lineHeight: 1.7 }}>
          {content.body}
        </Typography>

        {notice && (
          <Alert severity={noticeKind === "error" ? "error" : "success"} sx={{ mb: 2, textAlign: "left" }}>
            {notice}
          </Alert>
        )}

        <Stack spacing={1.5}>
          <Button variant="contained" size="large" onClick={onRefresh} sx={{ height: 44 }}>
            状態を再確認
          </Button>
          {unverified && (
            <Button onClick={resend} disabled={busy} sx={{ color: "text.secondary" }}>
              確認メールを再送
            </Button>
          )}
          <Button onClick={onLogout} sx={{ color: "text.secondary" }}>
            ログアウト
          </Button>
        </Stack>
      </Box>
    </Box>
  );
}
