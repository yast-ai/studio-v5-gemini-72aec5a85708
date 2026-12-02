import { v, type Infer } from "convex/values";

export const creationKind = v.union(
  v.literal("booking"),
  v.literal("signup"),
  v.literal("poll"),
  v.literal("menu"),
  v.literal("tracker"),
  v.literal("schedule"),
  v.literal("checklist"),
  v.literal("directory"),
);

export const creationSpec = v.object({
  kind: creationKind,
  title: v.string(),
  subtitle: v.string(),
  when: v.string(),
  capacity: v.number(),
  itemLabel: v.string(),
  actionLabel: v.string(),
  options: v.array(v.string()),
  unit: v.string(),
  goal: v.number(),
});

export type CreationKind = Infer<typeof creationKind>;
export type CreationSpec = Infer<typeof creationSpec>;

export const responseItem = v.object({
  id: v.string(),
  guestName: v.string(),
  choice: v.string(),
  amount: v.number(),
  note: v.string(),
  checked: v.boolean(),
  createdAt: v.number(),
});

export const optionTally = v.object({
  label: v.string(),
  count: v.number(),
  taken: v.boolean(),
  takenBy: v.string(),
});

export const creationSummary = v.object({
  id: v.id("creations"),
  title: v.string(),
  kind: creationKind,
  subtitle: v.string(),
  when: v.string(),
  capacity: v.number(),
  responseCount: v.number(),
  remaining: v.number(),
  latestShareSlug: v.string(),
  updatedAt: v.number(),
});

export const creationDetail = v.object({
  id: v.id("creations"),
  prompt: v.string(),
  spec: creationSpec,
  privateNote: v.string(),
  canUndo: v.boolean(),
  latestShareSlug: v.string(),
  latestShareUrl: v.string(),
  responseCount: v.number(),
  remaining: v.number(),
  totalAmount: v.number(),
  tallies: v.array(optionTally),
  responses: v.array(responseItem),
  createdAt: v.number(),
  updatedAt: v.number(),
});

export const publicShareProjection = v.object({
  slug: v.string(),
  version: v.number(),
  createdAt: v.number(),
  spec: creationSpec,
  responseCount: v.number(),
  remaining: v.number(),
  totalAmount: v.number(),
  tallies: v.array(optionTally),
  responses: v.array(responseItem),
});

export const submitResponseResult = v.object({
  ok: v.boolean(),
  error: v.string(),
  responseCount: v.number(),
  remaining: v.number(),
});
