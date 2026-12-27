import { Hono } from "hono";
import { z } from "zod";
import { consumeAiRequest } from "../cost-limits";
import { suggestLabelsFromText } from "../files/labels";
import { requireUser } from "../middleware";
import type { App } from "../types";

export const labelRoutes = new Hono<App>();

labelRoutes.use("*", requireUser);

const suggestInput = z.object({ text: z.string().max(4000) }).strict();

labelRoutes.post("/suggest", async (c) => {
  const parsed = suggestInput.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json({ error: "invalid_body" }, 400);
  const user = c.get("user");
  let aiEnabled = user.aiEnabled !== false;
  // 外部 LLM に送るのは LLM_API_URL 設定時だけなので、そのときだけコスト上限を消費する。
  // 超過時はエラーにせず aiEnabled=false と同じキーワード候補へフォールバックする。
  if (aiEnabled && c.env.LLM_API_URL) {
    const ai = await consumeAiRequest(c.env, user.id, 1);
    if (!ai.allowed) aiEnabled = false;
  }
  const labels = await suggestLabelsFromText(c.env, aiEnabled, parsed.data.text);
  return c.json({ labels });
});
