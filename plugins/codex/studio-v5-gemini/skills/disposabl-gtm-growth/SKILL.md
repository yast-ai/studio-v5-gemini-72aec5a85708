---
name: disposabl-gtm-growth
description: Positioning, a calm front door within the Calm Budget, one share moment built where pride peaks, truthful off-screen launch-kit files, and invisible search and agent discovery.
---

# Disposabl GTM & Growth — Calm Front Door, One Share & Truthful Launch

People share products they are proud of. Build one clear share moment where pride peaks; everything else about growth happens off-screen in launch files and metadata.

## 1. Calm Front Door (`/`)

Follow the Calm Budget (`disposabl-taste-brand` §0): `≤ 120` visible words, `≤ 10` controls, `1` filled accent, `0` bordered boxes, and `0` pills.

- **Structure:**
  1. **Hero (immediately above the fold, top `< 160px`):** Quiet nav (`≤ 3` links), 3–6 word sentence-case headline, one sentence (`≤ 12` words), one primary CTA, and one full-bleed signature visual.
  2. **Pick one hero proof (Law 2):** a living visual · one input that produces a real working result · one copyable command (developer infrastructure only). Never two.
  3. **`≤ 2` quiet editorial bands** (`≤ 4`-word heading, `≤ 12`-word sentence, one visual each) and a minimal footer (`≤ 4` links).
- **Route discipline:** Create `/pricing` only for paid products. Create `/docs` only for developer products. Create `/developers` (linked only from the footer) if a non-technical consumer product also exposes API/CLI/SDK/agent-plugin targets. Create no other marketing or comparison routes unless explicitly requested.
- **Audience fluency:** Speak strictly in the everyday language of the buyer (`disposabl-product-craft` §3 Leak Ban). Consumer products never put terminal commands, protocol names, or platform selector walls on `/`.

## 2. One Share Moment (Law 6)

Where sharing genuinely serves the product, place **exactly one** `Share` action on the user's finished artifact (never stack Copy / Create Permalink / Share Card / Replay piles, and never print raw permalink paths as body copy):

1. On tap, call `createShare` to persist an immutable public snapshot (`slug` + allowlisted public fields) and receive `{ slug, url }` on the configured public origin.
2. Invoke native `share(title=..., url=url, files=["#share-card"])` where supported, or copy `url` via `copyText(url)` with a quiet 2-second confirmation toast on web.
3. Opening the copied URL in a clean browser must render the sender's exact frozen snapshot (HTTP `200`, never the viewer's own workspace or seeded data). Editing the source leaves the shared snapshot unchanged. An unknown slug returns HTTP `404` and a clean missing-record state.
4. **Bespoke `1200×630` social preview (`assets/og-share.png`):** Show the product or game title paired with a crisp real product or 3D gameplay frame — never code diffs, raw logos on empty fields, or stretched screenshots.

## 3. Truthful Off-Screen Launch Kit (`.exact/launch-kit/`)

Author launch materials strictly as files in `.exact/launch-kit/launch-posts.md` (never rendered inside the app):

- **Short-post thread** (4–6 concise posts leading with the problem and real outcome).
- **Launch-directory pack** (60-character tagline, plain description, maker note, gallery captions).
- **Community forum post** & **professional network post** tailored to the actual audience.
- **30–45s demo script** (widescreen 16:9 and vertical 9:16 storyboard).
- **Claim-by-claim truthfulness gate (P0):** Every factual claim in launch copy, captions, pricing, and discovery files (export codecs, dimensions, capacity limits, undo flows, native tabs, purchase restore, live URLs) must map to a `PASS` row in `.exact/studio-qa.md` on the built revision. Narrow unsupported wording to the observed host or delete the claim.

## 4. Invisible Search & Agent Discovery

- Serve `/robots.txt`, `/sitemap.xml`, and `/llms.txt` as HTTP files whose listed routes match actual live routes in the app. Never link, mention, or render `/llms.txt` or a plain-text spec summary box inside visible UI or the footer.
- Add structured JSON-LD (`SoftwareApplication` or `VideoGame`) and OpenGraph/card meta tags in `apps/apps/app.json` → `host.web.head`.
- Register real domain `tool` declarations and `intents.tools` silently for agent interoperability; never mention agent protocols in visible copy.
