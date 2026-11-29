# MoneyMoney 总交付发布验收记录

## 发布身份与结论

- 发布代码：`0fedba8abacadb106e49ac6d6390b0913af30e7a`，分支 `codex/research-closure-all`。此前 94 个本地提交已推送；没有合并默认分支。
- 2026-11-29 已部署至 <https://bluetrade.bbroot.com>，仅替换 `/opt/moneymoney/dist`。服务保持 `view-only`，未更改 runner、交易配置、环境文件或系统服务配置。
- 功能回归、隔离浏览器、CI、备份恢复和生产只读冒烟通过；来源完整性、性能目标和连续运行分别验收，不能据此宣布全部门槛通过。
- 本地证据目录：`E:\MYC\mm-release-0fedba8-20261129`。详细功能批次见 [总交付进度](2026-10-29-total-delivery-progress.md)。本记录的后续文档提交不改变运行构建身份。

## 测试与固定导出

- 最终串行隔离回归：614 个测试文件、2971 项通过，失败／取消／跳过均 0，退出码 0。日志 `E:\MYC\mm-2026-11-28-statistics-r2-regression.log`，SHA-256 `4f894d8a1449de192d31e6568e49f76fa98633e45f93aa44f2c97e4ab083f6f1`。
- 统一门禁 24 组均退出 0，包含四市场界面矩阵、图表、权限、协作、离线包及各研究流程。记录 `E:\MYC\mm-2026-11-28-unified-gates-0fedba8\manifest.json`，SHA-256 `30f65df03ed9b7b60ea3d8fe87b21f1c91b5b39a39e6f07512634e7ecec146ec`。该组阻断外部网络，不能充当真实来源验收。
- [GitHub Actions 46156004364](https://github.com/blueicx/MoneyMoney/actions/runs/46156004364) 的 `verify` 已成功，`headSha` 与发布代码一致。
- 固定导出：`E:\MYC\mm-2026-11-28-final-performance-0fedba8\candidate`。逐项核对全部 1563 个源码文件；1531 个文件仅做可证明一致的 CRLF／LF 规范化，1 个展开 LFS 文件匹配指针 SHA-256。按同一 tracked 清单扫密通过。
- 构建时间 `2026-11-28T14:43:30.176Z`；固定 dist 指纹 `a8bdc95cdf65289be14127be4309aab6beda61942f962562088903a9b8e7b624`。全部 gzip／Brotli 解压后与原文件一致。

## 备份、隔离恢复与回滚

- 生产备份 `/opt/moneymoney/data/backups/2026-11-29T06-18-07-284Z`：两份 SQLite、77 个文件、58 个数据湖文件，共 495408395 字节。manifest SHA-256 `ad8eb1eb45776fdeba5d963770f1489a9cb217534c9998cb53a5739d496368d5`。
- 新脚本以 readonly 源连接创建快照；设置保留上限 90，原有 17 份备份均保留，完成后为 18 份。未执行生产 restore。
- 独立临时目录恢复验证通过：核验文件 Hash、两库完整性及表计数，原生产数据未被恢复覆盖。
- 已登记的 15 份损坏期权文件以 opaque evidence 保留；备份 `dataStatus=partial`，不是修复完成或行情完整。
- 旧构建 `d19d35ba8b4bc552c583847f88cbf7a8e0a0fa37` 复制至隔离回滚目录，用独立空数据、独立账号、回环端口 3309 和外网阻断启动。健康、只读模式和旧身份通过，复制前后旧 dist Hash 一致；隔离进程已结束。没有在生产注入故障。
- 生产回滚产物保留于 `/opt/moneymoney/dist.rollback-0fedba8-20261129`，另有 `/opt/moneymoney/backups/dist-pre-0fedba8-20261129`。

## 部署与线上只读检查

| 项目 | 已核验值 |
|---|---|
| 发布包 | `moneymoney-0fedba8-20261129.tar.gz`，4754121 字节 |
| 发布包 SHA-256 | `845f565bed01e1c3b308c214d9e74a1fac827cfdb37ed7e3f079e805686abe5d` |
| server.js SHA-256 | `1bbc3cb2fa5b3ee42ef161ff1233ee9d82780f8836f6c43c197895fa11b55297` |
| index.html SHA-256 | `a4f3a4f3d545d641331a3980b79158832bf39d290a7998927a860bb008d23ccb` |
| 生产逐文件核验 | 2046 个 dist 文件全部匹配 |
| 健康与版本 | service active，health/live 正常，版本为发布代码，mode=view-only |
| 既有 runner | 10 个，配置 Hash `53b2d1ea37a2e20d300004b1af7f64e17c93372ae5472e00811d150c04daf125` 前后相同 |
| 全局调度配置 | Hash `48e1fec124a74896157ebfe05d6782c064bcf9f0b67dddb6238c71f60f243ad4` 前后相同 |
| 环境、service、lock 文件 | 前后 Hash 均相同，证据仅保存指纹、不保存凭据 |

- 公网真实浏览器只读冒烟通过股票、期权、虚拟币和预测市场导航、标的上下文、SNDK 搜索及移动布局；没有页面运行错误。AAPL 的三种历史别名返回相同 429 根历史 K 线；普通 AAPL／SNDK 返回 1255／445 根记录。状态与来源时间按实际响应保留，不将历史快照冒充实时成交。
- 预测市场可以选择标的；访客的私人结算证据被拒绝，按权限状态呈现。四市场导航通过不表示每个私人研究接口或每个供应商均完成来源真实性验收。
- 18 个私人读取端点分别以匿名和访客身份检查，共 36 次均返回 401／403。线上只读脚本未执行模型、下单、写账本或外部通知。
- 公网资产清单及其中 39 份哈希资源逐份下载核验，字节数和 SHA-256 全部匹配；`public-assets-canary.json` 保留结果。
- 证据 SHA-256：`verified-manifest.json` 为 `9e36aad6f05d0c7ecd9c5f2596cedaf73a16b29b8d42fc12a89511dd6ec3087f`；`production-canary/production-canary-report.json` 为 `b0ca7fdfa01a5261bf5bc7810dce99744bd55ba073998e98a472c2acb904815f`；`private-endpoint-canary.json` 为 `bd21bb9823355e897ab140ebdaeb64726f740dd2c6b13fd2e74e479f9e8629a9`；`public-assets-canary.json` 为 `bff04733923e97dea43549b3cac2d33ed37a208e4bcb9f8b44256d1aa4457ad8`。
- 工作树两库 Hash 未变：`moneymoney.sqlite` 为 `1e72201a0d054685fc740e8c026c3e75a63bbeda807d9f11d3fbe9978ff0e335`；`research.db` 为 `27fd475e523568daa4cdcabf3146917023335a62affe00429babd721b3b79fd1`。未跟踪的研究数据库未提交。

## 性能：未通过

证据 `E:\MYC\mm-2026-11-28-final-performance-0fedba8\bracket.json`。固定基线 `1987bd79f3b5482bf964294bf30bf2e9e64db7e4`，CPU 4 倍降速、80ms、750Kbps，1440／390px 冷热各三次，基线—候选—基线共 36 样本，测量期间未并行测试、构建或 soak。

| 宽度／启动 | 较快基线中位数 | 候选中位数 | 结论 |
|---|---:|---:|---|
| 1440／冷 | 2806.2ms | 8154.2ms | 含空图样本，不可比较 |
| 1440／热 | 699.5ms | 1458.5ms | 含空图样本，不可比较 |
| 390／冷 | 2935.3ms | 3443.8ms | 回退 17.32%，未达 20% 改善 |
| 390／热 | 716.3ms | 731.9ms | 在原热启动门槛内 |

驱动退出 0 只表示完整收集，整体状态为 `not-comparable`，不得计为通过。未增加或保留未经门槛验证的性能优化候选；本轮发布的是独立验收的功能代码。

## 24 小时隔离验收：未通过，已结束

- 新描述符 `E:\MYC\mm-total-0fedba8-24h-run.json`，完整保留 `start` 输出的 schema 2、runId、pid、OS 启动身份、launchSignature、固定构建与 Hash。
- runId `30a32266-d402-4553-b864-3c0adad1fb36`；supervisorDir `E:\MYC\mm-total-0fedba8-24h-supervised`；固定导出及 dist 指纹同上。
- 启动时间 `2026-11-29T06:22:36.269Z`；四市场首次加载完成后，于 `2026-11-29T06:23:21.255Z` 开始从零测量。原计划连续满 1440 分钟；该轮已于 `2026-11-29T06:35:52.275Z` 提前失败，不能继续计时。
- 初次检查签名、进程身份、固定构建与心跳一致，已进入 measurement。初期滚动检查仅为 `progressOnly`，不能替代连续时长及真实来源终验。
- 发布归档时已测量 304109.9657ms，5 次观察、20 个四市场来源探针、0 重启，初期 rolling／sourceProgress 均 passed；两项仍仅为进展检查，不是终验通过。
- 原始证据目录 `E:\MYC\mm-total-0fedba8-24h-supervised\runs\30a32266-d402-4553-b864-3c0adad1fb36`，持续保留 `soak-report.json`、`source-probes.ndjson`、`network.ndjson` 和 supervisor.log。
- 每小时跟进 `moneymoney-24` 创建后在首轮跟进识别本次失败；确认监督器已退出、无待观察轮次后，已按约删除该跟进，没有启动替代进程。
- 必须连续满 1440 分钟、无重启、无超过五分钟监测／来源缺口、滚动阈值通过、`continuousAcceptance` 与 `publicSourceAcceptance` 均 passed，并重读原始 NDJSON 核验后才通过。失败保留证据、不续算、不自动重启、不放宽阈值。旧轮均不计入本轮。

### 失败复核（2026-11-29）

- `inspect --descriptor` 返回 `failed`、`soak child exited 1`。runId、固定 commit、dist 指纹及签名运行记录一致。监督器进程 PID 61180 已结束，无残留该轮测试进程；不是继续运行中的轮次。
- 原报告 `status=failed`，实际测量 `750631.4238ms`（12 分 30.631 秒）、11 次观察、0 重启；原始来源 44 行、网络日志 4498 行。`continuousAcceptance` 与 `publicSourceAcceptance` 均未生成，远未达到 24 小时。
- 原错误为 `nodes growth beyond original allowance; listeners growth beyond original allowance`。第 10→11 次观察节点由 24070 回升至 26871（+2801，原门槛 +1000），监听器由 1187 回升至 1297（+110，原门槛 +40），触发既有滚动窗口检查。
- 第 3 次稳定观察为 26699 节点／1291 监听器，第 11 次相对该观察仅 +172／+6；第 10 次存在明显下降。因此当前证据证明滚动门槛失败，尚不能单凭总数确认持续泄漏、或确认这是采样／上下文变化。未修改测量规则或放宽阈值；根因需要独立诊断。
- 观察间最大间隔 78582.943ms，无超过五分钟监测间隔；页面运行错误 0，报告请求失败 22。来源进展检查为 passed，但仅 `progressOnly`：股票 8/11、虚拟币 11/11、期权 11/11、预测市场 7/11 个成功探针，不是完整来源终验通过。
- 原始文件完整保留，SHA-256 如下。未重启、未续算、未改生产、未改 runner。若后续修复，须独立固定新构建并从零测满 24 小时。

| 原始证据 | SHA-256 |
|---|---|
| soak-report.json | `345f4d02ee072a44cecfce609b423cbe5fad310ab6ba743b1f5df41c512a08d0` |
| source-probes.ndjson | `a2a9562866a275215771e960f6c3a9758e017b79de3fd4c9e14e8dbe4bf0c278` |
| network.ndjson | `ad4da62e3c81d2b35ad900a69eacb1ab816047768617757b68b5639a2cddb959` |
| supervisor.log | `042e0093ee5c7a2fed4f75c291e984c16a4ab9baf022a51697f3da651ab73e57` |

## 来源边界

公共 BTC／ETH／ERC-20 采集的产品许可、免费端点实际覆盖与真实响应仍未闭环，保持关闭；人工来源与保存证据研究可用。详见 [来源核查](../research/2026-11-28-onchain-source-refresh.md)。没有配置新凭据、查询用户地址或推断地址真实身份。
