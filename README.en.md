# 🎐 Wuthering Waves Axis (鸣潮可视化排轴器)

> **WWAxis** is a rotation planner for **Wuthering Waves**: a zero-runtime-dependency frontend, an optional local backend and an Electron desktop overlay that turns a team rotation into a visible timeline.
>
> **WWAxis 1.1.1 · Windows 11 x64** · [Download the installer, portable edition or source code](https://github.com/QGPHST/wuthering-waves-axis/releases/tag/v1.1.1)
>
> If your first installation of 1.1.0 failed with `Registry path is not protected`, download and install 1.1.1 directly.

**Download and get started**

1. Choose the installer for everyday use, portable if you do not want to install, or the source archive to review or build the code. Download only from the repository above. Check the source and installer SHA-256 before running it. Do not run files from an unknown source, modified files, or an executable in a folder that an untrusted user can change.
2. The installed app and portable edition request Windows administrator privileges for the whole editor, even in Safe timer mode. Windows may prompt for consent or show “Unknown publisher” because the app is not commercially code-signed. Declining cancels startup without an automatic retry. Leave security protections enabled.
3. Open **Edit axis**, choose a team and plan a startup and a loop, or generate a suggested rotation (Beta). Try **Practice preview**, then open the overlay. F7 starts or pauses, F6 locks, and F5 temporarily hides it. You can rebind all three.

**Jump to**　[Workspace](#2-the-new-rotation-workspace) · [Lanes](#3-three-character-lanes-and-timeline) · [Skill variants](#4-skill-variants-and-in-place-icon-replacement) · [Overlay](#7-three-overlay-layouts) · [Gamepad](#8-xbox-and-playstation-gamepad-support) · [Skydive](#skydive-battle-plan-experimental) · [Sharing](#9-six-character-cloud-codes-and-offline-sharing) · [Install](#12-installed-portable-and-source-builds) · [FAQ](#13-faq) · [Development](#15-development-and-testing) · [User guide (Chinese)](guide/index.html)

![Carlotta, Zhezhi and Shorekeeper in the lane editor with switch paths and skill bar](docs/1.1.0/readme/en/editor.png)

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
- **Generate axis (Beta)**　Create editable startup and loop segments for the current team. Some characters use generic sequences. Timings are estimates, so adjust input intervals and character switches based on in-game practice.
- **Skill bar**　Follows the selected character and offers switch, Resonance Skill, Echo Skill, Resonance Liberation, normal attack, heavy attack, dodge, jump and notes. Characters with dedicated forms get extra variant cards.
- **Search and warnings**　Search across both segments by character, action, key, hint or note. Warnings jump to the matching segment and original step index.
- **Practice preview**　**Practice preview** in the top bar plays the current segment using step durations. Space pauses or resumes; Esc ends and restores the previous edit position. Preview does not modify the draft and does not capture player input.
- **Recording**　Select an input source in the desktop toolbar and choose **Record actions**. Use the configured gamepad buttons or keyboard and mouse. Click **Stop and generate axis** to finish, or press F9 when keyboard monitoring is available. You can split the result into startup and loop segments at any step.
  - **Still at 0 steps in the game?** On Windows, enable **Wuthering Waves recording compatibility** in **Record actions**, adjust the overlay and click **Start recording**. Switch back to Wuthering Waves and wait for **Game focused**. This mode checks bound keys, mouse buttons and F9 only while the game has focus. When outside the game, use the overlay to stop.
- **User guide**　Open the book icon in the editor toolbar to search the guide and expand or collapse subsections. The built-in user guide is currently available in Simplified Chinese. The About page also links to the [creator’s Bilibili profile](https://space.bilibili.com/442026030) for optional follows and tips.

Expand **Rotation report** above the lanes to see the character order and score breakdown. Here Zhezhi opens and switches to Carlotta. The startup and loop each take an estimated 29.9 seconds.

![Rotation report excerpt showing five appearances and seven scoring criteria](docs/1.1.0/readme/en/report.png)

<details>
<summary>View the roster, key chart, warning navigation and practice preview</summary>

**Roster** · Expand an element to browse its characters.

![Roster with the Aero group expanded beside the lanes](docs/1.1.0/readme/en/roster.png)

**Key chart** · Each appearance gets a row. Hold inputs have a separate label.

![Inputs and hold labels in appearance order](docs/1.1.0/readme/en/keys.png)

**Warnings** · In this example, Carlotta’s second Liberation at loop step 5 is 21.9 seconds early. Choose **Go to step** to locate it.

![Loop step 5 in Flat view with its cooldown warning](docs/1.1.0/readme/en/warning.png)

**Practice preview** · The strip shows the current action on the left and upcoming inputs on the right.

![Zhezhi’s Liberation and upcoming inputs](docs/1.1.0/readme/en/practice.png)

</details>

### Skydive battle plan (experimental)

Open **File → Skydive battle plan** for the current battle or one daily quest. Check the team, modes and keyboard or mouse bindings, then copy the Chinese text or save a TXT file. WWAxis does not send the text automatically, inspect the game process or generate input.

| Strategy | Exported instructions |
| --- | --- |
| Strict | Keep each step separate and ask when the observed state differs. |
| Flexible (default) | Group up to two identical basic attacks and check the character, target and skills between groups. |
| Fast | Group up to three identical basic attacks and check after swaps, hit recovery and long animations. |

Grouping preserves the original rotation, counts and reference durations. Actual execution speed is unverified. F finishers require a separate opt-in each time you open the preview. **Automated combat may violate game rules and lead to account suspension or a ban.** See the [strategy notes and limitations (Chinese)](guide/index.html#files-share).

<details>
<summary>View the Skydive preview and export options</summary>

![Task scope, strategy and generated plan in Chinese](docs/1.1.0/readme/en/skydive.png)

</details>

---

## 3. Three character lanes and timeline

**Lanes**　Each character occupies one row. Steps are grouped by character; solid lines connect consecutive actions and dashed lines mark switches. Each step shows its start time in the current segment. Portraits, skill icons and the actual keycap are shown together, and long axes only render the visible range.

- **Selection and swapping**　Click a lane portrait to select the skill bar. Hold for about 260 ms and drag to another row to swap slots. On a full team, click **+** in the character list and choose the member to replace.
- **Timing drag**　Drag an icon horizontally to shift its start in 0.1 s increments. The preceding step's duration changes, the dragged step keeps its duration, and later steps in the same segment shift together. The first step stays at zero; release to apply, Esc to cancel, Ctrl+Z to undo the whole drag, Alt-drag to reorder.
- **Timeline**　Short steps keep a readable width and ticks follow the real accumulated time. Click the seconds badge on a card to edit that step's duration (0.1–60 s). Long key names and notes reveal their full text on hover.
- **Capacity**　Up to 200 steps per segment. At the limit the editor only warns and keeps the existing steps; a split that would exceed 200 loop steps leaves the original axis intact.

![Startup and loop steps aligned to the timeline in seconds](docs/1.1.0/readme/en/time.png)

---

## 4. Skill variants and in-place icon replacement

The workspace keeps nine main cards in one row. Characters with multiple forms (for example Zani and Augusta) expose a variant menu above the card.

- **Insert a variant**　Hover a card with a folded corner, or focus it and press ↑, then click or drag a variant. Clicking the main card still inserts the base action; Esc closes the menu.
- **Replace an icon**　Right-click a step on the timeline and choose **Change icon**. A check mark shows the current variant. The key, duration and position stay the same and one undo reverts the change.
- **Grouping**　Variants are grouped by character and base action even when two actions share a key. Dual-key icons appear under both matching actions.
- **Legacy axes**　Existing Concerto steps in old axes still play and render normally; the new workspace no longer offers a Concerto entry.

**Before insertion** · Choose a variant above Zani’s Basic Attack card.

![Zani’s three Basic Attack variants](docs/1.1.0/readme/en/branches.png)

**After insertion** · Right-click Augusta’s Liberation and choose the icon for the corresponding stage.

![Augusta’s three Liberation icons with the current selection checked](docs/1.1.0/readme/en/replace.png)

---

## 5. Batch editing

- **Marquee**　Drag from empty lane space to select steps; hold Shift to add more. In all four views, Ctrl-click or Shift-click toggles individual steps.
- **Bulk actions**　Right-click a selected step to change durations, add notes or delete the group. Matching skills for the same character can share a new icon.
- **Copy / move / split**　After a Shift selection you can copy, move or split. Copy and move calculate capacity across the startup and loop segments in order: up to 200 steps in total succeeds; a request that would exceed it is rejected as a whole and leaves the draft untouched.
- **Undo**　Single-step and batch edits share one undo / redo history. A failed batch does not write the draft or clear the selection.

![Batch toolbar and context menu for four selected loop steps](docs/1.1.0/readme/en/batch.png)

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

![Aemeath’s Tune Strain and Fusion Burst switch in the skill bar](docs/1.1.0/readme/en/mode.png)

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
- **Background opacity**　The default is 35%. A saved preference takes precedence, including 0% and 25%.
- **Hotkeys**　Start / pause, lock / unlock and temporary hide default to F7 / F6 / F5. Rebind them to F1–F24 or a Ctrl / Alt / Shift combination, or clear a binding to disable it. Hotkeys are registered only while the overlay is visible.
- **Two ways to advance**　Input mode advances when it reads a bound action. Safe timer advances by step duration and does not start the system-level keyboard or mouse listener for practice. Desktop input sources include keyboard and mouse, gamepad, automatic and mixed.
- **Wuthering Waves practice compatibility**　If keyboard or mouse practice does not respond in the game, you can turn this option on in Settings. It is separate from **Wuthering Waves recording compatibility** in the recording dialog. Check that the game is recognized and in the foreground, and that the input source and bindings match.

All three layouts show loop step 10, Shorekeeper’s Resonance Skill (E).

**Full track**

![Current key and surrounding steps](docs/1.1.0/readme/en/track.png)

**Focus**

![Portrait and E key in focus](docs/1.1.0/readme/en/focus.png)

**Compact**

![Single row of inputs and character switches](docs/1.1.0/readme/en/mini.png)

---

## 8. Xbox and PlayStation gamepad support

On Windows, you can practice with a gamepad and record actions into a rotation. Select Keyboard & Mouse, Gamepad, Auto or Mixed in the toolbar. Open Gamepad Test in Settings to check your buttons. The editor and overlay show Xbox or PlayStation symbols by physical position. Changing the symbols leaves bindings unchanged. WWAxis reads input without sending commands to the game.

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

- **Bindings**　Choose a single button or a chord with LB, RB, LT or RT as the modifier. Stick directions do not advance steps. The Guide button is reserved for diagnostics. Auto selects the input source at the start of practice. Mixed filters duplicate actions across devices.
- **Disconnection**　If the controller disconnects during gamepad practice, the overlay pauses at the current step. Reconnect and confirm to resume. If recording cannot start in Gamepad mode, rescan or switch to keyboard and mouse.
- **What was tested**　An early candidate verified basic Xbox Bluetooth input and the test panel. Virtual-device tests were separate. Physical controllers, mixed input, hot-plugging and controller recording were not retested end to end on the current candidate.

<details>
<summary>View gamepad settings and bindings (simulated devices)</summary>

![Input source, button legend, action bindings and trigger thresholds](docs/1.1.0/readme/en/pad.png)

</details>

---

## 9. Six-character cloud codes and offline sharing

Open **File → Share**, check the team and step counts, then choose **Upload this axis and create a cloud code**. Confirm the upload to copy the six-character code or the full share text.

| Review the axis | Copy the cloud code |
| --- | --- |
| ![Cloud sharing and privacy notice](docs/1.1.0/readme/en/cloud-share.png) | ![Six-character code, expiration and copy buttons](docs/1.1.0/readme/en/cloud-code.png) |

These screenshots use a local mock service. The example code `ABC234` cannot import this axis.

| Method | Cross-device | Requires | Notes |
| --- | --- | --- | --- |
| **Six-character cloud code** | Yes | Desktop build with a configured cloud service | Uploads the current axis and returns a 6-character code readable for 30 days |
| **Legacy local code** | No | Local `server/server.js` | Only valid on the backend that created it; not a cross-device code |
| **Offline link / `.wwaxis` file** | Yes | Nothing | Always available, including when the cloud service is busy |

- **Cloud codes**　Six characters from an alphabet without ambiguous I / O / 0 / 1, valid for 30 days by default. After expiry, reads stop and the body is cleared on a schedule; empty codes are reserved for another 90 days. Only the encoded current axis is uploaded (both segments, bindings, notes, conditions, variables, resonance modes, etc.). Character packs, the personal axis library, paths and device information are not uploaded.
- **Privacy warning**　**Anyone with the code can read it while it is valid.** Do not upload sensitive content; use a `.wwaxis` file for long-term storage.
- **Service status**　Production runs on a **uniCloud Alipay Cloud free space** (validated over the public internet, two desktop processes and two machines). A Cloudflare Workers + D1 implementation and its local tests remain in the repository, but the network-reachability acceptance failed and it is not used in production. Source builds default to offline mode (no cloud origin); `npm run dist` / `dist:setup` inject the approved origin at build time.
- **Two entries**　Both cloud codes and legacy local codes may be six characters, but their data source, lifetime and scope differ: cloud codes work across devices for 30 days, while a legacy code only works on the backend that created it. They are separate entries; the app never uploads a local code or silently queries the other source.
- **Errors**　Invalid codes, expiry, oversized payloads and rate limits are reported separately. If a lookup fails, send the full link or file instead.

<details>
<summary>View offline sharing in a source build without a cloud endpoint</summary>

![Team, step counts, offline link and file export in the share dialog](docs/1.1.0/readme/en/share.png)

</details>

---

## 10. GitHub in-app updates

Starting with 1.1.0, installed builds can check for later stable versions under **About → App updates**. The update entry moved from Settings to the top of the About page.

- **Startup checks are off by default**　When enabled, two successful automatic checks are at least 24 hours apart. Manual checks are always available and ignore the switch and interval.
- **Stable releases only**　Version and notes come from the public GitHub Releases of `QGPHST/wuthering-waves-axis`. Custom URLs are not read, and the renderer cannot specify an install path, program or target version.
- **Separate confirmations**　After an update is found, choose **Download** or **Later**. When the download finishes, choose **Restart and update** or **Later**. Choosing Later, closing the window, minimizing to the tray or quitting normally never installs the update.
- **Pre-install protection**　Installed builds pause editing, save the current draft and team axes and verify a local backup before installing. Any failure stops the install and shows the reason.
- **Install type**　Installed builds update in place. Portable builds only get an official download entry and require manual replacement. Development, browser, extracted or unidentifiable builds never self-install.
- **Update signatures do not verify the first download**　The installed app validates update metadata with its built-in Ed25519 public key and checks files after download and before installation. This does not verify a manually downloaded EXE and is separate from Windows code signing.

> The isolated update feed was exercised on an earlier candidate. The public GitHub update path still needs verification with published versions.

---

## 11. Local data and backups

- **Axis files**　One `.wwaxis` (JSON, v4) per axis. Importing v1–v3 files migrates them automatically; v4 variables, conditions, anchors, loop flag, loop count, durations and custom bindings are preserved, and a v3-compatible file can still be exported.
- **Share links**　Protocol v3 carries both segments, axis settings, variables / conditions / loop count and per-step durations; v1 / v2 links remain readable.
- **Overlay settings**　`overlay-settings.json` uses schema 4 in the app data directory; the app ID and data directory are unchanged from 1.0.3.
- **Autosave**　The editor attempts to save a local draft about 300 ms after the last edit. Team switches, merges and imports use transactional rollback. Save important axes explicitly and keep a separate backup.
- **Axis file folder**　**Axis file manager** can change the local `.wwaxis` folder or restore the default. Saving, importing, deleting and overlay axis switching all follow the new folder; existing files are not migrated automatically.
- **Backup and recovery**　**Settings → Data → Local save protection** can inspect, verify and restore backups. Recovery overwrites matching files and exits normally. Reopen WWAxis from the original installed launcher or portable executable; a custom axis folder requires a second confirmation.
- **Before upgrading**　Export important axes, quit the app, then back up `%APPDATA%/wuthering-waves-axis/` and any custom axis folder. `.wwteam` stores team compositions only, not axes.

Use **Settings → Data** to export or import settings. Back up axis files separately.

![Export and import settings buttons under Data](docs/1.1.0/readme/en/backup.png)

---

## 12. Installed, portable and source builds

| Form | Best for | Updates | Notes |
| --- | --- | --- | --- |
| **Installed** `WWAxis-1.1.1-setup.exe` | Daily use (recommended) | In-app update from About | NSIS installer with a selectable path; uninstalling keeps user settings by default |
| **Portable** `WWAxis-1.1.1-portable.exe` | No installation / carry on a drive | Replace the EXE manually | Single executable, no install registration |
| **Source** `WWAxis-1.1.1-source.zip` | Development, review, custom builds | Update the source yourself | Unzip, `npm ci`, `npm start`; `npm run dist:source -- --head` builds a clean source archive |

```bash
npm ci               # install dev dependencies (Electron / electron-builder, etc.)
npm start            # dev: embedded backend + always-on-top overlay
npm run dist         # portable → dist/WWAxis-1.1.1-portable.exe
npm run dist:setup   # installer → dist/WWAxis-1.1.1-setup.exe
npm run dist:source  # source archive → dist/WWAxis-1.1.1-source.zip
```

**Backup and upgrade**　Export important axes, quit the old app and back up app data and any custom axis folder. Portable users can replace the EXE after quitting. Axis v4, share links v3 and settings schema 4 are unchanged, but an earlier isolated upgrade exercise does not validate an in-place upgrade from 1.0.3 on this build.

**Startup permissions**　Any permission prompt for the installer itself is separate. The installed editor and portable edition request privileges for the whole app, not a separate elevated helper. Windows 10 is outside this version's validation scope.

Use the Start menu, desktop shortcut or portable launcher. The public entry points still request administrator privileges. Internal Electron and update executables inherit the calling process’s privileges. The new installer and portable launcher restrict access to these files to Administrators and SYSTEM. An already elevated process can still start internal executables directly. Only actions deliberately initiated and controlled by an administrator who obtained privileges independently are trusted. Decline unexpected elevation prompts. Version 1.1.0 uses the locked official Electron 45.7.0 and standard UAC; the whole editor retains its default administrator launch behavior. The official runtime cannot guarantee authentication of externally supplied elevation-request origins before parsing every argument. This disclosed design limitation is not a fix or a real-world verification. The build verifies the official runtime, reviewed sources, isolated native input module .4, runner and MSVC/SDK tool identities; signature, backup and artifact gates remain in place. Data locations and manual portable updates are unchanged.

The installer routes the machine Start menu and optional desktop shortcut through a fixed protected launcher. Unknown or missing existing shortcuts are not silently replaced. Actual install, upgrade, uninstall and shortcut behavior remain unverified.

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
Make sure playback has started and the overlay is visible. Safe timer follows step duration rather than input. In input mode, check any privilege warning, whether the game is recognized and in the foreground, and whether the device and bindings match. Compatible practice can be enabled independently of compatibility recording.

**Does a gamepad work?**
An early candidate verified basic Xbox Bluetooth input. Physical controllers were not retested on the current candidate. Check your bindings in the controller test panel or switch to keyboard and mouse if the device is unavailable.

**Why is the update button unavailable?**
Download and install are offered only on an installed build with a confirmed install identity and a newer stable version. Portable builds get a manual download entry, and development or unidentifiable builds never self-install.

**Why does Windows warn about an unknown publisher?**
The Windows installer is unsigned. Download it and its matching `.sha256` file from this repository’s Releases page. Run `Get-FileHash .\WWAxis-1.1.1-setup.exe -Algorithm SHA256` in PowerShell and compare the hash with the first column, ignoring case. Stop if they differ. A checksum from the same page cannot independently identify the publisher.

Starting with 1.1.0, the in-app updater verifies an Ed25519 signature over the setup version, filename, size and SHA-512 digest. It checks the downloaded file again before installation. Missing or invalid signatures block updates. This protection excludes the initial manual download and portable executable.

**A skill or echo icon is missing.**
Lucielle is not released yet, so one echo icon is on hold; missing icons fall back to an action abbreviation or the character's first character. The other base icons (normal / resonance / ultimate / assist / outro) are complete at 63/63.

**Memory usage seems high.**
Choose a GPU rendering mode under **Settings → Graphics / Performance**. Hardware acceleration is the default; disabling GPU rasterization can help on 8 GB machines, VMs or tight commit limits; `--disable-gpu` is only for driver issues, black screens, RDP or VMs.

**Will old axes or settings be lost?**
v1–v3 axis files migrate automatically to v4. When a character pack is missing, slots, steps and switch keys are preserved and reappear when the pack returns. Still export `.wwaxis` files and back up app data before upgrading.

**How do I report a problem?**
Use [GitHub Issues](https://github.com/QGPHST/wuthering-waves-axis/issues) and include the app version, installed or portable edition, input mode and steps to reproduce. If useful, attach a redacted screenshot or minimal sample axis. Leave out account details, UIDs, raw input logs and private paths.

---

## 14. Privacy, security and license

**Network behavior**

| Scenario | Network | Notes |
| --- | --- | --- |
| Startup (with startup checks off), editing, playback, opening dialogs | No | No cloud requests while startup checks are off |
| Creating / reading a cloud share code | Yes, explicit action | Uploads only the encoded axis; anyone with the code can read it |
| Checking / downloading updates | Yes, explicit action or enabled startup check | Only official GitHub Releases and their distribution services; local saves are not uploaded |
| Local backend | Loopback only | Binds `127.0.0.1`, validates Host / Origin and rejects cross-site pages |

**Input scope and game rules**　WWAxis displays an always-on-top guide. It does not read game memory, inject DLLs, call internal game APIs or generate input. Practice and recording read input for the current session; compatibility modes check the game target and foreground state. Safe timer does not start the system-level keyboard or mouse listener for input practice. Third-party tools are subject to game rules, and anti-cheat compatibility is not guaranteed. Leave protections enabled.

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
npm.cmd run test:e2e:guide-share  # Guide, sharing and Skydive strategies
npm.cmd run test:e2e:main         # Main window, editor and desktop settings
node tools/release-stats.mjs --log=dist/verify.log      # read-only: recompute suites and assertions from a verify log
```

Suites run under `%TEMP%\wwaxis-tests-v1\` and clean up on exit; failure evidence is archived to `dist/test-failures/`.

### Early 1.1.0 source validation (2026-12-29)

Baseline commit `973e81a`. The full local `npm.cmd run verify` exited 0 (711 s). The test environment was Windows x64 with Node v22.23.2 and Electron 45.7.0. Performance figures are local samples; they do not represent every device or the live game.

| Scope | Result |
| --- | --- |
| Unit tests | 65 suites / **5,311 checks** (release-stats script count, 0 failures) |
| Electron integration | 24 suites / **1,594 checks** (0 failures; the user guide accounts for 45, independently rerun 3 times at 45/45) |
| Coverage | statements / lines 87.04%, functions 80.58%, branches 77.15% |
| Performance | first paint 224 ms; 200-step lanes 240.1 fps; 200-step key sequence 234.1 fps |
| Budget memory | Browser + Tab after switching 261.4 MB (limit 270 MB); all processes 466.5 MB (reference only, not part of the budget) |

> Only the final complete `npm test` section is counted. The `browser file read/write` suite reports 5 TAP passes that the stats script does not add to its assertion total. CI keeps the 280 MB performance limit; working sets fluctuate with OS trimming. This is source-level validation; the final installers, portable build and the real GitHub update chain still need re-verification after the final commit is rebuilt.

### Historical release candidate results (not the current commit)

> The figures below come from 1.1.0 candidates dated 2026-12-28 or earlier and from earlier development stages. They are kept only to show the test scale and performance changes and do not describe the released version.

| Scope | Suites | Assertions / checks | Source |
| --- | --- | --- | --- |
| Unit tests | 59 | **3,519** | Final `npm test` section of a historical candidate log |
| Electron integration | 23 | **1,504** | Same log |
| Cloud function core (independent) | — | **2,108 / 2,108** | `node cloud/unicloud-alipay/tests/core.test.cjs` |
| Installer checks (independent) | — | **81 / 81** | `npm.cmd run test:installer` (14 BMPs, 5.41 MB) |
| Gamepad virtual device (independent) | — | **63 / 63** | SDL3 3.4.22 / Koffi 3.5.1, no physical device |
| Coverage | — | statements / lines 87.07%, branches 76.97%, functions 80.32% | Historical c8 unit coverage |
| Performance sample | 5 checks | first paint 192 ms; lanes 240.1 fps; key sequence 236.1 fps; Browser + Tab after switching 246 MB | Limits at the time were <700 ms / ≥55 fps / <250 MB |

> Counting rules: only the final complete run of that candidate is used; unit tests executed again during the coverage phase are not double-counted; suites without a standard summary line are counted from their assertion lines.

**Historical standalone performance and memory (early candidate)**　Median of three 240 Hz runs: 250.5 MB after key-sequence scrolling, 241.8 MB after repeated view switching and 430.7 MB for all processes at the end. Private memory growth for a 200-step timeline edit fell 53.2% and lanes fell 39.2%. Only the final Browser + Tab working set counted toward the memory check. Some targets (≤245 / ≤230 / ≤410 MB) were missed.

**Historical VM and manual checks**　An early VM exercise covered in-place installation, data retention, uninstall/reinstall rollback and an isolated update feed. On a later, older candidate the maintainer manually launched as administrator, enabled both compatibility options and reported successful in-game recording and keyboard practice. Neither record verifies the new launch policy. In-place upgrades, physical controllers, long sessions, abnormal saves and public GitHub updates are not fully validated.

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
└── changelogs/        release history by version
```

- [1.1.1 release notes](.github/release-notes/1.1.1.md)
- [1.1.0 changelog](changelogs/1.1.0.md) · [1.1.0 release notes](.github/release-notes/1.1.0.md)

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

## Character data sources

| Data | Sources |
| --- | --- |
| Skills, multipliers, Forte Circuits and Resonance Chains for versions 1.0–3.8 and basic 4.0 data | [Huiji Wiki · Wuthering Waves character data pages](https://wuwa.huijiwiki.com/) |
| Version 3.8 team compositions and tiers (118 teams) | [WuWa Wiki team library](https://wuwawiki.com/zh-hans/teams/) (called wuwa.wiki in the project) |
| Version 4.0 character attributes, weapons, release dates and combat styles | [Official Wuthering Waves 4.0 update notes](https://mc.kurogames.com/main/news/detail/6045) |
| Version 4.0 guides and team-building advice | [Kurobbs Wuthering Waves Wiki](https://wiki.kurobbs.com/mc/home) and the in-game guide station in the Terminal |
| English skill names and terminology for version 4.0 | English game client text, with public mirrors including [Kaption (Anna page)](https://kaption.one/characters/wuthering-waves/anna) and Gwisted |

The version 3.8 source lists 118 teams. The project includes 126 teams after adding compositions for version 4.0 characters and removing duplicate lineups.

## Image sources

Sources for Wuthering Waves character portraits, skill icons and other game images include the following community sites and image directories.

- [Huiji Wiki · Wuthering Waves](https://wuwa.huijiwiki.com/)
- [Bilibili Game Wiki · Wuthering Waves](https://wiki.biligame.com/wutheringwaves/)
- [Bilibili Game Wiki · Wuthering Waves image directory](https://patchwiki.biligame.com/images/wutheringwaves/)
- [Wuthering.gg · Image directory](https://wuthering.gg/images/)

See [NOTICE](NOTICE) for ownership and usage terms for game images.

## Disclaimer

> This section is separate from the code license (`LICENSE`) and the asset notice (`NOTICE`). Read it before using, copying, distributing or modifying this project.

1. **Unofficial fan tool**　This is an unofficial, non-commercial fan work, not affiliated with, sponsored by or endorsed by Kuro Games.
2. **Trademarks**　“Wuthering Waves”, “Kuro Games” and related names and marks are trademarks of their respective owners and are used only descriptively to state compatibility.
3. **Game assets and data**　PNG assets under `assets/` and character / skill / mechanic descriptions under `data/` belong to Kuro Games or their original owners, are outside the project license and are used only for personal, non-commercial rotation planning.
4. **Usage risk**　The project only displays a window and read-only input hints, but any third-party tool may violate the game's user agreement or terms of service and risk account restrictions. Confirm that your use complies with local law and the game's terms.
5. **No warranty / limited liability**　The project is provided “as is” without warranties of any kind. To the maximum extent permitted by law, the authors and contributors are not liable for losses arising from its use or inability to use it.
6. **Distribution and modification**　You may distribute or modify the project under `LICENSE`, `NOTICE` and this disclaimer; keep `LICENSE`, `NOTICE`, `THIRD_PARTY_NOTICES.md` and this disclaimer, and do not claim game assets are licensed under MITNC-1.0.
7. **Rights claims**　If a rights holder believes this project infringes their rights, contact us through GitHub Issues; we will remove the relevant content or stop distribution after verification.
