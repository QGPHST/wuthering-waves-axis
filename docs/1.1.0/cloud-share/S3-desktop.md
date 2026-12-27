# S3 · Agent B · Electron 桌面网络桥

你负责 WWAxis 1.1.0 云端分享专项 S3。先阅读 docs/1.1.0/cloud-share/README.md 的统一约定、写入边界与交接要求，再按下列任务实际实施、测试并交付。保留其他 Agent 改动。

仅负责 desktop/cloud-share/、desktop/ipc/cloud-share-ipc.js、tests/unit/cloud-share-desktop.test.js 和自己的交接文件。先读 desktop/ipc/register-all.js、desktop/main-preload.js、desktop/ipc/app-links-ipc.js、tests/unit/dom-contract.test.js 与桌面依赖图测试。

- 实现 S1 的三个方法。固定生产源初始留空，缺配置明确返回 NOT_CONFIGURED。隔离测试可通过内部构造参数注入传输替身，禁止通过 URL 参数、渲染进程、环境变量或用户输入在产品中任意换源。
- 只允许可信主窗口顶层 frame 调用，沿用统一 IPC 校验。禁止悬浮窗、文档窗、子 frame 访问。仅允许固定 HTTPS 源和规定路径，不携带 cookies、不跟随重定向、不自动重试 POST。验证请求大小、响应大小、媒体类型、版本、码一致性和日期。总超时建议 10 秒，正确释放资源，不阻塞主进程。错误只返回约定枚举。
- 提供精确的 preload、注册函数、依赖注入与契约测试接线片段，不编辑这些共享入口。确保无接口时旧页面可用。
- 用注入式传输测试未配置零联网、合法请求、错误来源、恶意参数、异常响应、跨域跳转、超限分块、超时、429、断网和资源释放。不得实际上传。

交付 docs/1.1.0/cloud-share/S3-handoff.md，按统一格式写明证据与阻塞项。