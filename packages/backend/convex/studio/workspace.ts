import { env, type MutationCtx, type QueryCtx } from "../_generated/server";
import { getAuthUserId } from "@convex-dev/auth/server";
import { ConvexError } from "convex/values";

const tokenPattern = /^[a-f0-9]{32,128}$/i;

async function sha256Hex(input: string): Promise<string> {
  const bytes = new TextEncoder().encode(input);
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, "0")).join("");
}

export async function resolveWorkspaceId(
  ctx: QueryCtx | MutationCtx,
  workspaceToken?: string,
): Promise<string | null> {
  const userId = await getAuthUserId(ctx);
  if (userId !== null) {
    const user = await ctx.db.get("users", userId);
    if (user !== null) return `user:${userId}`;
  }
  const trimmed = workspaceToken?.trim() ?? "";
  if (!tokenPattern.test(trimmed)) return null;
  const hash = await sha256Hex(trimmed);
  return `anon:${hash}`;
}

export async function requireWorkspaceId(
  ctx: QueryCtx | MutationCtx,
  workspaceToken?: string,
): Promise<string> {
  const workspaceId = await resolveWorkspaceId(ctx, workspaceToken);
  if (workspaceId === null) {
    throw new ConvexError("WORKSPACE_REQUIRED");
  }
  return workspaceId;
}

export function randomSlug(): string {
  const alphabet = "abcdefghjkmnpqrstuvwxyz23456789";
  const bytes = new Uint8Array(12);
  crypto.getRandomValues(bytes);
  let out = "";
  for (const byte of bytes) {
    out += alphabet[byte % alphabet.length];
  }
  return out;
}

export function publicOrigin(): string {
  const raw = env.PUBLIC_SITE_URL ?? env.CONVEX_SITE_URL ?? "https://studio-v5-gemini.disposabl.xyz";
  return new URL(raw).origin;
}
