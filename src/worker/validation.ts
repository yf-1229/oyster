import { z } from "zod";
import { COMMENT_TARGET_TYPES, REACTION_EMOJIS } from "../shared/comments";
import { ATTENDANCE_STATUSES, EXPORT_TYPES } from "../shared/domain";
import { TEXT_LIMITS } from "../shared/limits";
import { LEVELS } from "../shared/permissions";
import { ASSIGNEE_SELECTORS, PRIORITIES, RECURRENCE_RULES, TASK_STATUSES } from "../shared/tasks";
import { AUTOMATION_TRIGGER_TYPES, AUTOMATION_ACTION_TYPES } from "../shared/automation";
import { DIGEST_FREQUENCIES } from "../shared/digest";
import { TEMPLATE_KINDS } from "../shared/templates";
import { checkUrl } from "../shared/url";

const title = z.string().trim().min(1).max(TEXT_LIMITS.title);

function realDate(value: string) {
  const [year, month, day] = value.split("-").map(Number);
  if (year === undefined || month === undefined || day === undefined) return false;
  const probe = new Date(Date.UTC(year, month - 1, day));
  return (
    probe.getUTCFullYear() === year &&
    probe.getUTCMonth() === month - 1 &&
    probe.getUTCDate() === day
  );
}

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine(realDate);
const isoDateTime = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2})?$/)
  .refine((value) => {
    const [date, time] = value.split("T");
    if (!date || !time || !realDate(date)) return false;
    const [hour, minute, second = 0] = time.split(":").map(Number);
    return (
      hour !== undefined && minute !== undefined && hour <= 23 && minute <= 59 && second <= 59
    );
  })
  .or(
    z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/)
      .refine(realDate),
  );
const nullableText = (max: number) =>
  z
    .string()
    .max(max)
    .nullish()
    .transform((v) => v ?? null);
const labels = z.array(z.string().trim().min(1).max(TEXT_LIMITS.label)).max(TEXT_LIMITS.labelCount);
const taskDueDate = isoDateTime.transform((value) =>
  value.length === 10 ? `${value}T23:59` : value.slice(0, 16),
);
const assigneeIds = z.array(z.string().trim().min(1).max(100)).max(50);
const assigneeSelectors = z
  .array(z.enum(ASSIGNEE_SELECTORS))
  .max(ASSIGNEE_SELECTORS.length)
  .transform((v) => [...new Set(v)]);

export const taskInput = z
  .object({
    title,
    description: nullableText(TEXT_LIMITS.taskDescription),
    priority: z.enum(PRIORITIES).default("medium"),
    status: z.enum(TASK_STATUSES).default("todo"),
    dueDate: taskDueDate
      .nullish()
      .transform((v) => v ?? null),
    assigneeIds: assigneeIds.default([]),
    assigneeSelectors: assigneeSelectors.default([]),
    labels: labels.default([]),
    recurrence: z.enum(RECURRENCE_RULES).default("none"),
    recurrenceUntil: isoDate
      .nullish()
      .transform((v) => v ?? null),
    groupId: z.string().trim().min(1).max(100),
  })
  .strict();

export const taskPatch = z
  .object({
    title: title.optional(),
    description: nullableText(TEXT_LIMITS.taskDescription).optional(),
    priority: z.enum(PRIORITIES).optional(),
    dueDate: taskDueDate
      .nullish()
      .transform((v) => v ?? null)
      .optional(),
    status: z.enum(TASK_STATUSES).optional(),
    assigneeIds: assigneeIds.optional(),
    assigneeSelectors: assigneeSelectors.optional(),
    labels: labels.optional(),
    recurrence: z.enum(RECURRENCE_RULES).optional(),
    recurrenceUntil: isoDate
      .nullish()
      .transform((v) => v ?? null)
      .optional(),
    groupId: z.string().trim().min(1).max(100).optional(),
  })
  .strict()
  .refine((v) => Object.keys(v).length > 0, { message: "no fields to update" });

export const decisionInput = z
  .object({
    title,
    body: z.string().max(TEXT_LIMITS.decisionBody).default(""),
    decidedAt: isoDate,
    pinned: z.boolean().default(false),
    labels: labels.default([]),
    groupId: z.string().trim().min(1).max(100),
  })
  .strict();

export const decisionPatch = z
  .object({
    title: title.optional(),
    body: z.string().max(TEXT_LIMITS.decisionBody).optional(),
    decidedAt: isoDate.optional(),
    pinned: z.boolean().optional(),
    labels: labels.optional(),
  })
  .strict()
  .refine((v) => Object.keys(v).length > 0, { message: "no fields to update" });

export const eventInput = z
  .object({
    title,
    startsAt: isoDateTime,
    endsAt: isoDateTime
      .nullish()
      .transform((v) => v ?? null),
    location: nullableText(TEXT_LIMITS.title),
    description: nullableText(TEXT_LIMITS.taskDescription),
    labels: labels.default([]),
    groupId: z.string().trim().min(1).max(100),
  })
  .strict();

export const eventPatch = z
  .object({
    title: title.optional(),
    startsAt: isoDateTime.optional(),
    endsAt: isoDateTime
      .nullish()
      .transform((v) => v ?? null)
      .optional(),
    location: nullableText(TEXT_LIMITS.title).optional(),
    description: nullableText(TEXT_LIMITS.taskDescription).optional(),
    labels: labels.optional(),
  })
  .strict()
  .refine((v) => Object.keys(v).length > 0, { message: "no fields to update" });

export const attendanceInput = z
  .object({
    status: z.enum(ATTENDANCE_STATUSES),
    comment: nullableText(TEXT_LIMITS.attendanceComment),
  })
  .strict();

const httpUrl = z
  .string()
  .trim()
  .max(TEXT_LIMITS.url)
  .refine((value) => checkUrl(value).ok, { message: "invalid_url" });

export const minuteInput = z
  .object({
    title,
    heldAt: isoDate,
    eventId: z
      .string()
      .trim()
      .min(1)
      .max(100)
      .nullish()
      .transform((v) => v ?? null),
    url: httpUrl,
    bodyMarkdown: z.string().max(TEXT_LIMITS.minuteBody).default(""),
    groupId: z.string().trim().min(1).max(100),
  })
  .strict();

export const minutePatch = z
  .object({
    title: title.optional(),
    heldAt: isoDate.optional(),
    eventId: z
      .string()
      .trim()
      .min(1)
      .max(100)
      .nullish()
      .transform((v) => v ?? null)
      .optional(),
    url: httpUrl.optional(),
    bodyMarkdown: z.string().max(TEXT_LIMITS.minuteBody).optional(),
  })
  .strict()
  .refine((v) => Object.keys(v).length > 0, { message: "no fields to update" });

export const fileDocumentInput = z
  .object({
    filename: title,
    bodyMarkdown: z.string().max(TEXT_LIMITS.documentBody).default(""),
    groupId: z.string().trim().min(1).max(100),
  })
  .strict();

export const fileLinkInput = z
  .object({
    title,
    url: httpUrl,
    status: z.enum(TASK_STATUSES).default("todo"),
    labels: labels.default([]),
    groupId: z.string().trim().min(1).max(100),
  })
  .strict();

export const fileOrderInput = z
  .object({
    status: z.enum(TASK_STATUSES),
    ids: z.array(z.string().trim().min(1).max(100)).max(500),
  })
  .strict();

export const filePatch = z
  .object({
    filename: title.optional(),
    bodyMarkdown: z.string().max(TEXT_LIMITS.documentBody).optional(),
    status: z.enum(TASK_STATUSES).optional(),
    labels: labels.optional(),
    url: httpUrl.optional(),
  })
  .strict()
  .refine((value) => Object.keys(value).length > 0, { message: "no fields to update" });

export const exportInput = z
  .object({
    types: z.array(z.enum(EXPORT_TYPES)).min(1).max(EXPORT_TYPES.length),
    groupId: z
      .string()
      .trim()
      .min(1)
      .max(100)
      .nullish()
      .transform((v) => v ?? null),
  })
  .strict();

export const inviteCodeInput = z
  .object({ inviteCode: z.string().trim().min(1).max(40) })
  .strict();

export const memberLevelInput = z.object({ level: z.enum(LEVELS) }).strict();

export const meSettingsInput = z
  .object({
    aiEnabled: z.boolean().optional(),
    name: z
      .string()
      .trim()
      .min(1)
      .max(50)
      .optional(),
    digestFrequency: z.enum(DIGEST_FREQUENCIES).optional(),
    digestHour: z.number().int().min(0).max(23).optional(),
    digestWeekday: z.number().int().min(0).max(6).optional(),
    locale: z.enum(["ja", "en"]).optional(),
  })
  .strict()
  .refine(
    (value) =>
      value.aiEnabled !== undefined ||
      value.name !== undefined ||
      value.digestFrequency !== undefined ||
      value.digestHour !== undefined ||
      value.digestWeekday !== undefined ||
      value.locale !== undefined,
    { message: "no fields to update" },
  );

export const meDeleteInput = z
  .object({ email: z.string().trim().min(1).max(255) })
  .strict();

export const apiTokenInput = z
  .object({ name: z.string().trim().min(1).max(50) })
  .strict();

/** PushSubscription.toJSON() の内容。p256dh/auth は base64url。 */
export const pushSubscribeInput = z
  .object({
    endpoint: z.string().url().max(2048),
    keys: z
      .object({
        p256dh: z.string().min(1).max(512),
        auth: z.string().min(1).max(512),
      })
      .strict(),
  })
  .strict();

export const pushUnsubscribeInput = z
  .object({ endpoint: z.string().url().max(2048) })
  .strict();

export const groupInput = z
  .object({
    name: title,
    description: nullableText(TEXT_LIMITS.groupDescription),
  })
  .strict();

export const newsInput = z
  .object({
    title,
    body: z.string().max(TEXT_LIMITS.newsBody).default(""),
  })
  .strict();

export const newsPatch = z
  .object({ title: title.optional(), body: z.string().max(TEXT_LIMITS.newsBody).optional() })
  .strict()
  .refine((value) => Object.keys(value).length > 0, { message: "no fields to update" });

export const goWithMeSearchInput = z
  .object({
    query: z.string().trim().max(2000).default(""),
    groupId: z.string().trim().min(1).max(100),
    labels: labels.max(10).default([]),
    limit: z.number().int().min(1).max(50).default(20),
  })
  .strict()
  .refine((value) => value.query.length > 0 || value.labels.length > 0, {
    message: "query_or_labels_required",
  });

export const goWithMeReindexInput = z
  .object({
    groupId: z.string().trim().min(1).max(100),
  })
  .strict();

export const goWithMeLabelInput = z
  .object({
    groupId: z.string().trim().min(1).max(100),
    fileIds: z.array(z.string().trim().min(1).max(100)).max(100).optional(),
    labels: labels.max(10).default([]),
    force: z.boolean().default(false),
  })
  .strict();

export type TaskInput = z.infer<typeof taskInput>;
export type TaskPatch = z.infer<typeof taskPatch>;

export const commentTargetInput = z
  .object({
    targetType: z.enum(COMMENT_TARGET_TYPES),
    targetId: z.string().trim().min(1).max(100),
  })
  .strict();

export const commentInput = commentTargetInput
  .extend({
    body: z.string().trim().min(1).max(TEXT_LIMITS.comment),
  })
  .strict();

export const commentPatch = z
  .object({ body: z.string().trim().min(1).max(TEXT_LIMITS.comment) })
  .strict();

export const reactionInput = z.object({ emoji: z.enum(REACTION_EMOJIS) }).strict();

export const dependencyInput = z
  .object({ dependsOnTaskId: z.string().trim().min(1).max(100) })
  .strict();

export const checklistInput = z
  .object({ text: z.string().trim().min(1).max(TEXT_LIMITS.checklistItem) })
  .strict();

export const checklistPatch = z
  .object({
    text: z.string().trim().min(1).max(TEXT_LIMITS.checklistItem).optional(),
    done: z.boolean().optional(),
  })
  .strict()
  .refine((value) => value.text !== undefined || value.done !== undefined, {
    message: "no fields to update",
  });


// --- テンプレート ---

const templateName = z.string().trim().min(1).max(80);
const dueTime = z
  .string()
  .regex(/^([01]\d|2[0-3]):[0-5]\d$/)
  .nullish()
  .transform((v) => v ?? null);
const optionalHttpUrl = z
  .union([httpUrl, z.literal("")])
  .nullish()
  .transform((value) => (value ? value : null));

export const taskTemplatePayload = z
  .object({
    title,
    description: nullableText(TEXT_LIMITS.taskDescription),
    priority: z.enum(PRIORITIES).default("medium"),
    status: z.enum(TASK_STATUSES).default("todo"),
    labels: labels.default([]),
    assigneeIds: assigneeIds.default([]),
    assigneeSelectors: assigneeSelectors.default([]),
    dueTime,
  })
  .strict();

export const decisionTemplatePayload = z
  .object({
    title,
    body: z.string().max(TEXT_LIMITS.decisionBody).default(""),
    pinned: z.boolean().default(false),
    labels: labels.default([]),
  })
  .strict();

export const minuteTemplatePayload = z
  .object({
    title,
    bodyMarkdown: z.string().max(TEXT_LIMITS.minuteBody).default(""),
    url: optionalHttpUrl,
  })
  .strict();

export const templatePayloadSchemas = {
  task: taskTemplatePayload,
  decision: decisionTemplatePayload,
  minute: minuteTemplatePayload,
} as const;

export const templateInput = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("task"),
    groupId: z.string().trim().min(1).max(100),
    name: templateName,
    payload: taskTemplatePayload,
  }).strict(),
  z.object({
    kind: z.literal("decision"),
    groupId: z.string().trim().min(1).max(100),
    name: templateName,
    payload: decisionTemplatePayload,
  }).strict(),
  z.object({
    kind: z.literal("minute"),
    groupId: z.string().trim().min(1).max(100),
    name: templateName,
    payload: minuteTemplatePayload,
  }).strict(),
]);

export const templatePatch = z
  .object({
    name: templateName.optional(),
    payload: z.unknown().optional(),
  })
  .strict()
  .refine((value) => value.name !== undefined || value.payload !== undefined, {
    message: "no fields to update",
  });

// --- 自動化 ---

export const automationConditions = z
  .object({
    label: z.string().trim().min(1).max(TEXT_LIMITS.label).optional(),
    assigneeId: z.string().trim().min(1).max(100).optional(),
    priority: z.enum(PRIORITIES).optional(),
  })
  .strict();

export const automationTrigger = z.discriminatedUnion("type", [
  z
    .object({
      type: z.literal("task.created"),
      conditions: automationConditions.optional(),
    })
    .strict(),
  z
    .object({
      type: z.literal("task.status_changed"),
      to: z.enum(TASK_STATUSES),
      conditions: automationConditions.optional(),
    })
    .strict(),
]);

export const automationAction = z.discriminatedUnion("type", [
  z.object({ type: z.literal("set_priority"), value: z.enum(PRIORITIES) }).strict(),
  z.object({ type: z.literal("add_label"), value: z.string().trim().min(1).max(TEXT_LIMITS.label) }).strict(),
  z.object({ type: z.literal("assign_user"), userId: z.string().trim().min(1).max(100) }).strict(),
]);

export const automationInput = z
  .object({
    groupId: z.string().trim().min(1).max(100),
    name: z.string().trim().min(1).max(80),
    enabled: z.boolean().default(true),
    trigger: automationTrigger,
    actions: z.array(automationAction).min(1).max(10),
  })
  .strict();

export const automationPatch = z
  .object({
    name: z.string().trim().min(1).max(80).optional(),
    enabled: z.boolean().optional(),
    trigger: automationTrigger.optional(),
    actions: z.array(automationAction).min(1).max(10).optional(),
  })
  .strict()
  .refine((value) => Object.keys(value).length > 0, { message: "no fields to update" });

/** グループ内のルール並べ替え。ids の順に position を振り直す。 */
export const automationOrderInput = z
  .object({
    groupId: z.string().trim().min(1).max(100),
    ids: z.array(z.string().trim().min(1).max(100)).min(1).max(100),
  })
  .strict();

// --- 保存ビュー ---

export const boardFilterInput = z
  .object({
    text: z.string().max(200).default(""),
    assigneeId: z.string().max(100).default(""),
    priority: z.union([z.enum(PRIORITIES), z.literal("all")]).default("all"),
    label: z.string().max(TEXT_LIMITS.label).default(""),
    overdueOnly: z.boolean().default(false),
  })
  .strict();

export const savedViewInput = z
  .object({
    groupId: z.string().trim().min(1).max(100),
    name: z.string().trim().min(1).max(60),
    config: boardFilterInput,
    shared: z.boolean().default(false),
  })
  .strict();

export const savedViewPatchInput = z
  .object({
    name: z.string().trim().min(1).max(60).optional(),
    config: boardFilterInput.optional(),
    shared: z.boolean().optional(),
  })
  .strict()
  .refine((value) => Object.keys(value).length > 0, { message: "no fields to update" });
