# THIRD_PARTY NOTICES · 第三方组件与许可证

本项目前端为零运行时依赖的原生 HTML / CSS / JavaScript；
以下组件仅用于桌面外壳、自动更新、输入监听、构建与测试。

## 1. 随应用分发

| 组件 | 版本 | 许可证 | 用途 |
|------|------|--------|------|
| Electron | 45.7.0 | MIT | 桌面窗口与主进程 |
| SDL3 | 3.4.22 | zlib | Windows x64 手柄读取，许可见 `gamepad/SDL3-LICENSE.txt` |
| Koffi 与 @koromix/koffi-win32-x64 | 3.5.1 | MIT | SDL3 原生调用，许可见 `gamepad/Koffi-LICENSE.txt` |
| Chromium | 随 Electron | BSD-3-Clause 等 | 渲染引擎（完整许可证见 Electron 附带的 `LICENSES.chromium.html`） |
| Node.js | 随 Electron | MIT | 主进程运行时 |
| electron-updater | 6.8.11 | MIT | 自动更新（可选依赖） |
| uiohook-napi | 1.5.5 | MIT | 只读键鼠监听（可选依赖） |

> Electron 打包时会在应用资源目录附带 `LICENSE.electron.txt` 与
> `LICENSES.chromium.html`；如发布包中缺失，请以 Electron 官方发行包内的
> 许可证文件为准。
>
> 上表为直接依赖；其传递依赖（如 `electron-updater` 的构建运行时依赖）
> 同样遵循各自许可证，完整清单以 `package-lock.json` 与各包内的
> `LICENSE` / `NOTICE` 为准。

## 2. 构建 / 测试工具（不进入最终用户运行时）

| 组件 | 版本 | 许可证 |
|------|------|--------|
| electron-builder | 26.18.1 | MIT |
| ESLint | 10.17.0 | MIT |
| @eslint/js | 10.0.1 | MIT |
| globals | 17.15.0 | MIT |
| c8 | 12.0.0 | ISC |

## 3. 字体

项目**不附带字体文件**。界面使用系统已安装字体
（如 MiSans、Segoe UI、微软雅黑），字体版权与许可归各自权利人所有。

## 4. 获取完整许可证

执行 `npm ci` 安装依赖后，各依赖的 `LICENSE` / `NOTICE` 文件位于
`node_modules/<包名>/`；也可在 npm registry 对应版本页面查看原文。

本项目自身代码的许可见根目录 `LICENSE`，游戏素材与授权范围见 `NOTICE`，
商标、使用风险与责任限制见 `README.md` 的「免责声明」章节。
