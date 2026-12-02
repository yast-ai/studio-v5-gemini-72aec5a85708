---
name: disposabl-product-craft
description: Domain-native product topologies (including flat consoles and idea-to-preview creator studios), real media/file/compute workflows, implementation leak ban, and compiler-verified iOS, macOS, and Android native chrome.
---

# Disposabl Product Craft — Topologies, Real Flows & Native Chrome

Every screen obeys the Calm Budget (`disposabl-taste-brand` §0). Every control works (`Zero Dead Chrome`), and two controls that reach the same outcome is a defect (`Zero Duplicate Chrome` — keep the better one).

## 1. Domain-Native Topologies (Pick Exactly One)

- **Topology A — Editorial Front Door (Web):** Hero (headline, one sentence, one primary CTA, one signature visual) + `≤ 2` bands + quiet footer (`≤ 120` words total). Specs live on `/docs`; prices live on `/pricing`. Never invent testimonials.
- **Topology B — Creative Canvas & Timeline Studio (Editors, DAWs, Design):** Full-bleed edge-to-edge workspace with live preview canvas, direct manipulation timeline/layers, compact inspector, and real file import/export.
- **Topology C — Spatial Canvas & Board:** Infinite or zoomed canvas with direct card placement and drag/reorder.
- **Topology D — Conversational & Agent Workspace:** Focused single composer with structured live output and clear undo.
- **Topology E — Flat Console (Cloud, Infra, DevOps):**
  - **List view:** Search input + one non-wrapping segmented filter (`≤ 4` items: e.g. `All · Running · Paused`) + flat hairline rows (`name · status dot · one secondary value`). Clicking a row opens detail; secondary row actions live in swipe, context menu, or `⋯` (never inline `Inspect` + `Pause` button pairs).
  - **Detail view:** Native header (item name, one primary action, `⋯` for pause/delete) + **sub-tabs** (`Overview · Terminal · Logs · Settings`), showing **one focused panel at a time** — never stacked simultaneously.
  - **Charts & terminal:** At most one clean chart per tab (3 axis ticks, range via one segmented control `≤ 3` items, zero timestamp chip walls). Terminal is full-height with zero preset-command chip bars (history via `↑`).
  - **Creation sheet:** Smart defaults (`≤ 3` visible fields: prefilled name + segmented size choice + `Advanced` disclosure for region/image/env), one quiet footer estimate (`About $26/mo if left running`), and one verb+noun button (`Create sandbox`). Billing lives solely in `Usage`.
- **Topology F — Personal Journal, Habits & Wellness (Today First):**
  - On `390×844`, today's primary daily action (check in, write, log) is **fully visible above the fold** on the first tab. Progress rings or summaries sit below it or on their own tab.
  - Honest empty start with up to 3 tappable suggestions; adding a new goal never auto-logs a check-in.
- **Topology G — Native 3D GPU Game:** Full-bleed landscape/portrait canvas via `disposabl-game-studio`.
- **Topology H — Creation Studio for Everyone (Idea → Real Working Preview):**
  - **Home (`/` and native first tab, `≤ 60` words):** One clear heading (`≤ 6` words), one prompt input with a concrete everyday placeholder (*"Let my neighbors book seats at Saturday dinner"*), one button (`Make it`), and 3 quiet example links. Zero metrics, platform pickers, or developer jargon.
  - **Intent → live spec:** Parse the sentence into `{ kind, title, entities, quantities, dates, actions }` choosing one real block type (booking/RSVP, sign-up list, poll, tracker, menu/order, schedule, checklist, directory) via model when configured or a deterministic entity parser so creation never degrades to theater. Persist to `creations` scoped by `workspaceId`.
  - **Real interactive preview:** Render the spec live inside a phone frame (full-bleed on mobile) where guests can actually complete the action (e.g., booking decrements remaining seats atomically on the server and rejects bookings past capacity).
  - **Refine & Share:** One refinement input beneath the preview updates the spec with Undo. One `Share` action (Law 6) publishes `/c/<slug>` where strangers in a fresh browser can book or respond. Second tab shows the user's creations as live preview cards; delivery platforms appear only inside `Publish → Advanced`.

## 2. Real Domain Workflows & Exact Media / File APIs (Zero Theater)

Every headline capability must accept unfamiliar input and produce an independently inspectable output:

- **Row & Creation Rules:** A list row is one tap target (title + status dot + `≤ 1` secondary value). Creation sheets expose `≤ 3` fields with sensible defaults and tuck optional settings under `Advanced`. Never put prices or latencies in button labels.
- **Real File Import (Web, iOS, macOS):**
  ```contract
  input type="file" accept="video/*,audio/*,image/*" multiple id="media-import" display="none" change=onPicked
  button press=chooseMedia -exact-menu="file" aria-keyshortcuts="Meta+O Control+O"
    text "Import…"
  ```
  Call `showPicker("media-import")`; consume `Picked[]` (`app:/tmp/picked/...` with probed dimensions/duration). Never hard-code a fixed list of sample plates as the only "import".
- **Real Video & Audio Playback:** Gate on `if clipPath != ""` and bind `video clipPath id="player" width="100%" height="100%" object-fit="contain" paused=paused currentTime=playhead ...` directly to `app:/tmp/picked/...` (uses `AVPlayerLayer` on Apple and HTML `<video>` on Web). Never simulate playback with static images.
- **Real Binary Export:** Encode the edited result on each advertised host (`modules/web/index.js` WebCodecs/MediaRecorder/Canvas, `modules/apple/*.swift` `AVAssetExportSession`, or `@exact/child-process` media transcoder on desktop), write bytes to `app:/tmp/export.<ext>` via `storage.fs.atomicWriteFile`, then invoke `saveFile("export-target", "app:/tmp/export.<ext>", "cut.mp4", startIn="downloads")`. Canceling picker or export preserves state with no success toast.
- **Real Shell / Compute Tools:** Execute supported commands or expressions in an isolated evaluator returning actual stdout, stderr, and exit codes (`false` exits `1`; arithmetic expressions evaluate genuinely; unsupported input reports unsupported). Never match canned strings or fake latency timers.

## 3. Implementation Leak Ban (Law 3 — P0)

User-facing UI copy, page titles, OG cards, and launch posts must never contain:
- Backend, database, sync layer, physics engine, renderer, framework, or protocol names.
- Latencies in parentheses, hardware ratio jargon, or `"persisted / synced / stored to..."`.
- Internal IDs, default slugs, file paths, `/llms.txt`, `robots`, `sitemap`, or words like *mock / simulated / placeholder*.
*(Developer infrastructure products may name their own CLI/SDK only in one hero command and on `/docs`, never their underlying vendors.)*

## 4. Compiler-Verified Native Chrome (iOS, macOS, Android, Foldables)

Native iOS, macOS, and Android apps boot directly into the app's tab/workspace shell (never a web brochure).

- **Canonical Native Tab & Navigation Recipe (iOS 26/27 Liquid Glass `UITabBarController` + macOS AppKit `.sourceList` Sidebar + Android M3 `NavigationBar`):**
  ```contract
  view
    main navigationKey=`${top(nav).id}` navigationBack="back" navigate=follow width="100%" height="100%" display="flex" flex-direction="column"
      column flex=1 min-height=0 position="relative"
        for t in nav.tabs key=t.name
          column role="tabpanel" id=`panel-${t.name}` position="absolute" inset=0
            for e in t.stack key=e.id
              column navigationKey=`${e.id}` navigationScroll=`content-${e.id}` position="absolute" inset=0 display="flex" flex-direction="column"
                header
                  text "Today" role="heading" aria-level=1
                scroll id=`content-${e.id}` flex=1 min-height=0
                  ...
      row role="tablist" accent-color="var(--accent)"
        button role="tab" aria-controls="panel-today" aria-selected=(nav.tab == "today") press=pick("today") flex=1
          image "symbol:sun"
          text "Today"
        button role="tab" rel="search" aria-controls="panel-search" aria-selected=(nav.tab == "search") press=pick("search") flex=1
          image "symbol:search"
          text "Search"
  ```
- **Hard Structural Rules (Breaking Any One Destroys Native Chrome):**
  1. Root `main navigationKey=...` must be the **first element** of the root view (`display="flex" flex-direction="column"`).
  2. Root `row role="tablist"` (`2..=5` tabs) must be a **direct horizontal in-flow child** of root (never wrapped in an extra box, never `appearance="none"`, never `position="absolute"` or `"fixed"`, never conditionally removed with `if` — toggle with `display="none"` only on true full-screen routes). Setting `appearance="none"` literally calls `setTabBarHidden(true)` on UIKit's `UITabBarController` and disables `.tabSidebar` and macOS sidebar.
  3. **Detached iOS 26+ Search Tab:** Place `rel="search"` on the last tab and put `input type="search" autofocus` inside that tab's root `header`.
  4. **Floating iOS 26+ Glass Accessory:** Set `navigationTabAccessory="id"` on root `tablist`; place the element **after** all tabpanels and outside panels/routes/tablist.
  5. **Standard Route `header`:** First child of every standard route; never set `navigationBar="none"` or `appearance="none"` on standard app routes. Keep `header` strictly to heading (+ optional subtitle), action buttons, at most one `input type="search"`, and multi-tab segmented control — putting raw images or extra text inside `header` forces duplicate in-page chrome on macOS.
- **macOS AppKit Mastery:**
  - The same in-flow root `tablist` automatically mounts `ExactSidebarController` (`.sourceList`) + `.toggleSidebar`.
  - A stack root route containing a pushing `list` automatically compiles to `NSSplitViewController`.
  - Never mix route `header` with `toolbarPlacement="window"`.
  - Wire real menu commands (`-exact-menu="file"` for `Meta+O` Import… / `Meta+Shift+E` Export…; `-exact-menu="edit"` for `Meta+K` calling `focus("search-input-id")` or `showModal("palette")` with `input autofocus=true` so the very first typed keystroke enters the field).
- **Android Material 3 Expressive:** The same root `tablist` projects to an 80dp M3 `NavigationBar`, `header` to a 64dp `TopAppBar`, and `navigationPresentation="modal"` to M3 `ModalBottomSheet`. Because Android's `TopAppBar` omits subtitles and `role="status"`, place essential live status cleanly at the top of the route body below `header` — never hide `navigationBar`.
- **Foldable Postures:** Respect book-fold (`env(viewport-segment-left 1 0)`), laptop-fold (`0 0` / `0 1`), and unfolded top-right system clock/Wi-Fi clearance.
