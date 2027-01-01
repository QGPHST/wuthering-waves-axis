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
| uiohook-napi（WWAxis 隔离构建 `1.5.5-wwaxis.4`） | 1.5.5-wwaxis.4 | MIT + LGPL-3.0（libUIOHook） | 只读键鼠监听（可选依赖；本地 `vendor/uiohook-napi-1.5.5-wwaxis.4.tgz`，源码在 `native/uiohook-isolated/`，许可见包内 `LICENSE` 与 `LICENSE-libuiohook.txt`） |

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
| node-gyp | 12.4.0 | MIT |

## 3. 字体

项目**不附带字体文件**。界面使用系统已安装字体
（如 MiSans、Segoe UI、微软雅黑），字体版权与许可归各自权利人所有。

## 4. 图片素材来源

- [灰机 Wiki · 鸣潮](https://wuwa.huijiwiki.com/)
- [哔哩哔哩游戏 Wiki · 鸣潮](https://wiki.biligame.com/wutheringwaves/)
- [哔哩哔哩游戏 Wiki · 鸣潮图片目录](https://patchwiki.biligame.com/images/wutheringwaves/)
- [Wuthering.gg · 图片目录](https://wuthering.gg/images/)

## 5. 角色数据来源

| 用途 | 资料来源 |
| --- | --- |
| 1.0–3.8 及 4.0 基础数据中的角色技能、倍率、共鸣回路与共鸣链 | [鸣潮百科（灰机 Wiki）「角色/数据」页](https://wuwa.huijiwiki.com/) |
| 3.8 版本的配队与梯队（118 支队伍） | [WuWa Wiki 配队库](https://wuwawiki.com/zh-hans/teams/)（项目中简称 wuwa.wiki） |
| 4.0 角色属性、武器、实装时间与战斗风格 | [《鸣潮》官网「4.0 版本内容说明」](https://mc.kurogames.com/main/news/detail/6045) |
| 4.0 官方攻略与配队思路 | [库街区《鸣潮》WIKI](https://wiki.kurobbs.com/mc/home)、游戏内「终端 → 攻略站」 |
| 4.0 英文技能名与术语 | 游戏客户端英文文本，参考[Kaption（以 Anna 页面为例）](https://kaption.one/characters/wuthering-waves/anna)、Gwisted 等公开镜像 |

## 6. 获取完整许可证

执行 `npm ci` 安装依赖后，各依赖的 `LICENSE` / `NOTICE` 文件位于
`node_modules/<包名>/`；也可在 npm registry 对应版本页面查看原文。

本项目自身代码的许可见根目录 `LICENSE`，游戏素材与授权范围见 `NOTICE`，
商标、使用风险与责任限制见 `README.md` 的「免责声明」章节。
