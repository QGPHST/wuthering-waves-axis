# Agent B · U2 设置页应用更新

你负责 WWAxis 1.1.0 设置里的应用更新交互。请实际实现并测试。先读 [执行方案](README.md) 全文，按共用接口用测试替身开工。不要等待真实 GitHub 发包，不要在渲染层自行下载或执行文件。

## 允许修改

`index.html` 仅应用更新分区和所需样式引用，`js/app-update.js`、`js/app-shell.js` 的更新节点和旧通知、`js/app-settings.js` 的更新接线、现有设置样式或新增 `css/app-update.css`、`data/i18n-en.js` 对应文案、`tests/e2e/update-settings.test.js`、`tests/unit/update-ui*.test.js` 及 `docs/1.1.0/updates/Agent-B-handoff.md` 和同目录 `ui/` 截图。保持 `tests/e2e/main-window.test.js` 不动，若有必要改动则交接给主 Agent。安装器界面与素材不在范围内。

## 要做的事

1. 沿用现有主题、字体、间距和控件。设置内用一个紧凑的「应用更新」分区展示当前版本、正式版、GitHub Releases、上次成功检查时间、启动时检查开关和「检查更新」。沿用 `set-auto-update` 等可复用 ID，移除用户填写地址的流程及残留引用。默认不联网。
2. 发现新版后显示目标版本、可滚动的纯文本发布说明、下载大小及「下载更新」「稍后」。下载中展示进度、字节数、可用时显示速度、取消和重试。未知大小不能显示 NaN 或伪造百分比。下载好后提供「重启并更新」「稍后」，明确重启前会保存备份。仅收到成功结果才能显示已备份。
3. 依据方案中的状态和 mode 渲染按钮。便携版使用 `openOfficialRelease('portable')`。组件不可用、版本源不可达、浏览器和开发模式分别给出适当说明。对备份失败、保存失败、录制中、安装失败给出可执行的提示。禁止直接插入远端 HTML、执行说明里的链接或接收可执行路径。
4. 重开设置先读快照，注册一次监听，防止迟到读取覆盖新事件。保证键盘焦点、进度可读、中文和英文切换，窄窗和长版本说明不挤压按钮。沿用确认弹窗。关闭设置、取消、稍后、双击都不得意外安装。存档恢复入口由主 Agent 统一接入。

## 验收与交付

使用临时 userData、模拟 wwDesktop 和合成发布说明，覆盖全部状态、重复开关设置、假 HTML、超长说明、断网、进度未知、切换语言、便携入口、取消与失败恢复。断言确认前安装调用为零。至少保存 820×560 和 1180×760 下中英文、浅深主题代表截图，覆盖可更新、下载中、待重启及失败。

执行改动范围 ESLint、`npm.cmd run test:unit:contract`、`npm.cmd run test:unit:structure` 和新增单测。预约独占时段后串行运行 `.\node_modules\.bin\electron.cmd tests/e2e/update-settings.test.js` 与 `npm.cmd run test:e2e:main`。未能独占时先交付其余工作并标明待跑项。交接写清 A 的接口差异、主 Agent 需接入的测试与截图索引。
