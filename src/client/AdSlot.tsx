import { useEffect, useRef } from "react";
import { Box, Link, Stack, Typography } from "@mui/material";
import {
  adSenseScriptUrl,
  PR_LINKS,
  resolveAdSlots,
  type AdSlotId,
  type ResolvedAdSlot,
} from "../shared/adsense";
import { useLocale } from "./i18n";

declare global {
  interface Window {
    adsbygoogle?: unknown[];
  }
}

/**
 * 公開トップの広告枠。ビルド時に埋め込まれる環境変数から設定を解決する。
 * publisher ID / slot ID が未設定・不正な枠は自社プロモーション (PR 枠) になる。
 * 手動配置の ins タグのみで、自動広告 (enable_page_level_ads) は使わない。
 */
const RESOLVED_AD_SLOTS = resolveAdSlots({
  publisherId: import.meta.env.VITE_ADSENSE_PUBLISHER_ID,
  slotHome1: import.meta.env.VITE_ADSENSE_SLOT_HOME_1,
  slotHome2: import.meta.env.VITE_ADSENSE_SLOT_HOME_2,
});

/**
 * adsbygoogle.js は「枠が画面に近づいてから 1 回だけ」読み込む。
 * モジュール-level の singleton なので、2 枠あってもスクリプトは 1 本だけ。
 * フォールバック (PR 枠) ではこの関数は一切呼ばれない。
 */
let adsenseScriptPromise: Promise<void> | null = null;

function loadAdSenseScript(publisherId: string): Promise<void> {
  adsenseScriptPromise ??= new Promise((resolve) => {
    const script = document.createElement("script");
    script.async = true;
    script.src = adSenseScriptUrl(publisherId);
    script.crossOrigin = "anonymous";
    script.addEventListener("load", () => resolve());
    // 読み込み失敗時も続行する。枠は予約高さを保ったまま。
    script.addEventListener("error", () => resolve());
    document.head.appendChild(script);
  });
  return adsenseScriptPromise;
}

async function pushAd(config: Extract<ResolvedAdSlot, { kind: "adsense" }>): Promise<void> {
  await loadAdSenseScript(config.publisherId);
  try {
    (window.adsbygoogle ??= []).push({});
  } catch {
    // push が失敗しても広告が出ないだけ。例外でページを壊さない。
  }
}

/**
 * 広告枠 1 本分。公開トップ (未ログイン) でのみ描画すること。
 *
 * - 枠の直上に小さく「広告」(PR 枠は「PR」) のラベルのみ表示する (ステマ規制対応)。
 * - コンテナはテーマの CSS 変数に連動 (固定の白背景にしない)。
 * - min-height で高さを事前予約し、広告未読込・PR 時も同じ高さを保つ (レイアウトシフト防止)。
 */
export function AdSlot({ slot }: { slot: AdSlotId }) {
  const { t } = useLocale();
  const config = RESOLVED_AD_SLOTS[slot];
  const ad = config.kind === "adsense" ? config : null;
  const boxRef = useRef<HTMLDivElement>(null);
  const pushedRef = useRef(false);

  // 初期表示をブロックしないよう、枠が画面に近づいてから 1 回だけスクリプトを読み込み push する。
  useEffect(() => {
    if (!ad || pushedRef.current) return;
    const el = boxRef.current;
    if (!el) return;
    if (typeof IntersectionObserver === "undefined") {
      pushedRef.current = true;
      void pushAd(ad);
      return;
    }
    const io = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          io.disconnect();
          if (pushedRef.current) return;
          pushedRef.current = true;
          void pushAd(ad);
        }
      },
      { rootMargin: "600px 0px" },
    );
    io.observe(el);
    return () => io.disconnect();
  }, [ad]);

  return (
    <Box component="section" aria-label={ad ? t("ads.label") : t("ads.prLabel")} sx={{ my: { xs: 6, md: 8 } }}>
      <Typography component="p" sx={{ fontSize: 11, letterSpacing: "0.08em", color: "text.secondary", mb: 0.5 }}>
        {ad ? t("ads.label") : t("ads.prLabel")}
      </Typography>
      <Box
        ref={boxRef}
        sx={{
          minHeight: { xs: 250, md: 280 },
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          overflow: "hidden",
          px: 2,
          py: 2,
          borderRadius: "var(--oc-radius-surface)",
          border: "1px dashed",
          borderColor: "border.faint",
          bgcolor: "background.paper",
        }}
      >
        {ad ? (
          <ins
            className="adsbygoogle"
            style={{ display: "block", width: "100%" }}
            data-ad-client={ad.publisherId}
            data-ad-slot={ad.slotId}
            data-ad-format="auto"
            data-full-width-responsive="true"
          />
        ) : (
          <PrCard />
        )}
      </Box>
    </Box>
  );
}

/** ID 未設定時のフォールバック。自社プロモーション枠。「PR」表示付きで広告と誤認させない。 */
function PrCard() {
  const { t } = useLocale();
  return (
    <Stack spacing={0.75} sx={{ textAlign: "center", maxWidth: 420 }}>
      <Typography variant="body2" sx={{ fontWeight: 600 }}>
        {t("ads.prTitle")}
      </Typography>
      <Typography variant="caption" color="text.secondary" sx={{ lineHeight: 1.6 }}>
        {t("ads.prBody")}
      </Typography>
      <Stack direction="row" spacing={2} sx={{ justifyContent: "center", flexWrap: "wrap", rowGap: 0.5 }}>
        {PR_LINKS.map((link) => (
          <Link
            key={link.href}
            href={link.href}
            target="_blank"
            rel="noreferrer"
            underline="hover"
            sx={{
              color: "text.secondary",
              fontSize: 13,
              minHeight: 44,
              display: "inline-flex",
              alignItems: "center",
            }}
          >
            {link.name}
          </Link>
        ))}
      </Stack>
    </Stack>
  );
}
