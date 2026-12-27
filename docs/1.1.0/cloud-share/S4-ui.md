# S4 · Agent C · 分享与导入体验

你负责 WWAxis 1.1.0 云端分享专项 S4。先阅读 docs/1.1.0/cloud-share/README.md 的统一约定、写入边界与交接要求，再按下列任务实际实施、测试并交付。保留其他 Agent 改动。

仅负责 js/app-axis-io.js、新增 js/app-cloud-share.js、css/cloud-share.css、独立 UI 测试与自己的交接文件。阅读 index.html 的 modal-share 和 modal-import、js/share.js、js/api.js、js/app-shell.js、tests/e2e/guide-share.test.js。注意现有文件行数预算，新逻辑独立拆分。

- 复用原弹窗、主题与键盘交互。展示队伍、两段步数、云端生成、复制码、复制完整文案、到期时间和隐私提示。离线链接和导出 .wwaxis 始终可用。明确标注旧本机码仅原后端可读。导入端提供云端码与旧本机码明确切换，保留 JSON、文件、链接和 Base64 导入。
- 只在用户主动确认后上传当前轴。复用 S1 的桥和 Share 编解码。导入前验证数据、预览队伍和步数并确认，再调用既有 applyImportedData。取消、失败或过期响应不得影响草稿、选区、图标风格和队伍。处理缺角色、重复点击、切换队伍、关闭重开、慢网络、限流倒计时。不得自动重发。用 textContent 呈现非可信文本。
- 缺桥、无配置、断网时提供明确离线操作。禁止以 Api.check 的本地健康状态决定云端可用性。不得直接 fetch 云地址。提供主 Agent 所需 HTML 插入点、加载顺序、DOM 绑定与全部中英词条。
- 独立测试页用假桥模拟，不改正式 HTML。覆盖 820×560、1180×760、中英文和深浅主题、Esc、Tab、长文案、防误触。协调后串行运行 Electron，提供合成数据截图。

交付 docs/1.1.0/cloud-share/S4-handoff.md，按统一格式写明证据与阻塞项。