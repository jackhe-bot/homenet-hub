# HomeNet Hub 系统架构与安全设计

本文档面向维护者与二次开发者，详细介绍 HomeNet Hub 的前后端模块化架构、SQLite 数据表设计、核心安全边界以及扩展开发接口。

---

## 1. 设计目标与技术选型

HomeNet Hub 坚持 **“零外部依赖、单进程可运维、默认最小暴露”** 的工程原则：

- **运行时**：Node.js 24 LTS（兼容 `>= 22.0.0`），ESM（`"type": "module"`），零第三方 `dependencies`。
- **持久化**：Node.js 内置 `node:sqlite`（`DatabaseSync`），开启 `WAL` 日志模式、外键约束与 `5000ms` 忙等待超时。
- **前端**：原生 HTML5 + CSS Design Tokens + 原生 ES Modules（无需 Webpack / Vite 构建步骤），按路由动态 `import()` 懒加载业务视图。
- **容器化**：基于 `node:24-alpine`，以非特权用户 `node` 运行，内置 `/healthz` 健康检查探针。

---

## 2. 目录结构与前后端模块化架构

```text
homenet-hub/
├── Dockerfile                    # 非 root 运行的 node:24-alpine 生产镜像
├── compose.yaml                  # Docker Compose 编排模板
├── .env.example                  # 脱敏环境变量模板
├── package.json                  # 项目元信息与启动/测试脚本（零外部依赖）
├── docs/
│   └── ARCHITECTURE.md           # 本文档
├── server/                       # 后端核心服务层
│   ├── index.mjs                 # HTTP 服务器入口、请求分发、鉴权闸门与优雅退出
│   ├── config.mjs                # .env 解析、环境变量合并与密钥文件读取
│   ├── db.mjs                    # SQLite Schema 初始化、CRUD、流量分桶与脱敏工具
│   ├── auth.mjs                  # scrypt 哈希、登录限速、多模鉴权与 OIDC PKCE
│   ├── clash-builder.mjs         # Clash/Mihomo YAML 构建器、响应头与节点导入解析器
│   ├── scheduler.mjs             # 后台调度器（过期/熔断、月度重置、TCP 探测）
│   ├── http-utils.mjs            # Cookie、客户端 IP、JSON 读写与静态目录防穿越
│   ├── adapters/                 # 外部系统集成适配层
│   │   ├── headscale.mjs         # Headscale v0.23~v0.29+ API 适配、字段白名单与 Demo 模拟
│   │   ├── openlucky.mjs         # OpenLucky API 适配、写前强制备份快照与配对视图
│   │   └── vps-providers.mjs     # TCP RTT 探针与节点级适配器（3x-ui / xray-stats / webhook / manual）
│   └── routes/                   # 按业务域拆分的 HTTP 路由处理器
│       ├── auth.mjs              # 初始化注册、登录/登出、改密、OIDC 登录与回调
│       ├── overview.mjs          # 健康检查、总览聚合、全局设置、审计日志、脱敏导出
│       ├── vps-sub.mjs           # VPS 节点、订阅管理、/sub/:token、/api/share/:token、Webhook
│       ├── mesh.mjs              # Headscale 组网总览、Pre-Auth Key 与节点路由审批
│       └── openlucky.mjs         # OpenLucky 反代规则、证书续签与快照管理
├── public/                       # 前端无打包静态应用
│   ├── index.html                # 管理控制台入口（暗色主题、抽屉/弹窗/命令面板宿主）
│   ├── share.html                # 完全隔离的访客订阅状态落地页
│   ├── styles/
│   │   ├── tokens.css            # 色彩、字体、间距与圆角 Design Tokens
│   │   └── app.css               # 全局布局、组件与分享页样式
│   └── js/
│       ├── app.js                # 控制台外壳、Hash 路由、Ctrl+K 命令面板、401 监听
│       ├── state.js              # 轻量响应式 Store（鉴权、当前视图、概览缓存）
│       ├── api.js                # 统一 fetch 封装与 401 全局事件派发
│       ├── components.js         # XSS 转义（esc）、抽屉、模态框、Toast 与格式化工具
│       ├── effects.js            # 动效与交互辅助
│       ├── qrcode.js             # 零依赖 ISO/IEC 18004 二维码 SVG 渲染器
│       ├── share.js              # 独立分享页逻辑（严格零管理台依赖）
│       └── views/                # 按需动态导入的 5 个核心业务视图
│           ├── auth.js           # 首次初始化向导 / 登录页（本地 + OIDC）
│           ├── overview.js       # 总览大盘（全链路拓扑、流量曲线、告警与审计）
│           ├── vps-sub.js        # VPS 节点与 Clash 订阅管理
│           ├── mesh.js           # Headscale / Tailscale 私有组网管理
│           ├── openlucky.js      # OpenLucky 配对反代规则、证书与快照中心
│           └── settings.js       # 全局策略、管理员改密、Webhook 文档与审计检索
└── tests/
    └── e2e.test.mjs              # 端到端集成测试
```

### 2.1 后端请求分发管线

`server/index.mjs` 采用清晰的分层管道处理所有入站 HTTP 请求：

```mermaid
flowchart LR
  Req["HTTP 请求"] --> AuthCtx["auth.authenticateRequest(req) 提取身份"]
  AuthCtx --> AuthRoute{"/api/auth/* 或 /auth/oidc/*?"}
  AuthRoute -->|是| HandleAuth["routes/auth.mjs"]
  AuthRoute -->|否| PublicRoute{"/healthz, /sub/*, /api/share/*, /api/webhook/usage?"}
  PublicRoute -->|是| HandlePub["公开/独立鉴权路由"]
  PublicRoute -->|否| ApiGate{"以 /api/ 开头?"}
  ApiGate -->|是| RequireUser{"已认证 user?"}
  RequireUser -->|否| E401["401 Authentication required"]
  RequireUser -->|是| BizRoutes["overview / vps-sub / mesh / openlucky 路由"]
  ApiGate -->|否| StaticServe["GET/HEAD 静态资源服务 (含路径穿越防护)"]
```

### 2.2 前端状态与视图生命周期

- **应用外壳 (`public/js/app.js`)**：初始化时调用 `GET /api/auth/status` 判断 `setupRequired` 与 `authenticated`；未认证时仅挂载 `views/auth.js`，不渲染侧边栏与业务路由。
- **按需懒加载**：`VIEW_LOADERS` 映射 `overview`、`vps-sub`、`mesh`、`openlucky`、`settings` 五个视图模块，每次切换视图时通过递增序号 `renderSeq` 防止异步竞态，并在卸载旧视图前执行其返回的 `cleanup()` 回调清理定时器与事件监听。
- **全局 `401` 熔断**：`api.js` 捕获任意受保护接口的 `401` 响应并派发 `homenet:unauthorized` 自定义事件，`app.js` 立即销毁外壳状态并回退登录页。

---

## 3. SQLite 数据表设计

数据库文件默认位于 `DATA_DIR/homenet-hub.sqlite`，由 `server/db.mjs` 在启动时自动幂等建表，启用 `PRAGMA journal_mode = WAL`、`PRAGMA foreign_keys = ON` 与 `PRAGMA busy_timeout = 5000`。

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
    TEXT fingerprint
    TEXT device_name
    TEXT client_app
    TEXT ip
    TEXT user_agent
    TEXT first_seen_at
    TEXT last_seen_at
    INTEGER pull_count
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

  settings {
    TEXT key PK
    TEXT value_json
  }
```

### 各表职责与安全细节

| 表名 | 核心职责 | 关键索引与设计说明 |
| --- | --- | --- |
| `users` | 本地管理员账号存储 | `username` 唯一约束；`password_hash` 仅保存 `scrypt$<salt>$<hex>` 派生值 |
| `sessions` | 登录会话持久化 | 索引 `idx_sessions_user`、`idx_sessions_expires`；记录 `auth_method`（`password` / `oidc`），读取时惰性清理且调度器每 60s 定期裁剪过期会话 |
| `vps_nodes` | VPS 代理节点元信息、配额、探针状态与适配器凭据 | 常规读接口 `listNodes()` 仅返回脱敏掩码 `staticCredentialMasked` 与布尔标记 `hasStaticCredential` / `hasAdapterSecret`；仅 YAML 生成与适配器调用内部使用 `listNodesWithSecrets()`；删除节点时在事务中同步清理所有 `subscriptions.node_ids_json` 的悬空引用 |
| `subscriptions` | Clash 订阅实例、流量配额、设备上限、状态与绑定节点 | `token` 唯一索引 `idx_sub_token`；新增 `max_devices` 列（`0` 为不限制）；支持令牌轮换（`rotate-token` 立即失效旧链接）与多状态机（`active` / `paused` / `exhausted` / `expired`） |
| `subscription_devices` | 单订阅活跃与历史客户端设备指纹台账 | 外键关联 `subscriptions(id)`（级联删除），复合索引覆盖 `(subscription_id, fingerprint)` 与 `last_seen_at`；配合全局设置 `deviceWindowHours` 统计活跃设备数、执行订阅拉取端门控并支持单台踢出或批量清空 |
| `traffic_samples` | 24 小时（`h24`）与 7 天（`d7`）聚合流量桶 | 复合主键 `(bucket_type, bucket_label)`，由 Webhook 与手动记账原子累加 |
| `audit_logs` | 跨模块操作审计流水 | 索引 `idx_audit_module`、`idx_audit_created`；记录操作人、模块、动作、目标、摘要与执行结果，严禁记录明文密钥或密码 |
| `settings` | 全局键值对配置 | 以 `value_json` 存储，更新时严格按 `DEFAULT_SETTINGS` 键白名单过滤（含 `deviceWindowHours`，默认 `24`，`0` 表示持久绑定直到手动踢出），防止非法键注入 |

### 核心订阅与设备限制 API 概览

| 方法与路径 | 鉴权 | 说明 |
| --- | --- | --- |
| `POST /api/subscriptions` / `PATCH /api/subscriptions/:id` | 管理员 | 创建或更新订阅，支持配置 `maxDevices`（`0` 表示不限制）；绑定 `3x-ui` 适配器节点时自动同步 `limitIp` |
| `GET /api/subscriptions/:id/devices` | 管理员 | 获取指定订阅的活跃与历史设备列表（含 `clientApp`、`deviceName`、`ip`、`pullCount`、`active`）、`activeCount`、`maxDevices` 与 `deviceWindowHours` |
| `DELETE /api/subscriptions/:id/devices/:deviceId` | 管理员 | 一键踢出指定设备并释放设备槽位，返回更新后的 `activeCount` |
| `POST /api/subscriptions/:id/devices/clear` | 管理员 | 清空该订阅下全部已登记设备记录，返回 `removed` 计数 |
| `GET /api/share/:token` | 公开脱敏 | 返回访客订阅状态、配额、脱敏节点列表，以及 `subscription.maxDevices` 与 `subscription.activeDeviceCount` |
| `GET /api/settings` / `PATCH /api/settings` | 管理员 | 读取或更新全局策略，包含设备活跃判定窗口 `deviceWindowHours`（默认 `24` 小时，`0` 表示持久绑定） |

---

## 4. 安全边界设计

### 4.1 隔离的访客订阅分享页（`/share/:token`）

- **前端完全解耦**：`public/share.html` 仅加载 `public/js/share.js`、`components.js` 与 `qrcode.js`，**不加载** `app.js`、`state.js`、`api.js` 或任何管理视图；所有 `fetch` 请求均显式指定 `credentials: 'omit'`，即使管理员在同一浏览器登录也不会附带会话 Cookie。
- **后端字段严格裁剪**：`GET /api/share/:token` 返回的节点列表仅暴露 `id`、`name`、`region`、`protocol`、`status`、`latencyMs` 六个展示字段，**绝不返回**真实服务器域名、公网 IP、Tailscale IP、SSH 信息、Reality 公钥、静态凭据或适配器密钥。
- **令牌轮换即刻失效**：管理员调用 `POST /api/subscriptions/:id/rotate-token` 后，旧的 `/share/:token` 与 `/sub/:token` 链接立即返回 `404`。

### 4.2 Headscale 字段白名单与零明文留痕

- **输出白名单裁剪**：`server/adapters/headscale.mjs` 中的 `sanitizeNode()` 与 `sanitizePreAuthKey()` 对上游 Headscale API 返回的所有对象执行显式白名单重构，过滤任何未知扩展字段。
- **Pre-Auth Key 明文保护**：`sanitizePreAuthKey()` 在列表查询中**强制丢弃**明文 `key` 字段；仅在 `POST /api/mesh/preauthkeys` 创建成功时将明文密钥一次性返回给前端用于展示接入命令，并且 `routes/mesh.mjs` 写入 `audit_logs` 时仅记录用户与 Key ID，绝不留存明文。
- **凭据文件优先**：支持通过 `HEADSCALE_API_KEY_FILE` 以只读挂载方式读取密钥，避免在容器进程环境变量中暴露长效 API Key。

### 4.3 OpenLucky 写前强制备份与请求头净化

- **写前备份铁律**：`OpenLuckyAdapter` 的全部 4 个写方法（`createWebRule`、`updateWebRule`、`deleteWebRule`、`renewCertificate`）在发起任何修改请求前，均强制先 `await this.exportBackup(...)` 导出完整快照并同步落盘至 `DATA_DIR/backups/openlucky/`。若备份失败直接抛出异常，终止后续变更。
- **自动保留策略**：快照文件名按 ISO 时间戳与安全净化后的 `reason` 命名，写入后自动清理超出上限（`MAX_BACKUPS_RETAINED = 30`）的旧快照，兼顾磁盘安全与回滚窗口。
- **外网防免登绕过**：当为 `default`（外网）监听创建规则且未显式关闭 `sanitizeLanAuthHeader` 时，自动在 `request_headers` 中将 `OPENLUCKY_LAN_AUTH_HEADER`（默认 `X-Lan-Auth-Bypass`）置空，阻断外网客户端伪造内网认证头。

### 4.4 认证加密、OIDC PKCE 与防滥用防线

| 安全维度 | 实现机制 | 代码位置 |
| --- | --- | --- |
| 密码存储 | `crypto.scryptSync(password, salt16, 64)` + `crypto.timingSafeEqual` 防时序攻击 | `server/auth.mjs` |
| 登录防爆破 | 按客户端 IP 维护滑动窗口限速器（15 分钟最多 10 次失败），超限返回 `429` 与 `Retry-After`；仅在直连 IP 命中 `TRUSTED_PROXY_IPS` 时采信 `X-Forwarded-For` | `server/auth.mjs`、`server/http-utils.mjs` |
| 会话 Cookie | 32 字节高熵 `base64url` 令牌，`HttpOnly` + `SameSite=Lax` + HTTPS 自动启用 `Secure`；改密时自动吊销该用户的其他活跃会话 | `server/auth.mjs`、`server/routes/auth.mjs` |
| OIDC / OAuth2 | 强制 `PKCE S256` + 随机 `state` / `nonce`；事务载荷由进程随机密钥进行 `HMAC-SHA256` 签名后存入短时 `HttpOnly` Cookie（10 分钟失效且回调即刻清除）；支持 `OIDC_ALLOWED_USERS` 白名单过滤 | `server/auth.mjs` |
| 静态令牌 / Webhook | `ADMIN_TOKEN` 与 `X-Webhook-Secret` 均经 `SHA-256` 摘要后使用 `crypto.timingSafeEqual` 常量时间比对 | `server/auth.mjs`、`server/routes/vps-sub.mjs` |
| ForwardAuth 信任边界 | 必须同时显式配置 `TRUSTED_PROXY_HEADER` 与 `TRUSTED_PROXY_IPS`，且严格校验 `req.socket.remoteAddress` 命中白名单 | `server/auth.mjs` |
| 静态文件与请求体防护 | `serveStaticFile()` 拦截空字节与 `..` 并校验 `path.resolve` 前缀边界；`readJsonBody()` 限制默认最大请求体 `2 MiB`（超限返回 `413`）；所有响应附带 `X-Content-Type-Options: nosniff` | `server/http-utils.mjs`、`server/index.mjs` |

---

## 5. 二次开发与扩展点

### 5.1 扩展新的 VPS 流量/控制适配器

在 `server/adapters/vps-providers.mjs` 中新增适配器类，实现以下两个约定方法，并在工厂函数 `createNodeAdapter(nodeWithSecret)` 中注册对应的 `adapterType`：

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

### 5.2 新增后端业务模块与路由

1. 在 `server/adapters/` 下实现外部服务适配器（建议遵循 Headscale / OpenLucky 模式的 `isDemo` 降级能力，确保 `DEMO_MODE=true` 零依赖可测）。
2. 在 `server/routes/` 下新建路由模块，导出 `async function handleXxxRoutes(ctx)`；未匹配路径时返回 `false` 以便交由下一个处理器。
3. 在 `server/index.mjs` 的 `createApp()` 中初始化适配器并挂入 `ctx`，在受保护 `/api/` 分发段接入路由前缀。
4. 写操作务必同步调用 `db.addAudit(...)` 记录脱敏审计日志。

### 5.3 新增前端控制台视图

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
3. 所有动态插入 HTML 的文本务必经过 `components.js` 中的 `esc()` 转义，避免 XSS。

### 5.4 自定义 Clash 规则模板与调度任务

- **Clash 规则与协议扩展**：在 `server/clash-builder.mjs` 的 `renderProxyItem()` 中扩展新协议输出，或在 `renderRules()` 中增加自定义模板分支（如 `strict` / `gaming`）；用户侧常用直连域名可通过系统设置 `customDirectDomains` 动态追加，无需改代码。
- **后台定时任务**：在 `server/scheduler.mjs` 的 `HubScheduler.start()` 中新增 `setInterval(...).unref()` 周期任务，并在 `stop()` 中统一清理，保证进程接收 `SIGINT` / `SIGTERM` 时能够平滑关闭。
