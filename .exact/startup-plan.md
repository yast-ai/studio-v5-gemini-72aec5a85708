# Disposabl Studio — Startup Plan (Skills v5)

## Product & Outcomes
- **Audience:** Everyday non-technical people (neighbors, teachers, coaches, hosts, club organizers) turning a plain-English idea into a live shareable app in seconds.
- **Topology:** Topology H — Creation Studio for Everyone (Idea → Real Working Preview).
- **Outcome 1 (Instant App Creation):** A non-technical user types a plain sentence (e.g., *"Let 6 neighbors book seats at Saturday dinner"*), taps **Make it**, and gets a live interactive booking preview backed by server state (disproved if it shows an admin table row, static mockup, or ignores capacity/title).
- **Outcome 2 (Atomic Guest Action & Immutable Share):** The host taps **Share**, gets `/c/<slug>`, and strangers in a clean browser book seats atomically until capacity is reached while edits by the host leave previously shared snapshots frozen (disproved if two concurrent requests exceed capacity, edits mutate a frozen share, or an unknown slug returns 200/seeded data).
- **Outcome 3 (Refinement & Undo):** The host types a plain refinement (*"Make it 10 seats on Sunday"*), updates the live preview, and can **Undo** back to the previous version across reloads (disproved if refinement is ignored or undo does not restore prior spec).
- **Outcome 4 (Private Workspace Isolation):** Each anonymous browser profile or signed-in user has a server-derived `workspaceId`; Profile B cannot list, read, or mutate Profile A's private creations or private host notes.

## Taste & Brand
- **Brand Name:** Disposabl Studio (`studio-v5-gemini.disposabl.xyz`).
- **Polarity & Palette:** Warm sunlit drafting paper light-first (`#FAF8F4` ground, `#F2EFE9` tonal surface, `#1A1816` espresso ink, `#645E57` warm stone muted ink) + warm studio charcoal dark mode (`#151413` ground, `#1F1D1B` surface, `#F4F1EA` linen ink).
- **Accent:** Terracotta Vermilion `#C84B31` with `#FFFFFF` fixed ink (≥ 4.8:1 contrast), strictly on one primary CTA per viewport.
- **One Signature Visual (Law 2):** Monumental warm editorial typography on `/` leading directly into the real interactive phone preview on `/app/:id` — zero decorative boxes, zero pills, zero fake metrics.

## Pricing & Commerce
- **Value Metric:** Active apps & autonomous updates.
- **Plans (2 tiers):** **Lite ($5/mo)** for up to 10 live apps and instant sharing; **Factory ($99/mo)** for unlimited apps and always-on autonomous updates across all 12 platforms.
- **Money in Two Places (Law 5):** `/pricing` (web) and the dedicated **Plan** tab (`/plan` / `/dashboard/billing`). Zero prices anywhere else.
- **Honest Wiring:** `@exact/purchases` on iOS/macOS/Android (StoreKit 2 / Play Billing with real `displayPrice` and truthful `Restore Purchases`) and `POST /api/billing/web` (`status`, signed-in `checkout`, `portal`) with honest unavailable states (`mode: "off"`, `401`, `503`).

## Growth & Share
- **Positioning:** Turn a plain sentence into a working app you can share right now.
- **One Hero Proof (Law 2):** One live prompt input on `/` that creates a real working interactive app immediately.
- **One Share Moment (Law 6):** Single **Share** button on `/app/:id` creating an immutable `/c/<slug>` snapshot and invoking native `share` or clipboard copy with a quiet 2-second confirmation.
- **Off-Screen Launch Kit:** `.exact/launch-kit/launch-posts.md`, bespoke `1200×630` `assets/og-share.png`, `1024×1024` opaque `assets/icon.png`, and invisible `/robots.txt`, `/sitemap.xml`, `/llms.txt` HTTP endpoints.

## Engineering & Isolation
- **Ownership:** Authenticated `user:<userId>` or SHA-256 digest of a per-profile 256-bit opaque credential (`anon:<sha256>`), never a shared `"default"` workspace. Every private table indexed `by_workspace`.
- **Immutable Shares:** Dedicated `shares` table with `.index("by_slug", ["slug"])`, random slug, versioned allowlist `publicSpec` (no `workspaceId`, no `privateNote`), and atomic `shareResponses` capacity enforcement.
- **Domain Engine:** Deterministic multi-kind intent & entity parser supporting 8 real interactive block types (`booking`, `signup`, `poll`, `menu`, `tracker`, `schedule`, `checklist`, `directory`) + refinement & undo stack.
- **Platforms:** All 12 Disposabl platforms enabled (`web`, `ios`, `android`, `macos`, `linux`, `windows`, `api`, `mcp`, `cli`, `typescript-sdk`, `claude-plugin`, `codex-plugin`). Developer docs tucked quietly at `/developers` (footer link only).

## Cut List (Mandatory — 10 Deliberately Omitted Items)
1. Platform selector matrix / 12-platform badge wall on `/` (cut; delivery targets live in `Publish → Advanced` and `/developers`).
2. Fake testimonials, user counters, and "apps built today" tickers on `/` (cut; honest product only).
3. Pre-populated fake example apps in a fresh user's `Apps` tab (cut; starts clean and empty).
4. Multiple share buttons (`Copy Link` + `Create Permalink` + `Download Card` + `QR Code`) (cut; single `Share` button only).
5. Code preview / JSON spec inspector / transcript box in consumer UI (cut; Rubric-Echo Firewall).
6. Bordered feature-card grid or multi-column marketing boxes on `/` (cut; `surfaceDepth === 0` on `/`).
7. Uppercase eyebrow labels above headings (cut; sentence-case 2–5 word headings only).
8. Inline price tags or plan upsell banners on `/` or `/app/:id` (cut; money lives in 2 places only).
9. Multi-step onboarding wizard or account wall before trying `/` (cut; instant anonymous creation).
10. Simulated typing / `setTimeout` "AI thinking..." fake progress animations (cut; real immediate execution).
