# 角色素材说明

本目录与 `../skills/` 已内置全部角色素材，**开箱即用**。

```
assets/
├── avatars/{角色ID}.png          63 个角色头像 (128×128, 控制解码内存)
└── skills/{角色ID}/
    ├── resonance.png             共鸣技能 (E)
    ├── echo.png                  声骸技能 (Q)
    ├── ultimate.png              共鸣解放 (R)
    ├── assist.png                变奏 / 协奏技能
    ├── normal.png                常态攻击 (63/63，按武器类型或角色普攻)
    ├── circuit.png               共鸣回路（旧素材保留，界面入口已移除）
    ├── outro.png                 延奏技能
    ├── passive1.png              固有技能 1（旧素材保留，界面入口已移除）
    ├── passive2.png              固有技能 2（旧素材保留，界面入口已移除）
    ├── heavy.png                 独立重击素材（当前仅奥古斯塔，在 CHARACTER_ACTION_ICONS 登记）
    └── enhanced-* / resonance2 / ultimate2 / form-switch 等
                                  角色专属多形态招式（见 data/constants.js 的 CHARACTER_EXTRA_ICONS）
```

## 覆盖情况

| 项目 | 数量 | 说明 |
|------|------|------|
| 头像 | 63 / 63 | 已全部补齐（128×128，约 2.34MB，含安娜 / 露希尔） |
| 常态攻击 / 共鸣技能 / 共鸣解放 / 变奏技能 / 延奏技能 | 63 / 63 | 五类基础技能图标齐全，部分旧图尺寸有差异 |
| 声骸技能 (echo.png) | 62 / 63 | 安娜已补齐；仅露希尔未出，声骸技能暂时搁置，界面自动回退动作图标 |
| 共鸣回路 / 固有技能 1·2 | 53 / 63 | 旧素材保留；夏空、清宵、心、锁暝、景燃、莉莉、安娜、露希尔、赞妮、奥古斯塔暂缺，界面入口已移除 |
| 角色专属多形态招式 | 48 名角色 / 180 张 | 强化普攻 / 重击 / 共鸣技能、共鸣解放多段、形态切换、跳跃 / 闪避变体等；技能图标合计 **716 张 PNG（约 4.30MB）** |

> 技能图标按项目提供的「鸣潮角色图标」整理。1.1.0 本地候选含 63 套、716 张技能 PNG，露希尔暂缺声骸图标。
> 已有且画面一致的图标保持不动，画面不同或缺失的基础图标已替换 / 补齐，专属形态去重后登记到 `CHARACTER_EXTRA_ICONS`。
> 源文件名括号内是图标按键（如 `切换形态（e）` → 共鸣技能 E，`居合（闪避）` → 闪避）；`共鸣技能（普攻）` 这类同时含模块名与另一按键的图标兼容两个按键，
> 在 `CHARACTER_EXTRA_ICONS` 第 3 列写成动作数组（如 `['normal', 'resonance']`，第一项为默认动作），工作区技能分支与右键更换图标会在两个动作下都提供该形态。
> 通用闪避 / 跳跃动作图标为 `assets/icons/actions/dodge.png` / `jump.png`，极简键帽为 `assets/icons/keys/key-space.png` / `key-shift.png`（Shift 与鼠标右键均可触发闪避），均由游戏原图提供。

## 路径约定

- 头像：`assets/avatars/{id}.png`，由 `getAvatarPath(id)` 生成
- 基础技能图标：`assets/skills/{id}/{key}.png`，由 `getSkillIconPath(id, action)` 生成
- 多形态招式：`assets/skills/{id}/{素材键}.png`，在 `data/constants.js` 的 `CHARACTER_EXTRA_ICONS[角色ID]` 登记 `[素材键, 显示名, 基础动作或动作数组]`
- 图片缺失时由 `js/image-fallback.js` 统一处理（`data-img-fallback`），回退显示角色名首字 / 动作图标

## 补充或替换素材

1. 头像：直接覆盖 `assets/avatars/{id}.png` 即可（建议 128×128，体积 ≤100KB；界面最大显示 64px，128 可覆盖 2x 屏）
2. 基础技能图标：按上表文件名放到 `assets/skills/{id}/`
3. 多形态招式：放入 `assets/skills/{id}/{素材键}.png` 并在 `data/constants.js` 的 `CHARACTER_EXTRA_ICONS` 追加一行；新显示名同步补 `data/i18n-en.js` 与 `data/i18n-en-overlay.js`
4. 新增角色：在 `data/characters.js` 加一条数据，再放对应图片

## 图片素材来源

项目使用的《鸣潮》角色头像、技能图标等游戏图片来源包括以下社区站点及图片目录。

- [灰机 Wiki · 鸣潮](https://wuwa.huijiwiki.com/)
- [哔哩哔哩游戏 Wiki · 鸣潮](https://wiki.biligame.com/wutheringwaves/)
- [哔哩哔哩游戏 Wiki · 鸣潮图片目录](https://patchwiki.biligame.com/images/wutheringwaves/)
- [Wuthering.gg · 图片目录](https://wuthering.gg/images/)

## 素材版权

角色立绘、技能图标、属性 / 武器 / 键帽图标版权归 **库洛游戏（Kuro Games）** 所有，来源于游戏内素材与社区公开资料。
本项目仅用于个人学习、排轴交流等非商业用途。若权利人提出异议，请删除对应素材。
项目代码采用 [MITNC-1.0](../../LICENSE)，游戏素材不在该许可范围内。完整授权说明见 [NOTICE](../../NOTICE)。
