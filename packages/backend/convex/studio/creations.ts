import { internalMutation, internalQuery } from "@disposabl-kit/server";
import { ConvexError, v } from "convex/values";
import type { Doc, Id } from "../_generated/dataModel";
import { mutation, query, type MutationCtx, type QueryCtx } from "../_generated/server";
import { parsePromptToSpec, refineSpec } from "./parser";
import {
  creationDetail,
  creationSummary,
  submitResponseResult,
  type CreationSpec,
} from "./validators";
import { publicOrigin, randomSlug, requireWorkspaceId, resolveWorkspaceId } from "./workspace";

export function buildViewStats(spec: CreationSpec, docs: Doc<"responses">[]) {
  const sorted = [...docs].sort((a, b) => b.createdAt - a.createdAt);
  const responses = sorted.map(r => ({
    id: r._id,
    guestName: r.guestName,
    choice: r.choice,
    amount: r.amount,
    note: r.note,
    checked: r.checked,
    createdAt: r.createdAt,
  }));
  const responseCount = responses.length;
  const remaining = spec.kind === "booking" || spec.kind === "signup" || spec.kind === "schedule"
    ? Math.max(0, spec.capacity - responseCount)
    : 0;
  const totalAmount = responses.reduce((sum, r) => sum + (r.amount > 0 ? r.amount : 0), 0);

  const tallies = spec.options.map(label => {
    const matching = responses.filter(r => r.choice.toLowerCase() === label.toLowerCase());
    return {
      label,
      count: matching.length,
      taken: (spec.kind === "signup" || spec.kind === "schedule") && matching.length > 0,
      takenBy: matching[0]?.guestName ?? "",
    };
  });

  return { responseCount, remaining, totalAmount, tallies, responses };
}

async function listForWorkspace(ctx: QueryCtx, workspaceId: string) {
  const docs = await ctx.db
    .query("creations")
    .withIndex("by_workspace", q => q.eq("workspaceId", workspaceId))
    .order("desc")
    .take(50);

  const results = [];
  for (const doc of docs) {
    const resDocs = await ctx.db
      .query("responses")
      .withIndex("by_creation", q => q.eq("creationId", doc._id))
      .collect();
    const responseCount = resDocs.length;
    const remaining = doc.spec.kind === "booking" || doc.spec.kind === "signup" || doc.spec.kind === "schedule"
      ? Math.max(0, doc.spec.capacity - responseCount)
      : 0;
    results.push({
      id: doc._id,
      title: doc.spec.title,
      kind: doc.spec.kind,
      subtitle: doc.spec.subtitle,
      when: doc.spec.when,
      capacity: doc.spec.capacity,
      responseCount,
      remaining,
      latestShareSlug: doc.latestShareSlug ?? "",
      updatedAt: doc.updatedAt,
    });
  }
  return results;
}

async function getOwnedDetail(ctx: QueryCtx, workspaceId: string, creationId: Id<"creations">) {
  const doc = await ctx.db.get("creations", creationId);
  if (!doc || doc.workspaceId !== workspaceId) return null;
  const resDocs = await ctx.db
    .query("responses")
    .withIndex("by_creation", q => q.eq("creationId", doc._id))
    .collect();
  const stats = buildViewStats(doc.spec, resDocs);
  const slug = doc.latestShareSlug ?? "";
  return {
    id: doc._id,
    prompt: doc.prompt,
    spec: doc.spec,
    privateNote: doc.privateNote ?? "",
    canUndo: doc.history.length > 0,
    latestShareSlug: slug,
    latestShareUrl: slug ? `${publicOrigin()}/c/${slug}` : "",
    ...stats,
    createdAt: doc.createdAt,
    updatedAt: doc.updatedAt,
  };
}

async function createCreationForWorkspace(
  ctx: MutationCtx,
  workspaceId: string,
  prompt: string,
  privateNote?: string,
) {
  const cleaned = prompt.trim();
  if (cleaned.length < 3 || cleaned.length > 400) {
    throw new ConvexError("PROMPT_INVALID");
  }
  const now = Date.now();
  const spec = parsePromptToSpec(cleaned);
  const note = privateNote?.trim().slice(0, 240);
  const id = await ctx.db.insert("creations", {
    workspaceId,
    prompt: cleaned,
    spec,
    ...(note ? { privateNote: note } : {}),
    history: [],
    createdAt: now,
    updatedAt: now,
  });
  return { id, spec };
}

async function issueImmutableShare(ctx: MutationCtx, workspaceId: string, creationId: Id<"creations">) {
  const doc = await ctx.db.get("creations", creationId);
  if (!doc || doc.workspaceId !== workspaceId) {
    throw new ConvexError("NOT_FOUND");
  }
  // Allowlist ONLY public fields — never copy workspaceId, privateNote, or history
  const publicSpec: CreationSpec = {
    kind: doc.spec.kind,
    title: doc.spec.title,
    subtitle: doc.spec.subtitle,
    when: doc.spec.when,
    capacity: doc.spec.capacity,
    itemLabel: doc.spec.itemLabel,
    actionLabel: doc.spec.actionLabel,
    options: [...doc.spec.options],
    unit: doc.spec.unit,
    goal: doc.spec.goal,
  };

  let slug = randomSlug();
  while (await ctx.db.query("shares").withIndex("by_slug", q => q.eq("slug", slug)).unique()) {
    slug = randomSlug();
  }
  const now = Date.now();
  await ctx.db.insert("shares", {
    slug,
    creationId: doc._id,
    version: 1,
    createdAt: now,
    publicSpec,
  });
  await ctx.db.patch("creations", doc._id, {
    latestShareSlug: slug,
    updatedAt: now,
  });
  return { slug, url: `${publicOrigin()}/c/${slug}` };
}

export async function recordAtomicResponse(
  ctx: MutationCtx,
  args: {
    workspaceId: string;
    creationId: Id<"creations">;
    shareId?: Id<"shares">;
    spec: CreationSpec;
    guestName: string;
    choice: string;
    amount: number;
    note: string;
  },
) {
  const guestName = args.guestName.trim().slice(0, 80);
  const choice = args.choice.trim().slice(0, 80);
  const note = args.note.trim().slice(0, 200);
  const amount = Number.isFinite(args.amount) ? Math.max(0, Math.min(args.amount, 100000)) : 1;

  if (!guestName) {
    return { ok: false, error: "NAME_REQUIRED", responseCount: 0, remaining: 0 };
  }

  const existing = args.shareId
    ? await ctx.db.query("responses").withIndex("by_share", q => q.eq("shareId", args.shareId)).collect()
    : await ctx.db.query("responses").withIndex("by_creation", q => q.eq("creationId", args.creationId)).collect();

  if (args.spec.kind === "booking") {
    if (existing.length >= args.spec.capacity) {
      return { ok: false, error: "FULL", responseCount: existing.length, remaining: 0 };
    }
  } else if (args.spec.kind === "signup" || args.spec.kind === "schedule") {
    if (!choice) {
      return { ok: false, error: "CHOICE_REQUIRED", responseCount: existing.length, remaining: Math.max(0, args.spec.capacity - existing.length) };
    }
    const alreadyTaken = existing.some(r => r.choice.toLowerCase() === choice.toLowerCase());
    if (alreadyTaken) {
      return { ok: false, error: "SLOT_TAKEN", responseCount: existing.length, remaining: Math.max(0, args.spec.capacity - existing.length) };
    }
    if (existing.length >= args.spec.capacity) {
      return { ok: false, error: "FULL", responseCount: existing.length, remaining: 0 };
    }
  } else if ((args.spec.kind === "poll" || args.spec.kind === "menu") && !choice) {
    return { ok: false, error: "CHOICE_REQUIRED", responseCount: existing.length, remaining: 0 };
  }

  await ctx.db.insert("responses", {
    workspaceId: args.workspaceId,
    creationId: args.creationId,
    ...(args.shareId ? { shareId: args.shareId } : {}),
    guestName,
    choice,
    amount: args.spec.kind === "tracker" ? Math.max(1, amount) : 1,
    note,
    checked: args.spec.kind === "checklist",
    createdAt: Date.now(),
  });

  const nextCount = existing.length + 1;
  const remaining = args.spec.kind === "booking" || args.spec.kind === "signup" || args.spec.kind === "schedule"
    ? Math.max(0, args.spec.capacity - nextCount)
    : 0;
  return { ok: true, error: "", responseCount: nextCount, remaining };
}

// --- Client-callable Convex queries & mutations (server-enforced workspaceId) ---

export const list = query({
  args: { workspaceToken: v.optional(v.string()) },
  returns: v.array(creationSummary),
  handler: async (ctx, { workspaceToken }) => {
    const workspaceId = await resolveWorkspaceId(ctx, workspaceToken);
    if (!workspaceId) return [];
    return listForWorkspace(ctx, workspaceId);
  },
});

export const get = query({
  args: { id: v.id("creations"), workspaceToken: v.optional(v.string()) },
  returns: v.union(v.null(), creationDetail),
  handler: async (ctx, { id, workspaceToken }) => {
    const workspaceId = await resolveWorkspaceId(ctx, workspaceToken);
    if (!workspaceId) return null;
    return getOwnedDetail(ctx, workspaceId, id);
  },
});

export const create = mutation({
  args: {
    prompt: v.string(),
    privateNote: v.optional(v.string()),
    workspaceToken: v.optional(v.string()),
  },
  returns: v.object({ id: v.id("creations") }),
  handler: async (ctx, { prompt, privateNote, workspaceToken }) => {
    const workspaceId = await requireWorkspaceId(ctx, workspaceToken);
    const created = await createCreationForWorkspace(ctx, workspaceId, prompt, privateNote);
    return { id: created.id };
  },
});

export const refine = mutation({
  args: {
    id: v.id("creations"),
    instruction: v.string(),
    workspaceToken: v.optional(v.string()),
  },
  returns: v.object({ ok: v.boolean() }),
  handler: async (ctx, { id, instruction, workspaceToken }) => {
    const workspaceId = await requireWorkspaceId(ctx, workspaceToken);
    const doc = await ctx.db.get("creations", id);
    if (!doc || doc.workspaceId !== workspaceId) throw new ConvexError("NOT_FOUND");
    const nextSpec = refineSpec(doc.spec, instruction);
    const history = [...doc.history.slice(-19), doc.spec];
    await ctx.db.patch("creations", id, {
      spec: nextSpec,
      history,
      updatedAt: Date.now(),
    });
    return { ok: true };
  },
});

export const updatePrivateNote = mutation({
  args: {
    id: v.id("creations"),
    privateNote: v.string(),
    workspaceToken: v.optional(v.string()),
  },
  returns: v.object({ ok: v.boolean() }),
  handler: async (ctx, { id, privateNote, workspaceToken }) => {
    const workspaceId = await requireWorkspaceId(ctx, workspaceToken);
    const doc = await ctx.db.get("creations", id);
    if (!doc || doc.workspaceId !== workspaceId) throw new ConvexError("NOT_FOUND");
    await ctx.db.patch("creations", id, {
      privateNote: privateNote.trim().slice(0, 240),
      updatedAt: Date.now(),
    });
    return { ok: true };
  },
});

export const undo = mutation({
  args: {
    id: v.id("creations"),
    workspaceToken: v.optional(v.string()),
  },
  returns: v.object({ ok: v.boolean() }),
  handler: async (ctx, { id, workspaceToken }) => {
    const workspaceId = await requireWorkspaceId(ctx, workspaceToken);
    const doc = await ctx.db.get("creations", id);
    if (!doc || doc.workspaceId !== workspaceId) throw new ConvexError("NOT_FOUND");
    if (doc.history.length === 0) return { ok: false };
    const previous = doc.history[doc.history.length - 1];
    const remainingHistory = doc.history.slice(0, -1);
    await ctx.db.patch("creations", id, {
      spec: previous,
      history: remainingHistory,
      updatedAt: Date.now(),
    });
    return { ok: true };
  },
});

export const remove = mutation({
  args: {
    id: v.id("creations"),
    workspaceToken: v.optional(v.string()),
  },
  returns: v.object({ ok: v.boolean() }),
  handler: async (ctx, { id, workspaceToken }) => {
    const workspaceId = await requireWorkspaceId(ctx, workspaceToken);
    const doc = await ctx.db.get("creations", id);
    if (!doc || doc.workspaceId !== workspaceId) throw new ConvexError("NOT_FOUND");
    const responses = await ctx.db
      .query("responses")
      .withIndex("by_creation", q => q.eq("creationId", id))
      .collect();
    for (const r of responses) {
      await ctx.db.delete("responses", r._id);
    }
    await ctx.db.delete("creations", id);
    return { ok: true };
  },
});

export const submitPreviewResponse = mutation({
  args: {
    id: v.id("creations"),
    guestName: v.string(),
    choice: v.optional(v.string()),
    amount: v.optional(v.number()),
    note: v.optional(v.string()),
    workspaceToken: v.optional(v.string()),
  },
  returns: submitResponseResult,
  handler: async (ctx, { id, guestName, choice, amount, note, workspaceToken }) => {
    const workspaceId = await requireWorkspaceId(ctx, workspaceToken);
    const doc = await ctx.db.get("creations", id);
    if (!doc || doc.workspaceId !== workspaceId) throw new ConvexError("NOT_FOUND");
    return recordAtomicResponse(ctx, {
      workspaceId,
      creationId: doc._id,
      spec: doc.spec,
      guestName,
      choice: choice ?? "",
      amount: amount ?? 1,
      note: note ?? "",
    });
  },
});

export const createShare = mutation({
  args: {
    id: v.id("creations"),
    workspaceToken: v.optional(v.string()),
  },
  returns: v.object({ slug: v.string(), url: v.string() }),
  handler: async (ctx, { id, workspaceToken }) => {
    const workspaceId = await requireWorkspaceId(ctx, workspaceToken);
    return issueImmutableShare(ctx, workspaceId, id);
  },
});

// --- Disposabl Platform API / MCP / CLI / SDK / Agent-Plugin functions ---

export const listMine = internalQuery({
  platforms: true,
  description: "List the apps created in your Disposabl Studio workspace.",
  args: { userId: v.id("users") },
  returns: v.array(creationSummary),
  handler: (ctx, { userId }) => listForWorkspace(ctx, `user:${userId}`),
});

export const getMine = internalQuery({
  platforms: true,
  description: "Inspect one Disposabl Studio app and its live guest responses.",
  args: { userId: v.id("users"), id: v.id("creations") },
  returns: v.union(v.null(), creationDetail),
  handler: (ctx, { userId, id }) => getOwnedDetail(ctx, `user:${userId}`, id),
});

export const createFromPrompt = internalMutation({
  platforms: true,
  description: "Turn a plain-English sentence into a working interactive app.",
  args: { userId: v.id("users"), prompt: v.string(), privateNote: v.optional(v.string()) },
  returns: v.object({ id: v.id("creations"), title: v.string(), kind: v.string() }),
  handler: async (ctx, { userId, prompt, privateNote }) => {
    const created = await createCreationForWorkspace(ctx, `user:${userId}`, prompt, privateNote);
    return { id: created.id, title: created.spec.title, kind: created.spec.kind };
  },
});

export const refineApp = internalMutation({
  platforms: true,
  description: "Refine an existing app with a plain-English instruction.",
  args: { userId: v.id("users"), id: v.id("creations"), instruction: v.string() },
  returns: v.object({ ok: v.boolean(), title: v.string(), capacity: v.number() }),
  handler: async (ctx, { userId, id, instruction }) => {
    const workspaceId = `user:${userId}`;
    const doc = await ctx.db.get("creations", id);
    if (!doc || doc.workspaceId !== workspaceId) throw new ConvexError("NOT_FOUND");
    const nextSpec = refineSpec(doc.spec, instruction);
    await ctx.db.patch("creations", id, {
      spec: nextSpec,
      history: [...doc.history.slice(-19), doc.spec],
      updatedAt: Date.now(),
    });
    return { ok: true, title: nextSpec.title, capacity: nextSpec.capacity };
  },
});

export const publishShare = internalMutation({
  platforms: true,
  description: "Create an immutable public share link for an app.",
  args: { userId: v.id("users"), id: v.id("creations") },
  returns: v.object({ slug: v.string(), url: v.string() }),
  handler: (ctx, { userId, id }) => issueImmutableShare(ctx, `user:${userId}`, id),
});
