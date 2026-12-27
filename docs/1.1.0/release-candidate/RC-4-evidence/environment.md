# RC-4 实体手柄环境记录

2026-12-28 · 本机实体设备验收环境。以下只记录设备类别与连接方式，不记录序列号、完整硬件 ID、蓝牙 MAC 或用户目录。

| 项目 | 结果 |
| --- | --- |
| 操作系统 | Windows 11 家庭版 中文版，10.0.26300，64 位 |
| 手柄 | Xbox Wireless Controller，蓝牙连接，Windows 设置显示“已连接” |
| Windows 设备类别 | 蓝牙 / 游戏输入；另有 `XBOX Synthetic Gamepad Bus` 与 `HID-compliant game controller` |
| SDL3 识别 | `Xbox 360 Controller`，`family: xbox`（Windows XInput 通用名，不是设备真实型号） |
| SDL3 / Koffi | SDL3 3.4.22 / Koffi 3.5.1（项目锁定版本） |
| Steam | 首次检测时 Steam 未运行；后续用户启动过 Steam 与《鸣潮》 |
| 游戏 | 《鸣潮》`Client-Win64-Shipping.exe` 运行中；未由 Agent 操作游戏 |
| 应用实例 | WWAxis 1.1.0 开发工作区，临时 `userData` 与临时后端数据目录，未读取真实用户存档 |
| 输入边界 | 只读 SDL/XInput 事件；未注入、未模拟按键、未读取游戏内存、未修改 Steam Input 配置 |

## 说明

- Windows 把蓝牙 Xbox 手柄暴露给 XInput，SDL 读到的名称是通用的 `Xbox 360 Controller`；应用按 `family: xbox` 显示 Xbox 键帽。
- 本机同时存在合成/虚拟手柄总线，但 SDL 只枚举到 1 台实体手柄；没有出现同名多设备歧义。
- 首次枚举时手柄在 Windows 中显示已连接但 SDL 为 0 台；用户重新唤醒并确认连接后，SDL 枚举到 1 台。该现象记录为“连接状态与输入设备暴露不同步”，未复现为产品崩溃。
