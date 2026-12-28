import LinkOutlinedIcon from "@mui/icons-material/LinkOutlined";
import { Box } from "@mui/material";
import { useState } from "react";
import { hostOf } from "../shared/files";

/** 共有リンクのファビコン。サイト自身の /favicon.ico を直接取得し、
 *  取得できなければリンクアイコンを出す (外部の favicon サービスは使わない)。 */
export function LinkFavicon({ url, size = 16 }: { url: string; size?: number }) {
  const [failed, setFailed] = useState(false);
  const host = hostOf(url);

  if (failed || !host || !host.includes(".")) {
    return <LinkOutlinedIcon sx={{ fontSize: size, color: "text.secondary" }} />;
  }

  return (
    <Box
      component="img"
      src={`https://${host}/favicon.ico`}
      alt=""
      onError={() => setFailed(true)}
      sx={{ width: size, height: size, border: "1px solid", borderRadius: "var(--oc-radius-small)", borderColor: "divider", flexShrink: 0 }}
    />
  );
}
