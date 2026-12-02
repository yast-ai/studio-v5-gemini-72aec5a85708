import { v } from "convex/values";
import { mutation, query } from "../_generated/server";
import { buildViewStats, recordAtomicResponse } from "./creations";
import { publicShareProjection, submitResponseResult } from "./validators";

export const getShareBySlug = query({
  args: { slug: v.string() },
  returns: v.union(v.null(), publicShareProjection),
  handler: async (ctx, { slug }) => {
    const cleaned = slug.trim();
    if (!cleaned || cleaned.length > 64) return null;
    const share = await ctx.db
      .query("shares")
      .withIndex("by_slug", q => q.eq("slug", cleaned))
      .unique();
    if (!share) return null;

    const responses = await ctx.db
      .query("responses")
      .withIndex("by_share", q => q.eq("shareId", share._id))
      .collect();
    const stats = buildViewStats(share.publicSpec, responses);

    return {
      slug: share.slug,
      version: share.version,
      createdAt: share.createdAt,
      spec: share.publicSpec,
      ...stats,
    };
  },
});

export const submitShareResponse = mutation({
  args: {
    slug: v.string(),
    guestName: v.string(),
    choice: v.optional(v.string()),
    amount: v.optional(v.number()),
    note: v.optional(v.string()),
  },
  returns: submitResponseResult,
  handler: async (ctx, { slug, guestName, choice, amount, note }) => {
    const cleaned = slug.trim();
    if (!cleaned || cleaned.length > 64) {
      return { ok: false, error: "NOT_FOUND", responseCount: 0, remaining: 0 };
    }
    const share = await ctx.db
      .query("shares")
      .withIndex("by_slug", q => q.eq("slug", cleaned))
      .unique();
    if (!share) {
      return { ok: false, error: "NOT_FOUND", responseCount: 0, remaining: 0 };
    }
    const creation = await ctx.db.get("creations", share.creationId);
    const workspaceId = creation?.workspaceId ?? "shared";

    return recordAtomicResponse(ctx, {
      workspaceId,
      creationId: share.creationId,
      shareId: share._id,
      spec: share.publicSpec,
      guestName,
      choice: choice ?? "",
      amount: amount ?? 1,
      note: note ?? "",
    });
  },
});
