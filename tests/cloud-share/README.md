# 云端分享测试资产

本目录只放测试夹具、假 D1 与联调脚本；**不改动任何产品实现**。

## 合成样本

- 位置：`tests/cloud-share/samples/`，清单见 `samples/manifest.json`。
- 全部由仓库真实的 `js/share.js`（`Share.encodeAxis`）与 `js/axis-file.js` 生成，不含任何真实用户轴。
- 重新生成：`node tests/cloud-share/build-samples.cjs`（会先清空 `samples/`）。

| 样本 | 用途 |
| --- | --- |
| `axis-basic` / `payload-basic` | 双段、中文批注、条件变量、形态、模态、图标风格、双键 |
| `axis-empty` / `axis-one` | 0 步 / 1 步边界 |
| `axis-long-200` / `long-200.wwaxis` | 200 步长轴与文件往返 |
| `axis-over-201` | 201 步（云端与文件都应拒绝） |
| `axis-boundary-ok` / `axis-boundary-over` | 128 KiB 信封边界内 / 超限（当前 129,697 / 324,897 字节） |
| `modes.json` | 六名角色（aemeath/denia/lynas/anna/xin/luosela）各自共鸣模态 |
| `axis-dual-key` | 双键数组、`Ctrl+KeyR`、`Mouse2`、右键换图形态 |
| `axis-missing-pack` | 未安装角色 ID（`custom-pack-x`） |
| `axis-special-text` | 换行、制表、emoji、脚本样式文本 |
| `payload-old-v1` / `payload-old-v2` | 旧协议离线兼容 |
| `basic.wwaxis` | `.wwaxis` v4 文件往返 |

`tests/cloud-share/fixtures.cjs` 提供同样的构造器与解码工具，避免各测试重复实现。

## 三层测试

| 层 | 命令 | 性质 |
| --- | --- | --- |
| 契约单测 | `node tests/unit/cloud-share-contract.test.js` | 假桥 + 假 D1（桌面服务 ↔ Worker 处理函数），不启动进程 |
| Worker 联调 | `node tests/cloud-share/worker-joint.test.mjs` | 真实本地 workerd + 本地 D1 + 两个独立本机后端 |
| 双客户端 UI | `electron tests/e2e/cloud-share.test.js` | 两个独立 Electron 窗口 / 分区 / 本机后端 + 主进程假云服务 |

Electron 测试必须串行运行，不要与其他 Electron 测试并行。

## 当前接线状态

正式页面和 preload 已接线，主窗口集成测试验证真实 IPC 未配置状态。使用配置样本或测试替身，不要求连接生产服务，不应写入真实分享码或云端凭据。
UI 测试要求两个窗口都加载正式入口，输出 product。仅云端桥使用测试替身，页面缺失时直接失败。
