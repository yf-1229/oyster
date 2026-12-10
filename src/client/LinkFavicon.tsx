import LinkOutlinedIcon from "@mui/icons-material/LinkOutlined";
import { Box } from "@mui/material";
import { useState } from "react";
import { hostOf } from "../shared/files";

/** 共有リンクのファビコン。取得できなければリンクアイコンを出す。 */
export function LinkFavicon({ url, size = 16 }: { url: string; size?: number }) {
  const [failed, setFailed] = useState(false);
  const host = hostOf(url);

  if (failed || !host || !host.includes(".")) {
    return <LinkOutlinedIcon sx={{ fontSize: size, color: "text.secondary" }} />;
  }

  return (
    <Box
      component="img"
      src={`https://www.google.com/s2/favicons?sz=32&domain=${encodeURIComponent(host)}`}
      alt=""
      onError={() => setFailed(true)}
      sx={{ width: size, height: size, border: "1px solid", borderRadius: "16px", borderColor: "divider", flexShrink: 0 }}
    />
  );
}
