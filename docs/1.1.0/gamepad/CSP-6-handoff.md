# CSP-6 · Agent D 交接 · 悬浮窗三布局手柄提示

2026-12-27 · WWAxis 1.1.0 本地工作区。按 [CSP-6-D.md](CSP-6-D.md) 完成悬浮窗完整 / 聚焦 / 极简三布局的手柄键帽渲染：复用 Agent A 的 `GamepadGlyphs.render(pad)` / `label(pad)`，按主 Agent 提供的 `step.pad` 显示模型切换键鼠、Xbox 与 PlayStation 键帽；补齐断开暂停与重连恢复提示、缺图 / 缺组件 / 非法 pad 回退、图例与绑定刷新保留索引与滑动。正式悬浮窗页面已由主 Agent 装配 `gamepad-glyphs.js` / `gamepad-glyphs.css`，本专项**未修改正式 HTML、主进程、preload、公共语言包或 Agent A 的公共键帽实现**。

## 1. 修改清单

| 文件 | 状态 | 有效 / 总行 | SHA-256 前 12 位 | 说明 |
| --- | --- | --- | --- | --- |
| `overlay/view.js` | 修改 | 227 / 277 | `d6bd8891fbb8` | 纯逻辑：`padSignature`、`padKeycap`（组件接入 / 回退 / 转义）、`sameAxisExceptPad`（pad-only 刷新判定）。 |
| `overlay/render.js` | 修改 | 443 / 513 | `cc8172220c5c` | `step.pad` → 手柄键帽；切人方向键 + 目标头像；长按文字 + 徽标；缓存键含 family/binding/hold/语言；pad-only 刷新保留索引与滑动；语言切换刷新键帽标签。 |
| `overlay/pointer.js` | 修改 | 336 / 394 | `6425d2e835d5` | 缩小态顶栏复制手柄键帽；`data-key-label` 读取；新增 `refreshDisplay` 不打断滑动。 |
| `overlay/play.js` | 修改 | 472 / 576 | `e27316b9a840` | 主进程 `kind:'gamepad'` 断开原因常驻暂停提示；恢复时给出恢复提示；支持主进程显式恢复消息。 |
| `overlay/overlay.css` | 修改 | — / 1905 | `a973d94bc4c1` | `.keycap.keycap-pad` 复位、三布局 `--pad-key-h`、长按文字、缩小态手柄键帽；未改公共键帽 CSS。 |
| `tests/unit/gamepad-overlay.test.js` | 新增 | — / 208 | `070d35cc5b47` | Node 单测 27 项：布局可见数、pad 键帽/回退/转义、缓存签名、pad-only 判定、跨段/跨轮预告、静态契约。 |
| `tests/e2e/gamepad-overlay.test.js` | 新增 | — / 1126 | `0dffb9c859b9` | Electron 真实悬浮窗页面 + 注入 `overlayAPI` 快照，42 项 + 34 张截图。 |
| `docs/1.1.0/gamepad/CSP-6-evidence/` | 新增 | — | — | 34 张修改后截图 + `before/` 10 张修改前对照（见第 6 节）。 |
| `docs/1.1.0/gamepad/CSP-6-handoff.md` | 新增 | — | — | 本交接。 |

**未改动**：`js/gamepad-glyphs.js`、`css/gamepad-glyphs.css`（Agent A）；`overlay/overlay.html`、`overlay/core.js`、`overlay/record.js`、`overlay/overlay.js`、`overlay/edit-bar.js`；`desktop/**`、`preload`、`index.html`、`package.json`、`package-lock.json`、`tests/run-all.mjs`、公共语言包、主清单、版本、工作流与安装器。未读取或修改 `examples/axes/` 与用户存档；保留其他 Agent 改动。

## 2. 实现与接口

### 2.1 手柄键帽数据流

- 输入只来自主进程已提供的 `step.pad`（`display-axis.js` 的轴步骤与 `AxisRuntime.snapshot().step.pad`）；渲染层不读取手柄、不监听设备、不判断动作、不维护设备状态、不修改播放索引或计时。
- `overlay/view.js`：
  - `padSignature(pad)` → `'family|binding|hold'`（缓存键显式包含 `family` / `binding` / `hold`）。
  - `padKeycap(pad, glyphs)`：调用 `glyphs.render(pad)` 与 `glyphs.label(pad)`；校验返回为 `<svg>` 且标签非空、family 仅 `xbox` / `playstation`；生成：
    ```html
    <div class="keycap keycap-pad" data-pad="1" data-pad-family="xbox"
         data-pad-binding="lb+west" data-pad-hold="0" data-key-label="LB + X" title="LB + X">
      <svg class="gp-glyph ...">…</svg><span class="keycap-text">LB + X</span>
    </div>
    ```
    隐藏 `.keycap-text` 只供读屏 / 标题 / 状态条读取（`data-key-label` 优先），不显示重复文字。
  - `sameAxisExceptPad(a, b)`：剥离所有步骤的 `pad` 后比较，用于判断是否仅图例 / 绑定 / 输入源变化。
- `overlay/render.js`：
  - 无 pad / 组件缺失 / 非法绑定（如 `guide`、`lb+guide`、三键、未知图例）/ `render` 或 `label` 抛错 / 空输出 → `padKeycap` 返回 `null`，完整走原键鼠 `keycapHTML` / `keycapIcon` 分支。
  - 有 pad → 不再调用键鼠 `keycapIcon`，重击不会同时出现鼠标与手柄图标。
  - 长按：`step.pad.hold` 让 `GamepadGlyphs` 画出右上角长按徽标；同时保留 `.step-hold` 文字「长按」/「Hold」，`keycap.textContent` 不再参与标题拼接（改用 `data-key-label`，避免 SVG `<text>` 与隐藏标签重复成 `RTRT`）。
  - 切人：保留 `.art-face` 目标角色头像与属性色边界，键帽改为十字键方向（`up/right/down/left`）；`title` / `aria-label` 含「目标角色名 · 切入 · 十字键 ↑」。
  - 注释：默认 `note` 绑定为空 → 无 pad，保留 F10；若用户自定义 `note` 为手柄键位，则按绑定显示手柄键帽（与主进程 `hint()` 一致）。
  - 步骤缓存签名：`[phase, step, team, padSignature, padLang]`；预告副本签名同样包含 pad 与语言。图例 / 绑定 / 长按变化只重建对应卡片，未变化卡片复用。

### 2.2 三布局适配

| 布局 | 手柄键帽策略 | 布局保留 |
| --- | --- | --- |
| 完整 `track` | 图标 / 头像在上、手柄键帽在下；当前步金色（Agent A `.step.locked .gp-glyph`），后续步沿用现有透明度递减；组合键 `LB + X` / `L1 + □` 为同一张卡片内的单个加宽键帽；重击键帽 + 长按徽标 + 「长按」文字。 | 角色头像、技能图标、步骤间右向实心小三角、金色「下一步」三角、向左滑动动画、启动 / 循环分界、跨角色 / 跨段 / 跨循环预告（8 个 ghost）。 |
| 聚焦 `focus` | 当前卡大号键帽（`--pad-key-h: 34px`），含组合键时当前卡宽 232 → 252px，避免挤压角色名 / 动作名；后三预告键帽 18px；无三角连接。 | 当前头像 + 角色名 + 动作 + 大键帽 + 后三预告的原有结构；切人当前卡保留目标头像、名字与十字键方向；长按保留徽标与文字。 |
| 极简 `mini` | 连续键帽序列；常规 980 显示 6 步（当前 + 5 后），562 窄窗显示 5 步（当前 + 4 后）；当前 pill 键帽 28px、后续 20px；组合键始终是一个步骤 / 一个 `<svg>`，不会把 LB 与 X 拆成两步；长按徽标 + 文字均保留。 | 锁定后仅可见键列铺底、当前头像 + 键帽、后续切人头像、重击长按、无三角；窄窗沿用现有 5 步可见数与间距。 |

CSS 钩子（`overlay/overlay.css` 末尾新增，全部带 `#overlay-root` 或 `.step.has-pad` 限定，不影响无 pad 的键鼠卡片）：

- `#overlay-root .keycap.keycap-pad`：去掉旧键帽外框（背景 / 边框 / 阴影 / padding / min-width），让 Agent A 键帽本体承担视觉；`.keycap-pad .keycap-text { display:none }`。
- `--pad-key-h`：完整 `min(30px, calc(var(--key-h) - 2px))`；聚焦锁定 34px / 预告 18px；极简 20px / 当前 pill 28px。
- `.step.has-pad .step-key` 去掉旧重击药丸底，避免与键帽内长按徽标双层外框；`.step-hold` 保留高亮文字。
- 缩小态 `.compact-key .gp-glyph { height: 18px }`，顶栏下一步键帽支持手柄图形。

### 2.3 图例 / 绑定切换刷新

- `overlay/render.js` 的 `renderAxis` 先比较 `OverlayView.sameAxisExceptPad(state.axis, nextAxis)`：
  - 仅 pad 变化（切换图例、改绑定、切输入源、同一轴图标风格重建）→ 更新 `state.axis`，按当前 `currentTargetIndex()` 重绘窗口（仅重建签名变化的卡片），调用 `OverlayPointer.refreshDisplay(target)` 与 `OverlayPlay.updateStatusPill()`；
  - **不调用** `OverlayPlay.pausePlayback()`，**不重置** `state.index / runtimePhase / runtimeIndex / runtimeStep / countdown`，不触发 `flashStatus`，不改变当前步与播放状态。
- `OverlayPointer.refreshDisplay(index)`：重新同步密度 / 前后类 / 三角连接 / 指针变量 / 顶栏缩略键；保留 `.track.animated` 状态与目标 transform，滑动中刷新不打断过渡；`wrapping` 期间只更新缩略键，避免干扰末步 → 首步滑入。
- 底栏 `等待 {key}` 使用 `data-key-label`，绑定变化后静默更新为新手柄标签（如 `等待 X` → `等待 B`），不播报、不闪烁。
- 语言切换：监听 `ww:language-changed`（由 `I18n.setLang` 触发）；仅当轴上存在 pad 时重建手柄卡片标签 / `aria-label` / 长按文字，保留索引与播放；键盘卡片复用。

### 2.4 断开暂停与重连恢复

- 主进程现有断开消息：`axis:warning { kind:'gamepad', message:'手柄已断开，请重新连接后继续' }`（`desktop/gamepad/controller.js`）。
- `overlay/play.js` 对 `kind === 'gamepad'` 的警告：
  - 作为 `gamepadNotice` 保存；暂停态底栏显示 `⏸ {主进程消息}`，`data-tone="warn"`，保持可见（全透明锁定与极简锁定均不被隐藏）；不抖动指针、不推进步骤。
  - 若主进程发送 `{ kind:'gamepad', recovered:true, message:'…' }` 或 `tone:'ok'/'phase'`，显示 `✓ {消息}` 恢复提示。
  - 若仅收到主进程状态从 `paused` → `running`（用户重连后继续），清空断开提示并短暂显示 `✓ 手柄已恢复 · 继续播放`；不修改索引、不触发推进。
- 渲染层不判断设备是否重连、不自行恢复播放；只响应主进程状态 / 消息。

### 2.5 兼容性

- 透明锁定：手柄键帽自包含深色键帽底（`--ov-keycap-bg`）与金色当前态；全透明 `bgAlpha=0` 下仍可读；亮色页面底图下键帽不透明可读。
- 鼠标穿透 / 窗口置顶 / 透明锁定 / 调整面板五个滑杆 / 缩放 / 录制面板：未改相关逻辑；现有 `test:e2e` 247 项全过，本专项 e2e 覆盖编辑栏、调整面板、锁定隐藏控件、录制隐藏 / 恢复轨道。
- 启动轴 → 循环轴衔接、末步 → 首步滑入：预告副本同样渲染手柄键帽与切人方向；`startWrap` 的 `.step-ghost.arriving` 金色与三角由原有逻辑 + Agent A `.step-ghost.arriving .gp-glyph` 生效；现有 O1–O5 与跨段 / 跨轮测试全过。

## 3. 主 Agent 接入点

### 3.1 正式入口

- `overlay/overlay.html` 已由主 Agent 装配：
  - `<link rel="stylesheet" href="../css/gamepad-glyphs.css">`（在 `overlay.css` / `skin.css` 之后）
  - `<script src="../js/gamepad-glyphs.js"></script>`（在 `core.js` / `view.js` / `render.js` 之前）
- 本专项把渲染逻辑放在已加载的 `overlay/view.js`、`render.js`、`pointer.js`、`play.js`、`overlay.css` 中，**无需新增脚本或 HTML 插入点**；若从干净分支接线，请保持上述加载顺序（`gamepad-glyphs.js` 早于 `core.js`，`gamepad-glyphs.css` 晚于 `overlay.css` / `skin.css`）。
- 主进程侧 `desktop/display-axis.js` / `desktop/gamepad/controller.js` 已提供 `step.pad` 与 `setPadHint` / `runtime.padHint`；本专项不改主进程。`controller.refreshDisplay()` 触发 `Windows.refreshAxis()` 后，本专项 pad-only 分支会保留索引与滑动并刷新可见步骤 / 预告 / 复用卡片。

### 3.2 可选：显式重连恢复消息

当前主进程只在断开时发送 `axis:warning { kind:'gamepad', message:'手柄已断开，请重新连接后继续' }`；渲染层已在状态 `paused → running` 时给出通用恢复提示。若主进程希望在重连成功（打开新设备 / 重新采基线）时给出更准确文案，可发送：

```js
sendToOverlay('axis:warning', {
  kind: 'gamepad', recovered: true,
  message: '手柄已重新连接，可以继续'
});
```

渲染层会清除断开提示并显示 `✓ 手柄已重新连接，可以继续`；不修改播放状态，恢复仍由用户 / 主进程控制。

### 3.3 公共语言包新增词条（需主 Agent 加入）

渲染层通过 `I18n.t` 翻译；请在 `data/i18n-en-overlay.js`（或 `data/i18n-en-base.js`）补充：

```js
'✓ 手柄已恢复 · 继续播放': '✓ Gamepad reconnected · Resumed',
'手柄已断开，请重新连接后继续': 'Gamepad disconnected. Reconnect it, then resume.',
'手柄不可用，请重新检测或切换到键鼠': 'Gamepad unavailable. Rescan or switch to keyboard & mouse.',
'手柄已重新连接，可以继续': 'Gamepad reconnected. You can continue.'
```

Agent A 的 `十字键 ↑/→/↓/←`、`视图键`、`创建键`、`菜单键`、`选项键` 等 8 条英文词条已由主 Agent 加入 `data/i18n-en-base.js`，本专项英文测试已核对 `D-pad ↑` / `Hold` 生效。

### 3.4 测试入口（建议，未修改）

- `package.json` 建议增加：
  - `"test:unit:gamepad-overlay": "node tests/unit/gamepad-overlay.test.js"`
  - `"test:e2e:gamepad-overlay": "electron tests/e2e/gamepad-overlay.test.js"`
- `tests/run-all.mjs` 加入 `tests/unit/gamepad-overlay.test.js`，Electron 串行队列加入 `tests/e2e/gamepad-overlay.test.js`。
- 设置 `CSP6_SCREENSHOT_DIR=docs/1.1.0/gamepad/CSP-6-evidence` 时 e2e 自动输出 34 张截图；不设置时只跑断言。

## 4. 修改前后对照与视觉差异

`CSP-6-evidence/before/` 中 10 张来自本工作区既有 O1–O6 键盘版基线截图（`docs/1.1.0/o16-*.png`，未重截、未修改原文件）；修改后截图由本专项 e2e 用相同 32 步原型轴、相同布局 / 尺寸 / 窗口比例生成。对照时注意：

- 修改前基线底栏为「安全模式 · 按步骤时长自动推进」；修改后 e2e 注入 `mode: 'input'` 以展示手柄等待态（如 `循环轴 · 等待 RT · 只读监听 · 已用 15.8s / 30.0s`），这是输入模式差异，不是键帽改动。
- 修改后完整 / 聚焦 / 极简分别把原键帽文字（`R`、`1`、`E`、`Q`、鼠标图标 + 长按）替换为 Agent A 的 Xbox / PS 手柄键帽；原有图标、头像、属性色、三角、滑轨与跨轮预告不变。
- 重击：原「鼠标图标 + 长按」改为手柄键帽 + 键帽右上角长按徽标 + 保留「长按」/「Hold」文字；不再同时出现鼠标图标。
- 切人：原数字键（`1/2/3`）改为十字键方向键帽，保留目标头像；聚焦当前卡同时显示目标角色名。
- 组合键：`LB + X` / `L1 + □` 在三种布局均为一个键帽 / 一张卡片，与步骤间三角保持分离；极简不会拆成两步。
- 聚焦：带手柄键帽的当前卡宽度由 232 调至 252（仅 `.has-pad` 生效），容纳组合键 + 角色 / 动作信息；键盘模式当前卡仍为 232。
- 极简：常规 6 步 / 窄窗 5 步保持不变；手柄键帽尺寸 20px（当前 pill 28px），长按文字与徽标在 562×115 下未越界、未互相遮挡（`badGlyph=0`、`badHold=0`）。
- 回退：无 pad、非法 pad、组件抛错时与原键盘版视觉一致；缺图角色仍显示动作简称 / 首字占位 + 手柄键帽。
- 透明 / 亮色底：手柄键帽自带深底与金色当前态，在全透明锁定与亮色渐变背景上均可辨认；极简锁定铺底逻辑未变。

## 5. 复现命令与实测结果

> 本专项 e2e 使用**真实 Electron 窗口 + 真实 `overlay/overlay.html` / `overlay.css` / `skin.css` / `gamepad-glyphs.css` / `js/gamepad-glyphs.js` / overlay 脚本**，仅通过临时 preload 注入 `overlayAPI` 快照（轴、状态、进度、警告、语言、录制、设置）；不连接实体手柄、不启动 SDL / 原生服务、不修改正式入口。既有 `test:e2e` 与 `test:e2e:practice` 使用真实主进程 / 窗口管理器 / IPC 与合成轴（键鼠输入），用于回归。**替身与实机结果分开记录，未降低任何门槛。**

| 命令 | 退出码 | 结果 |
| --- | --- | --- |
| `node tests/unit/gamepad-overlay.test.js` | 0 | **27 / 27 通过**：三布局可见数、16 码 × 2 图例、组合 / 长按 / 切人标签、缺失组件 / 抛错 / 非法绑定 / 恶意字符串回退、转义、缓存签名、pad-only 判定、跨段 / 跨轮预告、静态渲染契约。 |
| `CSP6_SCREENSHOT_DIR="docs/1.1.0/gamepad/CSP-6-evidence" ./node_modules/.bin/electron tests/e2e/gamepad-overlay.test.js`（先 `unset ELECTRON_RUN_AS_NODE`） | 0 | **42 / 42 通过 + 34 张截图**：真实 overlay 页面，Xbox / PS 三布局、组合键 / 长按 / 连续同键、切人方向 + 目标、跨角色 / 跨段 / 跨循环、缺图 / 无效 pad / 组件异常回退、F10 注释、图例与绑定刷新保留索引与滑动、断开暂停与重连恢复、录制 / 编辑 / 调整面板 / 锁定、中英文、透明 / 亮色底、125% / 150% 缩放、562×115 窄窗无裁切 / 重叠 / 遮挡、无脚本错误。 |
| `unset ELECTRON_RUN_AS_NODE && ./node_modules/.bin/electron tests/e2e/gamepad-overlay.test.js`（不设截图目录） | 0 | **42 / 42 通过**（跳过 PNG 写入，断言相同）。 |
| `npm.cmd run lint` | 0 | 全仓 ESLint 通过（本专项 6 个 JS 文件 0 错误 / 0 警告）。 |
| `npm.cmd run test:unit:structure` | 0 | **7 / 7 通过**；单文件预算：`overlay/view.js` 227/277、`overlay/render.js` 443/513、`overlay/pointer.js` 336/394、`overlay/play.js` 472/576（均 ≤500 有效 / ≤700 原始）；`js/` 与 `overlay/` 脚本均已由正式 HTML 引入。 |
| `npm.cmd run test:unit:contract` | 0 | **19 / 19 通过**（模块导出、事件成对、装配、IPC、CSP 等）。 |
| `npm.cmd run test:e2e`（先 `unset ELECTRON_RUN_AS_NODE CI`） | 0 | 既有悬浮窗回归 **247 / 247 通过**（真实窗口管理器 / IPC；含穿透、置顶、透明锁定、滑杆真实拖动、缩放 50–150%、录制面板、跨段 / 跨轮滑入、200 步窗口化、英文、缺图、F10 等）。 |
| `npm.cmd run test:e2e:practice` | 0 | 既有跟练预览 / 双窗口联测 **31 / 31 通过**。 |
| `git diff --check -- overlay/view.js overlay/render.js overlay/pointer.js overlay/play.js overlay/overlay.css` + 新文件逐行空白检查 | 0 | 通过；无行尾空白、无 CR。 |

### 替身 vs 实机

- **已测（替身 / 注入快照 + 真实渲染）**：本专项 42 项使用真实 overlay 页面与 Electron 窗口，但轴 / 状态 / 警告 / 语言 / 录制由临时 preload 注入；覆盖所有布局、图例、pad 回退、断开 / 恢复文案、缩放、透明与亮色底、窄窗几何审计（`badGlyph=0`、`badHold=0`、`overlap=[]`、`overflow=0`）。
- **已测（真实主进程 / 窗口管理器回归）**：既有 `test:e2e` 247 项与 `test:e2e:practice` 31 项；未连接实体手柄。
- **未测（实机 / CSP-8 / CSP-9）**：实体 Xbox / PlayStation 手柄与 SDL3 原生服务、Steam Input、游戏前台实际跟练、真实透明置顶 / 鼠标穿透在游戏内的观感、物理混合 DPI 多屏、真实手柄按键触发时与播放状态机 / 录制的端到端联动、真实重连后主进程显式恢复消息（当前为可选接口）。以上需主 Agent 集成与 CSP-8 / CSP-9 验证。

## 6. 截图与证据路径

证据目录：`docs/1.1.0/gamepad/CSP-6-evidence/`（34 张修改后 + `before/` 10 张修改前对照；均由真实 Electron 窗口 `capturePage` 输出，已逐类查看核对）。

| 分组 | 文件 |
| --- | --- |
| Xbox 常规三布局 | [xbox-track-980x200.png](CSP-6-evidence/xbox-track-980x200.png) · [xbox-focus-980x200.png](CSP-6-evidence/xbox-focus-980x200.png) · [xbox-mini-980x200.png](CSP-6-evidence/xbox-mini-980x200.png) |
| PS 常规三布局 | [ps-track-980x200.png](CSP-6-evidence/ps-track-980x200.png) · [ps-focus-980x200.png](CSP-6-evidence/ps-focus-980x200.png) · [ps-mini-980x200.png](CSP-6-evidence/ps-mini-980x200.png) |
| 窄窗 562×115 三布局 | `xbox-track-562x115.png` · `xbox-focus-562x115.png` · `xbox-mini-562x115.png` · `ps-track-562x115.png` · `ps-focus-562x115.png` · `ps-mini-562x115.png` |
| 组合键 / 长按 / 连续同键 | `xbox-track-combo-hold-980x200.png` · `xbox-focus-combo-980x200.png` · `xbox-mini-combo-980x200.png` · `xbox-mini-combo-562x115.png` · `xbox-mini-consecutive-980x200.png` · `xbox-mini-loop-wrap-562x115.png` |
| 切人 / 跨段 / 跨循环 | `xbox-track-switch-980x200.png` · `xbox-focus-switch-980x200.png` · `xbox-track-cross-segment-980x200.png` · `xbox-track-loop-wrap-980x200.png` · `xbox-mini-loop-wrap-980x200.png` |
| 缺图 / 回退 | `fallback-missing-image-980x200.png` · `fallback-keyboard-980x200.png` · `fallback-invalid-pad-980x200.png` |
| 透明 / 亮色底 / 缩放 | `transparent-track-980x200.png` · `transparent-mini-980x200.png` · `bright-track-980x200.png` · `xbox-track-125-1225x250.png` · `xbox-track-150-1470x300.png` · `xbox-mini-150-1470x300.png` |
| 状态 / 英文 | `disconnect-paused-980x200.png` · `en-xbox-track-980x200.png` |
| 修改前对照（O1–O6 键盘版基线） | `before/before-track-980x200.png` · `before/before-focus-980x200.png` · `before/before-mini-980x200.png` · `before/before-track-562x115.png` · `before/before-focus-562x115.png` · `before/before-mini-562x115.png` · `before/before-track-loop-wrap-980x200.png` · `before/before-mini-loop-wrap-980x200.png` · `before/before-transparent-track-980x200.png` · `before/before-bright-track-980x200.png` |

## 7. 未测范围、遗留问题与风险

- **实机范围**：未连接实体 Xbox / PlayStation 手柄，未运行真实游戏前台、Steam Input、物理多屏 / 混合 DPI；测试只验证显示层消费 `step.pad`。
- **断开 / 恢复文案**：主进程当前只发断开警告；重连通用提示由渲染层在 `paused → running` 时给出。若需主进程精确文案，请按 3.2 发送 `recovered:true` 消息，并按 3.3 补英文词条；否则英文界面下主进程中文消息会原样显示。
- **方向键辨识度**：切人方向使用 Agent A 的十字键键帽（高亮方向臂 + 小三角）；在 18px 聚焦预告 / 窄窗缩放下方向较细，目标角色由头像 + 聚焦角色名 + 顶栏「下步切 X」共同标识。若产品希望更大方向字标，可在后续视觉微调中调整 `--pad-key-h` 或由 Agent A 增强十字键对比。
- **极简窄窗空间**：当前 562×115 极简 5 步 + 长按文字 / 组合键均未裁切；若后续出现更长自定义绑定（如 `LT + 十字键`）仍受键帽宽度影响，需要按真实绑定再复核。
- **主窗口 / 编辑器键帽**：CSP-6 只改悬浮窗；编辑器 / 按键谱 / 跟练预览的手柄显示由 CSP-7-E 负责，不在本专项范围。
- **高 DPI**：缩放用窗口尺寸 1225×250 / 1470×300 模拟 125% / 150%，未用系统 DPI 缩放或 CDP 设备像素比复核。
- **读屏 / 键盘操作**：键帽 `aria-label` 与 `data-key-label` 已保留，未做 NVDA 等真实读屏验证。
- **性能**：未单独测 200 步全轴全量手柄键帽的内存 / 帧率；手柄卡片与键盘卡片同构，新增 SVG 由 Agent A 公共组件生成；建议 CSP-8 复核。

## 8. 协作声明与回退方案

- 仅修改 `overlay/view.js`、`overlay/render.js`、`overlay/pointer.js`、`overlay/play.js`、`overlay/overlay.css`，新增 `tests/unit/gamepad-overlay.test.js`、`tests/e2e/gamepad-overlay.test.js`、`docs/1.1.0/gamepad/CSP-6-handoff.md` 与 `docs/1.1.0/gamepad/CSP-6-evidence/`；未改 Agent A 公共键帽、主进程、preload、正式 HTML、`package.json` / `package-lock.json`、`tests/run-all.mjs`、公共语言包、主清单、版本、工作流、安装器；保留其他 Agent 改动。
- 未读取或修改 `examples/axes/` 与用户存档；未关闭用户正在运行的窗口；未模拟系统按键、未向游戏写入；未执行 `git reset` / `git clean` / `git stash`；未提交、推送、打包或发布。
- **回退方案**：本专项对既有 overlay 文件是增量改动，可按第 1 节文件清单恢复 5 个既有文件到 CSP-6 之前版本（或移除其中 `padGlyph` / `padData` / `padKeycap` / `sameAxisExceptPad` / `refreshDisplay` / `refreshPadLanguage` / `gamepadNotice` 与 CSS 手柄键帽段），并删除 2 个测试文件、本交接与证据目录。若只需临时关闭手柄显示，主进程保持 `source: 'keyboard'` 或让 `padHint` 返回 `null` 即可立即回退为原键鼠键帽，无需改渲染层。
- 待主 Agent 落实：第 3.2 节可选重连消息、第 3.3 节 4 条英文词条、第 3.4 节测试入口；随后运行 `npm.cmd run verify` 做全量验收。
