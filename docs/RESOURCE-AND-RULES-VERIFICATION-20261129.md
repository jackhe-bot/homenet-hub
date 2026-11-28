# 2026-11-29 资源显示、订阅流量与规则交互验收

## 已部署并验证

- PVE 前台CPU/内存约5秒、后台30秒、磁盘约25秒；切回立即刷新，单请求/过期响应保护。真实浏览器跨多轮采样数据变化，菜单和VNC持续保留。显式刷新或保存名称后的资源卡片可见（opacity=1）。
- 运行时长在状态旁；IP独占一行显示完整；磁盘与CPU/内存同样单行数值+进度条；优雅关机在更多菜单。名称在更多菜单编辑，专用名称接口与Options权限、digest、字段白名单及持久化已验。
- Ubuntu最初系统已用约6.19GiB，进程PSS约5.77GiB：GitLab约3.66GiB、两个有意串联的模型服务约1.05GiB；缓存与可回收slab较多，未观察到持续泄漏/OOM。完整分析另见ubuntu-memory-analysis.md。
- Ubuntu动态8–16GiB、Hermes4–8GiB、Windows8–12GiB。Windows GPU与音频直通已移除；签名Balloon驱动/服务上线，VmLck=0，RDP可达，已实际归还内存。Linux冷页有约1.44GiB进入swap，验证时无持续换页/OOM。
- iStoreOS/net-core/Ubuntu/Hermes已读真实系统文件占用，保留映射/虚拟盘分配详情。iStoreOS根overlay与/overlay去重，free和available差20MiB正确保留。
- 三个VPS用户统计采集覆盖3/3，30秒timer。美国/香港只读复用现有3x-ui统计；用户明确授权日本仅开统计并重启一次，节点凭据/443/Reality均未改变。历史大累计只做baseline；真实2MiB下载成功，数据库与subscription-userinfo一致，Clash原订阅更新后显示11.9MB/500GB。现有Japan选择、URL和覆写保留。
- 采集器全局flock与源端观测时间，接收器乱序/重放/计数回退/重置周期/共享身份保护均验；其余12个业务/代理容器ID和启动时间未变。
- 新手动规则分组按参考交互：类型/内容/策略、前后置、筛选、编辑删除、排序、跨位置、高级批量导入和取消。35类型和7策略已用本机Mihomo v1.19.33解析；UID平台依赖、SUB-RULE定义依赖在界面说明。公司/家庭/私网优先，DIRECT普通域名配系统DNS而不提升手动路由位置。
- 真实浏览器完整验证手动草稿操作和非法IP拦截，取消后原GitHub/公司/家庭三个分组仍在；新组/API/DB/模板/YAML持久化在隔离测试中验证，未向生产灌入测试规则。

## 检查记录

整合78项Node测试+11组E2E通过，iStore与FS回归及流量并发15项Python通过；其余内存/流量读取/候选配置测试亦通过。模块文档README、ARCHITECTURE、PVE-RESOURCE-USAGE、RULE-TEMPLATES、SUBSCRIPTION-TRAFFIC已更新。

Windows统计服务已实际运行，现有Balloon仍运行；PVE真实get-fsinfo已读C盘157.0/411.1GiB，虚拟盘512GiB。只开放六项必要RPC，未重启；最后界面链路验收见PVE-RESOURCE-USAGE.md。
