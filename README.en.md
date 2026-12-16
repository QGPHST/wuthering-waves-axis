# Wuthering Waves Axis (鸣潮可视化排轴器)

> Rotation planner for **Wuthering Waves**. Zero-runtime-dependency frontend, optional local backend and Electron desktop overlay. Each rotation can be split into a **startup axis (play once)** and a **loop axis (repeat)**.
>
> **1.0.2 maintenance (2026-12-14)**: Electron 45 + electron-builder 26, backend Host/Origin same-origin checks, static-asset allowlist and CSP hardening, 128px avatars, isolated performance-benchmark userData, long-axis windowed rendering + roster avatar lazy loading (local memory median ~224MB, post-GC steady state); local 250MB / CI 280MB budgets (the budget covers Browser + Tab working set; the report also lists GPU / Utility / other processes and the total working set across all processes, which is not the app's overall footprint); share links upgraded to v3 (v4 variables/conditions/loopCount/step durations preserved), dynamic HTML escaped with CSP enabled, desktop IPC sender checks / navigation blocking / HTTPS-only update URLs; **1605 tests pass**; overlay now defaults to a music popup-style skin (`overlay/skin.css` design tokens, `overlay.css` as the structure layer, switchable via `data-skin`); locked overlay hides all persistent controls, at 0 background only the skill track remains, and hovering for 1s reveals the unlock button. Next-step guidance highlights the next card with an accent border and a right-pointing connector triangle, adds inward arrows to the pointer bars, and keeps the pointer bars, keycap label and countdown vertically aligned with the current card in every layout. A 2026-12-15 full logic, structure and memory audit fixed recording concurrency, cross-window sync, backup rollback and listener cleanup issues. Pre-release hardening added truthful save-status feedback and failure handling, transactional save/import rollback, deduplicated autosave, ESLint + c8 coverage gates + a dependency-graph test in CI, and refactors for `runtime-controller`, IPC registration and recommendation scoring (`desktop/main.js` is now 85 effective lines).

---

## Quick Start

### Static (no install)

Double-click `index.html`. Chrome / Edge recommended.

### Local backend

```bash
node server/server.js
# → http://127.0.0.1:3789
```

Zero third-party dependencies. Binds `127.0.0.1` only and accepts same-machine pages (`127.0.0.1` / `localhost` / `file://`); cross-site pages are rejected.
The toolbar shows `● 后端已连接`; the axis library and 6-digit share codes then use the server.
Without the backend, the frontend falls back to localStorage automatically.

| Endpoint | Purpose |
|----------|---------|
| `GET /api/health` | health check |
| `GET /api/axes` | list saved axes |
| `POST /api/axes` | save axis `{name, team, startupSteps, loopSteps, settings?}` (legacy `steps` is treated as the loop axis) |
| `DELETE /api/axes/:id` | delete axis |
| `POST /api/shares` | create 6-digit share code |
| `GET /api/shares/:code` | read share code |

### Desktop exe (Electron)

```bash
npm install
npm start            # dev: embedded backend + always-on-top overlay
npm run dist         # portable exe → dist/WWAxis-1.0.2-portable.exe
npm run dist:setup   # installer   → dist/WWAxis-1.0.2-setup.exe
npm run dist:source  # clean source zip → dist/WWAxis-1.0.2-source.zip
```

> The repo does not include `node_modules`; `dist` is generated locally with the commands above.
> `dist:source` packs only source / data / assets / tests / docs / configs and follows `.gitignore`, so dependencies, coverage, build output and test logs are excluded; run `npm ci` after extracting.
> The current builds are **unsigned**, so Windows may show an "Unknown publisher" prompt.
> Publish SHA256 checksums alongside releases. Formal code signing is not planned;
> this project is shared as-is.

---

## Features

- 61 characters (49 five-star + 12 four-star), grouped by 6 elements, aligned with the 4.0 character archive
- Fixed 3-member team selection
- **Per-team axis**: each saved team keeps its own startup + loop axis; switching teams swaps the axis, creating a team starts from an empty axis, and the top-left axis name is a read-only mirror of the current team name
- **Input recording**: from the axis editor, confirm the in-game team order, pick a starting slot (or wait for the first 1/2/3), then play; the overlay shows a high-contrast recording panel with the current character and recent steps, records keyboard and mouse inputs (LMB / RMB / Shift / Space) plus switch keys, and turns the session into an axis when stopped by the overlay button or **F9**. Split the startup axis at any step to create the loop axis
- **Save team axis**: the team bar saves the current team + axis as a local `.wwaxis` file; if a file with the same team name exists, it asks whether to replace it
- **Axis files**: list local `.wwaxis` files, save the current axis, add / delete files, open the folder, and **change or reset the storage folder**; the chosen folder is used by saving, importing, deleting and the overlay's axis switcher (existing files are not moved)
- **Axis editor header**: the whole header can drag the window (buttons and inputs stay clickable) and includes minimize / maximize / close controls; the toolbar only keeps team list / record / More (save team axis, add note, clear axis), with target length as an inline input and automatic draft saving
- **Dual-segment axis**: startup axis ×1 plays once → loop axis ↻ repeats; both segments are edited and timed separately
- Drag & drop timeline: skill / switch / note steps; cross-segment dragging
- Flat and time-axis views (step width = duration, second ruler)
- Simulation badges: anomaly stacks, `💥burst`, `✅full variation / ⚠️not full`
- Axis-level warnings: 震谐/集谐 mutual exclusion, non-full-variation switches
- Axis library (localStorage or backend), text/PNG export
- **`.wwaxis` v4 files**: import/export/drag-drop/validation, v1–v3 files auto-migrate; can export v3-compatible files
- 6-digit share codes (backend) or base64 hash links (offline); share protocol v3 carries both segments, axis settings, v4 variables / conditions / loop count and per-step timing; v1/v2 links remain compatible
- Team recommender backed by a curated 118-team library (T0–T3): with 1–2 picks it recommends the third member of known teams; an empty team is ranked by each character's best team, then blended with outro buffs / damage profile / anomaly coverage / 震谐·集谐·同奏·骇破 synergy. Clicking an empty team slot also opens the recommender with the current team. One-click rule-based rotation generator emits both a startup axis and a loop axis, capped at 30s total
- Fullscreen playback with keyboard controls
- **Transparent desktop overlay**: default music popup-style music-player skin (deep-blue glass panel, rounded cards, pill phase chip, right-pointing triangle connectors, short-bar pointer) defined in `overlay/skin.css` with `overlay.css` as the structure layer and `--ov-*` token fallbacks, switchable via `data-skin`; borderless unified panel (phase chip / axis name / progress / controls / edit bar / dual-segment track / status bar), pointer lock, three-layer opacity (all can reach fully transparent; locked mode hides all persistent controls, and at 0 background only the skill track remains; hovering for 1s reveals an unlock button), proportional edge-drag window resize (980:200) with size memory, whole-track content scale that keeps card gaps and connector triangles evenly spaced and keeps every edit-bar slider reachable, per-display position memory, click-through when locked, optional animation off / character-name hidden
- **Overlay playback**: 3-2-1 countdown → startup axis once → seamless loop axis (continues immediately at loop step 1 by default; optional 3s restart countdown); manual Next on the last loop step wraps back to step 1; **customizable overlay hotkeys (default F7 / F6 / F5) start-pause, lock-unlock and temporary hide** — F1–F24 alone or any key with Ctrl / Alt / Shift, clear an input in Settings to disable, registered only while the overlay is visible; read-only input follow by default (E / Q / LMB / 1-3) with wrong-key shake, one-click switch to safe timed mode in the action bar
- **Keybinds & feel**: capture custom keys, step-level `input` override, up to 3 extra inputs (`inputs`, keyboard or mouse), one-click F10 manual confirmation (for skills whose release cannot be detected), and `hint`; heavy attack via long-press (default 0.3s), 200ms input buffer; universal Dodge (Shift / RMB) and Jump (Space) actions for every character; timeout advance and mismatch feedback (warn / loose / ignore-and-advance) global or per-axis; temporary hide via the overlay hotkey (default F5, rebindable / clearable) or the 👁 button in any mode
- **Mouse team-slot switch**: optional read-only click detection on the in-game team bar; clicking slot 1/2/3 is treated as the matching switch key, with adjustable x / y / gap / radius and a cursor test button
- 61 character avatars + 61 skill icon sets included; heavy attacks reuse the basic-attack icon with a badge unless a character has a registered dedicated icon (Augusta does, plus multi-stage icons); missing icons fall back to action SVGs / text
- **Collapsible roster**: character list grouped by element or rarity (toggle at sidebar top), categories collapsed by default with remembered state; serif display names, sans-serif weapon labels, and self-drawn gold/purple star badges
- **Themes**: light by default; 6 presets (薄雾 / 薄荷 / 晨曦 / 樱雾 / 石墨 / 深夜) plus custom base color and accent color
- **Hierarchical action bar**: first-level save / show overlay / overlay settings / axis library; 队伍 and 文件 dropdowns hold the rest (including clear axis); header blends into the page background
- Filters by role (main / sub / support / healer), weapon, rarity (collapsible filter panel with active-count badge), hover tooltip with tags & notes

### Wuthering Waves mechanics covered

| System | Notes |
|--------|-------|
| 6 anomaly effects | 光噪 / 风蚀 / 电磁 / 聚爆 / 霜渐 / 虚湮 |
| Anomaly gating | 千咲 (虚湮) and 夏空 (风蚀) only apply their anomaly after their ultimate; the ultimate step itself does not stack |
| 偏谐 | 震谐 (AoE) and 集谐 (single-target) are mutually exclusive |
| 同奏 | Gained by 心 / 锁暝 after ultimate, responded by switching |
| 骇破 | Collab tags for 露西 / 丽贝卡 |
| Variation bar | Full bar → stronger assist on switch |

---

## Project Structure

```
wuthering-waves-axis/
├── index.html            # main window entry
├── LICENSE               # MIT license for code
├── NOTICE                # asset copyright and license scope
├── DISCLAIMER.md         # unofficial status, trademarks, usage risk and liability
├── THIRD_PARTY_NOTICES.md # third-party dependencies and font licenses
├── changelogs/           # per-version changelogs (0.1.0 / 0.1.1 / 1.0.0 / 1.0.1 / 1.0.2, see README)
├── package.json          # Electron / electron-builder config
├── css/style.css         # theme + 6-element palette
├── data/                 # data layer
│   ├── constants.js      # labels / colors / ordering / asset paths
│   ├── mechanics.js      # 6 anomaly effects + 偏谐 + 同奏
│   ├── characters.js     # 61 raw character entries + CHARACTER_META
│   ├── character-kits.js # 61 kit summaries (liberation / outro / core)
│   ├── i18n-en.js        # English names / notes / mechanics / kit summaries
│   ├── i18n-en-base.js   # base UI strings (nav / settings / dialogs)
│   └── character-index.js# default fill-in + lookups
├── assets/
│   ├── avatars/          # 61 avatars (128px)
│   └── skills/           # 61 skill icon sets
├── server/
│   ├── server.js         # zero-dependency Node backend
│   └── data/store.json   # axis library / share codes (runtime)
├── desktop/
│   ├── main.js           # Electron main process (backend + startup)
│   ├── runtime-controller.js # input follow / mouse team switching / runtime control
│   ├── ipc/              # IPC groups (register-all.js sender checks; axis-files/ submodules)
│   ├── window-manager.js # main window + transparent overlay
│   ├── axis-runtime.js   # two-phase playback state machine (pure Node)
│   ├── input-monitor.js  # read-only key/mouse hook (optional, fallback)
│   ├── team-slot.js      # team-bar click → slot 1/2/3 (pure logic)
│   ├── overlay-position.js # normalized multi-display position (pure logic)
│   ├── settings.js       # overlay / keymap / play / input-follow / update persistence
│   ├── updater.js        # update.json manifest check (pure Node, no auto-install)
│   ├── main-preload.js   # main-window bridge
│   └── overlay-preload.js# overlay bridge
├── overlay/
│   ├── overlay.html      # unified overlay page
│   ├── overlay.css       # structure layer (panel / transparency / track / pointer layout)
│   ├── skin.css          # visual skin tokens (default music popup-style skin, --ov-* variables)
│   ├── core.js           # shared state / DOM / normalization / scaling
│   ├── render.js         # step cards + incremental track rendering
│   ├── pointer.js        # short-bar pointer, keycap label, alignment
│   ├── play.js           # preview playback / runtime bridge / status / cue
│   ├── edit-bar.js       # edit bar, lock, peek, layout & axis switching
│   └── overlay.js        # bootstrap + local preview data
├── js/
│   ├── axis-file.js      # .wwaxis v4 / validation / default keys / v1-v3 migration
│   ├── main.js           # app assembly (team / axis name / draft / event bus)
│   ├── app-shell.js      # shell (DOM cache / toast / status bar / modals / first run / Esc)
│   ├── app-step-panel.js # inspector (step detail / per-step key capture / warnings)
│   ├── app-overlay-bridge.js # desktop overlay (show-hide / axis push / play mode)
│   ├── app-files.js      # axis file manager (lists / changes folder / deletes / adds / imports)
│   ├── theme.js          # theme presets + derived palette + custom colors (head-loaded)
│   ├── app-roster.js     # roster / collapsible categories / detail / groups / skills
│   ├── app-settings.js   # settings / keymap / playback / per-axis overrides
│   ├── app-axis-io.js    # save / library / import-export / share
│   ├── app-export.js     # text / PNG export (dual segment)
│   ├── input-capture.js  # keyboard/mouse event → axis key name
│   ├── timeline.js       # dual-segment CRUD + drag-drop + time-axis view
│   ├── simulator.js      # duration / variation / anomaly stacks
│   ├── recommend.js      # team recommendation + rotation generator
│   ├── team-library.js   # curated team library lookup (character / tier / composition)
│   ├── api.js            # backend client with offline fallback
│   ├── storage.js        # localStorage wrapper (dual-segment draft)
│   └── share.js          # share link encode/decode (v3 + v2/v1 compat)
└── tests/
    ├── unit/             # axis-file / axis-runtime / share / updater / team-slot / overlay-position
    └── e2e/              # Electron overlay integration
```

---

## Tech Stack

```
Frontend:  Vanilla HTML + CSS + JavaScript (ES2020+)
Backend:   Node.js built-ins only (http/fs/path), 127.0.0.1
Desktop:   Electron 45 + electron-builder (devDependencies only)
Input:     uiohook-napi (optionalDependencies, read-only, on by default, starts only during playback/recording)
Dev/build: Node.js 22.12+ (required by Electron 45)
Storage:   localStorage (offline) / server/data/store.json (backend)
Share:     base64 hash link / 6-digit code (backend)
```

---

## ACE Anti-Cheat Safety

> Wuthering Waves uses ACE (Anti-Cheat Expert).

**Light theme UI** never touches input or the game process by default, and never:

- Reads game process memory
- Injects DLL / hooks game APIs
- Simulates mouse/keyboard input
- Opens sockets to the game client

Global hotkeys are registered only while the overlay is visible (play / lock / peek) and are unregistered when the overlay is hidden, closed, or the app exits. The default input mode uses only a read-only low-level hook.

The local backend only serves this tool's own files and API on `127.0.0.1` and rejects cross-site origins.
The Electron app only adds window-level `alwaysOnTop` with `contextIsolation + sandbox`.
The only optional outbound request is the update-manifest check, and it runs only
after a manifest URL is configured in Settings (or via `WWAXIS_UPDATE_URL`).

### Two playback modes

Switch directly in the action bar (悬浮窗 group) or in Settings:

| Mode | Behavior | Global hook |
|------|----------|-------------|
| **Input (default)** | Read-only key/mouse listening, advances on your real inputs | Loaded only during playback / recording, released on pause / stop / recording end / close |
| **Safe timer** | No listening at all, advances by per-step duration | None |

Input mode loads the system-level **read-only** `uiohook-napi` hook:

- Receives `keydown / keyup / mousedown / mouseup` only — never blocks, consumes, or synthesizes input
- If the native module is missing or fails to start, it automatically falls back to safe timed mode
- ACE may still flag input monitoring; evaluate the risk yourself and switch to safe timer if anything seems wrong

**Never** use this project for screenshot/OCR automation, memory reading, input simulation, DLL injection, or game-client sockets.

---

## Testing

```bash
npm test                    # unit + Electron integration (1605 checks)
npm run test:report         # run the full suite and write a timestamped test-output-<time>.txt
npm run lint                # ESLint (js / overlay / desktop / server / tests / tools)
npm run test:coverage       # c8 coverage gates (lines/statements/functions >=80%, branches >=70%)
npm run verify              # lint + coverage + full tests + performance budget
npm run test:perf           # performance budget (first paint / 200-step scroll / Browser + Tab memory; local 250MB, CI 280MB; GPU / Utility / all processes listed separately)
npm run data:pack           # regenerate the built-in character pack from characters.js
npm run test:unit           # .wwaxis (137)
npm run test:unit:runtime   # playback state machine (194)
npm run test:unit:share     # share links (41)
npm run test:unit:update    # update manifest check (67)
npm run test:unit:team      # team-bar slot detection (18)
npm run test:unit:overlay   # multi-display / DPI position (11)
npm run test:unit:kits      # character kit data integrity (38)
npm run test:unit:mechanics # mechanic rules: anomaly whitelist / ultimate gating / 震谐 / 集谐 / 同奏 / 骇破 (50)
npm run test:unit:data      # character data validation + E/R cooldowns (25)
npm run test:unit:pack-sync # characters.js ↔ built-in pack sync (4)
npm run test:unit:recommend # recommendation scoring + team library (30)
npm run test:unit:teams     # curated team library (23)
npm run test:unit:team-axis # per-team axis snapshots + storage (55)
npm run test:unit:recorder  # input recording state machine + IPC (95)
npm run test:unit:axis-files # axis folder resolution / list / read / save / corrupted & oversized files / traversal (43)
npm run test:unit:api       # backend health check: recovery after failure / in-flight dedupe (12)
npm run test:unit:i18n-dom  # i18n DOM: text & attributes / skip rules / dynamic re-translation / storage errors (46)
npm run test:unit:settings  # settings persistence: defaults / migrations / corrupt fallback / write failure (49)
npm run test:unit:contract  # module contract (18)
npm run test:unit:deps      # dependency graph (4: resolvable requires / acyclic / reachable / no IPC -> main cycle)
npm run test:unit:server-security # backend Host / same-origin / static allowlist / CSP (26)
npm run test:e2e            # Electron overlay integration (165)
npm run test:e2e:main       # main window integration (111)
```

Version history: [`CHANGELOG.md`](CHANGELOG.md) · per-version records: [`changelogs/`](changelogs/README.md).

The e2e suite uses a temporary `userData` directory and does not touch real settings.
`getBackgroundColor()` drops alpha on readback, so real on-screen transparency still needs one human check.

---

## Roadmap

> Version-based plan (1.0.0 → 1.1.0) lives in [`更新路线图.md`](更新路线图.md) (Chinese); the executable plan up to 1.2.0 is in [`更新计划.md`](更新计划.md); 1.0.2 is done. The phased plan below is the original outline.

### P1 · UX

- [x] Character avatars (with initial fallback)
- [x] Export axis as text / image
- [x] Character detail tooltip
- [x] Filter by weapon / role / rarity

### P2 · Mechanic visualization

- [x] Time-axis view (CD / duration)
- [x] Anomaly stack simulation
- [x] Full-variation switch indicators
- [x] 震谐/集谐 mutual-exclusion warning

### P3 · Team building

- [x] Teammate recommendation with reasons
- [x] 6-effect coverage visualization

### P4 · Desktop overlay

- [x] Electron dual window: main window + transparent overlay
- [x] Layered transparency / scale / per-display position memory / pointer lock
- [x] Unified overlay UI with dual-segment track and phase chip
- [ ] Human verification: actual visual transparency and click-through feel in game

### P5 · Real-time desktop use

- [x] `.wwaxis` import/export/drag-drop/validation, v1–v3 migration, v4 conditions
- [x] One-click "load into overlay"; keycaps read step-level `input`
- [x] Read-only input follow + auto advance (on by default, timed fallback)
- [x] Custom keybinds / heavy hold / timeout / loose mode / multi-display / peek hotkey
- [x] Step-level input, up to 3 extra inputs, and hint editing; per-axis timeout / mismatch mode (warn / loose / ignore-and-advance) overrides
- [x] Overlay animation off, character-name hidden, loop-restart countdown off
- [x] Actual exe build: `dist/WWAxis-0.1.0-portable.exe` / `dist/WWAxis-0.1.0-setup.exe`, launched locally with backend port verified
- [x] First-run onboarding / safe-mode guide
- [x] Installer flow verified: silent NSIS install (default + custom directory) → installed app starts and listens on 3789 → silent uninstall exits 0 and removes files, shortcuts and registry entries (only the empty install directory remains)
- [x] Update check: configurable `update.json` URL (or `WWAXIS_UPDATE_URL`), checked once per 24h; shows a prompt and opens the download page only, no auto-download/install
- [x] Formal code signing intentionally skipped (shared as-is; unsigned builds + SHA256 checksums)
- [ ] Custom exe icon (optional)

### Future

- [ ] Real LLM-assisted rotation (needs a server-side API key proxy)
- [ ] Public deployment (backend currently local-only)
- [ ] Gamepad support (keyboard/mouse only today)

---

## License

Code is released under the **MIT License** — see [LICENSE](LICENSE).
The project's original SVG icons (actions / overlay / UI) and CSS styling are
also MIT-licensed.

PNG game assets under `assets/` (character portraits, skill icons, element /
weapon / keycap icons) are © **Kuro Games**, are **not covered by the MIT
License**, and are intended for personal, non-commercial use only. They may not
be extracted or redistributed separately. See [NOTICE](NOTICE) for details.

“Wuthering Waves”, “Kuro Games” and related names and marks are trademarks of
their respective owners. This is an **unofficial fan tool**, not affiliated
with, endorsed by, or sponsored by Kuro Games.

Usage risk, game terms, warranty and liability limits are described in
[DISCLAIMER.md](DISCLAIMER.md).

Third-party dependency and Electron / Chromium licenses are listed in
[THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md). No font files are bundled;
the UI uses system-installed fonts.

The code, data model, and mechanic tables are an independent implementation and contain no source code taken from third-party planners or games.

**Asset copyright**: Character portraits, skill icons, element / weapon / keycap icons belong to Kuro Games. They come from in-game assets and public community sources, used only for personal, non-commercial rotation planning. Remove them if the rights holder requests.
