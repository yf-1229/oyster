import type { Bindings } from "../types";

type ClefQuestion = {
  type: "noul";
  instructions: string;
  criteria: { true: string; false: string };
};

export type ClefRequest = {
  model: "clef-flash";
  state: Record<string, unknown>;
  questions: Record<string, ClefQuestion>;
};

type ClefAnswer = { noul?: unknown };
type ClefResponse = { answers?: Record<string, ClefAnswer> };

export type ClefChunkScore = {
  relevance: number;
  labels: Record<string, number>;
};

function hasAnswers(answers: Record<string, ClefAnswer> | undefined): answers is Record<string, ClefAnswer> {
  return answers !== undefined && Object.keys(answers).length > 0;
}

export async function runClef(
  env: Bindings,
  request: ClefRequest,
): Promise<Record<string, ClefAnswer>> {
  try {
    const result = (await env.AI.run(
      "@cf/cloudflare/clef-flash",
      request as unknown as Record<string, unknown>,
    )) as ClefResponse;
    if (hasAnswers(result?.answers)) return result.answers;
  } catch {
    // fall through to Experiential Labs
  }

  if (env.LLM_SYSTEMONE_URL && env.LLM_API_KEY) {
    try {
      const res = await fetch(env.LLM_SYSTEMONE_URL, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${env.LLM_API_KEY}`,
        },
        body: JSON.stringify(request),
        signal: AbortSignal.timeout(10000),
      });
      if (res.ok) {
        const data = (await res.json()) as ClefResponse;
        if (hasAnswers(data.answers)) return data.answers;
      }
    } catch {
      // fall through to clef_unavailable
    }
  }

  throw new Error("clef_unavailable");
}

function toScores(
  aliases: Array<{ alias: string; key: string }>,
  answers: Record<string, ClefAnswer>,
): Map<string, number> {
  const scores = new Map<string, number>();
  for (const { alias, key } of aliases) {
    const value = answers[alias]?.noul;
    if (typeof value === "number") scores.set(key, value);
  }
  return scores;
}

export async function scoreChunksWithClef(
  env: Bindings,
  query: string,
  chunks: Array<{ id: string; text: string }>,
  labels: string[] = [],
): Promise<Map<string, ClefChunkScore>> {
  if (chunks.length === 0) return new Map();
  const aliases = chunks.map((chunk, index) => ({ alias: `c${index + 1}`, key: chunk.id }));
  const questions: Record<string, ClefQuestion> = {};
  for (const { alias } of aliases) {
    questions[alias] = {
      type: "noul",
      instructions: `state のチャンク ${alias} はクエリと関連しているか?`,
      criteria: { true: "関連している", false: "関連していない" },
    };
    labels.forEach((label, labelIndex) => {
      questions[`${alias}_l${labelIndex + 1}`] = {
        type: "noul",
        instructions: `state のチャンク ${alias} はラベル『${label}』に当てはまるか?`,
        criteria: { true: "当てはまる", false: "当てはまらない" },
      };
    });
  }

  const answers = await runClef(env, {
    model: "clef-flash",
    state: {
      query,
      chunks: chunks.map((chunk, index) => ({
        id: `c${index + 1}`,
        text: chunk.text.slice(0, 1000),
      })),
    },
    questions,
  });

  const scores = new Map<string, ClefChunkScore>();
  for (const { alias, key } of aliases) {
    const relevance = answers[alias]?.noul;
    if (typeof relevance !== "number") continue;
    const labelScores: Record<string, number> = {};
    labels.forEach((label, labelIndex) => {
      const score = answers[`${alias}_l${labelIndex + 1}`]?.noul;
      if (typeof score === "number") labelScores[label] = score;
    });
    scores.set(key, { relevance, labels: labelScores });
  }
  return scores;
}

export async function scoreLabelsWithClef(
  env: Bindings,
  filename: string,
  text: string,
  labels: string[],
): Promise<Map<string, number>> {
  if (labels.length === 0) return new Map();
  const aliases = labels.map((label, index) => ({ alias: `l${index + 1}`, key: label }));
  const questions: Record<string, ClefQuestion> = {};
  for (const { alias, key } of aliases) {
    questions[alias] = {
      type: "noul",
      instructions: `この資料はラベル『${key}』に当てはまるか?`,
      criteria: { true: "当てはまる", false: "当てはまらない" },
    };
  }

  const answers = await runClef(env, {
    model: "clef-flash",
    state: { filename, text: text.slice(0, 2000) },
    questions,
  });
  return toScores(aliases, answers);
}
