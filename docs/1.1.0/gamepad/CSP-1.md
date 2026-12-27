# CSP-1 · Windows 后台手柄输入可行性

**结论**　允许进入 CSP-2 至 CSP-5 开发。首选 Windows x64 主进程按需加载 SDL3，通过 Koffi 调用。当前完成的是独立 Electron ASAR 实验，产品尚未监听手柄。设备初始计数三轮均为 0，没有证据证明真实手柄在游戏前台可用。

## 已实测的边界

在本机 Electron 45.7.0 的透明、置顶、不可聚焦、鼠标穿透窗口中，按 [SDL 后台事件选项](https://wiki.libsdl.org/SDL3/SDL_HINT_JOYSTICK_ALLOW_BACKGROUND_EVENTS) 初始化前设置 SDL_JOYSTICK_ALLOW_BACKGROUND_EVENTS=1，仅启用 GAMEPAD 子系统。在主进程泵事件，使用 [SDL 虚拟设备](https://wiki.libsdl.org/SDL3/SDL_AttachVirtualJoystick) 创建两个进程内手柄。通过 [SDL_GetGamepads](https://wiki.libsdl.org/SDL3/SDL_GetGamepads) 枚举并释放返回内存。未安装驱动，未发送系统按键。

探针在内存里把少量按键映射到现有 AxisRuntime.feed，模拟检测断开后主动调用 pause()。这个实验验证了接入点。正式动作匹配、反向组合顺序、断开清理和重连恢复仍由 CSP-5 实现。没有测试游戏、实体手柄、安装包、Steam Input 或生产窗口。没有比较其他后端的性能。

| 串行轮次 | 检查 | 请求周期 | 实际采样频率 | 回调间隔 P95 | 主进程私有增量 |
| --- | --- | --- | --- | --- | --- |
| 1 | 13/13 | 8 ms | 118 Hz | 9.11 ms | 9.48 MB |
| 2 | 13/13 | 8 ms | 119 Hz | 9.08 ms | 9.31 MB |
| 3 | 13/13 | 8 ms | 118 Hz | 9.19 ms | 9.17 MB |

[三轮原始结果](CSP-1-results.json)覆盖原生模块加载、后台选项、双设备隔离、十字键和技能、LB + X 先释放 LB、扳机滞回、短按与长按、隐藏窗口推进、断开暂停、重连基线与虚拟设备回收。每轮在隐藏窗口下取 125 个轮询间隔，不能据此推算手柄端到端延迟。私有增量为加载前至虚拟测试结束后、SDL_Quit 前的主进程快照差值，包含测试开销，不能代替 P4 整机预算或常驻测量。

本轮另外通过 lint、模块契约 19/19、结构 7/7、轴文件 165/165、AxisRuntime 205/205。产品代码未改，未执行全量 verify。

## 复现

在已有项目依赖的 Windows x64 工作区根目录打开 PowerShell。首次准备需要联网，脚本只在 dist/csp1-lab 安装独立依赖与生成探针 ASAR。按顺序执行，准备失败就停止。

```powershell
& ./tests/csp1/prepare.ps1
if ($LASTEXITCODE) { throw 'prepare failed' }
$env:ELECTRON_RUN_AS_NODE = $null
& ./node_modules/.bin/electron.cmd dist/csp1-lab/app.asar
if ($LASTEXITCODE) { throw 'probe failed' }
Get-Content dist/csp1-lab/virtual.json -Raw
```

可选实机探针。只连接一只待测手柄，运行以下命令后切到游戏前台，在 30 秒内按面键、十字键、肩键和扳机。对照终端的按下与松开记录，并在有线、蓝牙、Steam Input 开关等场景分别记录。探针只读第一台 SDL 设备，报告仅保存汇总。退出码 0 只说明观察到至少一个输入变化，不能证明所有键位都正确或期间一直在游戏前台。无设备时会明确失败。

```powershell
& ./node_modules/.bin/electron.cmd dist/csp1-lab/app.asar --physical
if ($LASTEXITCODE) { throw 'physical probe failed' }
Get-Content dist/csp1-lab/physical.json -Raw
```

## 可复现依赖与接入限制

- [SDL3 3.4.22 官方发行版](https://github.com/libsdl-org/SDL/releases/tag/release-3.4.22) 使用 SDL3-3.4.22-win32-x64.zip。SHA-256 为 `274a51d063f1e66dc4a529af80e52e5f9de382be3f045b84f0560d76b277f417`。DLL 为 2,876,416 字节，SHA-256 为 `6cffcf8abea2d0368ac7685e1e9bdf02a4f8d02bc33f623801f5898de70c9aa1`。
- [Koffi 3.5.1](https://www.npmjs.com/package/koffi/v/3.5.1) 与 @koromix/koffi-win32-x64 同版本，koffi.node 为 1,520,640 字节。固定依赖见 [锁文件](../../../tests/csp1/deps-lock.json)。正式包应解包 .node，SDL3.dll 通过 extraResources 放在受控目录，随附 SDL zlib 与 Koffi MIT 许可。启动时不下载依赖，不接受前端传入原生路径。
- [准备脚本](../../../tests/csp1/prepare.ps1)、[独立打包脚本](../../../tests/csp1/stage.mjs)、[探针](../../../tests/csp1/probe.js) 只供开发。虚拟设备描述符使用锁定版 Win64 ABI，不能直接移入生产。根 package.json 和锁文件未为实验新增依赖。缺包、缺库和加载失败需走可用性提示并保留原键鼠功能。
- 风险仍包括 FFI 调用错误造成进程崩溃、后台硬件驱动行为、Steam 虚拟设备重复和轮询资源成本。CSP-3 验证长期反复启停，CSP-8 验证正式路径和同机内存，CSP-9 验证实际设备。
