# 部署与辅助通道

## 应用部署

按 README 克隆仓库，复制 `.env.example` 为 `.env`，填写本机配置后运行 `docker compose up -d --build`。Compose 中可选集成需取消对应 environment 与只读卷挂载的注释；仅在 `.env` 填值不会自动启用被注释的 environment 项。

更新时先备份 SQLite（使用 SQLite 在线 backup 或停机一致备份，不能只复制正在写入的主文件）、部署配置及 secrets。获取目标提交，运行测试，再构建启动。检查 healthz 与登录，以及节点/订阅、规则分组/模板、日志列表等接口。回滚代码前确认数据库迁移兼容性，保留上线前的完整数据备份。

## 原生面板

`/native/openlucky/` 和 `/native/pve/` 使用 Hub 后端代理，不需要单独公开管理域名或让客户端直连内网 IP。需先登录 Hub，再完成原生面板自身登录。外层反代必须支持 WebSocket Upgrade；验证 PVE VNC 时检查真实画面和正常关闭。不要将原生密码写入 URL 或前端代码。

## 可选宿主机辅助功能

| 功能 | 配置与安装 |
|---|---|
| ISO 重命名、PVE 客体统计 | `PVE_ISO_RENAME_HOST`；只读挂载 `/run/secrets/pve_iso_rename_key`、`/run/secrets/pve_iso_known_hosts`。PVE 安装 `scripts/pve-iso-rename.py`，其调用的统计脚本见 PVE 模块文档。SSH 必须限定 forced-command、来源与 known_hosts。 |
| Headscale Split DNS | `HEADSCALE_DNS_HOST`、`HEADSCALE_DNS_KEY_FILE`、`HEADSCALE_DNS_KNOWN_HOSTS_FILE`；安装 `scripts/headscale-dns-helper.py` 和 Python/PyYAML。规则写入及重启行为见 MESH-ROUTING.md，仅在管理员明确应用时执行。 |
| 订阅流量采集 | `scripts/homenet-traffic-collector.py` 及示例 systemd service/timer；源端安装只读 `read-vps-user-traffic.py`，配置和凭据由管理员在主机外置保存。详见 SUBSCRIPTION-TRAFFIC.md。 |
| 客体文件系统占用 | `pve-filesystem-metrics.py`、`guest-filesystem-readonly.py`、`istore-filesystem-readonly.sh`；具体适配和缺失数据行为见 PVE-RESOURCE-USAGE.md。 |

这些辅助程序不会因构建 Hub 镜像而自动安装或运行。没有配置的集成应显示未配置/未知；不得把缺失统计解释为零占用。仓库不包含实际 SSH 私钥、SMB 密码、API Token、数据库、备份或生产 `.env`。

## 同步与并发修改

提交前从当前部署源目录取得清单和文件摘要，按文件合并，核对期间是否又发生变更。不要用旧工作副本整体覆盖线上。推送后核对远程提交 SHA 和线上源码摘要；源码与容器内 `server/`、`public/`、`package.json` 分别比对。CI 仅验证代码，不能代替带真实上游的登录/VNC和移动端验收。
