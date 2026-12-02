---
name: disposabl-build-app
description: End-to-end engineering spine for building, verifying, and shipping Disposabl apps and native GPU games on Exact and Convex across web, mobile, desktop, API, CLI, SDK, and agent-plugin targets.
---

# Disposabl Build App — Engineering & Delivery Spine

Use this skill for every Disposabl project. Read the companion skills that apply before writing code:

- `disposabl-studio` — Editor's Cut, single-choice plan, anti-theater rule, and Subtraction Pass.
- `disposabl-taste-brand` — Calm Budget (single source of truth), Accent Law, one signature visual, and `app.forma`.
- `disposabl-product-craft` — domain topologies (including flat consoles and idea-to-preview studios), real media/export APIs, leak ban, and native chrome.
- `disposabl-pricing-monetization` — plain pricing, money in two places, and honest native/web purchases.
- `disposabl-gtm-growth` — calm front door, one share moment, truthful launch-kit files, and invisible discovery.
- `disposabl-game-studio` — mandatory for any game (native GPU engine, Rapier 3D physics, 5-channel PBR, full-screen split touch, 6 invariants).
- `disposabl-visual-qa` — Calm Meter, two-session truth tests, `--chrome platform` native verification, and fresh-context review.

## 1. Platform Matrix & Delivery Targets

Enabled platforms in `disposabl.json` and `apps/apps/app.json` (`web`, `ios`, `android`, `macos`, `linux`, `windows`, `api`, `cli`, `typescript-sdk`, `mcp`, and agent-plugin targets per the platform schema) are **delivery targets**, not automatic front-door content.

- Synchronize `disposabl.json` and `apps/apps/app.json` (`name`, `short_name`, `app.name`, `platforms`).
- For non-technical consumer products, never surface API, CLI, SDK, or agent-plugin controls on `/` or inside the primary consumer workspace. Document developer targets at `/developers`, linked quietly from the footer.
- Native mobile and desktop apps must boot directly into the real app shell, not a web marketing landing page.
- For any game, follow `disposabl-game-studio` from minute one. Do not build games as SVG or Canvas 2D web apps.

## 2. R0 — Destroy Starter Plumbing & Establish Ownership

Before writing product code:

1. **Remove starter boilerplate:** Delete every counter, welcome placeholder, and starter `todos`/`notes` schema or route.
2. **Real brand icon:** Replace `apps/apps/assets/icon.png` with an original **1024×1024 opaque RGB PNG** (`colorType=2`, `hasAlpha: no` — no alpha channel, no transparency).
3. **Server-enforced workspace ownership (P0):**
   - For signed-in work, derive the owner from authenticated identity on the server.
   - For anonymous work, generate a high-entropy opaque credential once per browser profile, persist it across reloads, and resolve its digest to a `workspaceId` on the server. Never dump anonymous sessions into one shared `"default"` workspace, and never treat a public workspace ID as authorization.
   - Add `workspaceId` and a `by_workspace` index to every private table (items, histories, environment variables, files, child records). Scope all list, search, count, and subscription queries by workspace, and verify ownership on every read or mutation by record ID.
4. **Immutable public shares (P0):**
   - Store public shares in a dedicated `shares` table with `slug`, `createdAt`, a versioned public allowlist payload, and `.index("by_slug", ["slug"])`.
   - `createShare` authorizes the source record, copies only public fields, freezes any referenced media needed to render it, assigns a cryptographically random unique slug, and returns `{ slug, url }` on the configured public origin.
   - `getShareBySlug({ slug })` performs one indexed lookup and returns the public projection or literal `null`. Never join viewer state, fall back to a default slug, or render seeded defaults when a slug is missing. Editing the source must leave issued snapshots intact.
   - Live shared actions (such as guest bookings on an invitation) use their own narrowly scoped server mutation with atomic capacity checks.
5. **Honest seeds & real execution:**
   - Start private workspaces empty and inviting (up to 3 tappable suggestions), never pre-filled with fabricated history (fake check-ins, fake streaks, fake DAU, fake revenue). Creating an item never auto-logs activity.
   - Never use `setTimeout` for simulated latency or fake progress. Never fake exit codes, computed results, or benchmarks. Exercise loading and error states in tests by injecting failures, not sleeping in production.

## 3. Exact Build & Verification Chain

- Run `bun exact.mjs forma check .`, `bun exact.mjs contract build app.contract`, `bun exact.mjs test web`, and `bun exact.mjs verify web` until `0` errors and `0` findings.
- Run `bun run typecheck` and backend lint (`0` errors, `0` warnings).
- Lock regression journeys in `apps/apps/app.test.contract` and run the Calm Meter and two-session verification from `disposabl-visual-qa` before pushing.
- If using `@exact/shader` on Linux CI, include a `before_build` preparation script when the target runner lacks the `wasm32-unknown-unknown` target or `wasm-bindgen`.

## 4. Ship Cleanly (4-Step Deploy Proof)

Commit and push to `main`, then verify the full 4-step deploy chain succeeded for the exact pushed revision:

1. `generate:platforms` (with `web` enabled so static hosting routes register)
2. `convex deploy`
3. `exact web-build` (with `CONVEX_ORIGIN` and `CONVEX_SITE_ORIGIN` listed in `app.json` `env`)
4. `static-hosting upload`

HTTP `200` alone is not proof (unpopulated hosting can return `200`). Cold-open the deployed public root, a newly created share URL, and a missing slug in a clean browser profile to confirm real product content, the sender's unique marker, and an honest missing-record page respectively.
