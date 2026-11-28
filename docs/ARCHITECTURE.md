# HomeNet Hub 系统架构与安全设计

本文档面向维护者与二次开发者，详细介绍 HomeNet Hub 的前后端模块化架构、交互式双拓扑设计、SQLite 数据表设计（含 `pve_hosts` 多主机配置）、OpenLucky × WAF 无 `docker.sock` 零中断联动机制、SSL 6 小时自动续订守护、Proxmox VE (PVE) 四标签精选全控平面（含零依赖安全 VNC 与原生 Web 终端）、统一异常与攻击日志中心以及红队安全加固边界。

---

## 1. 设计目标与技术选型

域名与子网规则的 API、DNS 下发和恢复流程详见 [MESH-ROUTING.md](MESH-ROUTING.md)。配置保存在 `mesh_routing_rules`，通过受限 SSH helper 实际写入 Headscale Split DNS；子网审批仍由 Headscale 管理，不修改现有代理配置。

HomeNet Hub 坚持 **“零外部依赖、单进程可运维、最小权限集成、默认纵深防御”** 的工程原则：

- **运行时**：Node.js 24 LTS（兼容 `>= 22.0.0`），ESM（`"type": "module"`），零第三方 `dependencies`。
- **持久化**：Node.js 内置 `node:sqlite`（`DatabaseSync`），开启 `WAL` 日志模式、外键约束与 `5000ms` 忙等待超时。
- **前端**：原生 HTML5 + CSS Design Tokens（Apple Porcelain / Graphite 明暗双主题）+ 原生 ES Modules（无需 Webpack / Vite 构建），按路由动态 `import()` 懒加载业务视图；首屏主题初始化抽离为独立 `/js/theme-init.js` 以满足严格 `script-src 'self'` CSP。
- **容器化**：基于 `node:24-alpine`，以非特权用户 `node` 运行，内置 `/healthz` 健康检查探针；**严禁挂载宿主机 `docker.sock`**，所有外部能力通过受控 API / 只读挂载文件完成。

---

## 2. 目录结构与前后端模块化架构

```text
homenet-hub/
├── Dockerfile                    # 非 root 运行的 node:24-alpine 生产镜像
├── compose.yaml                  # Docker Compose 编排模板（含只读密钥与 WAF 路由表挂载示例）
├── .env.example                  # 脱敏环境变量模板
├── package.json                  # 项目元信息与启动/测试脚本（零外部依赖）
├── docs/
│   └── ARCHITECTURE.md           # 本文档
├── server/                       # 后端核心服务层
│   ├── index.mjs                 # HTTP 服务器入口、路径/CSRF 早期闸门、路由与 WebSocket upgrade 分发、优雅退出
│   ├── config.mjs                # .env 解析、环境变量合并、WAF/PVE 配置与密钥文件读取
│   ├── db.mjs                    # SQLite Schema 初始化、CRUD、流量分桶、security_events、pve_hosts 与脱敏工具
│   ├── auth.mjs                  # scrypt 哈希、登录限速、多模鉴权、OIDC PKCE/id_token 校验与 Open Redirect 防护
│   ├── clash-builder.mjs         # Clash/Mihomo YAML 构建器、响应头与节点导入解析器
│   ├── vnc-proxy.mjs             # 零依赖原生 WebSocket 代理（统一托管 VNC 与 termproxy 终端，CSWSH/30s 单次令牌/服务端票据注入）
│   ├── scheduler.mjs             # 后台调度器（60s 维护与日志清理 / 5m 异常汇聚 / TCP 探针 / 6h SSL 续订守护）
│   ├── http-utils.mjs            # Cookie、可信代理 IP、CSRF 校验、严格 CSP/安全头、JSON 防原型污染与静态防穿越
│   ├── adapters/                 # 外部系统集成适配层
│   │   ├── headscale.mjs         # Headscale v0.23~v0.29+ API 适配、字段白名单与 Demo 模拟
│   │   ├── openlucky.mjs         # OpenLucky API 适配、写前强制备份、证书自动续签巡检与访问异常拉取
│   │   ├── waf.mjs               # ModSecurity WAF 健康探测、只读路由反查、受控 Hook 同步与拦截日志采集
│   │   ├── pve.mjs               # Proxmox VE 多主机全控适配（10 项 ACL 探测、RRD/配置/扩容/克隆/销毁、存储/备份/维护、四道硬安全锁、VNC/Term Ticket）
│   │   └── vps-providers.mjs     # TCP RTT 探针与节点级适配器（3x-ui / xray-stats / webhook / manual）
│   └── routes/                   # 按业务域拆分的 HTTP 路由处理器
│       ├── auth.mjs              # 初始化注册、登录/登出（防枚举与暴破归档）、改密、OIDC 登录与回调
│       ├── overview.mjs          # 健康检查、总览聚合（含 24h 安全与 PVE 告警）、全局设置、审计日志、脱敏导出
│       ├── vps-sub.mjs           # VPS 节点、订阅与设备管理、/sub/:token、/api/share/:token、Webhook
│       ├── mesh.mjs              # Headscale 组网总览、VPS 关联与全量 IP 清单、Pre-Auth Key 与路由审批
│       ├── openlucky.mjs         # OpenLucky 反代规则、WAF 零中断切换、证书策略/自动续签与快照管理
│       ├── pve.mjs               # PVE 多主机 CRUD/测试、四标签全控 REST API 与 VNC/终端一次性会话签发
│       └── logs.mjs              # 统一异常与攻击日志查询、标星永久保留与手动过期清理
├── public/                       # 前端无打包静态应用
│   ├── favicon.svg               # 矢量图标
│   ├── index.html                # 管理控制台入口（明暗双主题、外链 /js/theme-init.js、抽屉/弹窗/命令面板宿主）
│   ├── share.html                # 完全隔离的访客订阅状态落地页（严格零管理台依赖）
│   ├── styles/
│   │   ├── tokens.css            # Apple Porcelain / Graphite 双主题 Design Tokens
│   │   └── app.css               # 全局布局、Bento 组件、多表视图、拓扑与分享页样式
│   └── js/
│       ├── theme-init.js         # 独立首屏主题初始化脚本（满足严格 script-src 'self' CSP）
│       ├── app.js                # 控制台外壳、Hash 路由、Ctrl+K 命令面板、侧边栏安全计数 Tip、401 监听
│       ├── state.js              # 轻量响应式 Store（鉴权、当前视图、概览缓存）
│       ├── api.js                # 统一 fetch 封装与 401 全局事件派发
│       ├── components.js         # XSS 转义（esc）、安全 URL 校验、抽屉、模态框、Toast 与格式化工具
│       ├── effects.js            # 自适应双主题 SVG 面积图、三通道总览拓扑、角色分区 Mesh 拓扑与物理动效
│       ├── qrcode.js             # 零依赖 ISO/IEC 18004 二维码 SVG 渲染器
│       ├── vnc-client.js         # 零依赖原生 RFB 3.8 HTML5 Canvas 客户端（纯 JS FIPS 46-3 DES / Zlib）
│       ├── term-client.js        # 零依赖轻量 ANSI Web 终端客户端（PVE termproxy 帧协议、自适应窗口与 25s 保活）
│       ├── share.js              # 独立分享页逻辑（credentials: 'omit'）
│       └── views/                # 按需动态导入的 7 个核心业务视图
│           ├── auth.js           # 首次初始化向导 / 登录页（本地 + OIDC）
│           ├── overview.js       # 总览大盘（三通道空间分支拓扑、流量曲线、告警与审计）
│           ├── vps-sub.js        # VPS 节点与 Clash 订阅及在线设备管理
│           ├── mesh.js           # Headscale 角色分区拓扑、双名对照、全量 IP 清单与路由审批
│           ├── openlucky.js      # Lucky 风格公网/内网多表维护、WAF 联动开关、SSL 守护与快照中心
│           ├── pve.js            # Proxmox VE 四标签精选控制平面（实例/存储/备份/宿主机运维）、核心保护锁、VNC 与 Web 终端
│           ├── logs.js           # 统一异常与安全日志中心（7 天滚动 + 攻击/标星永久留存）
│           └── settings.js       # 外观主题、全局策略、管理员改密、Webhook 文档与审计检索
└── tests/
    ├── e2e.test.mjs              # 端到端集成与安全防线测试
    ├── vnc-auth.test.mjs         # RFB 认证、分片及首帧图像回归
    └── rfb-test-client.mjs       # 测试用完整 RFB 握手与 Raw 首帧读取
```

### 2.1 后端请求分发与安全管线

`server/index.mjs` 采用清晰的分层安全管道处理所有入站 HTTP 请求：

```mermaid
flowchart LR
  Req["HTTP 请求"] --> RawPath["早期路径安全检查\n(阻断 \\0 / \\\\ / %00 / %5c / .. / %2e%2e\n并折叠多斜杠)"]
  RawPath --> Csrf["CSRF 同源校验\n(变更请求校验 Origin/Referer\n豁免 /api/webhook/usage 与纯 Token)"]
  Csrf --> AuthCtx["auth.authenticateRequest(req)\n(Session / Token / ForwardAuth)"]
  AuthCtx --> AuthRoute{"/api/auth/* 或 /auth/oidc/*?"}
  AuthRoute -->|是| HandleAuth["routes/auth.mjs"]
  AuthRoute -->|否| PublicRoute{"/healthz, /sub/*, /api/share/*, /api/webhook/usage?"}
  PublicRoute -->|是| HandlePub["公开 / 独立鉴权路由"]
  PublicRoute -->|否| ApiGate{"大小写不敏感 /api/ 前缀?"}
  ApiGate -->|是| RequireUser{"已认证 user?"}
  RequireUser -->|否| E401["401 Authentication required"]
  RequireUser -->|是| BizRoutes["overview / vps-sub / mesh / openlucky / pve / logs"]
  ApiGate -->|否| StaticServe["GET/HEAD 静态资源服务\n(禁点文件 + realpathSync 防符号链接逃逸 + 严格 HTML CSP)"]
```

对于 HTTP `Upgrade: websocket` 请求，`server.on('upgrade')` 统一移交 `VncProxyManager.handleUpgrade()` 处理 `/api/pve/vnc-ws/:token`（VNC）与 `/api/pve/term-ws/:token`（宿主机 / LXC `termproxy` Web 终端）：依次执行原始路径防穿越 → 严格 CSWSH 同源 `Origin` 校验 → `homenet_session` Cookie 有效性校验 → 30 秒一次性短时令牌恒定时间会话与端点类型（`kind`）绑定并立即销毁 → 仅按单机 TLS 策略连接上游 PVE `vncwebsocket`；其中终端链路在握手完成后由服务端直接发送掩码认证帧 `<termUser>:<ticket>\n` 并剥离上游初始 `OK` 确认帧，浏览器端全程不接触任何 PVE 票据。

### 2.2 前端状态、视图生命周期与双拓扑架构

- **应用外壳 (`public/js/app.js`)**：初始化时调用 `GET /api/auth/status` 判断 `setupRequired` 与 `authenticated`；未认证时仅挂载 `views/auth.js` 且不暴露内网外链地址。
- **按需懒加载与竞态保护**：`VIEW_LOADERS` 映射 `overview`、`vps-sub`、`mesh`、`openlucky`、`pve`、`logs`、`settings` 七个视图模块，每次切换视图通过递增 `renderSeq` 防止异步竞态，卸载旧视图前调用其 `cleanup()` 清理定时器、VNC 连接与事件监听。
- **侧边栏异常命中计数 Tip**：`updateShellChrome()` 消费 `/api/overview` 返回的 `summary.anomalyHits24h` / `attackHits24h` / `proxyErrors24h` / `infraAuthErrors24h` / `permanentAttackTotal`，在「异常与安全日志」菜单项渲染实时徽章（攻击拦截优先标红）与悬停/聚焦浮动统计卡片。
- **双交互式 SVG 拓扑 (`public/js/effects.js`)**：
  1. **总览三通道空间分支架构拓扑 (`renderArchitectureTopology`)**：在 `1120 × 456` 坐标系中划分为 `proxy`（反代入口）、`egress`（VPS 出口）与 `mesh`（Headscale 组网）三条空间分支；通过 `tailscaleIp` 自动识别 VPS 与 Mesh 的跨平面云边桥接关系，并优先将桥接节点对齐排布以保证连线零交叉；内置平面聚焦按钮、悬停全链路聚光灯与流光动效开关。
  2. **Headscale 角色分区与子网卫星气泡拓扑 (`renderMeshTopology`)**：在 `980 × 430` 坐标系中以 Headscale 协调中心为核心，左侧排布子网路由网关、右侧排布云端 VPS 节点（自动生成 `P2P WG` 直连弧线）、底部排布个人工作站与移动终端；对携带子网或 Exit Node 路由的节点向外延伸绘制**卫星气泡**（已审批实线绿标 / 待审批虚线橙标），并在明暗主题切换时经 `homenet:theme-change` 自动重绘。
- **全局 `401` 熔断**：`api.js` 捕获任意受保护接口的 `401` 响应并派发 `homenet:unauthorized` 自定义事件，`app.js` 立即销毁外壳状态并回退登录页。

---

## 3. SQLite 数据表设计

数据库文件默认位于 `DATA_DIR/homenet-hub.sqlite`，由 `server/db.mjs` 在启动时自动幂等建表并平滑执行在线列迁移，启用 `PRAGMA journal_mode = WAL`、`PRAGMA foreign_keys = ON` 与 `PRAGMA busy_timeout = 5000`。

```mermaid
erDiagram
  users ||--o{ sessions : "creates (user_id)"
  vps_nodes }o--o{ subscriptions : "referenced by node_ids_json"
  subscriptions ||--o{ subscription_devices : "tracks (subscription_id)"

  users {
    TEXT id PK
    TEXT username UK
    TEXT password_hash
    TEXT role
    TEXT created_at
    TEXT updated_at
  }

  sessions {
    TEXT token PK
    TEXT user_id
    TEXT username
    TEXT role
    TEXT auth_method
    TEXT expires_at
    TEXT created_at
  }

  vps_nodes {
    TEXT id PK
    TEXT name
    TEXT region
    TEXT domain
    TEXT public_ip
    TEXT tailscale_ip
    TEXT protocol
    INTEGER port
    REAL monthly_quota_gb
    INTEGER upload_bytes
    INTEGER download_bytes
    TEXT credential_mode
    TEXT static_credential
    TEXT adapter_type
    TEXT adapter_secret
    INTEGER enabled
    TEXT status
    INTEGER latency_ms
  }

  subscriptions {
    TEXT id PK
    TEXT name
    TEXT email
    TEXT token UK
    TEXT uuid
    TEXT status
    INTEGER quota_bytes
    INTEGER upload_bytes
    INTEGER download_bytes
    INTEGER max_devices
    TEXT expire_at
    TEXT node_ids_json
    TEXT rule_template
    INTEGER pull_count
  }

  subscription_devices {
    TEXT id PK
    TEXT subscription_id FK
    TEXT device_fingerprint
    TEXT device_name
    TEXT client_app
    TEXT ip
    TEXT user_agent
    TEXT first_seen_at
    TEXT last_seen_at
    INTEGER pull_count
    INTEGER revoked
  }

  traffic_samples {
    TEXT bucket_type PK
    TEXT bucket_label PK
    INTEGER sort_order
    INTEGER upload_bytes
    INTEGER download_bytes
    TEXT updated_at
  }

  audit_logs {
    INTEGER id PK
    TEXT created_at
    TEXT actor
    TEXT module
    TEXT action
    TEXT target
    TEXT detail
    TEXT status
  }

  security_events {
    TEXT id PK
    TEXT dedupe_key UK
    TEXT created_at
    TEXT category
    TEXT source
    TEXT severity
    TEXT host
    TEXT listener
    TEXT method
    TEXT path
    INTEGER status_code
    TEXT client_ip
    REAL duration_ms
    TEXT title
    TEXT detail
    TEXT retention_tier
    INTEGER pinned
  }

  settings {
    TEXT key PK
    TEXT value_json
  }

  pve_hosts {
    TEXT id PK
    TEXT name
    TEXT url
    TEXT api_token
    INTEGER tls_insecure
    TEXT public_url
    TEXT protected_vmids
    TEXT vm_ip_hints
    INTEGER enabled
    TEXT created_at
    TEXT updated_at
  }
```

### 各表职责与安全细节

| 表名 | 核心职责 | 关键索引与设计说明 |
| --- | --- | --- |
| `users` | 本地管理员账号存储 | `username` 唯一约束；`password_hash` 仅保存 `scrypt$<salt>$<hex>` 派生值 |
| `sessions` | 登录会话持久化 | 索引 `idx_sessions_user`、`idx_sessions_expires`；记录 `auth_method`（`password` / `oidc`），读取时惰性清理且调度器每 60s 定期裁剪过期会话 |
| `vps_nodes` | VPS 代理节点元信息、配额、探针状态与适配器凭据 | 常规读接口 `listNodes()` 仅返回脱敏掩码 `staticCredentialMasked` 与布尔标记 `hasStaticCredential` / `hasAdapterSecret`；仅 YAML 生成与适配器调用内部使用 `listNodesWithSecrets()`；删除节点时在事务中同步清理 `subscriptions.node_ids_json` 悬空引用 |
| `subscriptions` | Clash 订阅实例、流量配额、设备上限、状态与绑定节点 | `token` 唯一索引 `idx_sub_token`；含 `max_devices` 列（`0` 为不限制）；支持令牌轮换（`rotate-token` 立即失效旧链接）与多状态机（`active` / `paused` / `exhausted` / `expired`） |
| `subscription_devices` | 单订阅活跃与历史客户端设备指纹台账 | 外键关联 `subscriptions(id)`（级联删除），唯一约束 `(subscription_id, device_fingerprint)` 与索引 `idx_sub_devices_sub`；配合 `deviceWindowHours` 执行订阅拉取端门控并支持单台踢出或清空 |
| `traffic_samples` | 24 小时（`h24`）与 7 天（`d7`）聚合流量桶 | 复合主键 `(bucket_type, bucket_label)`，由 Webhook 与手动记账原子累加 |
| `audit_logs` | 跨模块操作审计流水 | 索引 `idx_audit_module`、`idx_audit_created`；记录操作人、模块、动作、目标、摘要与结果，严禁记录明文密钥或密码，按 `logRetentionDays` 滚动清理 |
| `security_events` | 统一异常与攻击事件中心 | `dedupe_key` 唯一约束防重复入库；索引 `idx_sec_events_time`、`idx_sec_events_cat`、`idx_sec_events_ret`；`retention_tier` 区分 `standard`（按 `logRetentionDays` 默认 7 天滚动清理）与 `permanent`（攻击/暴破永久留存），配合 `pinned = 1` 手动标星永久留存铁律 |
| `settings` | 全局键值对配置 | 以 `value_json` 存储，更新时严格按 `DEFAULT_SETTINGS` 键白名单与类型边界校验（含 `deviceWindowHours`、`certAutoRenewEnabled`、`certRenewBeforeDays`、`logRetentionDays`、`customDirectDomains` 等），防止非法键与格式注入 |
| `pve_hosts` | 多 Proxmox VE 主机/集群配置 | 常规读接口 `listPveHosts()` / `getPveHost()` 仅返回脱敏掩码 `tokenMasked`（`<user@realm!tokenid>=****`）与 `hasToken` 布尔值，仅适配器与 VNC 代理内部调用 `listPveHostsWithSecrets()` / `getPveHostWithSecret()`；表为空且配置了 `PVE_URL` 时自动回退为虚拟主机 `env_default`，编辑时平滑物化入库并保留原密钥；编辑留空 `apiToken` 默认不覆盖原密钥（除非显式传 `clearApiToken: true`） |

---

## 4. 关键业务联动与后台守护机制

### 4.1 OpenLucky × WAF 无 `docker.sock` 零中断联动架构

为彻底避免将容器提权为宿主机 root，HomeNet Hub 绝不挂载 `docker.sock`，而是由 `server/adapters/waf.mjs` 与 `server/routes/openlucky.mjs` 协同实现最小权限联动：

1. **只读态识别（`WAF_HEALTH_URL` + `WAF_ROUTES_FILE`）**：
   - 启动或刷新时读取只读挂载的 `WAF_ROUTES_FILE`（JSON 格式：`{ "cn": { "<domain>": "<realUpstream>" }, "home": { ... } }`），结合 `WAF_DEFAULT_UPSTREAM`（默认 `http://127.0.0.1:25810`）与 `WAF_HOME_UPSTREAM`（默认 `http://127.0.0.1:25811`）自动识别每条 OpenLucky 规则是否经由 WAF 转发，并在 UI 展示其背后的真实内网服务地址（`wafRealUpstream`）。
2. **受控同步态切换（`POST /api/openlucky/web/:id/toggle-waf` + `WAF_SYNC_URL` / `WAF_SYNC_TOKEN`）**：
   - **安全校验前置**：开启或关闭前均校验 `isValidWafDomain()` 与 `isValidUpstreamUrl()`，严禁控制字符、空白、Nginx 配置分隔符（`; " ' \` \ { } $ #`）、URL 内嵌凭据（`user:pass@`）以及指向 `WAF_DEFAULT_UPSTREAM` / `WAF_HOME_UPSTREAM` 形成自环。
   - **开启 WAF 零中断顺序**：`同步写入 WAF 路由 (action: 'upsert')` → 成功后执行 `OpenLucky 写前备份并更新规则 target 为 WAF 入口` → 写审计日志。确保切流瞬间 WAF 已识别域名，避免 HTTP 421/502。
   - **关闭 WAF 零中断顺序**：`解析真实上游 (routesFile 或经校验 fallbackTarget)` → `OpenLucky 写前备份并切回直连真实上游` → 成功后 `通知 WAF 移除路由 (action: 'remove')` → 写审计日志。
   - **无 Sync Hook 降级**：未配置 `WAF_SYNC_URL` 时，仅允许对 `WAF_ROUTES_FILE` 中已登记域名执行切换（`mode: 'readonly-existing'`），未登记域名拒绝盲切并明确提示。

### 4.2 SSL 证书 6 小时自动续订守护与冷却保护

- **后台守护巡检 (`server/scheduler.mjs`)**：`HubScheduler` 启动后注册 `CERT_AUTO_RENEW_INTERVAL_MS = 6 * 3600 * 1000` 定时巡检；仅当全局设置 `certAutoRenewEnabled === true` 时触发 `openlucky.runAutoRenewCheck({ beforeDays })`。
- **判定与防风暴机制 (`server/adapters/openlucky.mjs`)**：
  - 仅续签 `daysLeft <= certRenewBeforeDays`（默认 15 天，范围 `3~60` 天）且单证书 `autoRenew === true` 的证书；
  - 内存维护 `_autoRenewCooldown`（`12 小时` 冷却期），避免单证书因 DNS/ACME 临时故障在短时间内反复触发限流；
  - 每次实际续签前仍严格调用 `_backupBeforeWrite()` 导出快照落盘；续签结果写入 `audit_logs`，失败项自动写入 `security_events`（`category = 'cert'`）。
- **控制面接口**：`PATCH /api/openlucky/certificates/policy`（调整全局开关与提前天数）、`PUT /api/openlucky/certificates/:id`（调整单证书 `autoRenew`）、`POST /api/openlucky/certificates/auto-renew-check`（立即手动巡检）与 `POST /api/openlucky/certificates/:id/renew`（单证书即时续签）。

### 4.3 统一异常与攻击日志中心（`security_events`）

- **自动汇聚管道 (`HubScheduler.ingestExternalAnomalies`)**：启动时与每 **5 分钟**（请求层带 30 秒节流与并发复用）并行拉取：
  1. `WafAdapter.getRecentLogs(hours)`：通过 `WAF_SYNC_URL` 同源 `/logs`（`Authorization: Bearer <WAF_SYNC_TOKEN>`）采集 403/400/429 及命中规则的拦截事件，全部按 `category='attack'`、`retentionTier='permanent'` 写入。
  2. `OpenLuckyAdapter.getAccessLogs({ hours, limit })`：采集状态码 `>= 400` 或报错的反代访问记录；若识别到该请求经 WAF 转发且返回 `403`，自动升级归类为 `category='attack'` + `retentionTier='permanent'`，其余归类为 `category='proxy_error'` + `retentionTier='standard'`。
  3. 站内实时埋点：登录防爆破 `429`（`attack` + `permanent`）、登录失败 `401`（`auth_fail`）、VPS 探针离线（`vps_offline`）、订阅设备/配额风控（`sub_limit`）、SSL 自动续签失败（`cert`）。
- **清理铁律 (`db.pruneExpiredLogs`)**：
  ```sql
  DELETE FROM security_events
  WHERE retention_tier = 'standard' AND pinned = 0 AND created_at < ?;
  ```
  无论定时清理还是 `POST /api/logs/prune` 手动清理，攻击事件（`permanent`）与管理员标星事件（`pinned = 1`）均受 SQL 条件硬保护，绝不误删。

### 4.4 Proxmox VE (PVE) 精选四标签全控平面、硬安全边界与零依赖 VNC / Web 终端

- **多主机聚合与 10 项细粒度 ACL 探测 (`server/db.mjs` + `server/adapters/pve.mjs`)**：
  - 支持在 SQLite `pve_hosts` 中维护多台独立 Proxmox VE 节点/集群，`GET /api/pve/overview` 可按 `hostId` 筛选单主机或并行聚合全部启用主机的节点资源、QEMU/LXC 实例、存储池、RRD 监控与近期任务；若 `pve_hosts` 为空且配置了 `PVE_URL`，自动以引导态 `env_default` 运行，首次通过 UI 修改时自动物化入库。
  - 内存维护 `_lastGuestHostIndex`（`node:type:vmid -> hostId`）辅助解析未显式携带 `hostId` 的实例请求；自动经 `/api2/json/access/permissions` 解析 10 项能力（`canAudit`、`canPower`、`canSnapshot`、`canConsole`、`canConfig`、`canBackup`、`canStorage`、`canSysModify`、`canSysConsole`、`canAllocate`），同时兼容最小权限自定义角色与个人 HomeLab 全管理 Token（如 `root@pam!homenet` / `Administrator`）。
  - 总览聚合接口（`/api/overview`）自动识别 PVE 宿主机高内存水位（`>= 90%`）、启用存储池离线与近期失败任务并注入统一告警中心；`/healthz` 同步上报 PVE 集成健康状态。
- **精选四标签个人 HomeLab 控制平面 (`public/js/views/pve.js`)**：
  1. **虚拟机与容器 (`guests`)**：多主机切换、内联可编辑 `🛡 核心保护` 锁、快捷电源/VNC/LXC Shell；单实例 4 子标签页详情抽屉覆盖 **概览与监控**（PCI 直通 `hostpci`、`1h/24h/7d/30d` 多时间窗 RRD）、**资源配置**（CPU/RAM/`onboot`/CDROM ISO/`net0`/磁盘在线扩容 `+NG`）、**快照管理** 与 **备份与克隆**（含双重校验销毁）。
  2. **存储与外置盘 (`storage`)**：多类型外置存储挂载向导（`SMB/CIFS`、`NFS`、`PBS`、`Directory`）与远端共享自动扫描、存储启停/移除（保护内置 `local`/`local-lvm`）、存储内容浏览器（`ISO`/`CT 模板`/`备份包`/`虚拟磁盘`）与直连 URL 拉取 ISO/模板。
  3. **备份与计划 (`backups`)**：单机 `vzdump` 按需备份、集群定时备份计划 CRUD（`/cluster/backup`，支持内联启停与保留策略 `prune-backups`）、全局备份归档与安全默认还原（默认分配新 VMID；覆盖已有受保护实例须通过核心保护锁 + 精确名称二次校验）。
  4. **宿主机运维 (`system`)**：宿主机多时间窗 RRD、只读物理磁盘 S.M.A.R.T 健康卡片、精选 7 项核心服务状态与白名单重启、只读 APT 更新预览与列表刷新、可点击实时任务日志流抽屉（支持中止任务）以及原生 Web 终端。
- **后端四道硬安全锁 (`server/adapters/pve.mjs`)**：
  1. **核心节点保护锁 (`_assertProtectedLock`)**：对 `protectedVmids` 内实例执行破坏性电源动作（`shutdown`/`stop`/`reboot`/`reset`/`suspend`）、快照回滚（`rollback`）、实例销毁（`destroy`）或覆盖还原（`backup_restore` 且 `force: true`）时，强制验证 `forceProtected === true` 与 `confirmVmName.trim() === vmName`，不满足即返 `HTTP 403`（`errorCode: 'protected_vm_locked'`）。
  2. **销毁精确名称校验**：无论实例是否处于 `protectedVmids`，执行 `DELETE /api/pve/nodes/:node/:type/:vmid` 均必须提交与目标实例名完全一致的 `confirmVmName`。
  3. **内置存储删除硬拦截 (`BUILTIN_STORAGES`)**：`deleteStorage()` 拒绝删除 `local` 与 `local-lvm`（返回 `400 Cannot delete built-in storage`）。
  4. **核心服务重启白名单 (`CORE_SERVICE_SET`)**：`restartNodeService()` 仅允许重启 `pveproxy`、`pvedaemon`、`pvestatd`、`pve-cluster`、`sshd`、`cron`、`corosync` 七项精选服务，拒绝任意其他 systemd 单元。
- **零依赖安全 WebSocket VNC 与原生 Web 终端 (`server/vnc-proxy.mjs` + `public/js/vnc-client.js` + `public/js/term-client.js`)**：
  - **服务端 VNC 认证**：`server/vnc-auth.mjs` 观察 RFB 3.3/3.7/3.8 握手，使用仅保留在服务端的 PVE Ticket 计算挑战应答，替换浏览器发来的应答；兼容跨 TCP、WebSocket 分片和无密码认证。握手设有 15 秒超时及缓冲上限，浏览器不接收票据。`npm test` 包含实际 WebSocket 代理的认证成功与首帧图像检查，不能仅凭 HTTP 101 或 RFB 协议头认定控制台可用。
  - **统一两阶段会话签发**：管理员浏览器携带活跃 `homenet_session` Cookie 调用 `POST /api/pve/nodes/:node/:type/:vmid/vnc-session`（VNC）或 `POST /api/pve/nodes/:node/term-session`（宿主机 `type='node'` 或 LXC `type='lxc'` 终端），拒绝无浏览器会话的静态 `ADMIN_TOKEN` 调用；后端校验对应权限后向 PVE 申请 `vncproxy` / `termproxy` 获取 `port` 与 `ticket`，生成 24 字节随机 `base64url` 一次性令牌（TTL **30 秒**），仅向前端返回 `{ wsPath: '/api/pve/vnc-ws/<token>' | '/api/pve/term-ws/<token>', expiresInSec, ...displayMeta }`，**严禁返回 `PVE_API_TOKEN`、`ticket`、`termUser` 或内网 `PVE_URL`**。
  - **原生 RFC 6455 双向中继与服务端终端票据注入**：`VncProxyManager.handleUpgrade()` 经原生 `node:tls` / `node:net` 向目标 PVE 的 `/api2/json/nodes/{node}[/{type}/{vmid}]/vncwebsocket` 发起 RFC 6455 握手，在服务端注入 `Authorization: PVEAPIToken=<token>` 并校验 `101` 与 `Sec-WebSocket-Accept`（8 秒超时）；对于 `kind === 'term'`，上游握手成功后立即由服务端构造掩码二进制帧发送 `${termUser}:${ticket}\n` 完成 `termproxy` 认证，并拦截剥离 PVE 返回的 2 字节 `OK` 确认帧后再透传终端字节流，两侧施加 **15 分钟**空闲超时并在进程退出时由 `vncProxy.stop()` 统一回收。
  - **前端零依赖双客户端**：`public/js/vnc-client.js` 实现 RFB 3.8 Canvas 解码（FIPS 46-3 DES / Raw / CopyRect / 原生 `DecompressionStream` Zlib / DesktopSize）；`public/js/term-client.js` 实现零依赖轻量 ANSI 终端渲染器与 PVE `termproxy` 帧协议（输入 `0:<utf8ByteLen>:<text>`、窗口变更 `1:<cols>:<rows>:`、每 25 秒保活 `2`），均严格满足 `script-src 'self'` CSP 并内置 `DEMO_MODE` 交互模拟。

### 4.5 核心 API 概览（新增与关键端点）

| 业务域 | 方法与路径 | 鉴权 | 说明 |
| --- | --- | --- | --- |
| 订阅与设备 | `GET/DELETE /api/subscriptions/:id/devices`、`POST .../clear` | 管理员 | 查看订阅活跃/历史设备、单台踢出或清空；`POST/PATCH /api/subscriptions` 支持 `maxDevices` 并联动 `3x-ui` `limitIp` |
| Headscale 组网 | `GET /api/mesh/overview` | 管理员 | 返回脱敏节点列表并附加 `linkedVps`（非敏感白名单）与全量 `allIps`（Tailscale IPv4/IPv6 + 公网 IP/域名 + 子网 CIDR） |
| OpenLucky × WAF | `GET /api/openlucky/waf`、`POST /api/openlucky/web/:id/toggle-waf` | 管理员 | 查询 WAF 状态与只读路由表；执行零中断开启/关闭每规则 WAF 联动 |
| SSL 自动续订 | `PATCH /api/openlucky/certificates/policy`、`PUT /api/openlucky/certificates/:id`、`POST .../auto-renew-check` | 管理员 | 管理全局 6h 守护策略、单证书自动续签开关与立即执行到期巡检 |
| PVE 多主机配置 | `GET/POST /api/pve/hosts`、`PATCH/DELETE /api/pve/hosts/:id`、`POST /api/pve/hosts/test` | 管理员 | 多 PVE 主机 CRUD（列表严格脱敏 `tokenMasked`）、核心保护 VMID 维护与保存前连通性/10 项 ACL 预检 |
| PVE 实例与配置 | `GET /api/pve/overview`、`GET /api/pve/cluster/nextid`、`GET .../detail`、`GET .../rrd`、`PATCH .../config`、`POST .../resize`、`POST .../clone`、`POST .../power`、`POST/DELETE .../snapshots*`、`DELETE /api/pve/nodes/:node/:type/:vmid` | 管理员 | 多集群聚合与多时间窗 RRD、硬件配置与磁盘在线扩容、快照/克隆/电源与受核心保护锁约束的双重校验销毁 |
| PVE 存储与外置盘 | `GET /api/pve/storages/config`、`POST/PATCH/DELETE /api/pve/storages*`、`POST /api/pve/nodes/:node/scan-storage`、`GET/DELETE .../storage/:storage/content*`、`POST .../download-url` | 管理员 | SMB/NFS/PBS/Directory 挂载与共享扫描、存储启停/移除（内置 `local`/`local-lvm` 硬保护）、内容浏览与 URL 直拉 ISO/模板 |
| PVE 备份与计划 | `POST /api/pve/nodes/:node/backup`、`POST .../backup/restore`、`GET/POST/PATCH/DELETE /api/pve/backup-jobs*` | 管理员 | 按需 `vzdump` 备份、集群定时备份计划 CRUD（`/cluster/backup`）与默认新 VMID / 受保护锁门控覆盖还原 |
| PVE 宿主机运维 | `GET /api/pve/nodes/:node/rrd`、`GET .../system`、`POST .../apt/refresh`、`POST .../services/:service/restart`、`GET/DELETE .../tasks/:upid*` | 管理员 | 宿主机 RRD、只读 S.M.A.R.T 与 APT 预览/刷新、7 核心服务白名单重启、实时任务日志流与中止任务 |
| PVE VNC 与 Web 终端 | `POST .../vnc-session`、`POST /api/pve/nodes/:node/term-session`、`WS /api/pve/vnc-ws/:token`、`WS /api/pve/term-ws/:token` | 管理员 Session Cookie | 签发 30 秒单次有效同源 WS 路径；经 CSWSH 严检与会话绑定后代理至 PVE `vncwebsocket`，终端由服务端注入票据认证帧 |
| 统一安全日志 | `GET /api/logs/unified`、`POST /api/logs/:id/pin`、`POST /api/logs/prune` | 管理员 | 按时间窗/分类/留存级别/关键词检索异常与攻击日志、标星永久留存、手动清理过期普通日志 |

---

## 5. 安全边界与红队加固设计

### 5.1 隔离的访客订阅分享页（`/share/:token`）

- **前端完全解耦**：`public/share.html` 仅加载 `/js/theme-init.js`、`share.js`、`components.js` 与 `qrcode.js`，**不加载** `app.js`、`state.js`、`api.js` 或任何管理视图；所有 `fetch` 请求均显式指定 `credentials: 'omit'`，即使管理员在同一浏览器登录也不会附带会话 Cookie。
- **后端字段严格裁剪**：`GET /api/share/:token` 返回的节点列表仅暴露 `id`、`name`、`region`、`protocol`、`status`、`latencyMs` 六个展示字段，**绝不返回**真实服务器域名、公网 IP、Tailscale IP、SSH 信息、Reality 公钥、静态凭据或适配器密钥。
- **令牌轮换即刻失效**：管理员调用 `POST /api/subscriptions/:id/rotate-token` 后，旧的 `/share/:token` 与 `/sub/:token` 链接立即返回 `404`。

### 5.2 Headscale 字段白名单与零明文留痕

- **输出白名单裁剪**：`server/adapters/headscale.mjs` 中的 `sanitizeNode()` 与 `sanitizePreAuthKey()` 对上游 Headscale API 返回对象执行显式白名单重构；`routes/mesh.mjs` 关联 VPS 时仅提取 `id`、`name`、`region`、`domain`、`publicIp`、`latencyMs`，绝不透传 VPS 凭据。
- **Pre-Auth Key 明文保护**：列表查询强制丢弃明文 `key`；仅在 `POST /api/mesh/preauthkeys` 创建成功时一次性返回明文密钥，且审计日志仅记录用户与 Key ID。
- **凭据文件优先**：生产环境推荐通过 `HEADSCALE_API_KEY_FILE` 只读挂载密钥文件。

### 5.3 OpenLucky 写前强制备份与请求头净化

- **写前备份铁律**：`OpenLuckyAdapter` 的全部写方法（`createWebRule`、`updateWebRule`、`deleteWebRule`、`updateCertificate`、`renewCertificate`）在发起任何修改请求前均强制 `exportBackup(...)` 落盘（文件权限 `0600`，滚动保留 `MAX_BACKUPS_RETAINED = 30` 份），失败立即中止。
- **外网防免登绕过**：为 `default`（外网）监听创建规则且未关闭 `sanitizeLanAuthHeader` 时，自动置空 `OPENLUCKY_LAN_AUTH_HEADER`（默认 `X-Lan-Auth-Bypass`），阻断外网客户端伪造内网认证头。

### 5.4 Proxmox VE 四道硬安全锁与 VNC / Web 终端防 CSWSH 劫持防线

- **防跨站 WebSocket 劫持（CSWSH）五重防线 (`server/vnc-proxy.mjs`)**：
  1. **强制浏览器会话签发**：`POST /api/pve/nodes/:node/:type/:vmid/vnc-session` 与 `POST /api/pve/nodes/:node/term-session` 均要求 `user.sessionToken` 存在（必须来自有效登录会话 Cookie，拒绝纯静态 `ADMIN_TOKEN` 签发），且同步写入 `audit_logs`。
  2. **严格同源 `Origin` 闸门**：WebSocket 升级阶段由 `_verifySameOriginStrict()` 强制要求 `Origin` 头存在且为合法 `http:`/`https:` 源，显式阻断缺失 `Origin`、`Origin: null` 与跨站源；仅当直连 TCP 对端 IP 命中 `TRUSTED_PROXY_IPS` 时，才将 `X-Forwarded-Host` 纳入允许同源集合。
  3. **会话 Cookie、端点类型与 30 秒一次性令牌强绑定**：升级请求必须同时携带有效的 `homenet_session` Cookie，服务端校验端点路径与令牌 `kind`（`vnc` / `term`）一致，通过 `safeEqualString()` 恒定时间核验该 Cookie 与一次性令牌签发时的 `adminSessionToken` 一致，并在校验通过的瞬间执行 `this._sessions.delete(ephemeralToken)` 销毁令牌，杜绝重放或跨类型/跨会话滥用。
  4. **零凭据下发与服务端终端票据注入**：`PVE_API_TOKEN`、`vncTicket`/`termTicket`、`termUser` 与内网 `PVE_URL` 全程驻留服务端内存与 SQLite；VNC 与终端代理均仅在后端发往上游 PVE 的原生 TCP/TLS 连接中注入 `Authorization: PVEAPIToken=...`，终端链路更在服务端直接发送掩码 `<termUser>:<ticket>\n` 认证帧并剥离初始 `OK` 确认帧，浏览器端全程零票据暴露。
  5. **连接生命周期收敛**：上游 RFC 6455 握手限时 `8000ms`、响应头上限 `16 KiB` 并校验 `Sec-WebSocket-Accept`；连接建立后客户端与上游双向施加 `15 分钟` 空闲超时，服务停止时统一销毁全部活跃 Socket。
- **四道后端硬安全锁与作用域 TLS 隔离 (`server/adapters/pve.mjs`)**：
  - **核心保护锁与销毁校验**：对主机 `protectedVmids` 中登记的实例执行破坏性电源操作（`shutdown`/`stop`/`reboot`/`reset`/`suspend`）、快照回滚（`rollback`）、实例销毁（`destroy`）或覆盖还原（`backup_restore` + `force: true`）时，`_assertProtectedLock()` 强制要求同时提交 `forceProtected === true` 与精确匹配的 `confirmVmName`，否则返回 `403 protected_vm_locked`；任何实例销毁操作均强制校验精确 `confirmVmName`。
  - **存储保护与服务重启白名单**：`deleteStorage()` 硬拦截内置存储 `local`/`local-lvm`；`restartNodeService()` 仅允许重启 `CORE_SERVICES` 白名单中的 7 项核心服务（`pveproxy`/`pvedaemon`/`pvestatd`/`pve-cluster`/`sshd`/`cron`/`corosync`）；全部入参均经严格白名单正则校验（节点名、VMID、存储 ID、UPID、增量扩容 `+NG`/`+NM`、绝对路径防 `..` 等）。
  - **作用域 TLS 隔离**：`PveAdapter` 分别持有 `_secureAgent`（`rejectUnauthorized: true`）与 `_insecureAgent`（`rejectUnauthorized: false`），`VncProxyManager` 仅在目标 PVE 连接的 `tls.connect({ rejectUnauthorized: !host.tlsInsecure })` 中按主机配置放行自签名证书，**绝不修改全局 `process.env.NODE_TLS_REJECT_UNAUTHORIZED`**，防止破坏 OIDC、Headscale 或其他 HTTPS 集成的证书校验。

### 5.5 红队安全加固总表

| 安全维度 | 实现机制 | 代码位置 |
| --- | --- | --- |
| **同源 CSRF 防护** | 变更类 HTTP 请求强制校验 `Origin` / `Referer` 命中允许同源集合（`Host`、可信代理 `X-Forwarded-Host`、`BASE_URL`），拦截 `Origin: null` 与跨站伪造；豁免 `/api/webhook/usage` 与纯非 Cookie 显式 Token 调用 | `verifyCsrfOrigin()` (`server/http-utils.mjs`)、`server/index.mjs` |
| **严格 CSP 与安全头** | HTML 响应施加 `script-src 'self'`、`connect-src 'self' ws: wss:`、`object-src 'none'`、`frame-src 'none'`、`frame-ancestors 'none'`、`base-uri 'self'`、`form-action 'self'`，彻底移除内联脚本并将主题初始化迁至 `/js/theme-init.js`；API 响应统一 `default-src 'none'; frame-ancestors 'none'`；全站附带 `X-Content-Type-Options: nosniff`、`X-Frame-Options: DENY`、`Referrer-Policy`、`Permissions-Policy` | `HTML_CSP` / `API_CSP` / `SECURITY_HEADERS` (`server/http-utils.mjs`)、`public/js/theme-init.js` |
| **VNC / 终端代理防 CSWSH 劫持** | `/api/pve/vnc-ws/:token` 与 `/api/pve/term-ws/:token` 升级强制校验路径安全、严格同源 `Origin`（拒绝缺失与 `Origin: null`）、活跃 `homenet_session` Cookie、30 秒一次性令牌恒定时间会话与端点类型绑定并立即消费防重放；终端认证帧由服务端注入并剥离初始 `OK` 帧，15 分钟空闲断流；`PVE_API_TOKEN` 与票据永不下发浏览器 | `VncProxyManager` (`server/vnc-proxy.mjs`)、`server/routes/pve.mjs` |
| **PVE 四道硬安全锁与作用域 TLS 隔离** | `protectedVmids` 破坏性电源/回滚/销毁/覆盖还原强制 `forceProtected=true` + 精确 `confirmVmName`（失败返 `403 protected_vm_locked`）；任何销毁均验精确实例名；硬拦截内置存储 `local`/`local-lvm` 删除；服务重启限 7 项白名单；主机列表掩码脱敏 `tokenMasked`；自签名放行严格限定于单主机 `https.Agent`/`tls.connect`，绝不污染 `NODE_TLS_REJECT_UNAUTHORIZED` | `_assertProtectedLock()`、`PveAdapter` (`server/adapters/pve.mjs`)、`db.mjs` |
| **OIDC Open Redirect 与 `id_token` 校验** | `sanitizeNextPath()` 在登录发起与回调跳转双向拦截 `//evil.com`、`/\evil.com`、`/%5cevil.com`、外链与控制字符；强制 `PKCE S256` + `HMAC-SHA256` 签名短时 `HttpOnly` 事务 Cookie；回调严格校验 `id_token` 的 `nonce`（常量时间比对）、`iss`、`aud`、`exp`、`nbf`（±60s 偏移）与 Discovery 端点 URL 合法性，支持 `OIDC_ALLOWED_USERS` 白名单 | `sanitizeNextPath()`、`AuthManager` (`server/auth.mjs`) |
| **路径穿越、双斜杠与点文件拦截** | 入口层阻断 `\0`、`%00`、`\`、`%5c`、`..`、`%2e%2e`，解析 URL 前折叠多斜杠防止 `//api/*` 协议相对绕过，`/api/` 闸门大小写不敏感；静态目录拒绝所有 `.` 开头点文件/目录并经 `fs.realpathSync()` 防止符号链接逃逸 | `hasForbiddenRawPath()` (`server/index.mjs`)、`serveStaticFile()` (`server/http-utils.mjs`) |
| **`TRUSTED_PROXY_IPS` 防伪造** | 仅当 TCP 直连 `req.socket.remoteAddress` 精确命中 `TRUSTED_PROXY_IPS` 时，才采信 `X-Forwarded-For`、`X-Real-IP`、`X-Forwarded-Host` 与 `TRUSTED_PROXY_HEADER`，防止绕过限速或伪造 ForwardAuth 身份 | `isTrustedProxyIp()`、`getClientIp()` (`server/http-utils.mjs`)、`authenticateRequest()` (`server/auth.mjs`) |
| **密码学与登录防爆破** | `crypto.scryptSync(password, salt16, 64)` + `crypto.timingSafeEqual`；未知用户名执行 `DUMMY_PASSWORD_HASH` 恒定时间校验防枚举；按客户端 IP 滑动窗口限速（15 分钟最多 10 次失败，超限返 `429` + `Retry-After` 并永久写入 `security_events`）；改密自动吊销该用户其他活跃会话 | `server/auth.mjs`、`server/routes/auth.mjs` |
| **静态令牌 / Webhook / 反序列化防护** | `ADMIN_TOKEN` 与 `X-Webhook-Secret` 经 `SHA-256` 后常量时间比对；`readJsonBody()` 限制默认最大 `2 MiB`（超限 `413`）并与 `parseCookies()` 共同过滤 `__proto__`/`constructor`/`prototype` 防原型污染；日志路径自动脱敏查询参数中的敏感键 | `safeEqualString()`、`readJsonBody()`、`parseCookies()`、`WafAdapter`、`OpenLuckyAdapter` |

---

## 6. 二次开发与扩展点

### 6.1 扩展新的 VPS 流量/控制适配器

在 `server/adapters/vps-providers.mjs` 中新增适配器类，实现以下约定方法并在 `createNodeAdapter(nodeWithSecret)` 中注册对应的 `adapterType`：

```js
class CustomPanelNodeAdapter {
  constructor(node) {
    this.node = node; // 包含 adapterEndpoint / adapterUsername / adapterSecret 等完整字段
  }

  async syncTraffic() {
    // 返回 { ok: true, uploadBytes, downloadBytes }
    return { ok: true, uploadBytes: 0, downloadBytes: 0 };
  }

  async setClientEnabled(clientUuid, enabled, meta = {}) {
    // 订阅触发超额熔断时自动调用（enabled = false）
    return { ok: true };
  }
}
```

### 6.2 新增后端业务模块与路由

1. 在 `server/adapters/` 下实现外部服务适配器（建议遵循 Headscale / OpenLucky / WAF 模式的 `isDemo` 降级能力，确保 `DEMO_MODE=true` 零依赖可测）。
2. 在 `server/routes/` 下新建路由模块，导出 `async function handleXxxRoutes(ctx)`；未匹配路径时返回 `false` 以便交由下一个处理器。
3. 在 `server/index.mjs` 的 `createApp()` 中初始化适配器并挂入 `ctx`，在受保护 `/api/` 分发段接入路由前缀。
4. 写操作务必调用 `db.addAudit(...)` 记录脱敏审计日志；安全告警与异常事件可调用 `db.recordSecurityEvent(...)` 接入统一异常与安全日志中心。

### 6.3 新增前端控制台视图

1. 在 `public/js/views/` 下新建 `<view-name>.js`，导出：
   ```js
   export async function renderView(container, ctx) {
     // 渲染 DOM 并绑定事件
     return () => {
       // 可选清理函数：移除定时器或全局监听器
     };
   }
   ```
2. 在 `public/js/state.js` 的 `VALID_VIEWS` 集合与 `public/js/app.js` 的 `NAV_ITEMS`、`VIEW_LOADERS` 中注册新视图。
3. 所有动态插入 HTML 的文本务必经过 `components.js` 中的 `esc()` 转义，外部链接经过 `safeUrl()` 校验，禁止在 HTML 中引入内联 `<script>` 以遵循严格 `script-src 'self'` CSP。

### 6.4 自定义 Clash 规则模板与调度任务

- **Clash 规则与协议扩展**：在 `server/clash-builder.mjs` 的 `renderProxyItem()` 中扩展新协议输出，或在 `renderRules()` 中增加自定义模板分支；用户侧常用直连域名可通过系统设置 `customDirectDomains`（经安全域名正则校验）动态追加，无需改代码。
- **后台定时任务**：在 `server/scheduler.mjs` 的 `HubScheduler.start()` 中新增 `setInterval(...).unref()` 周期任务，并在 `stop()` 中统一清理，保证进程接收 `SIGINT` / `SIGTERM` 时能够平滑关闭。

### PVE 只读资源采集

`server/adapters/pve-metrics.mjs` 规范化系统内存可用量和 LVM thin 映射数据；`public/js/views/pve-usage.js` 统一卡片、表格、详情呈现。通过现有来源限制的 SSH forced command 执行固定 `guest-metrics` 操作，复用认证，不新增凭据、不执行任意命令。详见 [PVE-RESOURCE-USAGE.md](PVE-RESOURCE-USAGE.md)。


### PVE 实例重命名

- 重命名统一放在「详情 → 概览与监控」的名称表单中，直接编辑并保存；卡片名称与更多菜单不提供重复入口。保存后卡片、列表、详情同步更新，刷新后仍保留。
- 专用鉴权接口 `PATCH /api/pve/nodes/:node/:type/:vmid/name` 仅接受 `{name, hostId}`；名称遵循 PVE DNS 名称格式，界面限制为 1–255 字符。禁止中文、空格、下划线及命令字符。
- QEMU 仅写配置 `name`（显示名称）；LXC 仅写 `hostname`（容器主机名配置，后续启动可能应用到容器）。不调用关机、重启、迁移或网络配置接口。
- 重命名要求 `VM.Config.Options`；PUT 使用读取到的配置 digest 检测并发冲突，失败保留详情表单及输入且不写成功审计。成功且名称发生变化记录 `pve_guest_rename`。
