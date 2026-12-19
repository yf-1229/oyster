/**
 * 外部 LLM 操作 API (/api/ext) の OpenAPI スキーマ。
 * ChatGPT の GPTs Actions などに取り込んで使う。サーバー URL は実行環境から渡す。
 */

import { PRODUCT_NAME } from "../shared/brand";

export type OpenApiDocument = Record<string, unknown>;

const taskSchema = {
  type: "object",
  properties: {
    id: { type: "string" },
    title: { type: "string" },
    description: { type: ["string", "null"] },
    status: { type: "string", enum: ["todo", "doing", "done"] },
    priority: { type: "string", enum: ["high", "medium", "low"] },
    dueDate: {
      type: ["string", "null"],
      description: "期限。JST の YYYY-MM-DDTHH:mm 形式 (例: 2026-01-31T18:00)。日付だけの場合は 23:59 扱い。",
    },
    assigneeIds: {
      type: "array",
      items: { type: "string" },
      description: "担当者のユーザー ID。ワイルドカードで展開された担当も含む。",
    },
    directAssigneeIds: {
      type: "array",
      items: { type: "string" },
      description: "明示的に保存された担当者のユーザー ID。編集フォームはこちらを使う。",
    },
    assigneeSelectors: {
      type: "array",
      items: { type: "string", enum: ["all", "owner", "admin", "member"] },
      description: "担当のワイルドカード選択。",
    },
    labels: { type: "array", items: { type: "string" } },
    checklist: {
      type: "object",
      description: "チェックリストの進捗 (項目の本文はアプリのタスク詳細で取得する)。",
      properties: {
        total: { type: "integer" },
        done: { type: "integer" },
      },
    },
    groupId: { type: "string" },
    createdBy: { type: ["string", "null"] },
    createdAt: { type: "string" },
    updatedAt: { type: "string" },
  },
};

const eventSchema = {
  type: "object",
  properties: {
    id: { type: "string" },
    title: { type: "string" },
    startsAt: { type: "string", description: "開始日時。JST の YYYY-MM-DDTHH:mm 形式。" },
    endsAt: { type: ["string", "null"], description: "終了日時。JST の YYYY-MM-DDTHH:mm 形式。" },
    location: { type: ["string", "null"] },
    description: { type: ["string", "null"] },
    labels: { type: "array", items: { type: "string" } },
    groupId: { type: "string" },
    createdBy: { type: ["string", "null"] },
    createdAt: { type: "string" },
    updatedAt: { type: "string" },
  },
};

const attendanceSchema = {
  type: "object",
  properties: {
    eventId: { type: "string" },
    userId: { type: "string" },
    status: { type: "string", enum: ["yes", "no", "maybe"] },
    comment: { type: ["string", "null"] },
    updatedAt: { type: "string" },
  },
};

export const taskInputSchema = {
  type: "object",
  required: ["title"],
  properties: {
    title: { type: "string", description: "タスクのタイトル (必須)。" },
    description: { type: "string" },
    status: { type: "string", enum: ["todo", "doing", "done"], default: "todo" },
    priority: { type: "string", enum: ["high", "medium", "low"], default: "medium" },
    dueDate: {
      type: "string",
      description: "期限。JST の YYYY-MM-DDTHH:mm 形式 (例: 2026-01-31T18:00)。日付だけでもよい。",
    },
    assigneeIds: {
      type: "array",
      items: { type: "string" },
      description: "担当者のユーザー ID。事前に GET /groups/{groupId}/members で確認する。",
    },
    assigneeSelectors: {
      type: "array",
      items: { type: "string", enum: ["all", "owner", "admin", "member"] },
    },
    labels: { type: "array", items: { type: "string" } },
  },
  additionalProperties: false,
};

export const taskPatchSchema = {
  ...taskInputSchema,
  required: [],
  description: "更新する項目だけを含めること (1 つ以上)。",
};

export const eventInputSchema = {
  type: "object",
  required: ["title", "startsAt"],
  properties: {
    title: { type: "string", description: "イベントのタイトル (必須)。" },
    startsAt: { type: "string", description: "開始日時。JST の YYYY-MM-DDTHH:mm 形式 (必須)。" },
    endsAt: { type: "string", description: "終了日時。JST の YYYY-MM-DDTHH:mm 形式。" },
    location: { type: "string" },
    description: { type: "string" },
    labels: { type: "array", items: { type: "string" } },
  },
  additionalProperties: false,
};

export const eventPatchSchema = {
  ...eventInputSchema,
  required: [],
  description: "更新する項目だけを含めること (1 つ以上)。",
};

export const attendanceInputSchema = {
  type: "object",
  required: ["status"],
  properties: {
    status: {
      type: "string",
      enum: ["yes", "no", "maybe"],
      description: "出席=yes / 欠席=no / 未定=maybe (必須)。",
    },
    comment: { type: "string" },
  },
  additionalProperties: false,
};

function jsonBody(description: string, schema: Record<string, unknown>) {
  return {
    description,
    content: { "application/json": { schema } },
    required: true,
  };
}

export function extOpenApiSchema(baseUrl: string): OpenApiDocument {
  const serverUrl = `${baseUrl.replace(/\/+$/, "")}/api/ext`;
  return {
    openapi: "3.1.0",
    info: {
      title: `${PRODUCT_NAME} 操作 API`,
      version: "1.0.0",
      description:
        `チーム作業アプリ ${PRODUCT_NAME} を操作する API。まず GET /me で利用できるグループを確認し、` +
        "GET /groups/{groupId}/members で担当者候補の ID を確認してから操作すること。" +
        "日時はすべて日本時間 (JST) の YYYY-MM-DDTHH:mm 形式。操作はトークン所有者の権限で実行され、アプリの監査履歴にも記録される。",
    },
    servers: [{ url: serverUrl }],
    security: [{ bearerAuth: [] }],
    components: {
      securitySchemes: {
        bearerAuth: {
          type: "http",
          scheme: "bearer",
          description: "マイ設定で発行した API トークン (oclabo_ で始まる)。",
        },
      },
      schemas: {
        Error: {
          type: "object",
          properties: {
            error: { type: "string", description: "エラーコード。" },
            issues: {
              type: "array",
              items: {
                type: "object",
                properties: {
                  path: { type: "array", items: { type: ["string", "number"] } },
                  message: { type: "string" },
                },
              },
              description: "リクエストの検証エラー (error=invalid_body のとき)。",
            },
          },
        },
        Task: taskSchema,
        Event: eventSchema,
        Attendance: attendanceSchema,
      },
    },
    paths: {
      "/me": {
        get: {
          operationId: "getMe",
          summary: "自分の情報と利用できるグループ",
          responses: {
            200: {
              description: "トークン所有者の情報と、アクセスできるグループ一覧。",
              content: {
                "application/json": {
                  schema: {
                    type: "object",
                    properties: {
                      user: {
                        type: "object",
                        properties: {
                          id: { type: "string" },
                          name: { type: "string" },
                          role: { type: "string", enum: ["owner", "guest"] },
                        },
                      },
                      groups: {
                        type: "array",
                        items: {
                          type: "object",
                          properties: { id: { type: "string" }, name: { type: "string" } },
                        },
                      },
                    },
                  },
                },
              },
            },
            401: { description: "トークンが無効。", content: { "application/json": { schema: { $ref: "#/components/schemas/Error" } } } },
          },
        },
      },
      "/groups/{groupId}/members": {
        get: {
          operationId: "listGroupMembers",
          summary: "グループのメンバー一覧",
          description: "担当者を指定するときは、まずこの API でユーザー ID を確認する。",
          parameters: [
            { name: "groupId", in: "path", required: true, schema: { type: "string" } },
          ],
          responses: {
            200: {
              description: "メンバー一覧。",
              content: {
                "application/json": {
                  schema: {
                    type: "object",
                    properties: {
                      members: {
                        type: "array",
                        items: {
                          type: "object",
                          properties: { id: { type: "string" }, name: { type: "string" } },
                        },
                      },
                    },
                  },
                },
              },
            },
            403: { description: "このグループへのアクセス権がない。", content: { "application/json": { schema: { $ref: "#/components/schemas/Error" } } } },
          },
        },
      },
      "/groups/{groupId}/tasks": {
        get: {
          operationId: "listTasks",
          summary: "グループのタスク一覧",
          parameters: [
            { name: "groupId", in: "path", required: true, schema: { type: "string" } },
          ],
          responses: {
            200: {
              description: "削除済みを除くタスク一覧。",
              content: {
                "application/json": {
                  schema: {
                    type: "object",
                    properties: { tasks: { type: "array", items: { $ref: "#/components/schemas/Task" } } },
                  },
                },
              },
            },
            403: { description: "このグループへのアクセス権がない。", content: { "application/json": { schema: { $ref: "#/components/schemas/Error" } } } },
          },
        },
        post: {
          operationId: "createTask",
          summary: "タスクを作成",
          parameters: [
            { name: "groupId", in: "path", required: true, schema: { type: "string" } },
          ],
          requestBody: jsonBody("作成するタスクの内容。", taskInputSchema),
          responses: {
            201: {
              description: "作成されたタスク。",
              content: {
                "application/json": {
                  schema: {
                    type: "object",
                    properties: { task: { $ref: "#/components/schemas/Task" } },
                  },
                },
              },
            },
            400: { description: "入力が不正、または担当者が無効。", content: { "application/json": { schema: { $ref: "#/components/schemas/Error" } } } },
            403: { description: "このグループでタスクを作成する権限がない。", content: { "application/json": { schema: { $ref: "#/components/schemas/Error" } } } },
          },
        },
      },
      "/tasks/{id}": {
        get: {
          operationId: "getTask",
          summary: "タスクを 1 件取得",
          parameters: [{ name: "id", in: "path", required: true, schema: { type: "string" } }],
          responses: {
            200: {
              description: "タスク。",
              content: {
                "application/json": {
                  schema: {
                    type: "object",
                    properties: { task: { $ref: "#/components/schemas/Task" } },
                  },
                },
              },
            },
            404: { description: "タスクが見つからない。", content: { "application/json": { schema: { $ref: "#/components/schemas/Error" } } } },
          },
        },
        patch: {
          operationId: "updateTask",
          summary: "タスクを更新",
          description: "ステータスの完了、担当者・期限の変更など。更新する項目だけを送る。",
          parameters: [{ name: "id", in: "path", required: true, schema: { type: "string" } }],
          requestBody: jsonBody("更新する項目。", taskPatchSchema),
          responses: {
            200: {
              description: "更新されたタスク。",
              content: {
                "application/json": {
                  schema: {
                    type: "object",
                    properties: { task: { $ref: "#/components/schemas/Task" } },
                  },
                },
              },
            },
            400: { description: "入力が不正、または担当者が無効。", content: { "application/json": { schema: { $ref: "#/components/schemas/Error" } } } },
            403: { description: "このタスクを更新する権限がない。", content: { "application/json": { schema: { $ref: "#/components/schemas/Error" } } } },
            404: { description: "タスクが見つからない。", content: { "application/json": { schema: { $ref: "#/components/schemas/Error" } } } },
          },
        },
      },
      "/groups/{groupId}/events": {
        get: {
          operationId: "listEvents",
          summary: "グループのイベントと出欠一覧",
          parameters: [
            { name: "groupId", in: "path", required: true, schema: { type: "string" } },
          ],
          responses: {
            200: {
              description: "イベント一覧と、可視範囲の出欠回答。",
              content: {
                "application/json": {
                  schema: {
                    type: "object",
                    properties: {
                      events: { type: "array", items: { $ref: "#/components/schemas/Event" } },
                      attendance: { type: "array", items: { $ref: "#/components/schemas/Attendance" } },
                    },
                  },
                },
              },
            },
            403: { description: "このグループへのアクセス権がない。", content: { "application/json": { schema: { $ref: "#/components/schemas/Error" } } } },
          },
        },
        post: {
          operationId: "createEvent",
          summary: "イベントを作成",
          parameters: [
            { name: "groupId", in: "path", required: true, schema: { type: "string" } },
          ],
          requestBody: jsonBody("作成するイベントの内容。", eventInputSchema),
          responses: {
            201: {
              description: "作成されたイベント。",
              content: {
                "application/json": {
                  schema: {
                    type: "object",
                    properties: { event: { $ref: "#/components/schemas/Event" } },
                  },
                },
              },
            },
            400: { description: "入力が不正。", content: { "application/json": { schema: { $ref: "#/components/schemas/Error" } } } },
            403: { description: "このグループでイベントを作成する権限がない。", content: { "application/json": { schema: { $ref: "#/components/schemas/Error" } } } },
          },
        },
      },
      "/events/{id}": {
        patch: {
          operationId: "updateEvent",
          summary: "イベントを更新",
          parameters: [{ name: "id", in: "path", required: true, schema: { type: "string" } }],
          requestBody: jsonBody("更新する項目。", eventPatchSchema),
          responses: {
            200: {
              description: "更新されたイベント。",
              content: {
                "application/json": {
                  schema: {
                    type: "object",
                    properties: { event: { $ref: "#/components/schemas/Event" } },
                  },
                },
              },
            },
            400: { description: "入力が不正。", content: { "application/json": { schema: { $ref: "#/components/schemas/Error" } } } },
            403: { description: "このイベントを更新する権限がない。", content: { "application/json": { schema: { $ref: "#/components/schemas/Error" } } } },
            404: { description: "イベントが見つからない。", content: { "application/json": { schema: { $ref: "#/components/schemas/Error" } } } },
          },
        },
      },
      "/events/{id}/attendance": {
        put: {
          operationId: "setAttendance",
          summary: "自分の出欠を登録",
          description: "トークン所有者本人の出欠回答を登録・更新する。",
          parameters: [{ name: "id", in: "path", required: true, schema: { type: "string" } }],
          requestBody: jsonBody("出欠の回答。", attendanceInputSchema),
          responses: {
            200: {
              description: "保存された出欠。",
              content: {
                "application/json": {
                  schema: {
                    type: "object",
                    properties: { attendance: { $ref: "#/components/schemas/Attendance" } },
                  },
                },
              },
            },
            400: { description: "入力が不正。", content: { "application/json": { schema: { $ref: "#/components/schemas/Error" } } } },
            403: { description: "このイベントに出欠を登録する権限がない。", content: { "application/json": { schema: { $ref: "#/components/schemas/Error" } } } },
            404: { description: "イベントが見つからない。", content: { "application/json": { schema: { $ref: "#/components/schemas/Error" } } } },
          },
        },
      },
    },
  };
}
