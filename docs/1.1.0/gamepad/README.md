# WWAxis 1.1.0 · 手柄悬浮跟练

目标是游戏在前台时，用户能看懂手柄键帽，并用自己的手柄驱动悬浮窗跟练。已有用户升级后沿用键鼠偏好。产品只读输入，禁止向游戏发送按键、注入、模拟设备或修改游戏。自动测试可使用进程内 SDL 虚拟设备。浏览器版保留离线编辑能力。

## 分工与顺序

| 阶段 | 负责人 | 输出与前置条件 |
| --- | --- | --- |
| [CSP-1](CSP-1.md) | 主 Agent | 已通过 Windows x64 隔离 ASAR 与 SDL 虚拟设备实验，实体设备待测 |
| [CSP-2](CSP-2-handoff.md) | A | 已验收，两个入口均加载公共键帽 |
| [CSP-3](CSP-3-handoff.md) | B | 已验收 SDL3 服务和虚拟设备，实体待测 |
| [CSP-4](CSP-4-handoff.md) | C | 已验收，正式设置页已挂载 |
| [CSP-5](CSP-5.md) | 主 Agent | 主进程、设置、预加载、IPC、组合与播放已接入。录制链路已在 CSP-7 联调 |
| [CSP-6](CSP-6-D.md) | D | [悬浮窗三布局](CSP-6-handoff.md)已接入并通过自动化验收，实体设备待 CSP-9 |
| [CSP-7](CSP-7-E.md) | E | [编辑器与录制](CSP-7-handoff.md)已接入，正式 IPC 和模拟设备联合验证通过 |
| [CSP-8](CSP-8.md) | 主 Agent | 自动化验收通过，含 5 分钟双窗对照、30 轮启停及两个本地包的资源验证 |
| CSP-9 | 主 Agent + 用户 | 进行中：[实机记录](../release-candidate/RC-4-gamepad-real.md)完成 Xbox 蓝牙基础输入与顶栏输入设备切换；悬浮窗三布局、真实游戏前台、热插拔、录制和 PlayStation 实体待补。 |

A、B、C 可并行开发。D、E 可与 CSP-5 并行，真实 Electron 测试统一排队串行。各自只交付约定文件及独立的测试和交接记录。主 Agent 统一改 package / lock、测试总入口、两个 HTML 入口、语言包、主清单、主窗口装配与 IPC。所有接口为落地约定，CSP-1 没有把它们接进产品。

## 位置码、图例与默认动作

跨层传位置码，按物理位置解释。Xbox 的 X 和 PS 的 × 不是同一键。允许的物理码为 south、east、west、north、back、start、ls、rs、lb、rb、up、right、down、left、lt、rt。guide 仅诊断识别，禁止绑定、推进、录制。单键或修饰键在前的双键，如 lb+west。首版修饰键允许 lb、rb、lt、rt。拒绝重复键、三键和未知码。摇杆方向不推进。

下表按用户截图拟定，发布前按实际游戏键位复核。支持改键，不能把截图当成官方默认配置。

| 动作 | 绑定 | Xbox | PlayStation |
| --- | --- | --- | --- |
| 普攻 / 重击 | west | X / 长按 X | □ / 长按 □ |
| 共鸣技能 | north | Y | △ |
| 共鸣解放 | rt | RT | R2 |
| 声骸 | lb+west | LB + X | L1 + □ |
| 闪避 | rb | RB | R1 |
| 跳跃 | south | A | × |
| 切 1 / 2 / 3 号位 | up / right / down | 十字键 ↑ / → / ↓ | 十字键 ↑ / → / ↓ |
| 协奏 / 手动确认 | 空 | 保持原协奏语义 / 手动继续 | 同左 |

## 共享接口草案

本地设置存放在 inputFollow.gamepad 下。沿用 inputFollow.enabled 总开关及现有重击阈值、输入缓冲设置。初始值如下。

```json
{
  "source": "keyboard",
  "legend": "auto",
  "device": "auto",
  "press": 0.30,
  "release": 0.15,
  "chordMs": 80,
  "bindings": {
    "normal": "west", "heavy": "west", "resonance": "north",
    "ultimate": "rt", "echo": "lb+west", "dodge": "rb", "jump": "south",
    "switch": ["up","right","down"], "assist": "", "note": ""
  }
}
```

- source 可选 keyboard、gamepad、auto、mixed。auto 在开始时选定可用输入源并锁定本轮。mixed 才同时消费两路，按同动作、相近时间、不同来源去重，保留同设备合法连按。legend 可选 auto、xbox、playstation，独立于输入源。device 存 auto 或非唯一的设备类别偏好，手选设备的 sessionId 只在会话内使用。同型号多台不得静默换手柄。
- B 的原始服务提供 list()、start(options, emit)、stop()、dispose()。设备描述为 {sessionId, name, family}，family 为 xbox、playstation 或 unknown。事件为 {type, sessionId, at, code?, value?, devices?}，type 为 devices、down、up、disconnect 或 unavailable，at 为单调毫秒。只在测试面板按需增加限频 analog 事件。扳机归一至 0–1，0 ≤ release < press ≤ 1。禁止将指针、原始设备路径或序列号发给前端。
- 主 Agent 在 CSP-5 做组合识别与跨来源去重，再向 E 的录制适配器提供 {type, action, slot?, at, pressId}。type 为 down、up 或 cancel，pressId 配对同一次按放，at 保留原始单调毫秒。切人使用 action 为 switch 且 slot 为 1–3。普攻重击同键时发送 normal 的按放，由 Recorder 按真实时长判定，独立重击键发送 heavy。断开或取消仅清理未完成的按压。
- 主 Agent 在 CSP-5 提供可注入的 UI 适配器 getState()、save(patch)、selectDevice(sessionId)、startTest()、stopTest()、subscribe(fn)。前五项返回 Promise，subscribe 同步返回取消订阅函数。状态包括 settings、devices、selectedId、available、reason、testing、pressed、triggers。仅在测试面板打开时流式推送最后两项。
- 主 Agent 为快照中的当前、历史、下一步与跨轮预告提供可选的 step.pad = {family, binding, hold}。family 解析为 xbox 或 playstation，binding 使用上述位置码，hold 为布尔值。无手柄提示就省略 pad 并复用键鼠显示。A 暴露 window.GamepadGlyphs.render(pad) 和 label(pad)，分别返回安全 SVG 片段与纯文本，非法输入返回空串。D、E 不各自翻译动作。该字段仅存在于显示模型。
- 设备偏好与按键映射留在本机。保持 .wwaxis v4、分享 v3、键鼠白名单和原始 input / inputs 不变。自定义键鼠步骤若无法推断手柄语义，明确显示原键位或手动确认，保留 F10 和可点击的继续入口。按队伍当下槽位解析切人。形态变体、共鸣模态均不改变基础动作。禁止把 pad 位置码冒充键鼠键写进存档。

## 主 Agent 接口与验收责任

1. CSP-5 复核 desktop/runtime-controller.js 中键鼠钩子可用性、syncMonitor 与录制互斥。手柄独立判定，不因 uiohook 缺失禁用。只在待触发、跟练、录制或明确的设置测试期间采样。禁用、停止和退出清理。测试模式不推进或写录制。主进程验证 IPC 来源与数据，不放开沙箱或内容安全策略。
2. 主进程将位置码解析为逻辑动作，再复用 AxisRuntime 判断。组合优先，修饰键先按可跨 80ms 保持，主键先按时只对有歧义的键等待组合窗口。组合锁定到释放，颠倒释放顺序不能多触发。重击按首次按下时间计算，短按不推进重击，连续普通攻击必须有新边沿。暂停、断连、换设备、切输入源清空 held、pending、recent 和延迟任务。断连暂停在原步骤，重连先采基线，用户确认后继续。后端不可用时提供键鼠或安全计时选择。
3. CSP-8 串行执行新单测、Electron 集成与 npm.cmd run verify，检查 200 步、前后台切换、双窗 5 分钟、反复启停 30 次、CPU、私有内存与工作集，对比同机同刷新率基线。保留现有性能门槛。检查没有手柄时不开高频轮询、无重复监听、无原始输入落盘。核验安装版和便携版的 DLL、解包模块、许可证、离线运行、旧设置迁移及缺库降级。现有 H2 产物不含此功能。
4. CSP-9 至少记录 Xbox 与 PS 实际型号、连接方式、有无 Steam Input、游戏版本、前台游戏及悬浮窗锁定状态。在游戏内逐项验证切人、短按、重击、组合、扳机、失焦、拔插与多设备。不可用的组合写明限制。仅完成虚拟设备验证不能宣称全手柄支持。


## CSP-6 主 Agent 验收

- 已接入公共英文词条和统一测试入口。手柄断开后保留当前步骤，重新连接后由用户继续。暂停期间不持续轮询。改用键鼠或计时继续时不再误报手柄恢复。
- 复核了[完整滑轨](CSP-6-evidence/xbox-track-combo-hold-980x200.png)、[聚焦](CSP-6-evidence/ps-focus-562x115.png)和[极简](CSP-6-evidence/xbox-mini-combo-562x115.png)。手柄悬浮窗单测 27/27、集成 47/47，原悬浮窗 247/247、跟练 31/31，运行时单测 36/36、集成 27/27。
- 编辑器启动仅读取显示设置，不主动启动 SDL 探测。编辑器集成 45/45，lint、模块契约和结构预算通过。当时依赖图 3/4，录制模块接线已在 CSP-7 完成。全量 verify、性能、打包和真实设备游戏内验证留待后续阶段。

## CSP-7 主 Agent 验收

- 编辑器在保存设置、重新检测和选择设备后接收显示状态。已复核[窄窗截图](CSP-7-handoff/gamepad-editor-820x560.png)。本轮保留技能栏原键鼠提示，未增加可选的技能栏及详情栏手柄区域。
- 录制经同一手柄控制器解析，混合源按动作去重。断连清理未完成的按压，保留已确认的步骤。纯手柄模式仍允许 F9 停止，没有键鼠监听时使用悬浮窗停止。动作使用单调时钟，悬浮窗用系统时间显示录制时长。
- 正式 Electron 主窗口经 preload 和 IPC 录制模拟设备的共鸣技能，验证返回逻辑动作且停止后无轮询。手柄运行时单测 61/61、集成 31/31，手柄录制 114/114，原录制 95/95，编辑器 45/45，基础单测 165/165，分享 47/47。
- 修复时间轴初次局部更新未清理旧冷却警告，原按键谱与警告测试 48/48。依赖图 4/4，契约 19/19，结构 7/7，lint 通过。后续全量验证见 [CSP-8](CSP-8.md)，CSP-9 实体手柄跟练待测。
