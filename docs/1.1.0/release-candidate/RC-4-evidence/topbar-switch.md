# RC-4 顶栏输入设备快捷切换

用户反馈：输入设备选项藏在“设置 → 播放与跟随 → 手柄”，顶栏只有“识别手柄 / 安全计时”，切换设备需要反复进设置。

## 改动

- `index.html`：在顶栏 `.play-mode` 组内、播放模式按钮左侧加入紧凑下拉框：
  - 键鼠（`keyboard`）
  - 手柄（`gamepad`）
  - 自动（`auto`）
  - 混合（`mixed`）
- 仅在桌面端且 `window.wwDesktop.gamepad` 可用时显示；浏览器版保持隐藏。
- 选择来源时保留现有跟练开关，设置页切换来源会同步顶栏。
- `js/app-overlay-bridge.js`：新增 `initPadSource()`，通过 `getDisplayState()` 读取当前来源、`save({source})` 写入，订阅主进程推送刷新；失败时回滚下拉值并提示。
- `css/style.css`：紧凑下拉样式，窄窗口进一步收窄。
- `data/i18n-en-base.js`：补充“键鼠 / 自动 / 混合”英文词条。

## 验证

| 检查 | 结果 |
| --- | --- |
| `npm.cmd run lint` | 通过 |
| `npm.cmd run test:unit:contract` | 19 / 19 |
| `npm.cmd run test:unit:i18n`、`test:unit:i18n-dom` | 49 / 49、48 / 48 |
| `npm.cmd run test:unit:structure` | 7 / 7 |
| 实机界面 | 顶栏显示“手柄 ▾ / 识别手柄 / 安全计时”，下拉当前值为“手柄” |

未在本轮完成的验证：用鼠标逐项切换四个选项并观察设置页同步（Agent 的 UIA 操作被游戏前台遮挡，改由用户手动确认）。

## 切换卡顿修复

用户反馈切换“键鼠 / 手柄”时卡顿。原因：空闲时 `save()` 仍触发 `changed()` → `applyInputFollow()` → `pad.sync(false)` → `service.stop()` → `SDL_Quit`，下一次读取/开始时重新初始化 SDL。

修复：

- `desktop/gamepad/controller.js`：空闲（未播放、未录制）保存设置时只刷新显示，不再重启输入监听或停止 SDL；下一次播放按新来源同步。
- `js/app-overlay-bridge.js`：顶栏切换不再额外调用 `setInputFollow(true)`，减少重复 IPC。
- 回归：`lint`、手柄运行时单测 61/61、模块契约 19/19、手柄设置 Electron 87/87 通过。
