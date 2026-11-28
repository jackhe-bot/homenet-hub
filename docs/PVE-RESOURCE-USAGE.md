# PVE 虚拟机内存与磁盘空间

## 统计口径

- 系统已用内存：VirtIO Balloon 的 `stat-total-memory - stat-available-memory`；可回收的缓存归入可用内存。分母为客户机可用总内存，另外列出 PVE 配置的分配容量。
- 宿主占用：QEMU 进程驻留内存，可能包含客户机缓存及虚拟机开销。Windows 未安装/运行统计服务时保留该值，但不将它当作系统内使用率，不绘制 100% 告警条。
- 磁盘分配容量：当前挂接的数据盘虚拟容量；不包含未挂接旧盘、EFI/TPM 状态盘、ISO 或快照配置。
- 宿主存储已映射：LVM thin 的逻辑卷大小乘 `data_percent`，是已映射数据块的估计量。它可能包含尚未 TRIM 回收的数据，快照也可能共享这些数据块；不代表客户机文件大小或独占物理空间。
- 系统内文件占用：与上述映射不同；没有客户机文件系统统计时显示“未上报”，绝不填 0。LXC 原生的 `disk/maxdisk` 继续作为文件系统口径。
- 新增资源显示使用 GiB/MiB，容量换算为 1024 进制。PVE 历史趋势保持原数据，图例标注含缓存/开销，不能与系统可用内存倒推的使用率混同。

## 采集与降级

适配器复用已有、来源限制为 HomeNet 主机的 forced-command SSH 通道；只新增固定 JSON 操作 `guest-metrics`，原 ISO 重命名路径保持原有校验。未配置该通道或主机不匹配时不发起 SSH 请求。它不接受客户端命令、路径或任意 VM 操作。

PVE 上的 `scripts/pve-guest-metrics.py` 只读取本机 VM 配置、LVM 元数据、QMP 内存统计和 QEMU RSS。不会执行客户机命令，不开启气球回收，不激活旧卷，不执行 TRIM 或清缓存，不改虚拟机配置，不重启客户机。不同 VG/存储映射必须匹配，部分磁盘缺数据时不展示不完整合计。

请求缓存 20 秒，合并并发；SSH 有 6.5 秒超时及输出上限。客户机内存样本超过 120 秒、UINT64_MAX 不支持标记、缺少服务、采集失败均显示“未上报”。不会沿用过期数据冒充实时数据。

## 2026-11-29 只读检查

Ubuntu 102：约 6.2 GiB 系统已用，约 9.4 GiB 可用；约 9.2 GiB 缓冲/缓存。主要业务为 GitLab（约 3.7 GiB 容器用量）和两个 LiteLLM 进程（合计约 1.0 GiB PSS）。内存 PSI 为 0，短期采样未见持续换页，不能据面板 95% 认定程序泄漏。

Windows 103：通过浏览器 VNC 的任务管理器核实，约 5.7 / 12 GB（48%），6.3 GB 可用、6.2 GB 缓存。单个最大程序约 400 MB。QEMU Guest Agent 服务不存在，Balloon 内存统计未上报，原 12.13 / 12 GB 是宿主占用与虚拟机开销。

Windows 磁盘：Get-Disk 显示整盘 512 GiB；Get-Volume 显示 C 盘 411.06 GiB，其中空闲 245.41 GiB、已用约 165.65 GiB；没有执行分区扩容。此为检查快照，不写死为面板实时指标。

PVE 宿主机：约 43.03 GiB 可用物理内存，虚拟机分配合计 43 GiB；仅约 0.75 GiB 系统可用，并已用约 1.8 GiB swap。客户机可用内存充足不等于宿主有足够空闲页，后续应评估降低部分客户机配置或为宿主留余量；本次不更改分配。

## 验证

- `node --test tests/pve-metrics.test.mjs`：真实值与原字段隔离、缺失/过期/不支持标记、零映射、停机、LXC、overview/detail 一致性。
- `python3 tests/pve-guest-metrics.test.py`：活动数据盘筛选、快照与旧卷排除、VG/池匹配、缺失卷不合计、统计失效。
- `npm test`：完整后端回归。
- 上线后通过实际 QMP/LVM 数据、API 与浏览器卡片/紧凑表/详情交叉核对。

## 紧凑布局与系统根分区（后续核验）

卡片和表格恢复原先紧凑密度，仅显示核心数字。说明放在悬浮提示及详情，磁盘数字合并单位防止分配容量被截断。内存显示「系统已用 / 当前分配」，动态范围和配置上限见悬浮提示与详情；当前分配来自 `query-balloon.actual`，不以配置上限冒充已回收量。

101/102/104 已通过来源限定、forced command 的既有 PVE 公钥采集系统文件计数；不移动私钥，不新增全 root 命令权限。固定读取本地块文件系统 mountinfo/statvfs，不接受命令、路径或参数，排除网络盘、overlay、loop并按设备去重。客户端脚本无守护进程；PVE 聚合采用固定 VM/IP、pinned host keys、2.5秒超时及64KiB输出上限。该通道有独立备份和回滚记录。

列表与卡片优先显示「根分区文件已用 / 虚拟盘分配」，详细列出根分区容量、普通用户可用、其他本地挂载和宿主 thin 映射。2026-11-29 Ubuntu 根分区约 174 / 501.4 GiB、虚拟盘512GiB，与宿主thin已映射约207GiB区分。未接入的 iStoreOS/Windows 保留“映射”前缀，避免冒充文件占用。Windows VNC 实测快照不写死为实时数据。

Windows 额外检查：`BalloonService` 服务不存在，常见 `C:\Program Files\Balloon\blnsvr.exe` 也不存在，没有执行组件安装。其标准虚拟VGA与AMD GPU/音频直通并存；VNC不展示直通GPU帧缓冲。

独立审核增加了内存原始采样时间和过期宿主 RSS 的校验。新增文件系统2项Node测试、5项Python测试；动态分配与缓存失效另加2项Node测试。

界面最终约定：CPU、内存和磁盘均使用同宽的紧凑数值+进度条；卡片运行时长置于标题状态区，表格运行时长归属名称元信息，磁盘栏不混放时长；IP独占整行并完整显示，必要时换行，不截断省略。


## 2026-11-29 自动刷新与 Windows

前台 CPU/内存约5秒，后台30秒，切回立即刷新；磁盘/文件系统约25秒。现有刷新按钮悬浮提示显示最近刷新及内存采样时间。刷新仅更新计量节点，保留VNC、菜单与未保存表单。Windows virtio-win 用MEMFREE（物理可用内存），Linux用MemAvailable，不回退至free；当前分配与系统物理总量分别展示。Windows Balloon已安装且在线回收，范围8–12GiB；Ubuntu8–16GiB、Hermes4–8GiB。

卡片三项资源保持同宽进度条；运行时长置于状态下，IP完整独占一行；优雅关机移至更多菜单。


iStoreOS VM100 现通过固定只读 df 采集真实 root overlay，占用与 /overlay 去重；保留free/available及保留空间，不把映射量冒充文件用量。复用PVE公钥、固定SSH host pin、Dropbear强制命令与来源校验，禁PTY/转发，不保存密码，不改代理配置或重启。


## Windows 系统盘文件统计（2026-11-29 已验证）

Windows 10已在线安装Microsoft签名VirtioSerial内核驱动与官方Fedora QGA独立运行载荷。QGA用户态官方包未签名，固定SHA256验证；没有执行MSI、安装/注册VSS或其它VirtIO组件，没有重启。服务程序位于ProgramFiles\HomeNetQGA，状态目录仅SYSTEM/Administrators可写，自动启动；已有BalloonService保持运行。仅开放guest-sync、guest-sync-delimited、guest-ping、guest-info、guest-get-fsinfo及兼容现有优雅关机的guest-shutdown，未开放exec、文件读写、密码或冻结方法。

固定只读采集执行qm guest cmd 103 get-fsinfo，2.5秒/64KiB上限；只取唯一C:\，不把ISO、EFI、恢复或其它盘累加。真实首个C盘样本used=168611590144、total=441367232512字节（约157.0/411.1GiB），虚拟盘分配仍512GiB；VM PID2931943不变。free=available=total-used，Windows此采样无Linux reserved。缺字段、过期、命令失败仍回退显示映射，不填零。

卡片/列表展示系统盘已用/虚拟盘分配，详情另列C盘文件系统容量、可用和宿主映射。未提供VSS/一致性冻结能力，保留现有freeze-fs-on-backup配置，不为消除警告隐藏此限制；备份可能记录冻结不支持，与原先缺guestagent一样不能声称具备应用一致性冻结。安装日志C:\Windows\Temp\homenet-qga-stats-install.log。


### 卡片标题样式修复（2026-11-29）

补回发布时遗漏的状态/运行时长布局：运行时长保持状态徽标下方的10px灰色辅助字，不与状态横排。名称区域不显示省略号；空间不足时名称/VMID自然换行，保留现有卡片布局和资源区域。

详情区恢复有样式的内存/磁盘分栏，补充数值按标签分行；不重复列出系统盘或单块虚拟盘。重命名仅在“详情 → 概览与监控”的名称表单中编辑并保存，卡片名称和更多菜单不再提供重复入口。

验收：浏览器实测将 VM 102 改名、刷新确认名称持久化，再恢复为 ubuntu；五台卡片名称及 IP 完整显示，优雅关机仅在更多菜单，Windows 内存采样持续变化。样式与重命名相关 13 项回归测试通过。
