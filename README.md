# HomeNet Hub

> 零外部依赖的 Node.js 24 + 原生 SQLite 自托管 HomeLab 网络基础设施控制平面。  
> 基于 **Apple HIG Liquid Glass × Google Material 3 Expressive** 明暗双主题 Bento 卡片设计语言，统一管理 **VPS 节点与 Clash Verge 订阅流量引擎**、**Tailscale / Headscale 私有组网** 与 **OpenLucky 反向代理及 SSL 证书**。

[![Node.js](https://img.shields.io/badge/Node.js-24%2B%20(Zero%20Deps)-339933)](#快速开始5-分钟部署)
[![SQLite](https://img.shields.io/badge/Database-node%3Asqlite%20WAL-003B57)](#核心特性)
[![License](https://img.shields.io/badge/License-MIT-blue)](LICENSE)

---

## 核心特性

### 1. VPS 节点与 Clash Verge 订阅流量引擎
- **多协议节点纳管与一键导入**：支持 `VLESS (Reality / WS / TLS)`、`Hysteria2`、`Trojan`、`VMess` 节点管理；支持直接粘贴 `vless://`、`trojan://`、`hysteria2://`、`hy2://`、`vmess://` 链接或 Clash YAML 代理片段自动解析入库。
- **双凭据分发模式**：支持节点静态凭据（`node_static`）与按订阅独立 UUID 分发（`per_subscription`），同时支持按节点绑定 `3x-ui`、`xray-stats`、`webhook` 或 `manual` 流量同步适配器。
- **标准 Clash Verge / Mihomo 响应头**：动态下发 YAML 订阅并注入 `Subscription-Userinfo`、`Profile-Update-Interval`、`Profile-Web-Page-Url`、`X-Device-Limit`、`X-Active-Devices` 与 `Content-Disposition` 响应头，客户端自动展示已用/总流量、到期时间与设备槽位状态。
- **单订阅设备数上限与在线设备踢出**：支持为每个订阅独立设置同时允许登录/使用设备数上限（`maxDevices`，`0` 为不限制），配合全局可调的活跃判定窗口（`deviceWindowHours`，默认 24 小时，填 `0` 为持久绑定）；订阅拉取端对所有节点即时执行设备指纹门控，绑定 `3x-ui` 适配器节点时还会自动同步 `limitIp` 实现数据面并发限制；控制台支持实时查看活跃/历史设备列表、来源 IP 与客户端类型，并支持一键踢出单台设备或清空全部设备。
- **超额自动熔断与隔离分享页**：支持按流量上限或到期时间自动熔断（返回 `403` 阻断或 `200` 占位提示 YAML）；提供完全隔离的 `/share/:token` 访客状态页（展示剩余流量、允许设备数与活跃数、一键唤起 Clash Verge、下载 YAML、二维码扫码，零管理台暴露）。
- **周期性 TCP 延迟探测与月度重置**：内置无依赖 `node:net` TCP RTT 探测与按 `resetDay` 自动清零节点月度流量。

### 2. Tailscale / Headscale 私有组网管理
- **跨版本兼容（Headscale v0.23 ~ v0.29+）**：统一读取用户、设备节点与 Pre-Auth Key 状态，兼容不同版本的路由字段格式。
- **子网路由与出口节点审批**：可视化识别待审批路由（`pendingRoutes`）与 Exit Node（`0.0.0.0/0`、`::/0`），支持一键审批、节点重命名与移除。
- **Pre-Auth Key 安全签发**：签发可复用/临时密钥并自动生成 Linux、macOS、Windows、Docker、Subnet Router 与 Exit Node 接入命令；列表接口严格脱敏，明文密钥仅在创建瞬间返回一次且绝不写入审计日志。

### 3. OpenLucky 反代与 SSL 证书管理
- **分组导航与双端路由 Bento 卡片**：按服务分组色标 Chips 与场景筛选（双端互通 / 仅内网 / 仅公网 / 经 WAF·SSO / 已停用）聚合展示 `default`（外网）与 `home`（内网）规则，支持缺失端一键预填补全与**可视化双端流向配置抽屉**。
- **外网认证绕过头自动清理**：为外网（`default`）监听创建规则时默认置空可配置的 `OPENLUCKY_LAN_AUTH_HEADER`，防止内网免登头被外网请求伪造。
- **写前强制自动备份快照**：在执行新增/修改/删除反代规则或触发 SSL 证书续签前，强制调用 OpenLucky 导出完整配置快照落盘至 `DATA_DIR/backups/openlucky/`，**备份失败立即中止写操作**，并自动滚动保留最近 30 份快照。
- **SSL 证书环形倒计时与双向反查**：72px SVG 环形倒计时仪按剩余天数自动分级预警，点击「已绑定服务」可一键反向筛选关联反代规则，支持手动一键续签。

### 4. Apple × Google 明暗双主题、OIDC 一键登录与极致轻量化
- **高质感明暗双主题与物理弹簧动效**：默认 Apple Porcelain 亮色瓷白卡片风格，顶栏一键无缝切换 Apple Graphite 暗夜曜石模式；配备浮动毛玻璃侧边栏、弹性滑块分段器、SVG 环形进度仪、极光流体登录页与零遮挡顶部灵动胶囊通知。
- **零外部 npm 依赖**：后端完全基于 Node.js 原生模块（`node:http`、`node:sqlite`、`node:crypto`、`node:net`、`fetch`），前端采用无打包原生 ES Modules，容器镜像仅基于 `node:24-alpine`。
- **多模式安全鉴权**：支持首次启动 Web 注册/环境变量初始化的本地管理员（`scrypt` 随机加盐 + 防爆破 IP 限速）、**OIDC / OAuth2 PKCE (S256)** 单点登录、静态 `ADMIN_TOKEN` 以及严格限定源 IP 的 `ForwardAuth` 可信反代头。
- **统一总览与审计追踪**：聚合全链路架构拓扑、24 小时 / 7 天流量趋势、跨模块实时告警与操作审计日志，支持脱敏配置导出。

---

## 系统架构

```mermaid
flowchart TB
  subgraph Clients["客户端与访问入口"]
    AdminUI["管理员浏览器 (SPA 控制台)"]
    GuestUI["订阅访客浏览器 (/share/:token 隔离页)"]
    ClashClient["Clash Verge / Mihomo 客户端 (/sub/:token)"]
    WebhookSrc["外部流量采集脚本 (/api/webhook/usage)"]
  end

  subgraph Core["HomeNet Hub (Node.js 24 零依赖服务)"]
    Router["HTTP 路由与静态资源层 (server/index.mjs)"]
    Auth["鉴权中心 (scrypt / Session / OIDC PKCE / Token / ForwardAuth)"]
    SubEngine["Clash YAML 生成与熔断引擎 (clash-builder.mjs)"]
    Scheduler["后台调度器 (TCP 探针 / 过期与熔断 / 月度重置)"]
    SQLite[("原生 SQLite 数据库 (WAL 模式)")]
    BackupStore[("本地快照目录 (backups/openlucky)")]
  end

  subgraph Integrations["外部基础设施集成"]
    OIDC["OIDC 身份提供商 (如 Authentik)"]
    Headscale["Headscale 控制平面 (v0.23 - v0.29+)"]
    OpenLucky["OpenLucky 反代网关 (v0.1.0)"]
    VPSNodes["VPS 代理节点 (TCP 探针 / 3x-ui / Xray Stats / Webhook)"]
  end

  AdminUI --> Router
  GuestUI --> Router
  ClashClient --> Router
  WebhookSrc --> Router

  Router --> Auth
  Router --> SubEngine
  Auth <--> OIDC
  Auth <--> SQLite
  SubEngine <--> SQLite
  Scheduler <--> SQLite
  Scheduler -.->|TCP RTT 探测| VPSNodes

  Router <-->|Bearer API Key| Headscale
  Router -->|写前强制导出快照| BackupStore
  Router <-->|Session Cookie + X-OpenLucky| OpenLucky
  Router <-->|节点适配器| VPSNodes
```

更多前后端模块化设计、SQLite 表结构与安全边界详解，请参阅 [系统架构与安全设计文档](docs/ARCHITECTURE.md)。

---

## 快速开始（5 分钟部署）

### 方式一：Docker Compose 部署（推荐）

1. 克隆仓库并准备环境变量文件：

```bash
git clone https://github.com/your-org/homenet-hub.git
cd homenet-hub
cp .env.example .env
```

2. 按需编辑 `.env`（至少修改 `WEBHOOK_SECRET`，并填写 `BASE_URL`）。若仅想快速体验完整交互界面，可直接开启演示模式：

```env
BASE_URL=http://127.0.0.1:8787
DEMO_MODE=true
WEBHOOK_SECRET=replace-with-a-random-32-char-secret
```

3. 构建并启动容器：

```bash
docker compose up -d --build
```

4. 查看健康状态并打开浏览器访问 `http://127.0.0.1:8787`：

```bash
curl http://127.0.0.1:8787/healthz
```

### 方式二：Node.js 24 本地直接启动

> 环境要求：Node.js `>= 22.0.0`（推荐 **Node.js 24 LTS**，内置稳定的 `node:sqlite` 模块），无需执行 `npm install`。

```bash
cp .env.example .env
# 启动零依赖演示模式（自动注入安全 RFC 占位节点、订阅与模拟 Headscale/OpenLucky 后端）
DEMO_MODE=true npm start
```

Windows PowerShell 7 启动示例：

```powershell
Copy-Item .env.example .env
$env:DEMO_MODE = "true"
npm start
```

运行内置端到端测试：

```bash
npm test
```

### 关于 `DEMO_MODE=true` 零依赖体验模式

设置 `DEMO_MODE=true` 后，HomeNet Hub 无需连接真实的 Headscale、OpenLucky 或外部 VPS 即可开箱体验全部核心流程：
- 自动使用 RFC 5737 保留测试网段（`192.0.2.0/24`、`198.51.100.0/24`、`203.0.113.0/24`）与 `example.com` 占位域名初始化演示 VPS 节点、订阅与 24 小时 / 7 天流量曲线。
- Headscale 与 OpenLucky 适配器自动切换为可交互的内存模拟后端，支持创建 Pre-Auth Key、审批路由、增删反代规则、触发写前快照与模拟续签证书。
- **生产部署请务必将 `DEMO_MODE=false`**（默认值），避免使用演示数据。

---

## 首次启动初始化与 OIDC / Authentik 一键登录

### 首次启动初始化流程

HomeNet Hub 首次启动时若 `users` 表为空，支持以下两种管理员初始化方式：

1. **Web 交互式注册（默认推荐）**：
   - 不设置 `ADMIN_USERNAME` 和 `ADMIN_PASSWORD`。
   - 启动服务后访问控制台，页面会自动进入首次初始化向导，设置管理员用户名（2~64 字符）与强密码（至少 8 位）后自动签发 `HttpOnly` 会话 Cookie 并进入主控台。
   - 初始化完成后，`/api/auth/setup` 接口会自动永久关闭（返回 `403`）。
2. **环境变量无人值守初始化**：
   - 首次启动前同时配置 `ADMIN_USERNAME` 与长度不少于 8 位的 `ADMIN_PASSWORD`。
   - 服务启动时自动通过 `scrypt` 哈希写入首个管理员账号并记录审计日志；后续重启若库中已有用户则自动跳过。

### OIDC / Authentik 一键登录集成指南

HomeNet Hub 内置基于 **OIDC Discovery + Authorization Code + PKCE (`S256`)** 的单点登录实现，兼容 Authentik、Authelia、Keycloak、Pocket ID 等标准 OIDC 身份提供商。

下面以 Authentik（示例域名 `auth.example.com`）与 HomeNet Hub（示例域名 `homenet.example.com`）为例：

1. **在 Authentik 中创建 OAuth2/OpenID Provider 与 Application**：
   - 登录 `https://auth.example.com`，创建类型为 **OAuth2/OpenID Provider** 的提供者。
   - **Client type**：推荐 `Confidential`（同时使用 `Client Secret` + `PKCE S256`）。
   - **Redirect URIs / Origins**：添加严格回调地址：
     ```text
     https://homenet.example.com/auth/oidc/callback
     ```
   - **Scopes**：勾选 `openid`、`profile`、`email`。
   - 将该 Provider 绑定至 Application（假设 slug 为 `homenet-hub`），记录 **OpenID Configuration Issuer**、**Client ID** 与 **Client Secret**。

2. **在 HomeNet Hub 的 `.env` 中配置 OIDC 参数**：

```env
BASE_URL=https://homenet.example.com
OIDC_ISSUER=https://auth.example.com/application/o/homenet-hub/
OIDC_CLIENT_ID=your-oidc-client-id
OIDC_CLIENT_SECRET=your-oidc-client-secret
OIDC_REDIRECT_URI=https://homenet.example.com/auth/oidc/callback
OIDC_PROVIDER_NAME=Authentik SSO
OIDC_SCOPES=openid profile email
# 强烈建议配置允许登录的用户白名单（匹配 preferred_username / email / sub，不区分大小写）
OIDC_ALLOWED_USERS=admin,admin@example.com
```

3. **重启服务验证**：
   - 访问 `https://homenet.example.com`，登录页将自动展示 **「使用 Authentik SSO 登录」** 按钮。
   - 点击后将携带随机 `state`、`nonce` 及 `S256` 挑战码跳转至 `auth.example.com`，回调验签通过且命中 `OIDC_ALLOWED_USERS` 白名单后自动签发会话 Cookie。

> 提示：若使用反向代理（如 OpenLucky / Nginx / Caddy）在前方执行 ForwardAuth，也可显式同时配置 `TRUSTED_PROXY_HEADER` 与 `TRUSTED_PROXY_IPS`。仅当直连 TCP 来源 IP 命中 `TRUSTED_PROXY_IPS` 时才会信任对应请求头，避免请求头伪造风险。

---

## Headscale 与 OpenLucky 接入说明

### Headscale 接入（兼容 v0.23 ~ v0.29+）

1. 在 Headscale 宿主机生成具备有效期的 API Key：

```bash
headscale apikeys create --expiration 90d
```

2. 推荐通过只读文件挂载 API Key（优于明文环境变量）：

```bash
mkdir -p ./secrets
printf '%s' 'your-generated-headscale-api-key' > ./secrets/headscale_api_key
chmod 600 ./secrets/headscale_api_key
```

3. 在 `.env` 中配置 Headscale 连接参数（并可在 `compose.yaml` 中取消 `./secrets/headscale_api_key:/run/secrets/headscale_api_key:ro` 挂载注释）：

```env
# 后端请求 Headscale API 的内网或直连地址
HEADSCALE_URL=http://10.0.0.10:8080
# 生成 tailscale up 命令时使用的公网控制面地址
HEADSCALE_CONTROL_URL=https://hs.example.com
# 生产环境优先使用密钥文件
HEADSCALE_API_KEY_FILE=/run/secrets/headscale_api_key
# 可选：若部署了 Headplane，可在界面提供直达入口
HEADPLANE_PUBLIC_URL=https://headplane.example.com
```

4. 接入后即可在 **私有组网 Mesh** 页面查看节点在线状态、一键审批子网/出口路由、重命名或删除节点、签发 Pre-Auth Key 并复制各平台接入命令。

### OpenLucky 接入与写前强制备份机制

1. 在 `.env` 中配置 OpenLucky 网关地址与管理员凭据：

```env
# 后端访问 OpenLucky API 的地址
OPENLUCKY_URL=http://10.0.0.10:16601
OPENLUCKY_USERNAME=admin
OPENLUCKY_PASSWORD=change-me-openlucky-password
# 可选：顶部快捷跳转按钮使用的 OpenLucky 后台访问地址
OPENLUCKY_PUBLIC_URL=https://proxy.example.com
# 外网监听（default）自动置空的内网免登请求头名称
OPENLUCKY_LAN_AUTH_HEADER=X-Lan-Auth-Bypass
```

2. **强制写前自动备份快照机制（铁律）**：
   - HomeNet Hub 对 OpenLucky 执行**任何写操作**（新增反代规则 `POST /api/openlucky/web`、修改规则 `PUT /api/openlucky/web/:id`、删除规则 `DELETE /api/openlucky/web/:id`、触发证书续签 `POST /api/openlucky/certificates/:id/renew`）之前，都会先调用 OpenLucky 的 `POST /api/v1/backup/export` 导出全量配置快照并写入 `DATA_DIR/backups/openlucky/backup-<timestamp>-<reason>.json`。
   - **若导出或磁盘写入失败，本次写操作会立即中止并报错，绝不盲改线上网关配置。**
   - 本地快照目录自动滚动保留最近 **30 份**备份，也可随时在控制台点击手动导出快照用于紧急回滚。

---

## Clash Verge 订阅头、超额熔断与 Webhook 上报

### 1. 标准订阅响应头

当 Clash Verge / Mihomo 请求 `GET /sub/:token` 时，服务端会自动附带以下响应头：

```http
Content-Type: text/yaml; charset=utf-8
Profile-Update-Interval: 12
Content-Disposition: attachment; filename="homenet-sub.yaml"; filename*=UTF-8''%E4%B8%BB%E5%8A%9B%E8%AE%BE%E5%A4%87%E8%AE%A2%E9%98%85.yaml
Subscription-Userinfo: upload=13421772800; download=90409061580; total=536870912000; expire=1806537600
Profile-Web-Page-Url: https://homenet.example.com/share/<token>
Cache-Control: no-store, no-cache, must-revalidate
X-Subscription-Status: active
X-Device-Limit: 3
X-Active-Devices: 1
```

客户端解析 `Subscription-Userinfo` 后，将在订阅卡片中实时显示已用流量、总配额和过期时间；`X-Device-Limit` 与 `X-Active-Devices` 实时反馈当前订阅允许的同时在线设备上限与活跃设备数；点击卡片上的网页图标可直接打开隔离的 `/share/:token` 状态页。

### 2. 超额自动熔断与设备数门控策略

当订阅已用流量（`uploadBytes + downloadBytes`）达到或超过 `quotaBytes`（且全局设置 `autoCircuitBreak` 为开启状态），或达到 `expireAt` 时：
- 订阅状态自动切换为 `exhausted` 或 `expired`，并记录审计日志；
- 若关联 VPS 节点配置了 `3x-ui` 或 `webhook` 适配器，系统将同步尽力推送禁用对应客户端 UUID 的通知；
- 若订阅设置了 `maxDevices > 0` 且在全局 `deviceWindowHours` 活跃窗口内（默认 `24` 小时，`0` 表示持久绑定）已占满设备槽位，新设备拉取 `/sub/:token` 时将触发设备数门控（`device_limit`）；管理员可在控制台订阅详情抽屉的「在线设备」标签页随时调整上限或一键踢出闲置设备，绑定 `3x-ui` 适配器节点时也会同步更新 `limitIp`；
- 客户端再次拉取 `/sub/:token` 时，根据全局设置 `blockedSubBehavior`（或请求参数 `?fallback=notice`）执行两种策略之一：
  - **`reject`（默认）**：返回 `HTTP 403` JSON 错误并保留 `Subscription-Userinfo` 响应头，直接阻断拉取。
  - **`notice`**：返回 `HTTP 200` 的占位提示 YAML（节点名称展示熔断/过期原因与用量，所有流量回退 `DIRECT`），避免客户端拉取失败时保留旧节点缓存。

### 3. Webhook 流量上报接入示例

VPS 上的统计脚本、Xray 采集器或定时任务可通过 `POST /api/webhook/usage` 增量上报订阅或节点的上/下行流量（使用 `X-Webhook-Secret` 请求头进行常量时间鉴权）：

- 支持按 `subscriptionId`、`token` 或 `email` 匹配订阅，可同时传 `nodeId` 累计节点月度流量；
- 流量字段支持字节（`uploadBytes` / `downloadBytes`）或兆字节（`uploadMb` / `downloadMb`）。

```bash
curl -X POST "https://homenet.example.com/api/webhook/usage" \
  -H "Content-Type: application/json" \
  -H "X-Webhook-Secret: change-me-webhook-secret" \
  -d '{
    "subscriptionId": "sub_main_demo",
    "nodeId": "node_hk_demo",
    "uploadMb": 128.5,
    "downloadMb": 1024.0
  }'
```

成功响应示例：

```json
{
  "ok": true,
  "subscription": { "...": "更新后的订阅对象" },
  "node": { "...": "更新后的节点对象" },
  "newlyExhausted": false
}
```

当 `newlyExhausted` 为 `true` 时，表示本次上报刚好触发该订阅的超额自动熔断。

---

## 环境变量完整速查表

> 与仓库根目录 [`.env.example`](.env.example) 保持 100% 同步。生产环境请将 `.env.example` 复制为 `.env` 后修改，切勿将 `.env` 提交至 Git。

| 变量名 | 默认值 / 示例 | 必填 | 说明 |
| --- | --- | --- | --- |
| `HOST` | `0.0.0.0` | 否 | HTTP 服务监听地址 |
| `PORT` | `8787` | 否 | HTTP 服务监听端口 |
| `DATA_DIR` | `./data` | 否 | SQLite 数据库（`homenet-hub.sqlite`）与 OpenLucky 快照存储根目录 |
| `BASE_URL` | `http://127.0.0.1:8787` | 推荐 | 站点对外访问基础 URL，用于生成订阅链接、`/share/:token` 与 OIDC 默认回调地址 |
| `DEMO_MODE` | `false` | 否 | 设为 `true` 时自动写入 RFC 占位演示数据并启用 Headscale / OpenLucky 交互式模拟后端 |
| `SESSION_TTL_HOURS` | `168` | 否 | 管理员登录会话 Cookie 有效期（小时，最小为 `1`，默认 7 天） |
| `ADMIN_USERNAME` | `admin`（未设置） | 否 | 首次启动自动初始化的管理员用户名（需与 `ADMIN_PASSWORD` 同时设置；留空则使用 Web 注册页） |
| `ADMIN_PASSWORD` | `change-me-strong-password`（未设置） | 否 | 首次启动自动初始化的管理员密码（至少 8 位；仅在 `users` 表为空时生效） |
| `ADMIN_TOKEN` | 空 | 否 | 可选静态 API 令牌，支持 `X-Admin-Token` 或 `Authorization: Bearer` 请求头用于自动化调用 |
| `OIDC_ISSUER` | `https://sso.example.com/application/o/homenet-hub/` | 否 | OIDC 身份提供商 Issuer 地址（与 `OIDC_CLIENT_ID` 同时配置时启用 OIDC） |
| `OIDC_CLIENT_ID` | `your-oidc-client-id` | 否 | OIDC 应用客户端 ID |
| `OIDC_CLIENT_SECRET` | `your-oidc-client-secret` | 否 | OIDC 应用客户端密钥（Confidential 客户端必填） |
| `OIDC_REDIRECT_URI` | `https://hub.example.com/auth/oidc/callback` | 否 | OIDC 回调地址；留空时按 `BASE_URL + /auth/oidc/callback` 自动推导 |
| `OIDC_PROVIDER_NAME` | `SSO`（示例 `Authentik SSO`） | 否 | 登录页 OIDC 按钮显示的身份提供商名称 |
| `OIDC_SCOPES` | `openid profile email` | 否 | OIDC 授权申请的 Scope 列表（空格分隔） |
| `OIDC_ALLOWED_USERS` | 空（示例 `admin,admin@example.com`） | 推荐 | 逗号分隔的 OIDC 允许用户白名单（匹配 `preferred_username`、`email` 或 `sub`；留空允许所有已认证用户） |
| `TRUSTED_PROXY_HEADER` | 空（示例 `X-Forwarded-User`） | 否 | ForwardAuth 用户名请求头（必须与 `TRUSTED_PROXY_IPS` 同时显式配置才生效） |
| `TRUSTED_PROXY_IPS` | 空（示例 `127.0.0.1,::1,10.0.0.10`） | 否 | 允许传递 ForwardAuth 头及 `X-Forwarded-For` 的直连反向代理 IP 白名单（逗号分隔） |
| `WEBHOOK_SECRET` | `change-me-webhook-secret` | 推荐 | `POST /api/webhook/usage` 接口的 `X-Webhook-Secret` 校验密钥；未设置时接口拒绝所有请求 |
| `PROBE_INTERVAL_MIN` | `15` | 否 | 后台自动 TCP 延迟探测周期（分钟，设为 `0` 关闭定时探测；`DEMO_MODE=true` 下不执行真实外网探测） |
| `HEADSCALE_URL` | 空（示例 `http://10.0.0.10:8080`） | 否 | Headscale API 访问地址；留空时 Headscale 模块回退至模拟展示模式 |
| `HEADSCALE_CONTROL_URL` | 空（示例 `https://hs.example.com`） | 否 | 生成 `tailscale up --login-server=...` 接入命令时展示的公网控制面地址 |
| `HEADSCALE_API_KEY` | 空 | 否 | Headscale Bearer API Key（生产环境优先推荐使用 `HEADSCALE_API_KEY_FILE`） |
| `HEADSCALE_API_KEY_FILE` | 空（示例 `/run/secrets/headscale_api_key`） | 否 | 存放 Headscale API Key 的只读文件路径，优先级高于 `HEADSCALE_API_KEY` |
| `HEADPLANE_PUBLIC_URL` | 空（示例 `https://headplane.example.com`） | 否 | 可选 Headplane 面板外链地址 |
| `OPENLUCKY_URL` | 空（示例 `http://10.0.0.10:16601`） | 否 | OpenLucky 后台 API 地址；留空时 OpenLucky 模块回退至模拟展示模式 |
| `OPENLUCKY_USERNAME` | 空（示例 `admin`） | 否 | OpenLucky 管理员登录用户名 |
| `OPENLUCKY_PASSWORD` | 空（示例 `change-me-openlucky-password`） | 否 | OpenLucky 管理员登录密码 |
| `OPENLUCKY_PUBLIC_URL` | 空（示例 `https://proxy.example.com`） | 否 | 可选 OpenLucky 原生控制台外链地址，配置后将在顶部导航栏展示快捷入口 |
| `OPENLUCKY_LAN_AUTH_HEADER` | `X-Lan-Auth-Bypass` | 否 | 创建外网（`default`）反代规则并启用头清理时，自动置空的请求头名称 |

> 附注：后端还支持内部调试开关 `ENABLE_SCHEDULER`（默认 `true`），可在单元测试中设为 `false` 以禁用后台定时器。

---

## 开源协议与安全声明

- **开源协议**：本项目基于 [MIT License](LICENSE) 开源，允许自由使用、修改与分发。
- **安全与合规声明**：
  1. 本项目定位为个人 HomeLab / 自托管网络基础设施的可视化控制平面，用于合法合规的个人服务器运维、内网组网与反向代理管理。请严格遵守所在国家与地区的法律法规。
  2. 生产部署时请务必通过 HTTPS 暴露服务，使用强随机密钥替换所有默认占位值（`WEBHOOK_SECRET`、`ADMIN_TOKEN`、管理员密码等），并做好 `DATA_DIR`（含 SQLite 数据库与 OpenLucky 快照）的权限隔离与定期异地备份。
  3. 切勿将 `.env`、`*.sqlite`、`data/`、`secrets/` 或真实证书/私钥文件提交至任何公共代码仓库。
  4. 如发现潜在安全漏洞，请勿在公开 Issue 中直接披露可利用细节，建议通过私有安全渠道联系维护者协同修复。
