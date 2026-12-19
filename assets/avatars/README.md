# 角色素材说明

本目录与 `../skills/` 已内置全部角色素材，**开箱即用**。

```
assets/
├── avatars/{角色ID}.png          61 个角色头像 (128×128, 控制解码内存)
└── skills/{角色ID}/
    ├── resonance.png             共鸣技能 (E)
    ├── echo.png                  声骸技能 (Q)
    ├── ultimate.png              共鸣解放 (R)
    ├── assist.png                变奏 / 协奏技能
    ├── normal.png                常态攻击 (61/61，按武器类型)
    ├── circuit.png               共鸣回路
    ├── outro.png                 延奏技能
    ├── passive1.png              固有技能 1
    ├── passive2.png              固有技能 2
    └── enhanced-* / ultimate2 / heavy-finale
                                  角色专属多形态招式（赞妮已收录，见 CHARACTER_EXTRA_ICONS）
```

## 覆盖情况

| 项目 | 数量 | 说明 |
|------|------|------|
| 头像 | 61 / 61 | 已全部补齐（128×128，约 2.3MB） |
| 声骸技能 (echo.png) | 61 / 61 | 已全部补齐（128×128） |
| 其他技能图标 | 53 / 61 | 协奏（assist）53/61、共鸣技能与解放 55/61；技能图标合计 507 张 PNG（约 3.21MB） |

以下 8 个角色暂无完整技能图标目录，缺失的图标界面会自动回退为文字 / 动作图标（不影响使用）：
**夏空、清宵、奥古斯塔、景燃、心、锁暝、莉莉、赞妮**

> 全部 61 个角色均已补 `normal.png` 与 `echo.png`；赞妮已补头像、`resonance / ultimate` 与 5 张强化招式图标，目前仅缺 `assist` 及 `circuit / outro / passive` 附加卡；奥古斯塔已补 `resonance / ultimate` 多段与 5 张专属图标，仍缺 `assist` 及附加卡。
> 通用闪避 / 跳跃动作图标为 `assets/icons/actions/dodge.png` / `jump.png`，极简键帽为 `assets/icons/keys/key-space.png` / `key-shift.png`（Shift 与鼠标右键均可触发闪避），均由游戏原图提供。

## 路径约定

- 头像：`assets/avatars/{id}.png`，由 `getAvatarPath(id)` 生成
- 技能图标：`assets/skills/{id}/{key}.png`，由 `getSkillIconPath(id, action)` 生成
- 图片缺失时由 `js/image-fallback.js` 统一处理（`data-img-fallback`），回退显示角色名首字

## 补充或替换素材

1. 头像：直接覆盖 `assets/avatars/{id}.png` 即可（建议 128×128，体积 ≤100KB；界面最大显示 64px，128 可覆盖 2x 屏）
2. 技能图标：按上表文件名放到 `assets/skills/{id}/`
3. 新增角色：在 `data/characters.js` 加一条数据，再放对应图片

## 素材版权

角色立绘、技能图标、属性 / 武器 / 键帽图标版权归 **库洛游戏（Kuro Games）** 所有，来源于游戏内素材与社区公开资料。
本项目仅用于个人学习、排轴交流等非商业用途。若权利人提出异议，请删除对应素材。
完整授权范围见根目录 [NOTICE](../../NOTICE)：代码为 MIT，游戏素材不在 MIT 授权范围内。
