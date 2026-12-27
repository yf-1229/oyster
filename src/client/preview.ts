const now = new Date().toISOString();

const pad = (n: number) => String(n).padStart(2, "0");

/** 固定日付を避けるため、現在からの相対日で YYYY-MM-DDTHH:mm を作る。 */
function localDateTime(offsetDays: number, hour = 18, minute = 0) {
  const d = new Date(Date.now() + offsetDays * 86400000);
  d.setHours(hour, minute, 0, 0);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function json(data: unknown) {
  return new Response(JSON.stringify(data), {
    status: 200,
    headers: { "content-type": "application/json" },
  });
}

const members = [
  { id: "u1", name: "taro", role: "owner" },
  { id: "u2", name: "hanako", role: "member" },
];

const tasks = [
  {
    id: "t1",
    title: "メンバーへの依頼をまとめる",
    description: "次回MTGまでに依頼内容を整理する。",
    status: "doing",
    priority: "high",
    dueDate: localDateTime(3),
    assigneeIds: ["u2"],
    assigneeSelectors: [],
    checklist: { total: 0, done: 0 },
    position: 0,
    createdBy: "u1",
    createdAt: now,
    updatedAt: now,
    deletedAt: null,
    labels: [],
  },
  {
    id: "t2",
    title: "ロゴの候補を出す",
    description: null,
    status: "todo",
    priority: "medium",
    dueDate: null,
    assigneeIds: [],
    assigneeSelectors: [],
    checklist: { total: 0, done: 0 },
    position: 1,
    createdBy: "u1",
    createdAt: now,
    updatedAt: now,
    deletedAt: null,
    labels: [],
  },
];

const attachments = [
  {
    id: "f1",
    filename: "議事録",
    contentType: "text/markdown",
    size: 240,
    labels: ["議事録"],
    suggestedLabels: [],
    status: "todo",
    url: null,
    position: 0,
    editable: true,
    uploadedBy: "u1",
    createdAt: now,
    updatedAt: now,
    deletedAt: null,
  },
  {
    id: "f4",
    filename: "デザイン資料",
    contentType: "text/uri-list",
    size: 0,
    labels: [],
    suggestedLabels: [],
    status: "todo",
    url: "https://www.figma.com/file/example",
    position: 1,
    editable: false,
    uploadedBy: "u1",
    createdAt: now,
    updatedAt: now,
    deletedAt: null,
  },
  {
    id: "f3",
    filename: "予算表",
    contentType: "text/csv",
    size: 42,
    labels: [],
    suggestedLabels: ["予算"],
    status: "doing",
    url: null,
    position: 0,
    editable: false,
    uploadedBy: "u1",
    createdAt: now,
    updatedAt: now,
    deletedAt: null,
  },
  {
    id: "f2",
    filename: "invoice.pdf",
    contentType: "application/pdf",
    size: 20480,
    labels: [],
    suggestedLabels: [],
    status: "done",
    url: null,
    position: 0,
    editable: false,
    uploadedBy: "u1",
    createdAt: now,
    updatedAt: now,
    deletedAt: null,
  },
];

const body = "# 議事録\n\n## 決定事項\n\n- ロゴは青系で進める\n- 次回のミーティングで最終案を確認する\n\n```\nメモ\n```";

export function installPreviewFixtures() {
  const real = window.fetch.bind(window);
  window.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input instanceof Request ? input.url : String(input);
    const path = url.replace(location.origin, "");
    if (path === "/api/me") {
      return json({
        user: {
          id: "u1",
          email: "taro@example.com",
          name: "taro",
          role: "owner",
          status: "active",
          emailVerified: true,
        },
      });
    }
    if (path.startsWith("/api/tasks")) {
      // ボードのドラッグ移動 (PATCH /api/tasks/:id) は 1 件の task を返す。
      const match = path.match(/^\/api\/tasks\/([^/?]+)/);
      if (match && init?.method === "PATCH") {
        const found = tasks.find((item) => item.id === match[1]) ?? tasks[0]!;
        const body = JSON.parse(String(init.body ?? "{}")) as { status?: (typeof tasks)[number]["status"] };
        return json({ task: { ...found, ...(body.status ? { status: body.status } : {}), updatedAt: now } });
      }
      return json({ tasks });
    }
    if (path.startsWith("/api/members")) return json({ members });
    if (path.startsWith("/api/notifications")) return json({ unread: 2 });
    if (path === "/api/files/f3/download") {
      return new Response("項目,金額\nサーバー,1200\nドメイン,900\n", {
        headers: { "content-type": "text/csv" },
      });
    }
    if (/^\/api\/files\/[^/]+$/.test(path)) {
      const id = path.split("/").pop();
      const found = attachments.find((item) => item.id === id) ?? attachments[0]!;
      return json({ attachment: { ...found, bodyMarkdown: found.id === "f1" ? body : null } });
    }
    if (path.startsWith("/api/files")) return json({ attachments });
    return real(input as RequestInfo, init);
  };
}

function clickByText(text: string, selector: string) {
  const element = [...document.querySelectorAll(selector)].find((node) =>
    (node.textContent ?? "").includes(text),
  );
  (element as HTMLElement | undefined)?.click();
  return !!element;
}

export async function runPreviewAutomation() {
  const mode = new URLSearchParams(location.search).get("preview");
  const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
  await wait(500);

  if (mode === "dialog") {
    clickByText("追加", "button");
    await wait(300);
    clickByText("タスク", "[role='menuitem']");
    await wait(300);
    const title = document.querySelector("input[placeholder='カードのタイトル']") as HTMLInputElement | null;
    if (title) {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
      setter.call(title, "請求書のテンプレートを用意");
      title.dispatchEvent(new Event("input", { bubbles: true }));
    }
    return;
  }

  if (mode === "file") {
    clickByText("議事録", "p, h6, span");
    return;
  }

  if (mode === "spread") {
    clickByText("予算表", "p, span");
    return;
  }

  if (mode === "files") {
    clickByText("ファイル", "[role='tab']");
    await wait(400);
    const checks = document.querySelectorAll("input[type='checkbox']");
    (checks[0] as HTMLInputElement | undefined)?.click();
    (checks[2] as HTMLInputElement | undefined)?.click();
  }
}
