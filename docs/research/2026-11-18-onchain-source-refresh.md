# 链上来源核查更新（2026-11-18）

本次只读取公开官方文档，未配置密钥、调用地址行情接口、连接钱包或启用采集。接续 `2026-11-07-onchain-source-review.md`；人工登记及隔离 fixture 的通过不替代真实来源验收。

## Etherscan

- 官方额度页仍列出 Free 每秒 3 次、每天最多 100,000 次，限选定链；Free 不提供 PRO 端点，也没有超额计费。页面写明 2026-11-03 起日限额达到后会阻止请求，付费套餐的可选超额机制不适用于本项目。[Rate Limits](https://docs.etherscan.io/rate-limits)
- Supported Chains 页说明支持链与套餐覆盖，但本次静态读取及网页阅读结果仍未取得完整免费链矩阵。不能据此宣布 Ethereum 主网目标端点对当前未配置密钥可用。[Supported Chains](https://docs.etherscan.io/supported-chains)
- 普通交易官方示例有区块、交易 Hash、确认数字段及执行相关字段；ERC-20 转账示例有合约、tokenDecimal 和 transactionIndex，但该示例没有 logIndex。因此适配器不能把 transactionIndex 或数组位置当作日志序号：这是根据示例作出的接入约束，仍需真实端点证明。[普通交易](https://docs.etherscan.io/api-reference/endpoint/txlist)、[ERC-20 转账](https://docs.etherscan.io/api-reference/endpoint/tokentx)
- 事件日志端点官方示例提供 transactionHash、blockHash 与十六进制 logIndex，可作为后续核查路线；是否满足选定地址、Transfer 事件、确认状态、免费额度及完整分页尚未验收。不推算缺失日志身份。[日志接口](https://docs.etherscan.io/api-reference/endpoint/getlogs-address-topics)
- 服务条款入口本次读取仍返回 403，未绕过访问限制。服务使用及数据再分发条款未完成核查；不把技术文档当作许可确认。[条款入口](https://etherscan.io/terms)

## Mempool

- 官方 REST 文档可经网页阅读取得，仍说明超额返回 429、反复超限可能失去访问权限；没有取得可作为免费承诺的具体吞吐数字。地址历史首页包含有上限的未确认及已确认记录，确认历史每页 25 条，未确认列表有 50 条上限且不分页；因此单页或有界抓取只能作为片段。[REST 文档](https://mempool.space/docs/api/rest)
- 尝试读取 `/terms` 得到的是主页重定向结果，没有条款正文；不将主页内容当作服务许可。此前的软件仓库许可也不替代托管服务数据使用条件。[所尝试入口](https://mempool.space/terms)

## 当前接入结论

公共地址读取保持未启用，真实来源覆盖保持未通过；本地人工证据、研究保存和离线报告继续独立交付。后续适配器必须先完成服务使用条件与免费端点核验，再实现管理员明确选择、白名单 GET、单并发与缓存、超时和 429 冷却、分页及重组检查。没有真实响应时，不以文档示例填充观察记录，也不制造地址身份或日志序号。

公开文档阅读原始工件保存在工作区外：

- `E:\MYC\mm-onchain-etherscan-chains-20261118.txt`
- `E:\MYC\mm-onchain-mempool-rest-20261118.txt`
- `E:\MYC\mm-onchain-mempool-terms-20261118.txt`（主页重定向，未取得条款）

原始阅读工件 SHA-256：

- Supported Chains：`1254C6CACA1E80481814304FE5C3894AD36E5AFB8C1AF95BD911340C19574E1D`
- Mempool REST：`42F45D70EC94EAE34990398ED393DC46A4539346FA775CED49ACB058B4ED9162`
- Mempool terms 重定向结果：`60AFA7D6817600BAA3BCEDA0D98F82D27ADFF263D1D6505295BC524BD473BA28`
