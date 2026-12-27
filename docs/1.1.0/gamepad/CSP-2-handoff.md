# CSP-2 · Agent A 交接 · Xbox 与 PlayStation 公共键帽

2026-12-27 · WWAxis 1.1.0 本地工作区。按 [CSP-2-A.md](CSP-2-A.md) 完成统一、可复用的手柄键帽视觉系统：`GamepadGlyphs.render(pad)` / `label(pad)`、两套图例、组合键 / 长按 / 紧凑、主题与缩放适配、独立测试页与两套图例截图。**未接入正式入口**，接线由主 Agent 落实（见第 5 节）。

## 1. 交付清单

| 文件 | 状态 | 有效 / 总行 | SHA-256 前 12 位 | 说明 |
| --- | --- | --- | --- | --- |
| `js/gamepad-glyphs.js` | 新增 | 260 / 304 | `d75ef43d7f19` | 纯字符串模块：白名单校验、原创内联 SVG、`render` / `label`。无 DOM、无设备、无存储、无网络。 |
| `css/gamepad-glyphs.css` | 新增 | 97 / 127 | `10d4ab2e517d` | 键帽本体、两套图例颜色、金色当前 / 降亮、长按、加号、紧凑与宿主复位。 |
| `tests/unit/gamepad-glyphs.test.js` | 新增 | 431 / 504 | `ab5c38fc82c2` | Node 单测 66 项：位置码、guide 拒绝、非法组合、图例互换、X 与 ×、长按、转义、中英文。 |
| `tests/e2e/gamepad-glyphs.test.js` | 新增 | 488 / 577 | `6917b6bbf8ae` | Electron 独立测试页 44 项 + 10 张截图（`CSP2_SCREENSHOT_DIR` 控制）。 |
| `docs/1.1.0/gamepad/CSP-2/glyph-test-page.html` | 新增 | — | `2d44758e8117` | 独立测试页（证据目录内），只加载真实 `js/` 与 `css/`。 |
| `docs/1.1.0/gamepad/CSP-2/*.png` | 新增 | — | — | 10 张截图，见第 8 节。 |
| `docs/1.1.0/gamepad/CSP-2-handoff.md` | 新增 | — | — | 本交接。 |

**未改任何共享文件**：两个正式 HTML（`index.html`、`overlay/overlay.html`）、`package.json` / `package-lock.json`、`tests/run-all.mjs`、语言包、主进度清单、版本、安装器、发布工作流、角色 / 技能素材、`examples/axes/` 与用户存档均未改动；未读取 `examples/axes/`。单模块均在 500 有效行 / 700 总行预算内（`js/gamepad-glyphs.js` 260 / 304）。

## 2. 接口

### 2.1 `GamepadGlyphs.render(pad, options?)`

- 返回**安全内联 SVG 片段**（单个 `<svg>` 根，含 `viewBox`、`role="img"`、`aria-label`、`data-family`、`data-binding`）。非法输入返回 `''`，由调用方回退原键鼠键帽。
- `pad` 白名单：`{ family: 'xbox' | 'playstation', binding: string, hold?: boolean, compact?: boolean }`。
- `options`（可选）：`{ compact?: true }`，与 `pad.compact === true` 等价；`render(pad)` 单参调用即普通尺寸。
- 位置码（16）：`south` `east` `west` `north` `back` `start` `ls` `rs` `lb` `rb` `up` `right` `down` `left` `lt` `rt`。
- 组合键：修饰键 `lb` / `rb` / `lt` / `rt` 在前，如 `lb+west`、`rt+south`；支持修饰键 + 任意有效主键（含 `lb+rb`）。
- 拒绝并返回 `''`：`guide`（含 `lb+guide`）、重复键（`lb+lb`）、修饰键不在前（`west+lb`）、三键（`lb+west+east`）、未知码、空串 / 非字符串 / 大小写或空白 / 超长、未知或缺失 `family`（`auto` / `unknown` / `ps` 等）、`null` / 原始值 / 数组 / 函数 / 缺字段、读取属性抛错的对象、恶意字符串（引号、尖括号、`on*=`、`__proto__`、`constructor` 等）。
- `hold` 仅布尔 `true` 生效；其他真值不触发长按标记。
- 输出不含任何 `id`、`<defs>` / `<use>` / `<style>` / `<script>` / `<image>` / `<foreignObject>`、事件属性、外链字体或资源；唯一 URL 为 SVG 命名空间；跨卡片可安全重复拼接。
- 图例映射：`west` → Xbox `X`（蓝）/ PS `□`（粉）；`south` → Xbox `A`（绿）/ PS `×`（蓝）；`east` → `B`（红）/ `○`（红）；`north` → `Y`（黄）/ `△`（绿）。Xbox 的 `X` 是字母（高窄），PS 的 `×` 是叉号（等宽），字符 `U+0058` 与 `U+00D7` 不同，灰度下可区分。

### 2.2 `GamepadGlyphs.label(pad)`

- 返回纯文本；非法输入返回 `''`。通过 `I18n.t`（存在时）翻译中文词条键，词典缺失 / 抛错 / 返回空时回退中文；未注入 `I18n`（Node）时返回中文。
- 示例：`X`、`LB + X`、`L1 + □`、`长按 X` / `Hold X`、`长按 LB + X` / `Hold LB + X`、`十字键 ↑` / `D-pad ↑`、`视图键` / `View`、`菜单键` / `Menu`、`创建键` / `Create`、`选项键` / `Options`。
- 待主 Agent 加入 `data/i18n-en-base.js`（`I18N_EN_BASE`）的词条（`长按` → `Hold` 已存在）：

```js
'十字键 ↑': 'D-pad ↑',
'十字键 →': 'D-pad →',
'十字键 ↓': 'D-pad ↓',
'十字键 ←': 'D-pad ←',
'视图键': 'View',
'创建键': 'Create',
'菜单键': 'Menu',
'选项键': 'Options',
```

### 2.3 结构与样式钩子

- 根类名：`gp-glyph` + `gp-glyph--xbox` / `gp-glyph--ps` + `gp-glyph--single` / `gp-glyph--chord`，按需加 `gp-glyph--hold`、`gp-glyph--compact`。
- `viewBox`：单键 `24×24`、紧凑单键 `22×24`、组合 `54×24`、紧凑组合 `46×24`（均高 24，等比缩放）。
- 内部钩子：`.gp-key`（键帽本体，全图只有一个）、`.gp-sym` + `gp-sym--xbox-a/b/x/y`、`gp-sym--ps-cross/circle/square/triangle`、`gp-sym--menu` / `gp-sym--view` / `gp-stick`、`.gp-dpad-base` / `.gp-dpad-on` / `.gp-dpad-arrow`、`.gp-txt`、`.gp-plus`、`.gp-hold` / `.gp-hold-bg` / `.gp-hold-dot`。
- 尺寸：`height: var(--gp-size, calc(20px * var(--fs-scale, 1)))`，宽度按 viewBox 自适应；宿主设置 `--gp-size`（如 `--gp-size: 18px`）即可。
- 状态：`.gp-glyph.is-current` 金色高亮（同时支持悬浮窗 `.step.locked .gp-glyph`、`.step-ghost.arriving .gp-glyph` 自动生效）；`.gp-glyph.is-dim` 降饱和 / 降亮（前序 / 后续步骤也可沿用外层 `.step.done` / `[data-ahead]` 透明度）。
- 主题变量（均带回退）：`--gold` / `--gold-strong` / `--gold-ink`（悬浮窗金色）→ 回退 `--accent-hi` / `--accent` / `--on-accent`（工作区主题强调色）；键帽底色 `--ov-keycap-bg` → `--bg-elevated` → 深色兜底；边框 `--ov-keycap-line` → `--border-hi`；文字 `--ov-keycap-color` → `--ink`。`[data-theme-mode="light"]` 下符号自动改用较深同色系。
- 宿主复位：`.gp-host`（`display:inline-flex; background:none; border:0; padding:0; box-shadow:none; color:inherit`），用于把旧 `.keycap` 外框让给键帽本体；**要求 `css/gamepad-glyphs.css` 在 `overlay.css` / `skin.css` / 工作区样式之后加载**（同优先级后者生效）。
- 兼容性：仅使用 `color-mix()` 与 CSS 自定义属性，Electron 45（Chromium 142）支持。若宿主环境缺 `color-mix`，`--gp-ink-dim` 无效，十字键底板 / 加号回退为 SVG 上的兜底颜色（不崩溃）。

## 3. 视觉与交互取舍

- **延续 WWAxis 风格**：自包含圆角键帽（深色半透明底、细边框、圆角约 30%），金色当前键帽沿用悬浮窗 `--gold-strong` / `--gold-ink`；无渐变、无阴影、无多余装饰。
- **Xbox 面键**：A 绿 / B 红 / X 蓝 / Y 黄，字母为原创描边矢量字形（不依赖字体）。**PS 面键**：△ 绿 / ○ 红 / × 蓝 / □ 粉，均为描边轮廓。
- **灰度**：字母与形状轮廓、十字键方向、摇杆圆环 + 箭头、菜单三横 / 叠层方框均可仅凭轮廓区分（`grayscale-check.png`）。
- **透明悬浮窗**：键帽自带 `rgba(10,14,24,.82)` 深底（透明底截图中棋盘上清晰可辨），不依赖面板底色。
- **肩键 / 扳机**：`LB/RB/LT/RT`（Xbox）与 `L1/R1/L2/R2`（PS）粗体文字；**摇杆按下**：圆环内 `L`/`R` + 向下箭头；**菜单键**：三横条（`start`）/ 叠层方框（`back`）。
- **组合键**：单个加宽键帽内 `修饰键 + 加号 + 主键`（紧凑变体再收窄 54→46 单位）；加号由横竖两笔组成，位于键帽内部，与步骤间金色小三角（键帽外）形态、位置都不同（`narrow-chords-562.png`）。
- **长按**：键帽右上角金色圆点徽标（当前金色状态下反色为深墨底 + 金点）；`label` 输出「长按 X」。
- **紧凑**：`render(pad, { compact: true })` 或 `pad.compact: true`；单键 22 单位宽、组合 46 单位宽，符号等比缩小。
- **当前 / 后续**：`.is-current` 或外层 `.step.locked` → 金底 + 深墨色符号（含 Xbox 彩色面键统一转墨色，保证金底可读）；`.is-dim` 降亮；悬浮窗原有 `.step.done` / `[data-ahead]` 透明度继续生效。

## 4. 主 Agent 接入点（未落实，待接线）

1. **`index.html`**
   - 样式：在第 17 行 `<link rel="stylesheet" href="css/app-update.css">` 之后加
     `<link rel="stylesheet" href="css/gamepad-glyphs.css">`。
   - 脚本：在 `<script src="js/i18n.js"></script>`（第 1187 行）之后、`js/timeline-render.js`（第 1215 行）之前加
     `<script src="js/gamepad-glyphs.js"></script>`（无依赖，需早于 E 的时间轴模块）。
2. **`overlay/overlay.html`**
   - 样式：在 `<link rel="stylesheet" href="skin.css">`（第 9 行）之后加
     `<link rel="stylesheet" href="../css/gamepad-glyphs.css">`。
   - 脚本：在 `<script src="../js/i18n.js"></script>`（第 154 行）之后加
     `<script src="../js/gamepad-glyphs.js"></script>`（早于 `render.js` / `overlay.js`）。
3. **`data/i18n-en-base.js`**：加入第 2.2 节的 8 条英文词条。
4. **测试入口**（建议）：`package.json` 增加 `test:unit:gamepad-glyphs`（`node tests/unit/gamepad-glyphs.test.js`）与 `test:e2e:gamepad-glyphs`（`electron tests/e2e/gamepad-glyphs.test.js`）；`tests/run-all.mjs` 单测列表加入 `tests/unit/gamepad-glyphs.test.js`。
5. 接入后：`js/` 全部被 `index.html` 引入恢复，`test:unit:structure` 与 `test:unit:contract` 的当前唯一失败项即消除（见第 6 节）。

## 5. D / E 完整调用样例

**悬浮窗（D）**：有 `step.pad` 时替换 `.keycap` 内容；无 pad / 非法输入 / 组件缺失时回退原键鼠键帽。

```js
// describeForRender / stepInner 内
function padKeycapHTML(step, fallbackHTML, compact) {
  const pad = step && step.pad;
  if (!pad || typeof GamepadGlyphs === 'undefined') return fallbackHTML;
  const svg = compact ? GamepadGlyphs.render(pad, { compact: true }) : GamepadGlyphs.render(pad);
  if (!svg) return fallbackHTML;                       // 非法输入返回 '' → 回退键鼠
  return '<div class="keycap gp-host">' + svg + '</div>';
}
// 读屏 / title：GamepadGlyphs.label(pad) → "LB + X" / "长按 LB + X"
// 当前步骤：外层 .step.locked 已自动金色；也可给 svg 加 is-current
// 后续步骤：外层 [data-ahead] 透明度；极简布局传 { compact: true }
// 重击（hold）：pad.hold 已画右上角长按圆点，可与既有 .step-hold 文本共存或择一
```

**编辑器（E）**：分轨 / 按键谱 / 扁平 / 时间轴四视图共用同一函数，只替换键帽位，不改步骤数据。

```js
function padKeyHtml(step) {
  if (!step || !step.pad || typeof GamepadGlyphs === 'undefined') return '';
  const svg = GamepadGlyphs.render(step.pad);
  return svg ? '<span class="gp-host">' + svg + '</span>' : '';
}
// 分轨: lane-key 位置; 按键谱: keys-keycap 位置; 时间轴: time-keycap 位置
// 当前 / 选中步可给 svg 加 is-current（或容器加 .step.locked 等既有状态类），
// 后续步可加 is-dim 或沿用外层透明度；无 step.pad 的步骤保持原键鼠文本。
```

独立测试页 `docs/1.1.0/gamepad/CSP-2/glyph-test-page.html` 内含同样的可运行样例与完整 label 对照表。

## 6. 测试结果（串行、真实模块；无设备替身）

| 命令 | 退出码 | 结果 |
| --- | --- | --- |
| `node tests/unit/gamepad-glyphs.test.js` | 0 | **66 / 66 通过**（16 码 × 2 图例、guide 拒绝、非法组合、图例互换、X 与 ×、长按 / 紧凑 / 双键、转义与白名单、I18n 中英文与回退、无 DOM / 存储 / 网络静态检查） |
| `env -u CI -u ELECTRON_RUN_AS_NODE -u WW_UNIT_ONLY ./node_modules/.bin/electron.cmd tests/e2e/gamepad-glyphs.test.js` | 0 | 不设 `CSP2_SCREENSHOT_DIR` 时 **40 / 40 通过**；设 `CSP2_SCREENSHOT_DIR` 时 **44 / 44 通过**（多 4 项截图写入检查）。独立测试页真实 Electron 渲染：两套图例 24+24 项、getBBox 不裁切、图例互换、X 与 × 尺寸比、加号位置与横竖两笔、长按徽标、紧凑、16/20/24/32px 等比、深 / 浅 / 透明 / 金色 / 自定义 / 降亮计算样式、562 与 420 窄窗、灰度、DPR 1.5 / 2、无页面错误 |
| `npx eslint js/gamepad-glyphs.js tests/unit/gamepad-glyphs.test.js tests/e2e/gamepad-glyphs.test.js` | 0 | 本 Agent 文件无错误 / 警告 |
| `npm.cmd run lint`（全仓） | 1 | 本 Agent 文件 0 问题；全仓当前因 **Agent B** 的 `tests/unit/gamepad-service.test.js` 2 处未使用变量（L238 `publicDevice`、L393 `idB`）报错，另有 `desktop/gamepad/native.js` 2 条 warning；均非本 Agent 文件，未改动 |
| `node tests/unit/structure-budget.test.js` | 1 | 7 项通过 6、失败 1：`js/ 全部被 index.html 引入` — 未引入 `js/app-settings-gamepad.js`、`js/gamepad-glyphs.js`、`js/gamepad-settings-model.js`（本文件待主 Agent 接线；单文件规模检查通过，`js/gamepad-glyphs.js` 260 / 304） |
| `node tests/unit/dom-contract.test.js` | 1 | 19 项通过 18、失败 1：同上「未引入」；其余契约（全局模块唯一、导出、事件、装配、CSP 等）全部通过 |
| `git diff --check -- js/gamepad-glyphs.js css/gamepad-glyphs.css tests/unit/gamepad-glyphs.test.js tests/e2e/gamepad-glyphs.test.js docs/1.1.0/gamepad/` | 0 | 通过（新文件未跟踪，`git diff --check` 无输出；另以 grep 复核无行尾空白） |

- 本专项为纯渲染模块，**不读取任何手柄设备**，没有替身与实机的区分；e2e 在真实 Electron 45 / Chromium 142 中加载真实 `js/gamepad-glyphs.js` 与 `css/gamepad-glyphs.css`（非 mock）。
- 全仓 lint / structure / contract 的失败项均来自「尚未接线的 `js/` 新文件」或 Agent B 的测试文件，与本模块逻辑无关；本模块自身的单测、e2e、eslint 与行数预算均通过。

### 复现命令

```powershell
# 单测
node tests/unit/gamepad-glyphs.test.js
# Electron 集成测试（串行；清除 CI / ELECTRON_RUN_AS_NODE 后运行）
$env:CI = $null; $env:ELECTRON_RUN_AS_NODE = $null; $env:WW_UNIT_ONLY = $null
$env:CSP2_SCREENSHOT_DIR = 'docs/1.1.0/gamepad/CSP-2'
& ./node_modules/.bin/electron.cmd tests/e2e/gamepad-glyphs.test.js
# 本文件 lint 与仓库检查
npx eslint js/gamepad-glyphs.js tests/unit/gamepad-glyphs.test.js tests/e2e/gamepad-glyphs.test.js
node tests/unit/structure-budget.test.js
node tests/unit/dom-contract.test.js
git diff --check -- js/gamepad-glyphs.js css/gamepad-glyphs.css tests/unit/gamepad-glyphs.test.js tests/e2e/gamepad-glyphs.test.js docs/1.1.0/gamepad/
```

## 7. 截图与证据路径

证据目录：`docs/1.1.0/gamepad/CSP-2/`（`CSP2_SCREENSHOT_DIR` 指定时 e2e 自动输出，10 张）。

| 文件 | 内容 |
| --- | --- |
| [xbox-legend.png](CSP-2/xbox-legend.png) | Xbox 全套图例：16 位置码 + 4 组合 + 2 长按 + 2 紧凑 |
| [playstation-legend.png](CSP-2/playstation-legend.png) | PlayStation 全套图例：16 位置码 + 4 组合 + 2 长按 + 2 紧凑 |
| [sizes-16-20-24-32.png](CSP-2/sizes-16-20-24-32.png) | 16 / 20 / 24 / 32 px 等比缩放（两套图例各 6 个代表键） |
| [surfaces-dark-light-gold.png](CSP-2/surfaces-dark-light-gold.png) | 深色 / 浅色 / 透明悬浮窗（棋盘）/ 金色当前键帽 / 自定义主题 / `.is-dim` 降亮 |
| [narrow-chords-562.png](CSP-2/narrow-chords-562.png) | 562 与 420 逻辑宽度窄窗：组合键、长按、方向键与步骤间小三角 |
| [narrow-window-562x115.png](CSP-2/narrow-window-562x115.png) | 真实 562×115 窗口截图（无横向溢出） |
| [grayscale-check.png](CSP-2/grayscale-check.png) | 灰度辨识：字母 / 形状 / 十字键 / 摇杆 / 菜单 / 组合 |
| [labels-table.png](CSP-2/labels-table.png) | `label(pad)` 中英文对照表（英文按待加词条模拟） |
| [high-dpi-15.png](CSP-2/high-dpi-15.png) | DPR 1.5 截图（24 CSS px 键帽保持等比、不裁切） |
| [high-dpi-2.png](CSP-2/high-dpi-2.png) | DPR 2 截图（同上） |
| [glyph-test-page.html](CSP-2/glyph-test-page.html) | 独立测试页（加载真实模块与样式，含调用样例与 label 表） |

## 8. 未验证范围与风险

- **正式入口未接入**：尚未在 `overlay.html` / `index.html` 中加载，未在真实悬浮窗三布局、工作区四视图与 820×560 / 1180×760 中联调；实际尺寸 / 与既有 `.keycap`、`.lane-key`、`.keys-keycap`、`.time-keycap` 的样式叠放需 D / E 接入后复核（`.gp-host` 依赖本 CSS 在旧样式之后加载）。
- **实体设备与游戏**：未连接实体 Xbox / PlayStation 手柄、Steam Input 或真实游戏；本模块不读取设备，键位与图例依据 CSP-2-A 动作表（发布前仍需按实际游戏键位复核）。
- **字体**：肩键 / 扳机 / 摇杆字母使用系统 `Bahnschrift` / `Segoe UI` / `Microsoft YaHei UI` 回退栈，仅在 Windows Electron 45 实测；其他平台字形宽度可能略有差异（viewBox 已留余量，但未在 macOS / Linux 验证）。
- **浅色主题**：浅色 / 自定义主题通过测试页变量模拟（`data-theme-mode="light"`、`--bg-elevated` / `--ink` / `--accent` / `--on-accent`），尚未在真实工作区主题切换与自定义底色下截图。
- **真实多屏混合 DPI**：高 DPI 仅用 Electron CDP 模拟 1.5 / 2 倍缩放与 562×115 窗口；未验证物理混合 DPI 多屏与 125% / 150% 系统缩放下的实际观感。
- **键盘可达性 / 读屏**：`render` 输出 `role="img"` + `aria-label`，`label` 提供纯文本；未做真实读屏软件（NVDA 等）人工验证。
- **未测的渲染性能**：未单独测 200 步全量卡片同时渲染本 SVG 的内存 / 帧率；单个片段约 1–2 KB 且无 id / defs，预期影响小，但留给 D / E 接入后的全量性能与内存回归确认。

## 9. 协作声明

- 仅新增本文件、`js/gamepad-glyphs.js`、`css/gamepad-glyphs.css`、`tests/unit/gamepad-glyphs.test.js`、`tests/e2e/gamepad-glyphs.test.js` 与 `docs/1.1.0/gamepad/CSP-2/` 证据目录；保留工作区其他 Agent 改动，未改主进程、播放引擎、设备读取、正式 HTML、公共配置、语言包、版本、安装器或发布工作流。
- 未提交、推送、打包、发布；未执行 `git reset` / `git clean` / `git stash`；未关闭用户窗口；未模拟系统按键、未向游戏写入。
- Electron 测试独立临时 `userData`、串行执行；结束时本机无残留 Electron 进程（`tasklist | grep -ic electron` = 0）。
- 待主 Agent 落实：第 4 节接线与词条、第 5 节 D / E 渲染接入、第 6 节全仓 lint / structure / contract 复跑。
