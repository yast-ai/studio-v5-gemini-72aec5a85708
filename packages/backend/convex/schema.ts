import { defineSchema, defineTable } from "convex/server";
import { v } from "convex/values";
import { creationSpec } from "./studio/validators";

export default defineSchema({
  users: defineTable({
    name: v.optional(v.string()),
  }),

  creations: defineTable({
    workspaceId: v.string(),
    prompt: v.string(),
    spec: creationSpec,
    privateNote: v.optional(v.string()),
    history: v.array(creationSpec),
    latestShareSlug: v.optional(v.string()),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_workspace", ["workspaceId", "updatedAt"]),

  responses: defineTable({
    workspaceId: v.string(),
    creationId: v.id("creations"),
    shareId: v.optional(v.id("shares")),
    guestName: v.string(),
    choice: v.string(),
    amount: v.number(),
    note: v.string(),
    checked: v.boolean(),
    createdAt: v.number(),
  })
    .index("by_creation", ["creationId"])
    .index("by_share", ["shareId"])
    .index("by_workspace", ["workspaceId"]),

  shares: defineTable({
    slug: v.string(),
    creationId: v.id("creations"),
    version: v.number(),
    createdAt: v.number(),
    publicSpec: creationSpec,
  })
    .index("by_slug", ["slug"])
    .index("by_creation", ["creationId"]),
});
