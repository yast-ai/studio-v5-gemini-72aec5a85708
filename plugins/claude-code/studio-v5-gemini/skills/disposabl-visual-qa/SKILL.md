---
name: disposabl-visual-qa
description: Mechanical Calm Meter, two-session isolation and share truth tests, falsifiable domain verification, --chrome platform native audits, and mandatory fresh-context cross-platform grading.
---

# Disposabl Visual & Functional QA — Measure Calm, Prove Reality, Ban Self-Grading

Aesthetic polish cannot rescue broken truth, privacy leaks, or Potemkin theater, and a passing checklist cannot rescue a noisy UI. **The builder records no numeric scores.** `.exact/studio-qa.md` logs Calm Meter output, falsifiable test results (`PASS` / `FAIL` / `UNVERIFIED`), defects, and fixes; only an independent fresh-context reviewer assigns axis scores (`≥ 8.5/10` ship bar).

## 0. The Calm Meter (Run Mechanically on Every Route at `1440×900` & `390×844`)

Run in headless browser automation on every primary route (light & dark). Any breach of `disposabl-taste-brand` §0 caps the score at `≤ 5.0/10`:

```js
(() => {
  const vis = e => { const r = e.getBoundingClientRect(), s = getComputedStyle(e);
    return r.width > 1 && r.height > 1 && s.visibility !== 'hidden' && +s.opacity > 0 &&
      !(s.clipPath && s.clipPath !== 'none') && r.bottom > 0; };
  const all = [...document.body.querySelectorAll('*')].filter(vis);
  const text = all.flatMap(e => [...e.childNodes].filter(n => n.nodeType === 3).map(n => n.textContent)).join(' ');
  const words = (text.match(/[\p{L}\p{N}$][\p{L}\p{N}.,'’$%/-]*/gu) || []).length;
  const controls = all.filter(e => e.matches('a[href],button,input:not([type=hidden]),select,textarea,[role=button],[role=tab],[role=switch],[role=checkbox],[role=radio]')).length;
  const accent = getComputedStyle(document.documentElement).getPropertyValue('--accent').trim();
  const toRGB = c => { const d = document.createElement('i'); d.style.color = c; document.body.append(d); const v = getComputedStyle(d).color; d.remove(); return v; };
  const A = accent && toRGB(accent);
  const accentFills = A ? all.filter(e => getComputedStyle(e).backgroundColor === A).length : null;
  const accentOutlines = A ? all.filter(e => { const s = getComputedStyle(e);
    return (parseFloat(s.borderTopWidth) > 0 && s.borderTopColor === A) || (s.outlineStyle !== 'none' && s.outlineColor === A && document.activeElement !== e); }).length : null;
  const isBox = e => { const s = getComputedStyle(e), p = e.parentElement && getComputedStyle(e.parentElement);
    return parseFloat(s.borderTopWidth) > 0 || (p && s.backgroundColor !== 'rgba(0, 0, 0, 0)' && s.backgroundColor !== p.backgroundColor && parseFloat(s.borderRadius) > 0); };
  const depth = e => { let d = 0; for (let n = e; n && n !== document.body; n = n.parentElement) if (isBox(n)) d++; return d; };
  const surfaceDepth = Math.max(0, ...all.filter(e => !e.matches('button,input,select,textarea,[role=button],[role=tab]')).map(depth));
  const pills = all.filter(e => { const s = getComputedStyle(e); return parseFloat(s.borderRadius) >= e.getBoundingClientRect().height / 2 - 1 && e.getBoundingClientRect().height < 32 && !e.matches('button,[role=button],[role=tab]') && e.textContent.trim().length < 24; }).length;
  const shareish = all.filter(e => e.matches('button,a,[role=button]') && /share|permalink|copy link|share card/i.test(e.textContent)).length;
  // Detection patterns — never render in UI copy
  const leaks = (text.match(/\b(convex|rapier|webmcp|mcp|sdk|cli|llms\.txt|websocket|wasm|webgpu|vcpu:ram|persisted|synced to|mock|simulated|placeholder|demo only)\b|\(\d+\s?ms\)/gi) || []);
  const microMoney = (text.match(/\$\d*\.\d{3,}/g) || []);
  const rubric = [...document.querySelectorAll('h1,h2,h3,[role=heading]')].map(h => h.textContent.trim())
    .filter(t => /^(interactive|what .+ (does|doesn'?t|does not)|candid|plain-text)|calculator|transcript|limits|specs|comparison|features$/i.test(t) || t.split(/\s+/).length > 7);
  return { words, controls, accentFills, accentOutlines, surfaceDepth, pills, shareish, leaks, microMoney, rubric };
})();
```
Pass conditions: within the route's Calm Budget row, `accentOutlines === 0`, `shareish <= 1` per artifact, `leaks`/`microMoney`/`rubric` empty (dev infra whitelists its own CLI/SDK only on `/docs` and one hero line), `surfaceDepth <= 1` (`0` on `/`), and `scrollWidth <= clientWidth` (zero overflow, hero top `< 160px`).

## 1. Falsifiable Domain & Two-Session Truth Gates (P0)

Any failure here blocks release regardless of visual quality:

1. **Two-Session Isolation & Share Test (on deployed origin):**
   - Clean Profile A creates a private record with a random marker and a private-only sentinel, then uses the actual `Share` action.
   - Clean Profile B starts empty, verifies it **cannot** list, read, or mutate A's private record, and creates its own differently named record.
   - Profile B opens the **exact copied public URL**, sees A's public marker (never the private sentinel and never B's own data), and hard-reloads cleanly.
   - Profile A edits the source; Profile B still sees the original frozen snapshot.
   - Profile B opens a fresh unknown slug → `getShareBySlug` returns `null` and renders a missing-record page.
2. **Real Artifact Substitution & Domain Tests:**
   - **Media editor:** Pick an unfamiliar moving video clip via `showPicker`, play/pause/seek to two distinct frames, cut a section, export through `saveFile`, and independently inspect the saved file's container, codec, dimensions, duration, and decoded frames. Canceling picker/export leaves project intact with no success toast.
   - **App creator (Topology H):** Type *"let 6 neighbors book seats at a Saturday dinner"*. Verify a working booking preview appears (not a fleet row), a guest in a clean browser books a seat (5 left), two concurrent requests for the 6th seat allow exactly one and reject the 7th, and reloading organizer view shows 6 bookings. Repeat with a different event and capacity.
   - **Shell / compute tool:** Run `false` (must exit `1`), run an unfamiliar arithmetic expression (e.g. `37 * 19` → `703`, exit `0`), and run a command writing stderr with a non-zero exit. Unsupported input reports unsupported.
   - **Journal / consumer app:** Fresh profile starts without fabricated check-in history; creating an item records `0` activity; primary daily action is above the fold on `390×844`; undo restores deleted items across reload.
   - **3D GPU game:** Pass all 6 Rust physics invariants (`bun exact.mjs test-rust`), plus silent first-minute phone playtest under `prefer pointer coarse` dragging arbitrary mid-left points and tapping arbitrary mid-right points (away from corners), zero keyboard-only strings on touch, and verified visual silhouette/landing clarity from an unlabelled gameplay frame.
3. **Honest Commerce Gate:** Test empty Restore, unavailable store (`purchasesStatus().available == false` or `503`), canceled purchase, and direct navigation to a return URL. None may elevate the tier or claim `"Purchases synced"`. Accurate unavailable notices are passing negative cases.
4. **4-Step Live Deploy & Launch-Copy Gate:** Confirm `generate:platforms` → `convex deploy` → `exact web-build` → `static-hosting upload` succeeded on the pushed revision. Map every factual assertion in `.exact/launch-kit/launch-posts.md`, `/llms.txt`, and `assets/og-share.png` (`1200×630` with title + real visual) to a `PASS` entry in `.exact/studio-qa.md`.

## 2. Compiler-Verified Native Chrome Gates (`--chrome platform`)

Exact intentionally accepts authored chrome, and `--chrome agent` hides UIKit's tab bar. Always verify native shells with `--chrome platform`:

| Target | Mandatory runtime evidence |
|---|---|
| **iOS 26/27 & Foldables** | Run `bun exact.mjs agent ios --chrome platform` on the claimed OS. Verify cold start opens the app shell (not `/`), capture a window screenshot, and confirm a tab tap emits `native: "tab-bar-item"`. Switch tabs, push detail, pop back, and confirm zero `appearance="none"` on root `tablist` or `navigationBar="none"` on standard routes. Exercise press-and-hold/drag on a supported target when claiming Liquid Glass tabs. |
| **macOS** | Run `bun exact.mjs agent macos --chrome platform`. Verify `native: "sidebar-row"` on AppKit `.sourceList` + Show/Hide Sidebar; for list/detail inspect `state window.split` and resize the divider; verify one toolbar (zero duplicated header); invoke File → Import/Export via `-exact-menu="file"`; from a cold window press `⌘K` and type immediately without clicking to confirm the **first character** enters the input and `Enter` executes. |
| **Android** | Install and run the APK on the Canvas host (headless carriers do not project bars). Inspect `state.bars` and screenshot, exercising M3 `NavigationBar`, `TopAppBar`, `ModalBottomSheet`, and Back, confirming content clears bars and essential status stays visible below `header`. |

## 3. Independent Fresh-Context Review & Calibrated Grading

Every completed app or game is reviewed end-to-end by an independent fresh-context reviewer on the compiled builds. Log `PASS`, `FAIL`, or `UNVERIFIED` per capability and target in `.exact/studio-qa.md` with build revision, fixture, action, expected result, actual result, and artifact path.

- **Human Checks:**
  - **Friend Test (3 seconds on `/`):** Reviewer writes one plain sentence explaining the product to a non-technical friend. Fail if jargon is needed or it is unclear.
  - **Anxiety Test:** List every visible number and badge on each screen; any unrequested, unactionable ticker or badge is a defect.
- **6 Calibrated Axes (ship bar `≥ 8.5/10` on every axis; extra widgets lower the score — presence never raises it):**
  1. **Visual Craft & Art Direction** (generic utility-CSS / bordered card-in-card UI capped at `4.0/10`; tasteful editorial with real media `6.0/10`; iconic cohesive craft `8.5–10/10`).
  2. **Clarity & Calm** (Calm Budget, one job per screen, copy register, Friend & Anxiety tests).
  3. **Core Workflow & Real Execution** (falsifiable domain input → operation → independently inspectable output).
  4. **Native Platform Authenticity** (`--chrome platform` runtime evidence on each claimed platform; authored substitutes for native bars capped at `≤ 4.0/10`).
  5. **Honesty & Isolation** (two-session privacy isolation, immutable cross-session shares, honest commerce/restore, truthful launch kit).
  6. **Game Feel & Visual Fidelity** *(games only — 6 physics invariants, PBR materials/lighting, silhouette clarity, full-half split touch)*.
