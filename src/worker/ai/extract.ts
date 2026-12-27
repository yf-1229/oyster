import {
  buildFromClassification,
  candidateLines,
  extractByKeyword,
  MAX_EXTRACT_LINES,
  type ExtractMember,
  type MinuteExtraction,
} from "../../shared/minute-extract";
import type { SessionUser } from "../../shared/tasks";
import type { Bindings } from "../types";
import { runClef } from "./clef";

const MIN_CLASSIFY_SCORE = 0.7;

type MinuteText = {
  title: string;
  heldAt: string;
  bodyMarkdown: string;
};

/**
 * clef に行ごとの分類だけを聞く。決定事項か / タスクかを 0..1 で答えさせ、
 * 期限・担当は共有モジュールの決定的な処理に任せる。
 */
async function classifyWithClef(
  env: Bindings,
  minute: MinuteText,
  lines: string[],
): Promise<Array<{ decision: number; task: number }>> {
  const questions: Record<string, unknown> = {};
  lines.forEach((_, index) => {
    const alias = `l${index + 1}`;
    questions[`${alias}_d`] = {
      type: "noul",
      instructions: `state の行 ${alias} は会議の「決定事項」(方針・合意の確定) を表しているか?`,
      criteria: { true: "決定事項を表している", false: "決定事項ではない" },
    };
    questions[`${alias}_t`] = {
      type: "noul",
      instructions: `state の行 ${alias} は「やるべきタスク・宿題・持ち帰り」を表しているか?`,
      criteria: { true: "タスクを表している", false: "タスクではない" },
    };
  });

  const answers = await runClef(env, {
    model: "clef-flash",
    state: {
      title: minute.title,
      heldAt: minute.heldAt,
      lines: lines.map((line, index) => ({ id: `l${index + 1}`, text: line })),
    },
    questions: questions as never,
  });

  return lines.map((_, index) => {
    const alias = `l${index + 1}`;
    const decision = answers[`${alias}_d`]?.noul;
    const task = answers[`${alias}_t`]?.noul;
    return {
      decision: typeof decision === "number" ? decision : 0,
      task: typeof task === "number" ? task : 0,
    };
  });
}

/**
 * 議事録から決定事項・タスク候補を抽出する。結果は登録せず返すだけ。
 * user.aiFeaturesEnabled=false なら外部に本文を送らずキーワード候補のみ。
 * LLM が失敗した場合もキーワード候補にフォールバックする。
 */
export async function extractMinuteCandidates(
  env: Bindings,
  user: SessionUser,
  minute: MinuteText,
  members: ExtractMember[],
): Promise<MinuteExtraction> {
  const lines = candidateLines(minute.bodyMarkdown);
  if (lines.length === 0) {
    return { source: "keyword", decisions: [], tasks: [] };
  }

  if (user.aiFeaturesEnabled) {
    try {
      const scores = await classifyWithClef(env, minute, lines.slice(0, MAX_EXTRACT_LINES));
      const extraction = buildFromClassification(
        lines.slice(0, MAX_EXTRACT_LINES),
        scores,
        members,
        minute.heldAt,
        MIN_CLASSIFY_SCORE,
      );
      return extraction;
    } catch {
      // clef_unavailable 等はキーワード候補にフォールバック
    }
  }

  return extractByKeyword(minute.bodyMarkdown, members, minute.heldAt);
}
