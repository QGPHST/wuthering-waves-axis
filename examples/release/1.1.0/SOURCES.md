# 发行示例来源与授权

本目录所有轴均为 **WWAxis contributors 原创合成教学示例**，通过仓库真实 `js/axis-file.js` / `js/share.js` 生成，不含个人轴、第三方作者轴、用户存档或游戏美术文件。

## 逐文件来源

| 文件 | 来源类型 | 作者 | 授权 | 游戏实测 | 说明 |
| --- | --- | --- | --- | --- | --- |
| `01-basic-rotation.wwaxis` | 合成教学 | WWAxis contributors | `LicenseRef-MITNC-1.0` | 否 | 三人轮切与启动/循环结构演示 |
| `02-startup-loop.wwaxis` | 合成教学 | WWAxis contributors | `LicenseRef-MITNC-1.0` | 否 | 启动轴/循环轴、爱弥斯聚爆、达妮娅集谐 |
| `03-multiform.wwaxis` | 合成教学 | WWAxis contributors | `LicenseRef-MITNC-1.0` | 否 | 多形态技能与多模态演示 |
| `04-concert.wwaxis` | 合成教学 | WWAxis contributors | `LicenseRef-MITNC-1.0` | 否 | 心同奏模态与响应同奏轮切 |
| `05-hold-combo.wwaxis` | 合成教学 | WWAxis contributors | `LicenseRef-MITNC-1.0` | 否 | 长按、Ctrl 组合键、双键任一与手柄跟练提示 |

## 边界说明

- 轴文件只包含步骤、角色 ID、技能键/形态键、按键、提示、模态与播放设置；**不包含**游戏图片、音频、文本表或账号数据。
- 角色 ID、角色名与技能形态键引用本仓库 `data/` 中的公开数据；游戏名称、角色与素材权利归其权利人所有，按项目根目录 `NOTICE` 的说明使用。
- 示例中的“聚爆 / 集谐 / 恒谐 / 同奏”等词仅用于说明轴级模态，不代表伤害最优或官方推荐。
- 未使用 `examples/axes/` 内任何个人轴；未从未授权第三方采集轴文件。
- `manifest.json` 中的 `gameVerified: false` 表示**未经过真实游戏逐帧验证**，不是“已验证最优”。

## 缺失内容

仓库目前没有获得明确授权的真实实战轴。若后续用户提供可分发实战轴，应逐条补充：

1. 明确授权范围（随安装包 / 仅示例目录 / 可再分发）。
2. 作者署名与来源链接。
3. 是否经过游戏实测及验证版本。
4. 适用队伍、练度、武器/声骸条件。
5. 重新执行 `tests/release-examples/verify.cjs` 并更新 `manifest.json` 与 SHA-256。
