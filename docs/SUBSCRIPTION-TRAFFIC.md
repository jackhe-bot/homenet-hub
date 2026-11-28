# 订阅流量统计：来源、周期与闭环

## 2026-11-29 根因

本机 Clash 的真实响应头为 `upload=0; download=0; total=536870912000; expire=0`，本地 profiles.yaml 的 extra 也是这些数值。Clash 显示的是订阅服务器响应头，不会自动将本机连接流量回写 HomeNet。

HomeNet 主订阅上下行均为 0，三个节点适配器均为 manual、没有流量端点，没有 usage_report/consume 审计。scheduler 不包含流量轮询逻辑。美国/香港现有 3x-ui 已启用用户统计，可只读查询持久化 client_traffics；日本独立 Xray 没有 StatsService、stats、用户 policy 或 email，目前选 Japan 的流量根本没有可用用户计数。

节点云流量快照（America 16.3 GiB、Japan 70.2 GiB）是节点月总量，绝不代替订阅数据。美国/香港现有静态用户的约 640/183 GiB 是历史累计，也不灌入新 500 GiB 配额。

## 计数实现

新增 `POST /api/webhook/usage-snapshot`，沿用已有 `X-Webhook-Secret`。消息包含 subscriptionId、nodeId、有效用户凭据的 SHA256、sourceKind、sourceEpoch、两个累计字节值、observedAt。身份哈希用实际下发凭据（node_static 或订阅 UUID）计算，不以订阅名称、IP、入站总量猜归属。

接收器保存 `subscription_usage_periods` 与 `subscription_usage_sources` 两张业务表。首次成功快照只建立 baseline；之后只累加非负真实差值。游标和订阅增量在同一个 SQLite 事务中保存，同一时间同一快照重投无变化，旧样本不倒退；同时间不同值拒绝。HTTP 回复丢失、collector 重启不会重复加流量。

计数源重启、身份或来源改变、计数回退会建立新 baseline，保留已有订阅累计量，不冒充已恢复旧历史。对应首个采样前的空窗不计入，并记录基线审计；它是保守的统计空窗，不能声称字节级无损计费。

### 订阅、月份与重置

当前数据库的 500 GiB 是订阅累计额度，没有“订阅每月自动清零”的字段或既定规则。VPS 云流量池的 resetDay/月重置与该订阅周期完全独立，不修改本采集游标。

订阅“重置流量”与管理员向下修改已用量会创建新的 period。新周期的第一个新快照重新 baseline，不将上周期最后一次采样到重置之间的旧差值带入；早于 period 起点的排队消息忽略。重置到首个新 baseline 之间的流量暂不计入，最多为一个正常采样间隔附近的窗口，不伪造精确边界。修改总配额、名称、规则模板或轮换订阅 URL token 不清流量。

### 静态身份与多订阅

当前仅一条订阅，VPS 的目标客户端 UUID 哈希已与下发节点凭据核对，美国/香港一一匹配。统计范围是服务器上的同一身份，不是“仅这一台 Windows 电脑”；手机等使用同一凭据也属于同一身份用量。

以后若多个订阅绑定同一节点、共用同一有效身份，接收器返回 409 并将旧游标标记需要重新 baseline，绝不把同一份流量重复记到多条订阅。新建/编辑订阅会立即使模糊归属游标失效。解除共用后从新 baseline 开始，不把共用期间增量补记给剩下的一条。需要独立计费时应真正分配不同服务器客户端身份，不能仅改面板显示名称。

## 只读 collector

独立 business collector 位于 Ubuntu 12，使用现有 `/root/.ssh/vps-migration/managed` 与既有 known_hosts。美国 SSH 22、香港 57777、日本 22；严格核验主机密钥。读取美国/香港 SQLite `mode=ro` 的单个客户端累计值；日本使用现有 Xray 命令行 StatsQuery，明确 `reset=false`。不改/重启美港代理，不修改节点、UUID、Reality 密钥或配置。

脚本采用 systemd oneshot + 30 秒 timer；没有第二份本地持久游标，幂等状态都在 HomeNet SQLite，避免两端状态不一致。缺失源上报 available=false 而不是 0。管理员 `/api/subscriptions/:id/accounting` 及订阅列表的 usageAccounting 字段给出来源覆盖、基线时间、样本时间、过期/不可用/共享身份状态。有效统计覆盖 3/3 才是完整覆盖。

Webhook 密钥已有配置，部署时应经授权 SSH 在内存中复用到 `/etc/homenet-traffic/webhook.secret`（root 0600），不要打印或写进代码。collector.config.json 不含明文 UUID 或该密钥，只含根管理员配置的源位置与身份哈希。

## 日本统计开通（已获明确授权并执行）

候选文件：`/root/homenet-traffic-review-20261129/japan-config.candidate.json`。原件备份、原件 SHA256、脱敏 diff 在同一目录。已用日本现有 Xray 26.5.9 `run -test` 得到 Configuration OK。用户随后明确要求“那你就开一下，这几个节点都得开”，已校验活动配置与备份一致后替换，并仅重启日本 xray-japan.service 一次；443、回环10085及只读统计查询全部正常。

仅增加：客户端统计 email=homenet-main、stats={}、StatsService、level0 上下行用户统计、127.0.0.1:10085 的本机 API 入站和对应路由。443/UUID/Reality/出站不变。生效已在用户明确允许后替换候选并重启 `xray-japan.service` 一次，短暂中断并重连日本连接；StatsService 本机监听，不开公网管理端口。

部署前应复核活动原件 SHA 和 10085 未被占用；重启后检查 443 与本机10085、相同节点认证正常。若失败，恢复原件并重启回滚。美国、香港复用现有统计，不重启或更改代理核心；日本本次授权仅限开通统计，不包含升级。

## 客户端标准与真实验证

Clash Verge Rev 官方文档规定 subscription-userinfo 的 upload/download/total 单位为字节，expire 为秒时间戳；500 GiB 对应 536870912000。上行/下行取 Xray 用户 uplink/downlink，不反转成 VPS 网卡视角。客户端只在更新订阅后读到新头部，所以修服务器后还需完成一次真实客户端更新。

验证顺序：

1. 保存当前选中 Japan 与三个源快照。
2. 新源先建立 baseline，确认历史 640/183 GiB 不计入。日本必须已具备统计且覆盖状态为3/3。
3. 保持现有 Japan 选中，通过本机7890代理执行一次受控真实下载，例如 Cloudflare 测速的 `https://speed.cloudflare.com/__down?bytes=2097152`，丢弃文件，记录 HTTP 状态和实际 size_download。此为明确标注的测试流量，不手写 DB 数值。
4. 再读取 Japan 用户累计值（reset=false），运行 collector，核对订阅增量与源差值完全一致；并发背景流量/TLS开销可能使差值略大于2MiB，不能硬编码为2MiB。
5. 真正请求原订阅 URL，核对非零 subscription-userinfo 与 DB；URL token 不输出。
6. 在 Clash 原订阅执行更新，核对卡片已用量和 profiles.yaml 的 extra 四字段来自该真实响应，保留原 URL、规则模板和节点选择。

## 测试

新增7项 Node测试覆盖初始大历史baseline、重放/乱序、源重启/回退、月池与订阅周期隔离、多订阅共用身份、源失效、配额、Webhook认证→实际订阅头→reset完整HTTP链路。另有只读凭据选择与Japan配置候选保真Python测试。加入当前完整源码后，38项Node测试与11组E2E回归均通过。

官方依据：[Clash Verge Rev 响应头](https://www.clashverge.dev/guide/url_schemes.html)、[Xray 用户统计](https://xtls.github.io/config/stats.html)。


## 已部署验证

三个节点均已接入30秒只读采集timer，有效覆盖3/3。基线未导入旧历史量，现有Japan选择保持。通过本机7890实际下载Cloudflare 2,097,152字节成功，接收器读取真实累计差值；并发背景流量一并计数。实际订阅响应200且userinfo为非零字节。本机Clash在原订阅点刷新后已从0.00B变为11.9MB / 500GB；未改URL、模板、节点选择或全局覆写。订阅卡片按客户端更新订阅时读取快照，不是逐秒流量仪表。

采集器使用全局持久flock，手动运行与timer不会重叠提交。成功样本保留VPS源端读取时间，SSH返回延迟不会把旧累计值标成较新；接收器统一拒绝过期失败/成功消息，避免重复记账或状态倒退。源端时钟需要同步；超出允许时差返回不可用，不伪造新时间。
