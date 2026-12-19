export type MarkdownSource = {
  filename: string;
  bodyMarkdown: string | null;
  url: string | null;
};

export const SPREADSHEET_EXTENSIONS = ["csv", "tsv", "xlsx", "xls", "ods", "numbers"] as const;

const TEXTUAL_EXTENSIONS = new Set([
  "md",
  "markdown",
  "txt",
  "json",
  "html",
  "htm",
  "xml",
  "yaml",
  "yml",
  "js",
  "ts",
  "tsx",
  "jsx",
  "css",
  "py",
  "rb",
  "go",
  "rs",
  "java",
  "c",
  "cpp",
  "h",
  "sh",
  "sql",
  "ini",
  "conf",
  "log",
  "toml",
]);

const TEXTUAL_TYPES = new Set([
  "application/json",
  "application/xml",
  "application/yaml",
  "application/x-yaml",
]);

function extension(filename: string) {
  const index = filename.lastIndexOf(".");
  return index >= 0 ? filename.slice(index + 1).toLowerCase() : "";
}

function isSpreadsheetExtension(filename: string) {
  return (SPREADSHEET_EXTENSIONS as readonly string[]).includes(extension(filename));
}

function isDelimitedType(contentType: string) {
  return (
    contentType === "text/csv" ||
    contentType === "text/tab-separated-values" ||
    contentType === "application/csv"
  );
}

export function isSpreadsheetFile(filename: string, contentType: string) {
  const type = contentType.toLowerCase();
  return (
    isSpreadsheetExtension(filename) ||
    isDelimitedType(type) ||
    type.includes("spreadsheetml") ||
    type.includes("ms-excel") ||
    type.includes("opendocument.spreadsheet")
  );
}

export function isXlsxFile(filename: string, contentType: string) {
  return extension(filename) === "xlsx" || contentType.toLowerCase().includes("spreadsheetml");
}

export function isDelimitedFile(filename: string, contentType: string) {
  const ext = extension(filename);
  return ext === "csv" || ext === "tsv" || isDelimitedType(contentType.toLowerCase());
}

export function reorderIds(ids: string[], draggedId: string, beforeId: string | null): string[] {
  const without = ids.filter((id) => id !== draggedId);
  if (!beforeId) return [...without, draggedId];
  const index = without.indexOf(beforeId);
  if (index < 0) return [...without, draggedId];
  without.splice(index, 0, draggedId);
  return without;
}

export function hostOf(url: string) {
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
}

/** オリジンが変わっても、同じグループのアンケート共有リンクだけを識別する。 */
export function surveyShareIdFromPath(value: string | null, groupId: string): string | null {
  if (!value || !groupId) return null;
  try {
    const url = new URL(value, "http://relative.invalid");
    if (url.protocol !== "http:" && url.protocol !== "https:") return null;
    const match = url.pathname.match(/^\/groups\/([^/]+)\/?$/);
    if (!match?.[1]) return null;
    let pathGroupId: string;
    try {
      pathGroupId = decodeURIComponent(match[1]);
    } catch {
      return null;
    }
    if (pathGroupId !== groupId) return null;
    return url.searchParams.get("survey");
  } catch {
    return null;
  }
}

/** ブラウザが共有カードとして扱う ID。旧形式の外部似た URL は除外する。 */
export function surveyShareIdForClient(
  value: string | null,
  attachmentId: string,
  groupId: string,
  origin: string,
): string | null {
  const id = surveyShareIdFromPath(value, groupId);
  if (!id) return null;
  if (attachmentId.startsWith("survey-")) return id;
  try {
    const base = new URL(origin);
    const url = new URL(value ?? "", base);
    return url.origin === base.origin ? id : null;
  } catch {
    return null;
  }
}

export function isTextualFile(filename: string, contentType: string) {
  const type = contentType.toLowerCase();
  if (isSpreadsheetFile(filename, contentType)) return false;
  if (type.startsWith("image/") || type === "application/pdf") return false;
  if (type.startsWith("text/")) return true;
  if (TEXTUAL_TYPES.has(type)) return true;
  return TEXTUAL_EXTENSIONS.has(extension(filename));
}

export function buildMarkdownBundle(items: MarkdownSource[]) {
  const sections: string[] = [];
  let skipped = 0;
  for (const item of items) {
    const title = item.filename.replace(/\s+/g, " ").trim() || "無題";
    if (item.url) {
      sections.push(`## ${title}\n\nURL: ${item.url}`);
    } else if (item.bodyMarkdown !== null) {
      const body = item.bodyMarkdown.trim();
      sections.push(body ? `## ${title}\n\n${body}` : `## ${title}`);
    } else {
      skipped += 1;
    }
  }
  return { markdown: sections.join("\n\n---\n\n"), included: sections.length, skipped };
}

/**
 * Spreadsheet file を表にするための最小パーサ。
 * 引用符内のカンマ・改行・二重引用符を扱う。
 */
export function parseDelimited(text: string, delimiter: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;

  for (let index = 0; index < text.length; index += 1) {
    const char = text[index]!;
    if (quoted) {
      if (char === '"') {
        if (text[index + 1] === '"') {
          cell += '"';
          index += 1;
        } else {
          quoted = false;
        }
      } else {
        cell += char;
      }
    } else if (char === '"') {
      quoted = true;
    } else if (char === delimiter) {
      row.push(cell);
      cell = "";
    } else if (char === "\n") {
      row.push(cell);
      rows.push(row);
      row = [];
      cell = "";
    } else if (char !== "\r") {
      cell += char;
    }
  }

  if (cell !== "" || row.length > 0) {
    row.push(cell);
    rows.push(row);
  }
  return rows;
}
