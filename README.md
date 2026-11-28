# HomeNet Hub

自托管的家庭网络管理面板，在一个页面管理 VPS 节点与 Clash 订阅、Headscale 私有组网、OpenLucky 反向代理与证书，以及 Proxmox VE 虚拟机。

Node.js 24 + SQLite，无需安装 npm 依赖。支持明暗主题、本地账号和 OIDC 登录。

[部署](#部署) · [配置与页面预览](#配置与页面预览) · [环境变量](.env.example) · [MIT](LICENSE)

![HomeNet Hub 总览：节点、订阅、组网与反代拓扑](docs/images/overview.png)

## 部署

### Docker Compose（推荐）

需要 Git、Docker 和 Docker Compose。以下命令适用于 Linux：

```bash
git clone https://github.com/jackhe-bot/homenet-hub.git
cd homenet-hub
cp .env.example .env

# 容器使用 node 用户（UID/GID 1000），数据目录需要可写
sudo install -d -o 1000 -g 1000 -m 750 data
```

编辑 `.env`，将 `BASE_URL` 改为实际访问地址，替换 Webhook 密钥：

```dotenv
BASE_URL=http://你的服务器IP:8787
WEBHOOK_SECRET=替换为随机长密钥
DEMO_MODE=false
```

```bash
docker compose up -d --build
```

打开 `http://你的服务器IP:8787`，按页面提示创建管理员账号。使用域名访问时，将 `BASE_URL` 设为对应的 HTTPS 地址，并通过反向代理转发到 `8787` 端口。

数据保存在 `./data`，备份时保留该目录和 `.env`。更新部署：

```bash
git pull --ff-only
docker compose up -d --build
```

### Node.js 直接运行

安装 Node.js 24，克隆仓库并进入目录：

```bash
git clone https://github.com/jackhe-bot/homenet-hub.git
cd homenet-hub
cp .env.example .env
npm start
```

编辑 `.env` 的方式同上，默认访问 `http://127.0.0.1:8787`。无需 `npm install` 或前端构建。Windows PowerShell 将 `cp .env.example .env` 换成 `Copy-Item .env.example .env` 即可。

### 先体验 Demo

首次启动前，在 `.env` 中设置 `DEMO_MODE=true`，再按上述任一方式启动。系统会生成演示节点、订阅和模拟服务数据，无需连接真实设备。

以下截图均来自本地 Demo。正式部署使用新的数据目录，并设置 `DEMO_MODE=false`；关闭 Demo 开关不会清除已写入的演示数据。

## 配置与页面预览

### 节点与订阅

在「节点与订阅」添加 VPS，可粘贴分享链接或 Clash YAML 导入，也可手动配置协议、地址与月流量配额；订阅可设置流量上限、到期时间和设备数。

<img src="docs/images/node-config.png" alt="添加 VPS 节点：链接导入与基础参数配置" width="640">

### 全局策略

在「系统设置」调整订阅地址、客户端刷新间隔、超额处理、设备活跃窗口及日志保留天数。

![系统设置：订阅、熔断与外部入口策略](docs/images/settings.png)

### 接入已有服务

| 服务 | 配置入口 |
| --- | --- |
| Headscale | 环境变量 `HEADSCALE_URL`、`HEADSCALE_API_KEY` 或 `HEADSCALE_API_KEY_FILE` |
| OpenLucky | 环境变量 `OPENLUCKY_URL`、`OPENLUCKY_USERNAME`、`OPENLUCKY_PASSWORD` |
| Proxmox VE | 「虚拟机 PVE」页面添加主机，或使用 `PVE_URL`、`PVE_API_TOKEN` |
| OIDC 登录 | 环境变量 `OIDC_ISSUER`、`OIDC_CLIENT_ID`、`OIDC_CLIENT_SECRET`；设置 `OIDC_ALLOWED_USERS` 限定登录用户 |
| WAF | 环境变量 `WAF_HEALTH_URL`；路由同步使用 `WAF_SYNC_URL`、`WAF_SYNC_TOKEN` |

完整选项见 [`.env.example`](.env.example)。使用 Docker Compose 时，还需在 [`compose.yaml`](compose.yaml) 的 `environment` 中取消对应项的注释；文件未列出的变量需自行添加，使用密钥文件时同时配置只读挂载。修改后执行 `docker compose up -d` 生效。
