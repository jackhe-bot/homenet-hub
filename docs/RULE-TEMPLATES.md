# 规则分组与组合模板

入口：节点与订阅 → 规则与模板。

## 使用流程

1. 在「规则分组」新建分组。公司、家庭等直连分组填写域名和额外 IPv4/IPv6 CIDR；GitHub 分组填写文件链接、DIRECT/PROXY/REJECT 策略、内容类型与格式。
2. 在「组合模板」勾选多个分组，查看合并后的直连域名、网段和公共规则来源，保存为具名模板。
3. 新建或编辑订阅时，在「规则模板」下拉框选择模板。新建订阅默认值可通过模板卡片的「设为默认」调整。

分组和模板都支持复制。修改分组会影响引用它的所有模板；修改模板会影响选择它的所有订阅。客户端下次更新订阅时获得变化，不会在保存页面时直接重启客户端。

## 持久化和兼容

- SQLite `rule_groups` 保存分组内容、来源校验时间和条目数。
- SQLite `rule_templates` 保存模板名称、基础分流与有序 `group_ids_json` 引用。
- `subscriptions.rule_template` 保存模板 ID；`settings.defaultRuleTemplate` 只影响新订阅。
- 原有 `standard` 和 `minimal` 是兼容模板，继续使用原站点默认直连域名，现有订阅无需迁移或换链接。
- 组合模板只使用勾选的分组，不会暗中加入其他公司或家庭分组。
- 内网、Tailscale 和 IPv6 内网基础直连始终保留；直连例外优先，公共拦截/代理规则随后应用，公共直连规则放在显式国外服务代理之后。
- 相同来源会去重；同一个来源若在不同分组配置冲突策略，保存模板或修改分组会被拒绝。

## GitHub 来源

支持 GitHub Raw、GitHub 文件页面（自动转成 Raw）和 jsDelivr GitHub 镜像。暂支持 text/classical、text/domain、text/ipcidr 与 YAML payload 格式，不接受仓库目录、网页、空文件、不受支持的规则格式或超出 1 MB 的文件。

保存 GitHub 分组时会实际下载来源，校验重定向目标、HTTP 状态、UTF-8 内容和规则结构，保存 `checkedAt` 与 `ruleCount`。校验失败不会覆盖旧分组。校验只代表当次可用，客户端仍按规则提供器刷新间隔下载后续更新。

初始 GitHub 公共分组仅保留当前用得到且已校验的 ACL4SSR BanAD 和 ChinaDomain 官方 Raw 来源。旧 jsDelivr 镜像在当前服务器返回 403，已从默认来源中移除；不加入额外的失效、重复或无用途来源。客户端通过 PROXY 下载这些公共规则源。

## API

- `GET/POST /api/rule-groups`，`PATCH/DELETE /api/rule-groups/:id`
- `GET/POST /api/rule-templates`，`PATCH/DELETE /api/rule-templates/:id`
- `PATCH /api/settings`：`defaultRuleTemplate`
- 创建/编辑订阅：`ruleTemplate` 指定已有模板 ID。

以上均为管理员接口，沿用现有身份验证、CSRF 和审计。正在被模板引用的分组不能删除；内置、默认或正在被订阅使用的模板不能删除。无效模板引用返回错误，不会静默降级丢失直连规则。

## 验证

`tests/rule-templates.test.mjs` 覆盖参数与来源校验、独立分组组合、持久化、冲突去重、引用删除保护，以及 API 的分组 → 模板 → 订阅 → 更新 YAML 完整流程。发布前执行完整回归、实际 Mihomo 校验和浏览器交互检查。

### 2026-11-28 发布核验

- 已建立「GitHub 公共规则」「公司规则」「家庭规则」，组合为默认模板「公司与家庭 + GitHub」，主力订阅已绑定，订阅链接不变。
- 官方 Raw 来源真实 HTTP 200：BanAD 589 条，ChinaDomain 643 条；本机 Mihomo 也已下载并加载相同条目数。
- 22 个单元测试、11 组端到端回归通过；真实订阅返回 200、实际 Mihomo 配置校验和热加载通过。
- 浏览器已检查分组类型切换、模板勾选实时预览、新订阅默认模板与切换预览、引用删除保护。
- 直连分组卡片只显示自己的域名、网段和复用说明，避免误显示某个模板的基础分流。


## 手动规则分组（2026-11-29）

新建分组选择「手动有序规则」。左侧选择规则类型、内容、策略与适用的 `src` / `no-resolve` 选项，添加前置或后置规则；右侧可筛选、编辑、删除、上下移动或切换前后置。筛选只影响显示，不改变完整列表的顺序。编辑现有规则后须点「更新当前规则」；分组底部「取消」丢弃全部未保存修改。

「高级批量编辑」按前置、后置分别填写，每行 `TYPE,内容,策略[,选项]`；兼容 `- ` 列表前缀和带引号的单条规则，忽略空行、`#` 注释。应用前统一校验，任何一行失败都保留原草稿。「保存分组」也会校验高级文本；只有保存成功后才写入数据库，随后按现有流程组合模板、绑定订阅。保存和客户端更新不会覆盖已存的手动组。

实际匹配顺序为：**所选公司/家庭域名与额外网段 → 私网/Tailscale/IPv6 内网 → 手动前置 → 基础与 GitHub 公共分流 → 手动后置 → 最终 MATCH**。同一位置内按模板的分组顺序、分组的列表顺序展开；完全相同规则去重。MATCH 只能有一条、只在后置末尾，替换默认 MATCH,PROXY；不同组存在冲突兜底会拒绝保存。内网与所选直连例外始终保留在手动规则前。手动 DIRECT 的 DOMAIN 精确域名、DOMAIN-SUFFIX 后缀会单独加入 system DNS 与 fake-ip-filter，原有路由位置保持不变，不提升为优先直连；正则、逻辑等复杂条件不自动推断 DNS，需要公司/家庭 DNS 跟随系统/VPN 时，请继续选择相应直连域名分组。

覆盖当前 Windows Mihomo v1.19.33 的 35 种规则：DOMAIN 系列、IPv4/IPv6 CIDR、来源 IP/后缀、GEOIP/SRC-GEOIP/GEOSITE、IP-ASN/SRC-IP-ASN、来源/目标/入站端口、DSCP、NETWORK、6 种进程名称/路径匹配、IN-TYPE/IN-USER/IN-NAME/REMATCH-NAME、RULE-SET、AND/OR/NOT、MATCH。策略为配置中已有的 DIRECT、PROXY、AUTO 及核心内置 REJECT、REJECT-DROP、PASS、COMPATIBLE。UID 仅支持 Linux/Android，当前 Windows 编辑器不展示；SUB-RULE 依赖独立子规则定义，当前不生成。IN-TYPE 已逐项核心校验，不接受不受支持的 MIXED / HYSTERIA。

规则使用前后端共享验证：1–1000 条，内容/控制字符/掩码/端口/ASN/DSCP/选项严格检查，逻辑规则最多嵌套 4 层；正则限常用 RE2 与 JS 均可验证的语法，不支持回溯引用、前后断言、普通内容中逗号（如 `{2,4}` 可改写为不含逗号的等价表达式）。所有手动规则作为完整字符串安全引用生成 YAML，Windows 路径与反斜线可往返。GEOSITE/GEOIP/ASN 依赖客户端已有地理数据库，进程规则依赖客户端权限与进程识别。RULE-SET 填 GitHub 来源卡片显示的标识，模板必须同时选择对应 GitHub 分组；未定义引用不能保存，包含逻辑条件中的引用也会检查。

API 分组增加 `kind: "manual"` 和 `manualRules: [{ type, content, policy, position: "prepend"|"append", options: [] }]`，沿用现有鉴权、审计、模板引用保护和数据库 JSON 持久化，无 schema 迁移。原 direct/remote 分组及旧订阅保持兼容；默认模板和现有订阅绑定不会自动变化。

新增 `tests/manual-rules.test.mjs` 验证类型往返、非法输入/选项400、递归限制、MATCH与引用、组合去重、数据库持久化、保护顺序/DNS、API保存到更新YAML。实际核心验证只用 `-t` 与临时目录，不加载或重启当前代理。

语法依据：[Mihomo 路由规则](https://wiki.metacubex.one/config/rules/)、[v1.19.33 规则解析器](https://github.com/MetaCubeX/mihomo/blob/v1.19.33/rules/parser.go)。
