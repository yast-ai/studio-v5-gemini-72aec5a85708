import { expect, test } from "bun:test";
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { v } from "convex/values";
import { detectBreakingChanges, extractContract } from "../../disposabl-kit/server/platform-compat.mjs";

function op(kind: "query" | "mutation" | "action", args: Record<string, any>, returns: any, readOnly?: true) {
  return {
    platform: {
      kind,
      args,
      returns,
      ...(readOnly ? { readOnly } : {}),
    },
  };
}

test("allows non-breaking changes (new operations, new optional args, relaxing required args, new return fields)", () => {
  const prev = extractContract({
    "items/internal:get": op(
      "query",
      { userId: v.id("users"), id: v.string(), filter: v.optional(v.string()) },
      v.object({ id: v.string(), title: v.string() }),
    ),
  });
  const next = extractContract({
    "items/internal:get": op(
      "query",
      {
        userId: v.id("users"),
        id: v.optional(v.string()),
        filter: v.optional(v.union(v.string(), v.number())),
        limit: v.optional(v.number()),
      },
      v.object({ id: v.string(), title: v.string(), subtitle: v.optional(v.string()) }),
    ),
    "items/internal:list": op("query", { userId: v.id("users") }, v.array(v.string())),
  });
  expect(detectBreakingChanges(prev, next)).toEqual([]);
});

test("detects deleted operations, removed/changed args, newly required args, method changes, and removed return fields", () => {
  const prev = extractContract({
    "items/internal:get": op(
      "query",
      { userId: v.id("users"), id: v.string(), tag: v.optional(v.string()) },
      v.object({ id: v.string(), title: v.string() }),
    ),
    "items/internal:delete": op(
      "mutation",
      { userId: v.id("users"), id: v.string() },
      v.null(),
    ),
  });

  const next = extractContract({
    "items/internal:get": op(
      "mutation",
      { userId: v.id("users"), id: v.number(), requiredNow: v.string() },
      v.object({ id: v.string() }),
    ),
  });

  const changes = detectBreakingChanges(prev, next);
  expect(changes.some(c => c.includes('Removed platform operation "items/internal:delete"'))).toBe(true);
  expect(changes.some(c => c.includes('Operation "items/internal:get" is no longer read-only'))).toBe(true);
  expect(changes.some(c => c.includes('argument "id" type changed'))).toBe(true);
  expect(changes.some(c => c.includes('removed argument "tag"'))).toBe(true);
  expect(changes.some(c => c.includes('added required argument "requiredNow"'))).toBe(true);
  expect(changes.some(c => c.includes('removed return field "title"'))).toBe(true);
});

test("detects optional argument made required and incompatible nested arg changes", () => {
  const prev = extractContract({
    "items/internal:update": op(
      "mutation",
      {
        id: v.string(),
        mode: v.optional(v.union(v.literal("fast"), v.literal("safe"))),
      },
      v.null(),
    ),
  });
  const next = extractContract({
    "items/internal:update": op(
      "mutation",
      {
        id: v.string(),
        mode: v.literal("fast"),
      },
      v.null(),
    ),
  });
  const changes = detectBreakingChanges(prev, next);
  expect(changes.some(c => c.includes('argument "mode" became required'))).toBe(true);
  expect(changes.some(c => c.includes('removed allowed enum value "safe"'))).toBe(true);

  // Widening a literal input to a union including that literal is non-breaking.
  const widened = detectBreakingChanges(
    extractContract({ "items/internal:update": op("mutation", { mode: v.literal("fast") }, v.null()) }),
    extractContract({ "items/internal:update": op("mutation", { mode: v.union(v.literal("fast"), v.literal("safe")) }, v.null()) }),
  );
  expect(widened).toEqual([]);
});

test("generate:platforms stops with exit code 2 on breaking changes until --accept-breaking is passed", () => {
  const backendDir = resolve(import.meta.dir, "..");
  const contractPath = resolve(backendDir, "platforms.contract.json");
  const registryPath = resolve(backendDir, "platforms.generated.ts");
  const prevContract = existsSync(contractPath) ? readFileSync(contractPath, "utf8") : null;
  const prevRegistry = existsSync(registryPath) ? readFileSync(registryPath, "utf8") : null;

  try {
    // Seed a baseline contract containing an operation that does not exist in the current convex/ dir
    const baseline = {
      version: 1,
      operations: {
        "legacy/internal:removedOp": {
          kind: "query",
          readOnly: true,
          args: { type: "object", properties: { id: { type: "string" } }, required: ["id"], additionalProperties: false },
          returns: { type: "null" },
        },
      },
    };
    const baselineText = JSON.stringify(baseline, null, 2) + "\n";
    writeFileSync(contractPath, baselineText);

    const blocked = Bun.spawnSync(["bun", "run", "generate:platforms"], { cwd: backendDir, stdout: "pipe", stderr: "pipe" });
    expect(blocked.exitCode).toBe(2);
    const stderr = blocked.stderr.toString();
    expect(stderr).toContain("PLATFORM_BREAKING_CHANGE_APPROVAL_REQUIRED");
    expect(stderr).toContain('Removed platform operation "legacy/internal:removedOp"');
    // Existing contract file must remain intact when blocked.
    expect(readFileSync(contractPath, "utf8")).toBe(baselineText);

    const accepted = Bun.spawnSync(["bun", "run", "generate:platforms", "--accept-breaking"], {
      cwd: backendDir,
      stdout: "pipe",
      stderr: "pipe",
    });
    expect(accepted.exitCode).toBe(0);
    expect(accepted.stderr.toString()).toContain("PLATFORM_BREAKING_CHANGES_ACCEPTED");
    expect(readFileSync(contractPath, "utf8")).not.toContain("legacy/internal:removedOp");
  } finally {
    if (prevContract !== null) writeFileSync(contractPath, prevContract);
    else rmSync(contractPath, { force: true });
    if (prevRegistry !== null) writeFileSync(registryPath, prevRegistry);
    else rmSync(registryPath, { force: true });
  }
});
