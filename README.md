# 🎐 鸣潮可视化排轴器

> 《鸣潮》排轴工具：纯前端零运行时依赖，可选本地后端 + Electron 桌面 exe，把角色循环拖成看得见的轴。

**[功能一览](#功能一览) · [鸣潮机制速查](#鸣潮机制速查) · [开发说明](#开发说明)**

> **1.0.2 新增**：悬浮窗快捷键自定义（F7 / F6 / F5，可改键 / 清空禁用）、缩放后 4 条滑杆不丢失、动作栏空白处可拖动窗口、锁定后隐藏全部悬浮窗常驻控制、背景全透明且锁定时只保留技能轨道、悬停 1 秒显示解锁锁头、下一步指引增强（下一步卡片属性色描边与卡片间向右小三角指向、指针上下双箭头、指针与键帽按当前卡片动态贴合）；悬浮窗视觉优化（字体与字号 token、顶栏 / 状态条局部 scrim、当前键帽放大、缩小态下一步键帽、极简布局改为头像 + 按键图标）、默认音乐弹窗风悬浮窗皮肤（`overlay/skin.css` 提供 `--ov-*` 视觉变量，与 `overlay.css` 结构层分离）与玩家自定义外观预留（字号 / 强调色 / HUD 色 / 卡片尺寸）；设置页重组（悬浮窗 + 快捷键合并、数据备份 + 角色数据包合并为「数据」、播放模式 / 轴覆盖 / 播放行为合并为「播放与跟随」）；《角色数据》4.0 全量对齐（61 名角色 / 118 支配队 / E·R CD 校正 / 共鸣技能机制行）；全英文界面与中英分字体排版（中文 MiSans / 英文 Segoe UI）；修复英文角色栏分类切换被分隔线裁切、英文启动时 `<html lang>` 未同步。1.0.1 的 `.wwaxis` v4、中英切换、设置备份、角色包、每队一份轴、操作录制、性能预算继续保留。
>
> **1.0.2 维护更新（2026-12-14）**：Electron 31 → 45、electron-builder 24 → 26；本地后端增加 Host / Origin 同源校验、静态资源白名单、CSP 等安全响应头；头像压缩到 128×128；性能基准隔离 userData；内存优化（长轴窗口化 + 头像懒加载 + DOM 精简）使本地内存中位数约 224MB（GC 后稳态，优化前 246–249MB），本地 250MB / CI 280MB 预算保持（预算口径 = 主进程 Browser + 渲染进程 Tab 的工作集，性能报告另列 GPU / Utility / 其他进程与全部进程总工作集，不代表整个应用的总占用）；分享链接升级 v3（保留 v4 变量 / 条件 / 循环轮数 / 步骤时长等字段），界面动态 HTML 统一转义并启用 CSP，桌面端新增 IPC 来源校验 / 导航拦截 / 更新地址 HTTPS 校验；新增与更新相关单测、集成测试，全量 **1605 项测试通过**；悬浮窗默认皮肤升级为音乐弹窗风（`overlay/skin.css` 设计变量 + 少量装饰覆盖，`data-skin` 可切换）；2026-12-15 完成全项目逻辑、结构与内存审计，修复录制并发、跨窗口同步、备份回滚与资源释放问题；随后完成发布前工程化：保存状态真实反馈与失败提示、保存 / 导入事务回滚、重复自动保存去重，新增 ESLint / c8 覆盖率门槛 / 依赖图单测并接入 CI，拆分 `runtime-controller` / IPC 注册 / 配队评分逻辑，`desktop/main.js` 降至 85 有效行。

---

## 快速上手

### 直接使用

双击 `index.html`，浏览器打开即可。推荐 Chrome / Edge。

### 部署（可选）

纯静态文件，可以用任意方式托管：

```bash
# 方式一：GitHub Pages (最简单)
# 把整个仓库推到 GitHub，Settings → Pages → 选 main 分支 / 根目录

# 方式二：本地起个静态服务预览
npx serve .
```

### 后端模式（轴库走服务端）

```bash
node server/server.js
# → http://127.0.0.1:3789
```

零第三方依赖，只监听 `127.0.0.1`，且只接受同机页面（`127.0.0.1` / `localhost` / `file://`）访问，
跨站页面会被拒绝。打开页面后工具栏会显示「● 后端已连接」，
轴库保存/删除、6 位分享码改走服务端（数据存 `server/data/store.json`）。

| 接口 | 说明 |
|------|------|
| `GET /api/health` | 健康检查 |
| `GET /api/axes` | 轴库列表 |
| `POST /api/axes` | 保存轴 `{name, team, startupSteps, loopSteps, settings?}` |
| `DELETE /api/axes/:id` | 删除轴 |
| `POST /api/shares` | 生成 6 位分享码 |
| `GET /api/shares/:code` | 读取分享码 |

后端未启动时前端自动回退 localStorage，**纯静态用法完全不受影响**。

### 桌面 exe（Electron）

```bash
npm install
npm start            # 开发运行（内嵌后端 + 悬浮置顶窗口）
npm run dist         # 打包免安装 exe → dist/WWAxis-1.0.2-portable.exe
npm run dist:setup   # 打包安装版 → dist/WWAxis-1.0.2-setup.exe
```

> 自动更新依赖可选包 `electron-updater`，`npm install` 会一并安装；开发模式（`npm start`）只做手动版本检查，
> 自动检查 / 下载 / 重启安装在打包后的安装版中生效。未签名包可能被 SmartScreen 拦截。
> 更新源使用设置里的「更新清单地址」所在目录，需同时托管 `latest.yml` 与安装包（electron-updater generic 源）。

若 `npm install` 下载 Electron 二进制失败（国内网络常见），先设置镜像再重试：

```bash
# PowerShell
$env:ELECTRON_MIRROR="https://npmmirror.com/mirrors/electron/"
$env:ELECTRON_BUILDER_BINARIES_MIRROR="https://npmmirror.com/mirrors/electron-builder-binaries/"
npm install
```

构建产物：`dist/WWAxis-1.0.2-portable.exe`（约 104 MB）与 `dist/WWAxis-1.0.2-setup.exe`（约 114 MB）。
当前产物**未做代码签名**，首次运行可能出现“未知发布者”提示；分发时请附 SHA256 校验值。
exe 使用默认 Electron 图标。

安全设计：只做窗口级 `alwaysOnTop` 展示；不注入、不读游戏进程；
仅在悬浮窗可见时注册播放 / 锁定 / 临时隐藏快捷键，隐藏、关闭或退出应用立即注销；
渲染层开启 `contextIsolation + sandbox`。

---

## 功能一览

### 核心功能

| 功能 | 说明 |
|------|------|
| **多队伍编成** | 队伍栏最左侧可直接改队名；「📋 队伍列表」一键切换已保存编队；「🗂 队伍编成」最多保存 30 只队伍，每队可命名、编辑 3 个角色槽（全部角色搜索选择）；**每只队伍独立保存一份轴**，切换队伍会自动换轴，新建队伍从空轴开始；顶栏轴名显示当前队伍名且只读 |
| **主页概览** | 左侧导航「主页」用四张统计卡展示轴名 / 队伍 / 双段步骤 / 总时长（宽窗四列、窄窗 2×2），快捷入口「进入编辑轴 / 显示悬浮窗 / 悬浮设置」；空轴也能直接打开悬浮设置 |
| **全屏轴编辑面板** | 队伍栏右侧「🎛 编辑轴」打开与主窗口同大的面板：左侧是队伍角色 + 9 个动作图标（切换/共鸣/声骸/协奏/解放/普攻/重击/闪避/跳跃），点=追加、拖=插入；中间启动轴在上、循环轴在下；**左右模块之间的分隔条可拖动**（悬停显示左右拖动光标，双击恢复默认宽度，宽度自动记忆）；顶栏只保留「队伍列表 / 记录操作 / 更多」，更多里放保存队伍轴、添加注释与清空轴；目标轴长直接输入，轴内容自动保存；右上角 – / □ 控制应用窗口，✕ 只关闭面板（Esc 同样关闭） |
| **操作录制** | 轴编辑面板「记录操作」：先提示把游戏队伍配成与当前 1/2/3 号位一致，选择起始号位或等待首次按键；悬浮窗录制面板自带深色底板并实时显示当前角色 / 步数 / 最近操作，按 E / Q / R / 鼠标左键 / 右键 / Shift / 空格记录操作、按 1/2/3 切人继续记录；停止可点悬浮窗按钮或按 **F9**；停止后自动生成轴并打开轴编辑面板，可用「从所选拆分 / 从该步拆分」把启动轴从任意一步拆到循环轴 |
| **保存队伍轴** | 队伍栏「保存队伍轴」按当前队伍名生成 `.wwaxis` 保存到本机轴文件目录；已有同名文件时会提示「已拥有当前队伍的轴文件，是否替换」 |
| **轴文件管理** | 「轴文件管理」页列出本机 `.wwaxis`，支持保存当前轴 / 添加 / 删除 / 打开文件夹；**目录可自定义**（更改目录 / 恢复默认目录），切换后保存、导入、删除与悬浮窗切轴全部跟随新目录，已有文件不自动迁移 |
| **编辑轴页三栏** | 左侧角色栏 / 中间排轴 / 右侧详情之间的两条分隔线都能拖动（悬停变左右拖动光标并出现竖线把手，双击恢复默认宽度，←/→ 微调，宽度本地记忆）；窗口变窄时自动钳制，保证中间排轴区最小可用宽度 |
| **队伍选择** | 固定 3 人；队伍栏是排轴区上方的独立卡片，把角色头像拖到卡片内任意位置会按顺序补进空位（也可精确拖到 1 / 2 / 3 号槽位）；长按已满槽位再拖到另一槽位可交换两人位置，点击槽位移出 |
| **分类折叠** | 侧边栏顶部可切换「属性 / 星级 / 武器」三种分类维度；分类默认收起，折叠状态自动记忆；角色名用衬线展示字体突出、武器用无衬线小字，五星 / 四星为自绘星形渐变徽章；属性 / 武器分组图标随主题在「深色白底浅色图标」与「浅色黑底原版图标」间切换，自定义主题按明暗模式跟随 |
| **主题** | 默认明亮主题；内置薄雾 / 薄荷 / 晨曦 / 樱雾 / 石墨 / 深夜 6 套预设，支持自定义底色与强调色 |
| **分级动作栏** | 一级直出「保存为轴」「显示悬浮窗」「悬浮设置」「轴库」四个按钮；队伍编成 / 配队推荐 / 生成推荐轴 / 清空队伍收进「队伍」下拉，导入导出 / 分享 / 清空轴收进「文件」下拉；顶栏与内容区同色融合 |
| **搜索 / 筛选 / Tooltip** | 顶部搜索框按名字实时检索（支持 Esc 清空、✕ 一键清空）；按主C / 副C / 辅助 / 治疗、武器、稀有度过滤（筛选栏可收起，带条件数量角标）；悬停角色查看机制 / 体系与备注 |
| **使用提示** | 常驻右侧面板底部，与当前步骤 / 机制 / 警告用分隔线分区，不占侧栏空间 |
| **角色详情 / 分组** | 点击角色查看普攻 / 重击 / 共鸣技能 / 声骸技能 / 协奏 / 共鸣解放等图标，一键加入轴；支持属性 / 星级 / 武器分类浏览 |
| **拖拽排轴** | 技能卡片拖到轴插槽；轴内步骤可重排；双击删除；可跨启动段 / 循环段拖动 |
| **双段轴** | **启动轴 ×1** 只打第一遍，**循环轴 ↻** 反复播放；两段分别编辑、分别统计时长，旧单段轴自动视为循环轴 |
| **三种步骤类型** | `技能` / `角色切换` / `注释`，switch 步骤标记切人 |
| **鼠标切人** | 可选开启：点击游戏队伍栏 1/2/3 号位等价于按对应切人键，只读坐标，不注入游戏 |
| **时间轴模式** | 扁平/时间轴双视图，步骤宽度按耗时计算，带秒数刻度；每张卡片右侧的耗时徽章可点击单独改本步时长（0.1–60s），也可右键「耗时」修改 |
| **机制模拟** | 每步显示效应层数、`💥满层触发`、`✅满变奏 / ⚠️未满` |
| **轴级警告** | 震谐+集谐互斥、非满变奏切人、切入同奏角色提示 |
| **自动保存** | 节流 500ms 写入 localStorage，刷新不丢进度 |
| **轴库管理** | 本地 localStorage 或后端服务端保存 / 载入 / 删除 |
| **分享** | 离线生成哈希链接；后端在线生成 6 位分享码 |
| **导出** | 导出 `.txt` 文本 / Canvas 生成 PNG 长图 / `.wwaxis` 轴文件 |
| **轴文件导入导出** | 每条轴一个 `.wwaxis`（JSON）；支持拖入文件、选择文件、粘贴 JSON；导入自动校验并补默认键位，v1–v3 文件与旧分享链接自动升级为双段 v4；可降级导出 v3 兼容文件 |
| **轴库操作** | 每条轴可「载入」「🪟 悬浮窗」「导出」「删除」；桌面端使用原生保存/打开对话框 |
| **配队推荐** | 优先读社区配队库（118 支，T0–T3）：已选 1–2 人时直接推荐能成队的第三位，空队伍按最佳队伍给初始排序；再叠加延奏增伤、伤害画像、定位互补、异常覆盖、震谐/集谐/同奏/骇破联动评分，附理由标签；**点击队伍栏空槽位也可直接打开推荐，并按当前队伍成员补位** |
| **生成推荐轴** | 本地规则一键生成「启动轴 ×1 + 循环轴 ↻」，并用 `Simulator` 保证两段总时长 ≤ 30 秒：切先手 → **声骸技能** → 共鸣技能 → 共鸣解放 → 按角色主要输出方式补站场 → 延奏切人，收尾回到输出核心 |
| **透明悬浮窗** | 工具栏「🪟 显示/隐藏悬浮窗」一键切换；一体化面板（顶栏阶段 + 轨道 + 底部状态浮层），**不画外框、无内边距**（面板直接贴满窗口，避免明亮背景下出现淡色方框），底部**无边界条**（状态文字直接浮在面板底部，无文案时隐藏）；**音乐弹窗风默认皮肤**（深蓝玻璃面板 / 圆角卡片 / 药丸阶段徽标 / 向右小三角连接 / 短条指针；`overlay.css` 为结构层、`overlay/skin.css` 为默认皮肤与 `--ov-*` 视觉变量层），左上角队伍名 12.5px 半粗体 + 阴影，编辑态右上角提供眼睛 / **缩小** / 锁头 / 关闭四个线性图标；打开默认处于**可调态**（可拖动、可调参），点锁头 / 主窗口「锁定悬浮窗」后鼠标穿透并隐藏全部常驻控制；锁定态鼠标在悬浮窗上停留 1 秒显示独立解锁锁头（点击或按锁定快捷键解锁），移出后锁头隐藏并恢复穿透；背景滑杆作用于整个面板且最低档**完全透明**，背景全透明且锁定时顶栏与底部状态条也隐藏、只保留技能轨道，内容 / 指针透明度最低也可到 0，支持**拉动窗口边缘整体缩放**（980:200，顶栏 / 编辑栏 / 卡片 / 状态浮层一起缩放，编辑栏不再放缩放滑杆，4 条透明度 / 指针滑杆始终可见）与位置 / 尺寸记忆；**缩小时后只保留顶栏并显示下一步键帽**，再次点击即可恢复；顶栏与底部状态条带局部 scrim，亮场景（雪地 / 天空）下文字仍清晰；可关闭轨道动画、隐藏角色名 |
| **悬浮窗指针** | 上下短条指针（不画竖线，避免遮挡卡片文字；默认皮肤渲染为圆角短条，各带一个朝向卡片的箭头）+ 轨道自动对齐，上一步/下一步切换时短条脉冲提示、按错抖动；**指针与当前卡片光圈跟随角色属性色，声骸技能用默认白色**；下一步卡片带属性色描边 / 发光；当前键帽标签 24px 贴在上方短条右侧，指针上下短条 / 键帽标签 / 倒计时环按当前卡片纵向位置动态定位，锁定 / 透明背景隐藏顶栏 / 切布局后仍贴合卡片；缩小态顶栏也常驻下一步键帽；卡片间距拉开，相邻卡片之间用向右小三角指向下一步，小三角跟随主题强调色并带深色描边与辉光，按间距居中、启动 / 循环分界前后都有小三角，整条链路等距连续；启动段与循环段之间有分界标识（透明背景时用文字阴影，不出现深色底块） |
| **悬浮窗播放** | 开始 / 暂停 / 循环按钮在悬浮窗编辑栏内；3-2-1 倒计时后先走启动轴（只走一次），结束无缝进入循环轴并只在循环轴内循环；循环轴一轮结束后**立即回到循环轴第 1 步继续**（设置里可勾选「先 3 秒倒计时」），手动「下一步」在末步也会回到第 1 步；**按悬浮窗快捷键开始 / 暂停、锁定 / 解锁与临时隐藏（默认 F7 / F6 / F5，可在设置里改成 F1–F24 或带 Ctrl / Alt / Shift 的组合键，清空 = 禁用；编辑栏播放按钮与右上角眼睛 / 锁头直接显示当前键位）**（仅悬浮窗可见时生效）。默认**识别键鼠**，按 E（共鸣技能）/ Q（声骸技能）/ R（共鸣解放）/ 左键 / 1-3（切人）等只读按键推进，按错抖动提示；动作栏「悬浮窗」组可一键切换到安全计时（按步骤耗时推进） |
| **键位与手感（P3）** | 设置里点击捕获自定义键位，悬浮窗键帽实时跟随；重击由长按普攻派生（默认 0.3s，按住不放自动接续），提前按键有 200ms 预输入；**通用「闪避」动作默认 Shift 或鼠标右键**（任一命中即推进，不叠异常层数，默认 0.3s）、**通用「跳跃」动作默认空格**（默认 0.3s，不叠异常层数），每个角色都有闪避 / 跳跃卡片；每个步骤可在右侧详情单独改按键（↺ 跟随默认）、添加最多 3 个容错键（键盘 / 鼠标键）、一键改为 F10 手动确认并填写提示（悬浮窗等待时显示）；超时推进 / 按错反馈（提示 / 宽松 / 忽略并继续）既可全局也可按轴覆盖（随 `.wwaxis` 保存）；临时隐藏走悬浮窗快捷键（默认 F5，可改键 / 清空禁用），或点悬浮窗 👁 按钮随时压低内容 |
| **机制面板** | 6 效应覆盖网格 / 偏谐互斥 / 同奏 / 骇破 / 变奏提示 |

### 支持的鸣潮机制

- **6 种异常效应（DoT）**：光噪 / 风蚀 / 电磁 / 聚爆 / 霜渐 / 虚湮；只有能造成对应效应伤害的角色才会叠层——光噪：菲比 / 漂泊者·衍射 / 赞妮，风蚀：卡提希娅 / 夏空 / 漂泊者·气动，电磁：心 / 卜灵 / 漂泊者·导电，聚爆：爱弥斯 / 达妮娅，霜渐：绯雪 / 洛瑟菈，虚湮：秧秧·玄翎 / 千咲（`ANOMALY_APPLIERS`），其余同属性角色只算属性直伤；维里奈只提供治疗 / 增伤，不施加光噪；千咲 / 夏空需先开大才会施加对应效应（大招前技能与开大步骤本身不叠层）；夏空 / 绯雪 / 穗穗的跨属性或层数上限能力记在 `systems` 中
- **偏谐机制**：震谐（群体）与 集谐（单体）互斥
- **同奏机制**：心 / 锁暝 共鸣解放后获得同奏状态 → 切人接替角色响应同奏
- **骇破标记**：露西 / 丽贝卡 联动体系
- **变奏条**：切人时满变奏 → 协奏技能威力大幅加强

### 角色数据

**61 个角色**（49 五星 + 12 四星，对齐《角色数据》4.0 档案），每个包含：

```javascript
{
  id: 'yinlin',               // 唯一 ID
  name: '吟霖',               // 中文名
  rarity: 5,                  // 5 或 4
  element: 'electro',         // aero/electro/fusion/glacio/havoc/spectro
  weapon: 'instrument',       // longblade长刃/sword迅刀/pistol佩枪/gauntlet臂铠/instrument音感仪
  role: 'output',             // output / buffer（旧二元定位）
  roles: ['main', 'sub'],     // 可选：main主C / sub副C / support辅助 / healer治疗
  aliases: ['别名'],           // 可选：搜索别名
  systems: ['聚爆'],           // 可选：特殊体系（与 marks 合并为 systemTags）
  marks: ['电磁'],             // 机制标记
  notes: ['副C', '协同攻击'],   // 特殊说明
  resonanceCd: 12,            // 可选：共鸣技能 E 冷却（统一在 CHARACTER_CD_ROWS）
  ultimateCd: 25,             // 可选：共鸣解放 R 冷却
  rotation: { /* ... */ },    // 能量需求 / 技能冷却
  skills: { /* ... */ },      // 技能摘要
  kit: {                      // 机制摘要（见下）
    resonance: '共鸣技能 · 双形态 / 解放后变招',
    lib: '共鸣解放名称 · 持续 · CD',
    outro: '延奏技能 · 增益对象与数值 · 时长',
    core: '核心机制一句话'
  }
}
```

`kit` 的 61 条数据集中在 [`data/character-kits.js`](data/character-kits.js)：解放 / 延奏 / 核心用行数组 `[id, lib, outro, core]` 维护，共鸣技能单独维护在 `CHARACTER_RESONANCE`（双形态与解放后变招写在同一行），文件末尾合并为 `{ resonance, lib, outro, core }`；角色详情「机制」区块直接读取；文档未给出明确数值的字段保留原文并标注「页面未标注」。

配队库在 [`data/teams.js`](data/teams.js)，以 `[队伍名, 梯队, 适配度, [成员 id ×3]]` 维护；`js/team-library.js` 负责查询与补位。角色数据改完后运行 `npm run data:pack` 重新生成内置角色包，`npm run test:unit:pack-sync` 会检查两边是否一致。

全部角色的属性 / 星级 / 武器 / 定位 / 机制汇总见 [`角色数据.md`](角色数据.md)（自动生成，方便对照修改）。

数据来源整理自社区攻略，欢迎 PR 补充 / 修正。

---

## 鸣潮机制速查

### 异常效应（DoT Debuff）

| 效应 | 属性 | 直接伤害 | 最高层数 | 特殊机制 |
|------|------|----------|----------|----------|
| **光噪** | 衍射 | ✅ | 10 | 定时触发并消耗 1 层 |
| **风蚀** | 气动 | ✅ | 3 | 直接造成伤害，无额外效果 |
| **电磁** | 导电 | ✅ | 10 | 伤害时消耗一半层数；满层再叠 → 电磁爆发 |
| **聚爆** | 热熔 | ✅ | 10 | 满层时爆炸 → 范围伤害 |
| **霜渐** | 冷凝 | ✅ | 10 | 随层数增加减速，满层冻结 |
| **虚湮** | 湮灭 | ❌ | 3 | 唯一不造成直接伤害；每层降低敌人防御 |

### 偏谐机制（震谐 / 集谐 互斥）

| 分支 | 偏移标记 | 干涉触发 | 干涉效果 | 适用 |
|------|----------|----------|----------|------|
| **震谐** | 震谐·偏移 | 谐度破坏 | 范围震荡追加攻击 | 群体清杂 |
| **集谐** | 集谐·偏移 | 谐度破坏 | 单体爆发 + 全队增益 | BOSS 单体 |

> ⚠️ 同一敌人身上只能存在其中一种偏移标记。

### 同奏机制

心 / 锁暝 共鸣解放后获得 **同奏状态** → 持续数秒内切人 → 接替角色"响应同奏" → 全队叠加同奏增益（提升最终伤害）。

### 变奏条

角色在场时积攒变奏值 → 切人时如果变奏条已满 → 新上场角色的 **协奏技能威力大幅加强**。输出角色依赖满变奏切人打高爆发。

### 协奏技能

不是手动按键——**切人后自动释放**，可以给队友充能。循环里切角色的同时就在触发协奏，这是鸣潮和终末地最大的不同点之一。

---

## 技术架构

```
wuthering-waves-axis/
├── index.html           主入口
├── LICENSE              代码 MIT 许可证
├── NOTICE               素材版权与授权范围说明
├── DISCLAIMER.md        非官方、商标、使用风险与责任限制
├── THIRD_PARTY_NOTICES.md 第三方依赖与字体许可证说明
├── changelogs/          分版本更新记录 (0.1.0 / 0.1.1 / 1.0.0 / 1.0.1 / 1.0.2，索引见 README)
├── package.json         Electron / electron-builder 配置
├── data/                 # 数据层 (按职责拆分)
│   ├── constants.js      # 标签 / 颜色 / 排序 / 素材路径
│   ├── mechanics.js      # 6 异常效应 + 偏谐 + 同奏
│   ├── characters.js     # 61 角色原始数据 + CHARACTER_META（版本 / 梯队 / 定位）
│   ├── character-kits.js # 61 角色机制摘要（解放 / 延奏 / 核心）
│   ├── i18n-en.js        # 英文角色名 / 备注 / 机制 / 技能摘要
│   ├── i18n-en-base.js   # 英文界面基础文案
│   └── character-index.js# 默认值补全 + getChar 查询
├── css/style.css        主题变量 + 6 属性配色 + 组件样式
├── assets/
│   ├── avatars/         61 个角色头像 (128px)
│   ├── skills/          61 套技能目录 (普攻 / E / 协奏 / 解放 / 回路 / 延奏 / 固有)
│   └── icons/           属性 / 武器 / 动作三类图标 (elements / weapons PNG + actions SVG)
├── server/
│   ├── server.js        零依赖 Node 后端 (静态托管 + REST API)
│   └── data/store.json  轴库 / 分享码落盘 (运行时生成)
├── desktop/
│   ├── main.js          Electron 主进程 (内嵌后端 + 启动装配)
│   ├── runtime-controller.js 输入跟随 / 鼠标切人 / 运行时控制与监听生命周期
│   ├── ipc/             IPC 分组（register-all.js 来源校验与注册；axis-files/ 子模块）
│   ├── window-manager.js 主窗口 + 透明悬浮窗 (置顶/穿透/按显示器比例记忆)
│   ├── axis-runtime.js   双段播放状态机 + 按键匹配 + 鼠标队伍栏切人 (纯 Node 可测)
│   ├── input-monitor.js  键鼠只读监听 (uiohook-napi, 带坐标, 失败自动降级)
│   ├── team-slot.js      队伍栏点击 → 1/2/3 号位识别 (纯逻辑可测)
│   ├── overlay-position.js 多屏 / DPI 位置比例计算 (纯逻辑可测)
│   ├── settings.js      悬浮窗外观 / 键位 / 播放行为 / 输入跟随 / 更新配置持久化 (userData/overlay-settings.json)
│   ├── updater.js       版本检查（update.json 清单 / 版本比较 / 地址过滤，纯 Node 可测）
│   ├── main-preload.js  主窗口安全桥接
│   └── overlay-preload.js 悬浮窗安全桥接
├── overlay/
│   ├── overlay.html     一体化悬浮窗页面（顶栏 / 编辑栏 / 双段轨道 / 状态条）
│   ├── overlay.css      结构层（面板 / 分层透明 / 双段分界 / 指针与连接点布局）
│   ├── skin.css         皮肤层（默认音乐弹窗风与 --ov-* 视觉变量）
│   ├── core.js          悬浮窗共享状态 / DOM / 双段归一化 / 缩放
│   ├── render.js        步骤卡片与轨道增量渲染
│   ├── pointer.js       短条指针 / 键帽标签 / 对齐
│   ├── play.js          本地预览 / 状态机桥接 / 状态条 / 提示音
│   ├── edit-bar.js      编辑栏 / 锁定 / 临时隐藏 / 布局与切轴
│   └── overlay.js       启动装配 + 双段本地预览
└── js/
    ├── axis-file.js      .wwaxis v4 / 校验 / 默认键位 / v1-v3 迁移 / 降级导出
    ├── main.js           应用装配（启动 / 轴名 / 草稿 / 事件总线，约 625 行）
    ├── app-shell.js      应用外壳（DOM 缓存 / Toast / 状态栏 / 弹窗 / 首次引导 / Esc）
    ├── app-team-bar.js   队伍栏（3 槽渲染 / 拖入 / 长按换位 / 点击移出 / 清空）
    ├── app-step-panel.js 右侧详情面板（步骤详情 / 单步按键捕获 / 轴级警告）
    ├── app-overlay-bridge.js 悬浮窗桥接（显示隐藏 / 轴推送 / 播放模式）
    ├── app-axis-editor.js 全屏轴编辑面板（队伍技能拖拽 / 双段时间轴 / 轴长设置）
    ├── app-recorder.js   操作录制入口（配队确认 / 起始角色 / 悬浮窗录制 / 生成轴）
    ├── app-teams.js    队伍编成与切换（最多 30 队：命名 / 编辑角色 / 保存 / 每队一份轴）
    ├── team-axis.js     队伍轴快照与 localStorage 存档（纯逻辑可测：切换 / 新建 / 空轴判定）
    ├── app-collapse.js  设置页分区折叠（点击标题展开 / 收起 + 状态记忆）
    ├── select-enhance.js 主题化下拉（包装原生 select，菜单跟随主题）
    ├── app-files.js      轴文件管理（本机 .wwaxis 目录：列目录 / 更改目录 / 删除 / 添加 / 导入 / 保存队伍轴）
    ├── theme.js          主题（预设 + 派生配色 + 自定义色，head 内同步应用）
    ├── app-roster.js     角色列表 / 属性与星级折叠分类 / 详情 / 分组 / 技能面板
    ├── app-update.js     版本检查分区（当前版本 / 手动检查 / 新版本提示）
    ├── app-settings.js   设置页（主题 / 悬浮窗 / 播放模式 / 键位 / 播放行为 / 轴级覆盖）
    ├── app-axis-io.js    保存 / 轴库 / 导入导出 / 分享
    ├── app-export.js     文本 / PNG 导出
    ├── input-capture.js  键鼠事件 → 轴键名
    ├── timeline.js       双段轴核心 CRUD + 拖拽渲染 + 时间轴模式
    ├── simulator.js      轴执行模拟 (时长 / 变奏条 / 效应层数)
    ├── recommend.js      配队推荐 + 推荐轴生成 (纯逻辑)
    ├── team-library.js   社区配队库查询（按角色 / 梯队 / 组合，前向兼容未实装角色）
    ├── api.js            后端 API 客户端 (离线自动回退)
    ├── storage.js        localStorage 封装 (草稿 / 轴库)
└── share.js          分享链接编解码（双段 v3 / 旧 v2·v1 兼容）
```

### 设计原则

| 原则 | 实现 |
|------|------|
| **零运行时依赖** | 前端不引 Vue/React，后端只用 Node 原生模块 |
| **渐进增强** | 静态打开可用；启动后端解锁服务端轴库/分享码；Electron 解锁悬浮窗 |
| **可离线** | 后端不可达时自动回退 localStorage，不阻塞使用 |
| **数据驱动** | 异常效应表 / 偏谐表 / 同奏表 都是数据，不是硬编码逻辑 |
| **安全合规** | 后端只监听 127.0.0.1，不读游戏内存、不注入进程、不模拟键鼠 |
| **可扩展** | 加新角色只需在 `data/characters.js` 加一条对象，默认值自动补全 |

### 数据层结构

```javascript
// constants
ELEMENT_COLOR / ELEMENT_LABEL / ELEMENT_ORDER
ANOMALY_EFFECTS    // 6 种异常效应表
RESONANCE_BRANCHES // 震谐 / 集谐
CONCERT_SYSTEM     // 同奏

// 角色数组
FIVE_STAR (48 角色)
FOUR_STAR (12 角色)
CHARACTERS (merge + auto-fill)

// helpers
getChar(id) / getByElement(el)
getAnomalyEffect(el) / getEffects(el)
```

### 前端状态管理

不用框架，用简单的 IIFE 模块 + 回调：

```javascript
// Timeline 模块（双段）
Timeline.onChange(({ startupSteps, loopSteps, active }) => { /* 重渲染 */ });
Timeline.appendStep(stepData);          // 追加到当前编辑段
Timeline.getStartupSteps();             // 启动轴 ×1
Timeline.getLoopSteps();                // 循环轴 ↻
Timeline.getAllSteps();                 // 两段合并（模拟 / 导出）
Timeline.setActive('startup' | 'loop'); // 切换编辑段

// Storage 模块
Storage.saveDraft({ startupSteps, loopSteps, team, settings });
Storage.getAxisLib();

// App 模块 (全局入口)
App.toggleChar(charId);
App.init();
```

---

## ACE 反作弊安全

> 鸣潮使用 ACE（Anti-Cheat Expert）反作弊系统。

### ✅ 默认行为

| 维度 | 状态 |
|------|------|
| 运行形态 | 浏览器页面 / Electron 置顶悬浮窗（仅展示） |
| 网络通信 | 默认**零外部请求**（本地后端只监听 127.0.0.1）；仅在设置里配置更新清单（或设置 `WWAXIS_UPDATE_URL`）后，启动检查才会请求该清单地址 |
| 进程交互 | 不读内存 / 不注入 / 不 hook / 不截图识别 |
| 文件系统 | 只读同目录 JS/CSS；轴文件读写在用户选择的路径 |
| UI 自动化 | 没有任何自动操作游戏画面的功能 |
| 全局钩子 | 桌面端默认开启**只读**键鼠监听（识别键鼠模式）；动作栏可切到「安全计时」，此时不注册任何系统级监听 |

### ⚠️ 两种播放模式

动作栏「悬浮窗」组内可直接切换，设置 → 播放模式里也能改：

| 模式 | 行为 | 全局钩子 |
|------|------|----------|
| **识别键鼠**（默认） | 只读监听按键，按游戏操作推进步骤 | 仅播放 / 录制中加载，暂停 / 停止 / 录制结束 / 关闭悬浮窗立即释放 |
| **安全计时** | 不监听任何输入，按轴内步骤时长自动推进 | 不注册 |

识别键鼠模式会加载 `uiohook-napi` 的系统级**只读**钩子：

- 只接收 `keydown / keyup / mousedown / mouseup`，**不拦截、不吞键、不合成输入**
- 原生模块缺失或启动失败会**自动退回安全计时模式**（按步骤时长推进）
- 鸣潮使用 ACE 反作弊，无法保证其对输入监听零误判；请自行评估风险，出现异常立即切到「安全计时」

### ❌ 绝对不要做的事

- 把游戏窗口截图 / OCR 然后自动排轴（可能触发）
- 读取游戏进程内存（必定触发）
- 模拟键鼠操作游戏（必定触发）
- DLL 注入 / Cheat Engine 调试（必定触发）
- 和游戏客户端建立任何本地 socket / pipe 通信（可能触发）

### 💡 安全增强（可选）

如果你想打包成桌面端悬浮窗（Tauri/Electron）：

1. 只做**展示用途**——窗口常驻显示你的排轴方案
2. 不要读取其他进程的窗口 / 内存
3. 想彻底规避键鼠相关风险时，把播放模式切到「安全计时」：不安装任何钩子
4. 使用默认的「识别键鼠」模式即表示接受「系统级只读钩子可能被反作弊误判」的风险，
   不要把只读监听扩展成拦截、重映射或模拟输入

---

## 开发说明

### 本地调试

```bash
# 只需要打开 index.html 就行（推荐用 VSCode Live Server 插件）

# 手动校验 JS 语法
node --check data/constants.js
node --check data/mechanics.js
node --check data/characters.js
node --check data/character-kits.js
node --check data/character-index.js
node --check js/theme.js
node --check js/main.js
# ...
```

### 测试

```bash
npm test              # 单测 + Electron 集成测试（合计 1605 项）
npm run test:report   # 运行全量测试并写入 test-output-<时间戳>.txt（发布记录从当前代码生成）
npm run lint          # ESLint（js / overlay / desktop / server / tests / tools）
npm run test:coverage # c8 单测覆盖率门槛（lines/statements/functions ≥80%，branches ≥70%）
npm run verify        # lint + coverage + 全量测试 + 性能预算
npm run test:perf     # 性能预算（首屏 / 200 步滚动帧率 / 主进程+渲染进程内存；本地 250MB，CI 280MB；报告另列 GPU / Utility / 全部进程）
npm run data:pack     # 由 data/characters.js 生成内置角色包（改角色数据后运行）
npm run test:unit     # 轴文件单测（137 项，不需要 GUI）
npm run test:unit:runtime  # 状态机单测（194 项，含双段播放 / P3 键位 / 长按派生 / 预输入 / 超时 / 忽略并继续 / 循环回卷与手动末步回卷 / 轴级覆盖 / 鼠标队伍栏切人）
npm run test:unit:share    # 分享链接编解码单测（41 项，含 v3 往返与 v1/v2 兼容）
npm run test:unit:update   # 版本检查单测（67 项，含本机回环 HTTP 清单 / HTTP 拒绝 / 重定向 / 异常格式）
npm run test:unit:team     # 鼠标队伍栏槽位识别（18 项）
npm run test:unit:overlay  # 多屏 / DPI 位置计算（11 项）
npm run test:unit:kits     # 角色机制数据完整性（38 项）
npm run test:unit:mechanics # 机制判定口径（50 项：异常白名单 / 开大门槛 / 偏谐 / 同奏 / 骇破）
npm run test:unit:data     # 角色基础数据校验（25 项：id / 属性 / 武器 / roles / E・R CD / 异常标记）
npm run test:unit:pack-sync # 角色数据与内置角色包同步（4 项）
npm run test:unit:recommend # 配队推荐评分与配队库联动（30 项）
npm run test:unit:teams    # 社区配队库（23 项：118 支队伍 / 梯队 / 组合查询 / 前向兼容）
npm run test:unit:team-axis # 每队一份轴（55 项：快照 / 空轴 / 归一化 / 存档层）
npm run test:unit:recorder # 操作录制（95 项：切人链 / 长按重击 / 鼠标按键 / F9 停止 / 时长 / 上限 / record-ipc 编排）
npm run test:unit:axis-files # 轴文件目录（43 项：目录解析 / 默认与自定义目录读写 / 损坏与超大文件 / 路径穿越 / 重名去重 / 目录不可用）
npm run test:unit:api      # 后端健康检查（12 项：file:// 离线 / 失败后可恢复 / 并发去重 / 完成后释放）
npm run test:unit:i18n-dom # i18n DOM（46 项：文本与属性翻译 / 跳过规则 / 动态改值 / 中英还原 / 存储异常 / 异常角色数据）
npm run test:unit:settings # 设置持久化（49 项：默认值 / 落盘 / 损坏回退 / v1–v3 迁移 / 字段清洗 / 写入失败）
npm run test:unit:contract # 模块契约（18 项：重复 id / DOM 引用 / 脚本顺序 / CSP / esc() / 模块导出）
npm run test:unit:deps     # 依赖图（4 项：相对 require 可解析 / 无环 / 入口可达 / IPC 不反向依赖 main）
npm run test:unit:server-security # 后端安全（26 项：Host / 同源 Origin / 预检 / 静态白名单 / 畸形 URL / 版本接口 / v4 分享）
npm run test:e2e      # Electron 集成测试（悬浮窗 166 项，会短暂弹出一次悬浮窗）
npm run test:e2e:main # 主窗口集成测试（111 项：导航 / 动作栏拖拽 / 队伍 / 空槽位推荐 / 长按拖拽头像与预览转义 / 队伍轴联动 / 轴编辑 / 轴编辑 ✕ 只关面板 / 轴文件与自定义目录 / 分隔条 / 操作录制 / 保存队伍轴 / 悬浮窗播放与锁定快捷键 / 设置折叠动画 / 目标轴长与图标风格跨窗口同步 / 保存状态与导入回滚）
```

- `tests/unit/axis-file.test.js` —— 轴文件校验 / v1–v3→v4 迁移 / 启动轴+循环轴 / 默认键位 / `holdMs` / `hint` / 轴级 `settings`
- `tests/unit/axis-runtime.test.js` —— 状态机：双段播放（启动轴只走一遍 → 循环轴循环并立即回卷）/ 倒计时 / 按键匹配 / 按住不重复 / 组合键 / 按错反馈 / 忽略并继续 / 循环回卷与可选倒计时 / 手动末步「下一步」回到第 1 步 / 安全模式计时 / P3 键位重映射 / 重击长按与长按派生 / 预输入 / 超时 / 宽松模式 / 轴级覆盖
- `tests/unit/share.test.js` —— 双段哈希链接往返（v3：自定义按键 / 提示 / 重击阈值 / 注释推进 / 轴级设置 / 变量 / 条件 / 循环轮数 / 步骤时长 / 锚点 / setVar）与 v1 / v2 旧链接兼容
- `tests/unit/updater.test.js` —— 版本号归一化与比较 / 下载地址过滤 / 本地 HTTP 清单（有更新、无更新、404、非法 JSON、重定向、连接失败）
- `tests/unit/team-slot.test.js` —— 队伍栏三槽比例 / 命中半径 / 多屏偏移 / 配置钳制
- `tests/unit/overlay-position.test.js` —— 位置比例归一化 / 分辨率变化恢复 / 工作区钳制 / 旧配置回退
- `tests/unit/character-kits.test.js` —— 角色机制数据：61 角色全覆盖 / id 一一对应 / 解放与延奏非空 / 属性归属（景燃热熔、菲比衍射）/ E・R CD 与默认回落
- `tests/unit/dom-contract.test.js` —— 模块契约：HTML 无重复 id / `getElementById` 的 id 均存在 / `<script src>` 文件均存在 / `js`、`data` 全部被引入 / 数据脚本先于业务脚本 / `main.js` 最后 / 每个 IIFE 模块只声明一次 / 跨模块调用的方法必须已导出
- `tests/unit/team-axis.test.js` —— 每队一份轴：快照深拷贝 / 空轴判定 / 缺字段归一化 / 步骤上限 / 设置白名单 / localStorage 存档层（空轴删键、损坏回退、无存储与写入异常兜底）
- `tests/unit/recorder.test.js` —— 操作录制：起始角色选择 / 切人链 / 长按重击 / 鼠标按键 / 自定义键位 / 时长钳制 / 自动重复过滤 / 200 步上限 / 取消与结束，以及 record-ipc 编排（悬浮窗开关、监听启停、失败回滚、结果回传、控制区点击不写轴）
- `tests/unit/axis-files.test.js` —— 轴文件目录：目录解析与回退 / 默认与自定义目录的 list・read・save / 损坏 JSON 与超大文件 / 路径穿越 / 重名去重与 overwrite / 文件名清洗 / 目录不可用
- `tests/unit/api.test.js` —— 后端健康检查：`file://` 直接离线 / 首次失败后再次调用可恢复 / 并发只发一次请求 / 请求结束后释放去重标记
- `tests/unit/i18n-dom.test.js` —— i18n DOM：文本与 `title / placeholder / aria-label` 翻译 / `script` 与 `data-i18n-skip` 跳过 / 动态改值后重新翻译 / 切回中文还原 / localStorage 异常 / 异常角色数据合并不报错
- `tests/unit/desktop-settings.test.js` —— 设置持久化：默认配置 / 深拷贝 / patch 落盘与读回 / 损坏 JSON 回退 / v1–v3 迁移 / 旧键位迁移 / 非法字段清洗 / 写入失败兜底
- `tests/unit/server-security.test.js` —— 本地后端安全：本机 Host 放行 / 非回环 Host 与端口不匹配拒绝 / 跨站与 `null` Origin 拒绝 / 仅同端口回环 Origin 放行 / ACAO 回显 / 静态资源白名单（store.json、.git 等 403）/ 畸形 URL 返回 400 / 版本接口与 v4 分享字段 / CSP 与安全响应头
- `tests/e2e/overlay.test.js` —— 一体化悬浮窗置顶 · 打开默认可调态 · 指针对齐 · 整面板背景 · 整体缩放（顶栏与卡片同比放大、窗口拉伸同步、指针误差 <1px）· peek 全透明 · 双段分界与阶段徽标 · P2 倒计时与反馈 · 临时隐藏快捷键与 👁 按钮 · 步骤提示文案 · 多屏位置记忆（含比例与 scaleFactor）· 设置钳制与落盘（含关闭动画 / 隐藏角色名）· 卡片间向右小三角与指针双箭头 · 锁定态指针键帽贴合卡片；使用临时 `userData`，不碰真实配置

> 集成测试用 Electron API 断言参数与渲染层，但 `getBackgroundColor()` 回读会丢 alpha，
> 「画面上是否真的透明」仍需肉眼确认一次（见设计文档 P0 状态说明）。
>
> 版本变更见 [`CHANGELOG.md`](CHANGELOG.md)；逐版本完整记录见 [`changelogs/`](changelogs/README.md)。

### 加新角色

编辑 `data/characters.js`，在对应属性的 FIVE_STAR 或 FOUR_STAR 数组里加一条：

```javascript
{
  id: 'newchar',          // 小写英文拼音,全库唯一
  name: '新角色',
  rarity: 5,
  element: 'electro',
  weapon: 'longblade',
  role: 'output',          // output 或 buffer
  marks: ['电磁'],          // 可选: 机制标记
  notes: ['特点描述']       // 可选: 特殊说明
}
```

不需要手动写 rotation / skills —— 会自动从 element / role 补全默认值。

机制摘要（共鸣技能 / 共鸣解放 / 延奏 / 核心）写在 `data/character-kits.js` 的同名 id 下；不写则角色详情显示「机制数据待补充」，`npm run test:unit:kits` 会提示缺失。

### 加新的异常效应

编辑 `data/mechanics.js` 的 `ANOMALY_EFFECTS` 对象，加一条：

```javascript
newelement: {
  name: '新效应',
  maxStack: 10,
  directDamage: true,
  desc: '效果描述'
}
```

### 构建 / 打包

前端本身**无需构建**：所有 JS 按 `<script>` 顺序在 index.html 里直接加载。

桌面版使用 Electron + electron-builder：

```bash
npm install          # 安装 electron / electron-builder (devDependencies)
npm start            # 开发运行
npm run dist         # 免安装 exe → dist/WWAxis-1.0.2-portable.exe
npm run dist:setup   # 安装版 exe → dist/WWAxis-1.0.2-setup.exe
npm run dist:source  # 源码发布包 → dist/WWAxis-1.0.2-source.zip（不含依赖）
```

> 仓库不包含 `node_modules` 和 `dist` 构建产物，exe 需在本地执行上述命令生成。
> `dist:source` 只打包源码 / 数据 / 素材 / 测试 / 文档 / 配置，按 `.gitignore` 自动排除 `node_modules`、`coverage`、`dist`、`test-output-*.txt` 与性能报告；使用者解压后执行 `npm ci` 即可复现。
> 如果只是使用工具，不需要安装这些依赖（直接打开 index.html 或 node server/server.js 即可）。

### 贡献指南

1. Fork 仓库
2. 新建分支：`git checkout -b feature/your-feature`
3. 改完提交：`git commit -m "feat: 新增XX角色"`
4. 推送：`git push origin feature/your-feature`
5. 提 PR

### 规范

- 用 `const` / `let`，不用 `var`
- 模块用 IIFE 暴露单一全局（`App`、`AppShell`、`AppStepPanel`、`AppOverlay`、`AppRoster`、`AppSettings`、`AppAxisIO`、`AppExport`、`InputCapture`、`Timeline`、`AxisFile`、`Share`、`Storage`、`Simulator`、`Recommend`、`Api`、`Theme`）
- 单文件有效代码 ≤ 500 行：当前最大为 `app-teams.js` 500 行、`js/main.js` 471 行、`app-shell.js` 455 行、`app-settings.js` 454 行、`app-roster.js` 433 行；角色 tooltip 已独立到 `app-roster-tooltip.js`，`structure-budget` 单测守住红线（见 `更新计划.md`）
- 角色数据必填字段：`id name rarity element weapon`，`role` 与 `roles` 至少提供一个；`[marks] [notes] [systems] [aliases] [forms] [version] [tier]` 可选；E / R 冷却统一写在 `CHARACTER_CD_ROWS`；`rotation/skills/kit` 等其余字段由 `character-index.js` 自动补全或从 `character-kits.js` 挂载
- 版本变更：在 `changelogs/` 新增对应 `版本号.md`，同步 `CHANGELOG.md`、`package.json` 版本号与 `更新路线图.md` 基线

---

## 规划路线图

> 按版本号维护的长期路线见 [`更新路线图.md`](更新路线图.md)，到 **1.2.0** 的可执行计划见 [`更新计划.md`](更新计划.md)；当前已完成到 **1.0.2**，下面保留最初的阶段规划。

### P1 · 体验增强

- [x] 角色头像 / 技能图标（61 个头像 + 61 套技能目录，普攻图标已全量补齐；重击默认复用普攻并加「重」角标，奥古斯塔已补独立重击与多形态图标；缺图自动回退到 `assets/icons/actions/` 的动作 SVG）
- [x] 轴导出为文本 / 图片（.txt / Canvas 生成 PNG）
- [x] 角色详情 tooltip（悬停弹层显示全部 marks / notes）
- [x] 按武器 / 主C / 副C / 辅助 / 治疗过滤角色

### P2 · 机制可视化

- [x] CD 可视化（时间轴模式，横轴秒数）
- [x] 效应叠加模拟（选轴 → 模拟执行 → 实时显示层数 / 变奏条）
- [x] 满变奏切提示（switch 步骤标记 ✅/⚠️）
- [x] 偏谐互斥警告（轴里同时有震谐和集谐 → 提示）

### P3 · 配队辅助

- [x] 配队推荐（选 1-2 个 → 推荐队友，含理由标签）
- [x] 队伍效应协同可视化（6 效应覆盖网格 + 偏谐体系提示）

### P4 · 可选

- [x] Electron 双窗口：主窗口 + 透明悬浮窗（`desktop/` + `overlay/`，**只展示，不交互游戏**）
- [x] 分层透明 / 缩放 / 位置记忆 / 指针锁定（见 `设计文档.md` P0；实现完成，2 项人工验收待确认：实际视觉透明、锁定态穿透手感）
- [x] 规则版「生成推荐轴」（本地启发式，非 LLM；接入 LLM 需自行配置 API Key）

### P5 · 桌面实时配合

- [x] `.wwaxis` 轴文件：导出 / 导入 / 拖拽 / 校验 / v1–v3 迁移 / v4 条件字段 / 降级导出（见 `设计文档.md` P1）
- [x] 轴库一键「载入悬浮窗」；悬浮窗键帽优先读取轴文件里的 `input`
- [x] 键鼠只读监听 + 自动推进（P2，uiohook-napi；默认开启识别键鼠，失败自动降级计时播放）
- [x] 鼠标点击游戏队伍栏切人：物理坐标经 `screenToDipPoint` 换算，按显示器比例识别 1/2/3 号位，位置 / 间距 / 半径可调（P2）
- [x] 自定义键位 / 重击长按 / 超时推进 / 按错三档 / 循环倒计时开关 / 多屏与 DPI 位置比例恢复 / 临时隐藏快捷键（P3）
- [x] 步骤级按键 / 多键容错 / 提示编辑；超时 / 按错反馈（含忽略并继续）可按轴覆盖（P3）
- [x] 悬浮窗关闭动画 / 隐藏角色名；循环回卷倒计时可选（默认立即回到循环轴第 1 步）（P3）
- [x] exe 实际出包：`dist/WWAxis-0.1.0-portable.exe` / `dist/WWAxis-0.1.0-setup.exe`，本机启动与后端端口验证通过（P4）
- [x] 首次启动引导 / 安全模式说明（P4）
- [x] 安装版完整流程验证：NSIS 静默安装（默认目录 / 自定义目录）→ 安装后启动与 3789 监听正常 → 卸载退出码 0，程序文件、快捷方式、卸载注册表项均清除（P4；仅安装目录本身保留为空目录）
- [x] 版本检查 / 更新提示：设置里填写 `update.json` 清单地址（或环境变量 `WWAXIS_UPDATE_URL`），启动后 24 小时节流检查，仅提示 + 打开下载页，不自动下载 / 不自动安装（P4）
- [x] 已决定不做正式代码签名（项目仅分享；未签名分发，提供 SHA256 校验）
- [ ] 自定义 exe 图标（可选）

---

## 技术栈

```
前端:     原生 HTML + CSS + JavaScript (ES2020+)
后端:     Node.js 原生 http/fs/path (零第三方依赖, 仅监听 127.0.0.1)
桌面:     Electron 45 + electron-builder (devDependencies)
输入跟随:  uiohook-napi (optionalDependencies, 只读, 默认开启, 仅播放/录制时启动)
存储:     localStorage (离线) / server/data/store.json (后端)
分享:     base64 哈希链接 / 6 位分享码 (后端)
兼容:     Chrome 90+ / Edge 90+ / Firefox 88+ / Node.js 18+
开发/打包: Node.js 22.12+ (Electron 45 要求)
```

---

## License

代码以 **MIT** 发布，可自由使用、修改、分发，完整条文见 [LICENSE](LICENSE)。
项目自绘的 SVG 图标（动作 / 悬浮窗 / 界面）与 CSS 样式同样按 MIT 授权。

`assets/` 下的 PNG 游戏素材（角色头像、技能图标、属性 / 武器 / 键帽图标）
版权归 **库洛游戏（Kuro Games）** 所有，**不在 MIT 授权范围内**，仅用于个人
学习、排轴交流等非商业用途，不得单独提取或再分发。完整说明见 [NOTICE](NOTICE)。

「鸣潮」「Wuthering Waves」等名称与标识是其权利人的商标；本项目是**非官方
粉丝工具**，与库洛游戏无隶属、合作或背书关系。

使用风险、账号条款、无担保与责任限制见 [DISCLAIMER.md](DISCLAIMER.md)。

第三方依赖与 Electron / Chromium 的许可证见
[THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)；项目不附带字体文件，界面使用
系统已安装字体。

项目代码、数据模型与机制表均为独立实现，未使用任何第三方排轴工具或游戏的源代码。

**素材版权**：角色头像、技能图标、属性 / 武器 / 键帽图标版权归库洛游戏（Kuro Games）所有，来源于游戏内素材与社区公开资料，仅用于个人学习与非商业的排轴交流。若权利人提出异议，请删除对应素材。
