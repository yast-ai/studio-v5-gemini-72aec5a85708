---
name: disposabl-taste-brand
description: Calm confidence, the single-source Calm Budget table, the Accent Law, Rubric-Echo Firewall, concept-driven art direction, one signature visual, and complete app.forma token architecture.
---

# Disposabl Taste & Brand — Calm Confidence & Visual Craft

Calm confidence means fewer things, each one considered. Space, typography, and one strong visual idea carry the brand. Never default to loud boxes, dense pill walls, or generic utility-CSS admin boilerplate.

## 0. The Calm Budget (Single Source of Truth)

Every other skill references this table. Breaching any budget caps visual quality at `≤ 5.0/10`.

| Surface | Visible words | Interactive controls | Filled accent | Surface depth | Pills / badges | Structure |
|---|---:|---:|---:|---:|---:|---|
| `/` landing | **≤ 120** | **≤ 10** (`≤ 3` nav, `1` primary, `≤ 1` secondary link, `≤ 4` footer) | **1** | **0** bordered boxes | **0** | Hero + `≤ 2` bands + quiet footer. Only one hero input if the product is a creator tool. |
| App screen | `≤ 40` chrome words (user data excluded) | `≤ 7` primary controls (list rows count as `1`) | **1** | **≤ 1** | `≤ 2` (status only) | One clear job per screen. |
| Creation sheet | `≤ 25` | `≤ 3` visible fields + `Advanced` disclosure + `1` primary | **1** | **0** | **0** | Smart defaults pre-selected. |
| `/pricing` | `≤ 220` | `≤ 2` plans (consumer) or `≤ 3` (pro) + `1` optional billing toggle | `1` per plan max, `1` highlighted | **≤ 1** | **0** | Short line items; real caps inline. |
| Game HUD | `≤ 6` | `≤ 3` HUD elements | — | — | — | Tutorial hints self-dismiss after action. |

Global constants:
- Currency shows **at most 2 decimals** (`$0.04/hr`, `$29/mo`). Never display 3+ decimal micro-rates or per-second rate tables.
- Headings are **2–5 words**, sentence case, with **zero uppercase eyebrow labels** stacked above them.
- Nothing animates, pulses, or ticks unless the user caused it, except the single signature visual.

## 1. Visual Hierarchy, Surface Restraint & The Accent Law

1. **Surface depth ≤ 1:** A page may place one quiet tonal surface over the ground; never put a bordered or filled card inside another card. Separate with whitespace first (`24 / 32 / 48` rhythm), hairlines second (`1px` at ~8% ink opacity), and surfaces last.
2. **Flat lists & clean controls:** Render collections as hairline-divided rows on a flat canvas, not stacked bordered tiles. Group related choices in one native segmented control (`≤ 4` items, no wrapping) rather than a wall of chips.
3. **The Accent Law:**
   - The filled brand accent appears on **at most one element per viewport** (the primary CTA), plus keyboard focus rings and native control tint (`accent-color`).
   - **Selected state** uses a neutral tonal fill (`3–6%` luminance shift) and weight change — **never** an accent border or outline.
   - **Status** uses a `6–8px` dot plus a plain word in ink color — never outlined colored pills.
   - **Prices and metrics** render in ink (`tabular-nums`), never screaming in accent color.
4. **Concept-driven polarity:** Choose light-first or dark-first from the domain's physical lighting (editorial paper, sunlit studio, warm slate, cinema room), and craft both light and dark modes with real contrast (`≥ 4.5:1` body, `≥ 3:1` UI). Never fall back to `#2563eb` default blue or neon-bordered dark-mode templates.
5. **Typography & copy register:** Bundle crisp display, body, and mono fonts when helpful (`assets/fonts/`). Use two type sizes per screen plus one display size, generous line height, and `≤ 60ch` measure. Write in second person, sentence case, one idea per sentence, verb + noun buttons (`Create sandbox`, `Save my seat`) with zero parentheses, colons, prices, or latencies inside button labels. Consumer copy reads at a 6th-grade level.

## 2. One Signature Visual & Substitution Truth

- **Pick one signature visual (Law 2):** premultiplied `@exact/shader` WGSL atmosphere · `@exact/model-viewer` 3D object · art-directed bespoke photography/illustration · monumental editorial typography. It lives on at most one screen and contains no controls.
- Never let a static image, canned video loop, or animated timer stand in for real playback or execution. For functional tools (editors, studios, consoles), the real imported, edited, or generated user artifact is the centerpiece, framed cleanly by the art direction.
- **Substitution test:** Importing a visibly different fixture or changing a meaningful input must visibly change the displayed result, including after seek, reload, or export where supported.

## 3. Rubric-Echo Firewall (Law 4)

- **Heading test:** Every heading must sound like something a founder would say out loud to a friend. Never name the UI component (calculator, playground, comparison, transcript, specs, limits, features, summary) in a heading, and never open a heading with meta-framing about what the product does or does not do.
- Never render a visible spec/transcript summary box on any screen.
- Never print backend, database, physics engine, renderer, or protocol names in user-facing UI, page titles, OG cards, or launch copy.

## 4. Complete `app.forma` & Calm Motion

- Define full semantic tokens in `apps/apps/app.forma` (`ground`, `surface`, `ink`, `ink-muted`, `border`, `accent`, `accent-ink`, `danger`, `success`, spacing, radius, type scale, elevation) with clean light/dark axes validated via `bun exact.mjs forma check .`.
- Use subtle, physical springs only in response to direct user interaction, `scroll-timeline` only on the single signature visual when appropriate, and native `backgroundMaterial="glass"` only on genuine floating overlays (respecting `prefers-reduced-motion`).
