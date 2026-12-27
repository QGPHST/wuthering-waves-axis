# 🎐 Wuthering Waves Axis (鸣潮可视化排轴器)

> **WWAxis** is a rotation planner for **Wuthering Waves**: a zero-runtime-dependency frontend, an optional local backend and an Electron desktop overlay that turns a team rotation into a visible timeline.
>
> **WWAxis 1.1.0 for Windows x64.** Get published builds from [GitHub Releases](https://github.com/QGPHST/wuthering-waves-axis/releases).

**Jump to**　[Workspace](#2-the-new-rotation-workspace) · [Lanes](#3-three-character-lanes-and-timeline) · [Skill variants](#4-skill-variants-and-in-place-icon-replacement) · [Overlay](#7-three-overlay-layouts) · [Gamepad](#8-xbox-and-playstation-gamepad-support) · [Sharing](#9-six-character-cloud-codes-and-offline-sharing) · [Install](#12-installed-portable-and-source-builds) · [FAQ](#13-faq) · [Development](#15-development-and-testing) · [User guide (Chinese)](guide/index.html)

![Unified editor: three character lanes, skill bar and bottom editing tools](docs/1.1.0/g2-studio-1180.png)

---

## 1. What this project is

WWAxis helps you plan a Wuthering Waves team rotation. Each plan is split into a **startup axis ×1** (played once) and a **loop axis ↻** (repeated), shown as character lanes, a key sequence, a timeline or a desktop overlay.

- **No runtime dependencies**: vanilla HTML / CSS / JavaScript; the local backend uses only Node built-ins and binds `127.0.0.1`.
- **Three ways to run**: open `index.html` directly, run the local backend, or use the Electron desktop build with a transparent always-on-top overlay.
- **Offline first**: falls back to local storage when a backend or cloud service is unavailable; offline links and `.wwaxis` files always work.
- **Read-only by design**: no game memory access, no injection and no synthesized input. See [section 14](#14-privacy-security-and-license).

**Bundled data** (measured in the current workspace)

| Data | Count |
| --- | --- |
| Characters | **63** (51 five-star + 12 four-star) |
| Avatars | 63 (128×128) |
| Skill icons | 63 sets, **716 PNGs**; normal / resonance / ultimate / assist / outro 63/63, echo 62/63 |
| Multi-form skills | 48 characters, 179 registered variants (Zani, Augusta, …) |
| Community team library | 126 teams (T0–T3) |

> Lucielle is not released yet, so one echo icon is on hold. Missing icons fall back to an action abbreviation or the first character of the name; broken images are not shown. Character, skill and mechanic data are independently compiled; asset ownership is described in [NOTICE](NOTICE).

---

## 2. The new rotation workspace

1.1.0 merges the old full-screen editor into one workspace where you can build a team, edit the rotation, inspect warnings and preview practice in the same page.

- **Entry**　In the classic layout, click **Edit axis** on the team bar to open the same workspace with the current team, draft and undo history. Click the WWAxis logo at the top-left to open navigation and switch back to the classic layout.
- **Four views**　Lanes, key sequence, flat and timeline. Switching keeps the selected step, scroll position and undo history.
- **Character drawer**　Adding a character to an empty slot, swapping slots, replacing a member and team building all reuse the existing search / filter / details / recommender. Clicking a portrait only selects the skill bar; clicking **Switch** writes a character-switch step.
- **Skill bar**　Follows the selected character and offers switch, Resonance Skill, Echo Skill, Resonance Liberation, normal attack, heavy attack, dodge, jump and notes. Characters with dedicated forms get extra variant cards.
- **Search and warnings**　Search across both segments by character, action, key, hint or note. Warnings jump to the matching segment and original step index.
- **Practice preview**　**Practice preview** in the top bar plays the current segment using step durations. Space pauses or resumes; Esc ends and restores the previous edit position. Preview does not modify the draft and does not capture player input.
- **Recording**　Choose **Record actions**, press E / Q / R / left click / right click / Shift / Space, use 1/2/3 to switch characters and F9 to stop. The recording becomes an axis that can be split into the loop segment from any step.

![Key sequence](docs/1.1.0/keys.png)　![Warning navigation](docs/1.1.0/warning.png)　![Practice preview](docs/1.1.0/practice.png)

---

## 3. Three character lanes and timeline

**Lanes**　Each character occupies one row. Steps are grouped by character; solid lines connect consecutive actions and dashed lines mark switches. Each step shows its start time in the current segment. Portraits, skill icons and the actual keycap are shown together, and long axes only render the visible range.

- **Selection and swapping**　Click a lane portrait to select the skill bar. Hold for about 260 ms and drag to another row to swap slots. On a full team, click **+** in the character list and choose the member to replace.
- **Timing drag**　Drag an icon horizontally to shift its start in 0.1 s increments. The preceding step's duration changes, the dragged step keeps its duration, and later steps in the same segment shift together. The first step stays at zero; release to apply, Esc to cancel, Ctrl+Z to undo the whole drag, Alt-drag to reorder.
- **Timeline**　Short steps keep a readable width and ticks follow the real accumulated time. Click the seconds badge on a card to edit that step's duration (0.1–60 s). Long key names and notes reveal their full text on hover.
- **Capacity**　Up to 200 steps per segment. At the limit the editor only warns and keeps the existing steps; a split that would exceed 200 loop steps leaves the original axis intact.

---

## 4. Skill variants and in-place icon replacement

The workspace keeps nine main cards in one row. Characters with multiple forms (for example Zani and Augusta) expose a variant menu above the card.

- **Insert a variant**　Hover a card with a folded corner, or focus it and press ↑, then click or drag a variant. Clicking the main card still inserts the base action; Esc closes the menu.
- **Replace an icon**　Right-click a step on the timeline and choose **Change icon**. A check mark shows the current variant. The key, duration and position stay the same and one undo reverts the change.
- **Grouping**　Variants are grouped by character and base action even when two actions share a key. Dual-key icons appear under both matching actions.
- **Legacy axes**　Existing Concerto steps in old axes still play and render normally; the new workspace no longer offers a Concerto entry.

![Zani normal attack variants](docs/1.1.0/skill-branches/zani-normal-1180.png)　![Augusta liberation options](docs/1.1.0/step-icon-replace/augusta-ultimate-options-1180.png)

---

## 5. Batch editing

- **Marquee**　Drag from empty lane space to select steps; hold Shift to add more. In all four views, Ctrl-click or Shift-click toggles individual steps.
- **Bulk actions**　Right-click a selected step to change durations, add notes or delete the group. Matching skills for the same character can share a new icon.
- **Copy / move / split**　After a Shift selection you can copy, move or split. Copy and move calculate capacity across the startup and loop segments in order: up to 200 steps in total succeeds; a request that would exceed it is rejected as a whole and leaves the draft untouched.
- **Undo**　Single-step and batch edits share one undo / redo history. A failed batch does not write the draft or clear the selection.

---

## 6. Resonance modes

Select a lane portrait and use the switch beside the character's name in the skill bar. The choice is saved with the team axis, draft, file and share link, and applies to both segments.

| Character | Default | Alternative |
| --- | --- | --- |
| Aemeath | Tune Strain | Fusion Burst |
| Daniya | Tune Rupture | Fusion Burst |
| Linnea | Tune Strain | Tune Rupture |
| Anna | Tune Concord | Tune Strain |
| Xin | Unison | Electro Flare |
| Losera | Glacio Chafe | Echo |

Switching only changes mechanic checks and hints; it does not change actions, icons or durations. Old axes without a recorded mode use the character default. In-battle form changes are still expressed through skill steps.

---

## 7. Three overlay layouts

The overlay switches between **Full**, **Focus** and **Compact** layouts from the edit bar or **Settings → Overlay → Overlay layout**. The layout is remembered per window width; “shrink to title bar” remains a separate feature.

| Layout | Presentation |
| --- | --- |
| **Full track** | Skill icons and real keycaps slide left together. A gold triangle points from the current key to the next one, including switches, segment changes and loop wraps; notes have no connector |
| **Focus** | The current step becomes a large portrait + character / action + large keycap, followed by one to three preview steps based on width |
| **Compact** | One row with the current portrait, gold keycap and upcoming steps; a regular window shows the current plus five, a narrow window the current plus four |

- **Playback**　A 3-2-1 countdown, then the startup axis once, then the loop axis seamlessly. The loop restarts at step 1 immediately after its last step.
- **Lock and click-through**　Unlock to drag the window, resize proportionally from an edge, or adjust opacity, pointer position and scale in the **Adjust** panel. Locking hides persistent controls and enables click-through; hovering for one second reveals the unlock button at the top center. Everything outside the rounded corners is fully transparent.
- **Hotkeys**　Start / pause, lock / unlock and temporary hide default to F7 / F6 / F5. Rebind them to F1–F24 or a Ctrl / Alt / Shift combination, or clear a binding to disable it. Hotkeys are registered only while the overlay is visible.
- **Two advance modes**　The default **Input** mode listens read-only to E / Q / R / left click / 1-3. **Safe timer** mode advances by step duration and registers no system hook; use it if the native module is missing or you want to avoid input monitoring entirely.

![Full track](docs/1.1.0/o16-track-step12.png)　![Focus layout](docs/1.1.0/o16-focus-step12.png)　![Compact layout](docs/1.1.0/o16-mini-step12.png)

---

## 8. Xbox and PlayStation gamepad support

The desktop build can drive the overlay with a gamepad and renders keycaps for the Xbox or PlayStation layout by physical position. Input is read-only: nothing is sent to the game, injected or emulated.

| Action | Binding | Xbox | PlayStation |
| --- | --- | --- | --- |
| Normal / heavy attack | west | X / hold X | □ / hold □ |
| Resonance Skill | north | Y | △ |
| Resonance Liberation | rt | RT | R2 |
| Echo Skill | lb+west | LB + X | L1 + □ |
| Dodge | rb | RB | R1 |
| Jump | south | A | × |
| Switch to slot 1 / 2 / 3 | up / right / down | D-pad ↑ / → / ↓ | D-pad ↑ / → / ↓ |
| Concerto / manual confirm | empty | Keep Concerto semantics / continue manually | Same |

- **Scope**　Both Xbox and PlayStation legends are supported and bindings are configurable. Single keys and “modifier + main key” chords are allowed (modifiers limited to LB / RB / LT / RT); stick directions do not advance; the Guide button is diagnostic only and cannot be bound. Keyboard, gamepad or mixed input is supported with per-action de-duplication.
- **Fallback**　With no gamepad, an invalid binding or a glyph failure, the overlay falls back to keyboard / mouse hints. Default bindings shown in screenshots must be checked against the actual in-game layout.
- **Acceptance status**　The in-process SDL virtual-device suite passes **63/63** (30 start/stop cycles, 200-step axis, dual-window comparison). **Physical Xbox / PlayStation devices and in-game foreground acceptance (CSP-9) are not complete**, so no claim is made that every model or connection type works. See [gamepad docs](docs/1.1.0/gamepad/README.md).

---

## 9. Six-character cloud codes and offline sharing

| Method | Cross-device | Requires | Notes |
| --- | --- | --- | --- |
| **Six-character cloud code** | Yes | Desktop build with a configured cloud service | Uploads the current axis and returns a 6-character code readable for 30 days |
| **Legacy local code** | No | Local `server/server.js` | Only valid on the backend that created it; not a cross-device code |
| **Offline link / `.wwaxis` file** | Yes | Nothing | Always available, including when the cloud service is busy |

- **Cloud codes**　Six characters from an alphabet without ambiguous I / O / 0 / 1, valid for 30 days by default. After expiry, reads stop and the body is cleared on a schedule; empty codes are reserved for another 90 days. Only the encoded current axis is uploaded (both segments, bindings, notes, conditions, variables, resonance modes, etc.). Character packs, the personal axis library, paths and device information are not uploaded.
- **Privacy warning**　**Anyone with the code can read it while it is valid.** Do not upload sensitive content; use a `.wwaxis` file for long-term storage.
- **Service status**　Production runs on a **uniCloud Alipay Cloud free space** (validated over the public internet, two desktop processes and two machines, S7–S10). A Cloudflare Workers + D1 implementation and its local tests remain in the repository, but the S6 network-reachability acceptance failed and it is not used in production. Source builds default to offline mode (no cloud origin); `npm run dist` / `dist:setup` inject the approved origin at build time.
- **Two entries**　Both cloud codes and legacy local codes may be six characters, but their data source, lifetime and scope differ: cloud codes work across devices for 30 days, while a legacy code only works on the backend that created it. They are separate entries; the app never uploads a local code or silently queries the other source.
- **Errors**　Invalid codes, expiry, oversized payloads and rate limits are reported separately. If a lookup fails, send the full link or file instead.

---

## 10. GitHub in-app updates

Starting with 1.1.0, installed builds can check for later stable versions under **About → App updates**. The update entry moved from Settings to the top of the About page.

- **Startup checks are off by default**　When enabled, two successful automatic checks are at least 24 hours apart. Manual checks are always available and ignore the switch and interval.
- **Stable releases only**　Version and notes come from the public GitHub Releases of `QGPHST/wuthering-waves-axis`. Custom URLs are not read, and the renderer cannot specify an install path, program or target version.
- **Separate confirmations**　After an update is found, choose **Download** or **Later**. When the download finishes, choose **Restart and update** or **Later**. Choosing Later, closing the window, minimizing to the tray or quitting normally never installs the update.
- **Pre-install protection**　Installed builds pause editing, save the current draft and team axes and verify a local backup before installing. Any failure stops the install and shows the reason.
- **Install type**　Installed builds update in place. Portable builds only get an official download entry and require manual replacement. Development, browser, extracted or unidentifiable builds never self-install.
- **Unsigned build**　Windows installers are not code-signed, so SmartScreen may show an “Unknown publisher” warning. SHA-512 verifies file integrity, not publisher identity.

> [Windows VM tests](docs/1.1.0/release-candidate/RC-7-8-final.md) used a local update feed. Updates from GitHub still need a newer published version.

---

## 11. Local data and backups

- **Axis files**　One `.wwaxis` (JSON, v4) per axis. Importing v1–v3 files migrates them automatically; v4 variables, conditions, anchors, loop flag, loop count, durations and custom bindings are preserved, and a v3-compatible file can still be exported.
- **Share links**　Protocol v3 carries both segments, axis settings, variables / conditions / loop count and per-step durations; v1 / v2 links remain readable.
- **Overlay settings**　`overlay-settings.json` uses schema 4 in the app data directory; the app ID and data directory are unchanged from 1.0.3.
- **Autosave**　Edits are written to the local draft about 300 ms after the last edit, so a refresh or restart does not lose progress. Team switching, merging and import use transactional rollback.
- **Axis file folder**　**Axis file manager** can change the local `.wwaxis` folder or restore the default. Saving, importing, deleting and overlay axis switching all follow the new folder; existing files are not migrated automatically.
- **Backup and recovery**　**Settings → Data → Local save protection** can inspect, verify and restore backups. Recovery overwrites matching files and restarts the app; a custom axis folder requires a second confirmation.
- **Before upgrading**　Export important axes, quit the app, then back up `%APPDATA%/wuthering-waves-axis/` and any custom axis folder. `.wwteam` stores team compositions only, not axes.

---

## 12. Installed, portable and source builds

| Form | Best for | Updates | Notes |
| --- | --- | --- | --- |
| **Installed** `WWAxis-1.1.0-setup.exe` | Daily use (recommended) | In-app update from About | NSIS installer with a selectable path; uninstalling keeps user settings by default |
| **Portable** `WWAxis-1.1.0-portable.exe` | No installation / carry on a drive | Replace the EXE manually | Single executable, no install registration |
| **Source** `WWAxis-1.1.0-source.zip` | Development, review, custom builds | Update the source yourself | Unzip, `npm ci`, `npm start`; `npm run dist:source -- --head` builds a clean source archive |

```bash
npm ci               # install dev dependencies (Electron / electron-builder, etc.)
npm start            # dev: embedded backend + always-on-top overlay
npm run dist         # portable → dist/WWAxis-1.1.0-portable.exe
npm run dist:setup   # installer → dist/WWAxis-1.1.0-setup.exe
npm run dist:source  # source archive → dist/WWAxis-1.1.0-source.zip
```

**Upgrading from 1.0.3**　Export important `.wwaxis` files and back up app data, close the old version and run the 1.1.0 installer over it. Portable users close the old build and replace the EXE manually. Axis file v4, share link v3 and settings schema 4 are unchanged.

**Verification progress**　A Windows 11 isolated VM completed the 1.0.3 → 1.1.0 in-place install, data / character-pack / external-file retention, uninstall and reinstall rollback, and a 1.1.0 → test 1.1.1 update from an isolated loopback source (download, backup, NSIS install and rollback). **The real GitHub update source, interactive installation, all-user UAC and the fault-injection matrix are still unverified**; H2 and U7 remain unchecked. See [RC-7 / RC-8](docs/1.1.0/release-candidate/RC-7-8-final.md).

> The repository does not include `node_modules` or `dist`; build the installers locally. If Electron downloads fail behind a slow network, set `ELECTRON_MIRROR` and `ELECTRON_BUILDER_BINARIES_MIRROR` to a mirror and retry.

---

## 13. FAQ

**Where can I find example rotations?**
The installer includes five practice files in `resources/examples/1.1.0/`. Portable users can extract `examples/release/1.1.0/` from the source archive. Save your current work before importing.

**A cloud code is invalid or expired.**
Codes are normalized to uppercase; after 30 days reads stop. Ask the sender to create a new code, or use a full link / `.wwaxis` file. If the service is rate-limiting, retry later as indicated.

**Why does a legacy local code fail on another PC?**
Legacy local codes only work on the local backend (`server/server.js`) that created them. Use a cloud code, an offline link or a file for cross-device sharing.

**The overlay does not follow my keys.**
Make sure playback has started and the overlay is visible, then check whether it is in **Input** or **Safe timer** mode and whether the bindings match the game. Default hotkeys are F7 start / pause, F6 lock and F5 temporary hide; rebind or clear them in Settings.

**Does a gamepad work?**
Xbox / PlayStation layouts and the virtual-device suite pass, but physical devices and in-game foreground acceptance (CSP-9) are still pending. Without a gamepad the overlay falls back to keyboard / mouse hints.

**Why is the update button unavailable?**
Download and install are offered only on an installed build with a confirmed install identity and a newer stable version. Portable builds get a manual download entry, and development or unidentifiable builds never self-install.

**Why does Windows warn about an unknown publisher?**
The installer is not code-signed. Check the SHA-256 value published with the release; the SHA-512 update check only verifies file integrity, not publisher identity.

**A skill or echo icon is missing.**
Lucielle is not released yet, so one echo icon is on hold; missing icons fall back to an action abbreviation or the character's first character. The other base icons (normal / resonance / ultimate / assist / outro) are complete at 63/63.

**Memory usage seems high.**
Choose a GPU rendering mode under **Settings → Graphics / Performance**. Hardware acceleration is the default; disabling GPU rasterization can help on 8 GB machines, VMs or tight commit limits; `--disable-gpu` is only for driver issues, black screens, RDP or VMs.

**Will old axes or settings be lost?**
v1–v3 axis files migrate automatically to v4. When a character pack is missing, slots, steps and switch keys are preserved and reappear when the pack returns. Still export `.wwaxis` files and back up app data before upgrading.

---

## 14. Privacy, security and license

**Network behavior**

| Scenario | Network | Notes |
| --- | --- | --- |
| Startup (with startup checks off), editing, playback, opening dialogs | No | No cloud requests while startup checks are off |
| Creating / reading a cloud share code | Yes, explicit action | Uploads only the encoded axis; anyone with the code can read it |
| Checking / downloading updates | Yes, explicit action or enabled startup check | Only official GitHub Releases and their distribution services; local saves are not uploaded |
| Local backend | Loopback only | Binds `127.0.0.1`, validates Host / Origin and rejects cross-site pages |

**ACE anti-cheat safety**　Wuthering Waves uses ACE. WWAxis only displays an `alwaysOnTop` window and read-only input hints. It does not read game process memory, inject DLLs, hook game APIs, synthesize mouse / keyboard input or open sockets to the game client. Global hooks are registered only while the overlay is visible and playback or recording is active, and are released on pause, stop, hide or exit. **Safe timer** mode registers no system-level listener at all. Any third-party tool may still violate the game's terms; evaluate the risk yourself.

**License**　Starting with 1.1.0, original code, documentation, self-drawn SVG icons and CSS are covered by the **[MIT + NO CLAUDE License (MITNC-1.0)](LICENSE)**. Earlier releases distributed under MIT retain their original license. Section 2 excludes Anthropic and the parties it defines; redistributions, sublicenses and derivative works remain subject to it. PNG game assets under `assets/` are © **Kuro Games**, are not covered by MITNC-1.0 and are for personal, non-commercial use only; they may not be extracted or redistributed separately. Third-party dependency and Electron / Chromium licenses are listed in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md). No font files are bundled.

**Disclaimer**　This is an unofficial, non-commercial fan project, not affiliated with, endorsed by or sponsored by Kuro Games. The full disclaimer appears at the end of this document and in [NOTICE](NOTICE).

---

## 15. Development and testing

### Commands

```bash
npm.cmd run lint                  # ESLint
npm.cmd run test:coverage         # c8 coverage (unit tests only)
npm.cmd run verify                # lint + coverage + full tests + performance budget
npm.cmd run test:unit:contract    # module contract (DOM ids / script order / IPC)
npm.cmd run test:unit:structure   # module size and script budget
npm.cmd run test:unit:i18n        # Chinese / English pack consistency
node tools/release-stats.mjs --log=dist/rc9/verify.log      # read-only: recompute suites and assertions from a verify log
```

Test entry points and scratch-directory rules live in [docs/1.1.0/README.md](docs/1.1.0/README.md). Suites run under `%TEMP%\wwaxis-tests-v1\` and clean up on exit; failure evidence is archived to `dist/test-failures/`.

### RC-9 validation

| Scope | Suites | Assertions / checks | Source |
| --- | --- | --- | --- |
| Unit tests | 59 | **3,519** | Final `npm test` section of `dist/rc9/verify.log` |
| Electron integration | 23 | **1,504** | Same log |
| Cloud function core (independent) | — | **2,108 / 2,108** | `node cloud/unicloud-alipay/tests/core.test.cjs` |
| Installer checks (independent) | — | **81 / 81** | `npm.cmd run test:installer` (14 BMPs, 5.41 MB) |
| Gamepad virtual device (independent) | — | **63 / 63** | CSP-8, SDL3 3.4.22 / Koffi 3.5.1, no physical device |
| Coverage | — | statements / lines 87.07%, branches 76.97%, functions 80.32% | c8 unit coverage |
| RC-7 performance | 5 checks | first paint 192 ms; lanes 240.1 fps; key sequence 236.1 fps; Browser + Tab after switching 246 MB | Budgets: <700 ms / ≥55 fps / <250 MB |

> Counting rules: only the final complete run is used, and unit tests executed again during the coverage phase are not double-counted. Suites without a standard summary line (`updater`, gamepad `service`, S8 isolation, test scratch tooling) are counted from their assertion lines. Earlier figures that counted only suites with summary lines (55 suites / 3,248) missed 271 assertions and are not used.

**Standalone performance and memory**　Median of three 240 Hz P4 runs: 250.5 MB after key-sequence scrolling, 241.8 MB after repeated view switching and 430.7 MB for all processes at the end. Private memory growth for a 200-step timeline edit fell 53.2% and lanes fell 39.2%. The default gate only checks “Browser + Tab after switching < 250 MB”; the challenge targets (≤245 / ≤230 / ≤410 MB) were not all met. See [P4-review.md](docs/1.1.0/P4-review.md).

**Real VM and manual acceptance**　A Windows 11 x64 VM (4 vCPU / 4 GB) completed in-place install, data retention, uninstall / reinstall rollback and an isolated-source update, see [RC-7 / RC-8](docs/1.1.0/release-candidate/RC-7-8-final.md). Still pending: real GitHub update source, interactive installation, all-user UAC, fault injection, CSP-9 physical gamepads, in-game practice, physical mouse feel and mixed-DPI multi-monitor checks.

### Layout and documents

```
wuthering-waves-axis/
├── index.html         main window entry
├── guide/             built-in user guide
├── js/                frontend modules
├── overlay/           transparent desktop overlay
├── desktop/           Electron main process, IPC, updates and save protection
├── server/            zero-dependency local backend
├── data/              characters, mechanics, teams and language packs
├── assets/            avatars, skill icons, element / weapon / keycap icons
├── cloud/             cloud share service and independent tests
├── tests/             unit, Electron integration, performance and scratch tooling
└── docs/1.1.0/        development checklist, handoffs and release-candidate records
```

- [1.1.0 changelog](changelogs/1.1.0.md) · [1.1.0 release notes](.github/release-notes/1.1.0.md)
- [1.1.0 development checklist and current status](docs/1.1.0/README.md) · [Release readiness](docs/1.1.0/Release-readiness.md)
- [Cloud sharing S1–S10](docs/1.1.0/cloud-share/README.md) · [Gamepad CSP-1–CSP-9](docs/1.1.0/gamepad/README.md) · [In-app updates U1–U7](docs/1.1.0/updates/README.md)
- [RC-2 documentation record](docs/1.1.0/release-candidate/RC-2-documentation.md)

**Tech stack**　Vanilla HTML + CSS + JavaScript (ES2020+); Node built-ins for the backend; Electron 45 + electron-builder; optional read-only `uiohook-napi` input; localStorage / `server/data/store.json`; Node.js 22.12+ for development and packaging.

---

## Appendix: Wuthering Waves mechanics quick reference

| Anomaly effect | Element | Direct damage | Max stacks | Special behavior |
| --- | --- | --- | --- | --- |
| Spectro Frazzle | Spectro | Yes | 10 | Triggers on a timer and consumes 1 stack |
| Aero Erosion | Aero | Yes | 3 | Direct damage, no extra effect |
| Electro Flare | Electro | Yes | 10 | Consumes half the stacks on damage; max stacks trigger a burst |
| Fusion Burst | Fusion | Yes | 10 | Explodes at max stacks for area damage |
| Glacio Chafe | Glacio | Yes | 10 | Slows with stacks; freezes at max stacks |
| Havoc Bane | Havoc | No | 3 | Each stack reduces enemy defense |

- **Tune Strain / Tune Rupture**　They are mutually exclusive: an enemy can carry only one offset mark at a time.
- **Unison**　Xin / Suoming gain Unison after their Resonance Liberation; switching during the window lets the incoming character respond and stack a team buff.
- **Variation and Concerto**　Build Variation on field; switching with a full bar strengthens the incoming character's Concerto. Concerto is not a manual key — it triggers automatically on switch.
- **Forms and modes**　Enhanced skills for Zani, Augusta and others are grouped under their base action; resonance modes for six characters only change mechanic checks, not actions or durations.

> The table is for rotation hints and teaching; exact values and behavior follow the game. Implementation lives in `data/mechanics.js` and `data/character-kits.js`.

---

## Disclaimer

> This section is separate from the code license (`LICENSE`) and the asset notice (`NOTICE`). Read it before using, copying, distributing or modifying this project.

1. **Unofficial fan tool**　This is an unofficial, non-commercial fan work, not affiliated with, sponsored by or endorsed by Kuro Games.
2. **Trademarks**　“Wuthering Waves”, “Kuro Games” and related names and marks are trademarks of their respective owners and are used only descriptively to state compatibility.
3. **Game assets and data**　PNG assets under `assets/` and character / skill / mechanic descriptions under `data/` belong to Kuro Games or their original owners, are outside the project license and are used only for personal, non-commercial rotation planning.
4. **Usage risk**　The project only displays a window and read-only input hints, but any third-party tool may violate the game's user agreement or terms of service and risk account restrictions. Confirm that your use complies with local law and the game's terms.
5. **No warranty / limited liability**　The project is provided “as is” without warranties of any kind. To the maximum extent permitted by law, the authors and contributors are not liable for losses arising from its use or inability to use it.
6. **Distribution and modification**　You may distribute or modify the project under `LICENSE`, `NOTICE` and this disclaimer; keep `LICENSE`, `NOTICE`, `THIRD_PARTY_NOTICES.md` and this disclaimer, and do not claim game assets are licensed under MITNC-1.0.
7. **Rights claims**　If a rights holder believes this project infringes their rights, contact us through GitHub Issues; we will remove the relevant content or stop distribution after verification.
