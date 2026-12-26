import { isSpreadsheetFile, isTextualFile } from "../../shared/files";
import { MAX_BODY_CHARS } from "../../shared/limits";

export type ExtractedBody = { bodyMarkdown: string | null; truncated: boolean };

function clip(text: string): ExtractedBody {
  if (text.length <= MAX_BODY_CHARS) return { bodyMarkdown: text, truncated: false };
  return { bodyMarkdown: text.slice(0, MAX_BODY_CHARS), truncated: true };
}

/**
 * アップロードされたファイルから Markdown 本文を取り出す。
 * 取り出せない形式 (画像・スプレッドシート・Office 等) は null。
 * cMapUrl は必須。自配信の cmaps (public/cmaps) を指定すること。外部 CDN への
 * フォールバックは持たない (外部依存・改ざんリスクを残さないため)。
 */
export async function extractBody(file: File, cMapUrl: string): Promise<ExtractedBody> {
  const none: ExtractedBody = { bodyMarkdown: null, truncated: false };
  if (isSpreadsheetFile(file.name, file.type) || file.type.startsWith("image/")) return none;
  try {
    if (file.type === "application/pdf") {
      const { extractText, getDocumentProxy } = await import("unpdf");
      const document = await getDocumentProxy(new Uint8Array(await file.arrayBuffer()), {
        cMapUrl,
        cMapPacked: true,
        useWorkerFetch: true,
      });
      const { text } = await extractText(document, { mergePages: true });
      return clip(text);
    }
    if (isTextualFile(file.name, file.type)) {
      const text = new TextDecoder().decode(await file.arrayBuffer());
      if (text.includes("\0")) return none;
      return clip(text);
    }
  } catch {
    // 抽出できなくても添付としては保存する
    return none;
  }
  return none;
}
