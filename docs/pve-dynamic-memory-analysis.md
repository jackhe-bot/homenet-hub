# PVE 动态内存核查与实施（2026-11-29）

当前状态更新：Windows最小官方Balloon驱动/服务已由根代理通过浏览器VNC安装，QMP DRIVER_OK与实时统计均有效；已在线设置8–12GiB范围并验证实际回收，CDROM已恢复为空。下文先前“驱动未启动”等为阶段历史；最终结果见 [windows-balloon-execution.md](windows-balloon-execution.md)。

结论：PVE 支持动态内存；检查时五台虚拟机都没有配置动态最小值；后续已按授权在线配置 Ubuntu 与 Hermes 的动态最小值。Windows 103 另有 GPU 与音频 PCI 直通，会将几乎全部 12 GiB 客户机内存锁定在宿主机，不能靠调小 balloon 最小值回收。

## 当前阶段更新

后续用户明确授权在远程桌面没有 GPU 收益时移除 GPU 与音频直通。根代理通过浏览器 VNC 证实 AMD 设备 Error、基本显示适配器 OK 后，已完成 Windows 优雅关机、仅删除两项 hostpci、正常启动，VmLck 已为 0、RDP TCP 已恢复。以下关于 Windows VFIO 锁页的分析属于**调整前证据**；最新状态见 [windows-gpu-removal.md](windows-gpu-removal.md)。Windows VirtIO Balloon 驱动仍未启动，不能据此声称其已具备实际动态回收能力；驱动与统计修复交由根代理继续处理。

## 已执行与实际效果

截至 2026-11-29 00:36:58 +08:00，已接近并稳定在默认 80% 宿主水位目标附近；最后 40 秒的可用内存为 8.55 → 8.60 GiB。以下均为采样值，不是把配置上限差当成已释放内存：

- 先执行 `qm set 102 --balloon 8192`，观察客户机服务、PSI、换页及宿主实际可用内存后，再执行 `qm set 104 --balloon 4096`。
- Ubuntu 保底 8 GiB、上限 16 GiB；Hermes 保底 4 GiB、上限 8 GiB。最后 QMP 实际分配分别为 9.46 GiB、5.46 GiB，没有强制压到最低值。
- 宿主 MemAvailable 从 0.79 GiB 增至 8.60 GiB，观察到的净增为 7.81 GiB。
- 两台 QMP 实际分配合计减少 9.07 GiB；QEMU RSS 合计下降 8.94 GiB。它们与宿主可用增加不是同一指标，后台活动、共享页与缓存会影响差值。
- 宿主 swap-out 页计数从 6043572 到 6043572，没有新增换出；swap 存量从 1.83 GiB 降至 1.77 GiB。
- 两台客户机最后实测仍分别有约 4.38 GiB、4.22 GiB 可用；宿主 PSI avg10/60/300 均为 0；客户机最终连续采样 si/so=0，无新 OOM 日志，系统服务 MainPID、容器 ID、StartedAt、健康状态均保持。
- Ubuntu 客户机 swap 存量从 0.34 GiB 增至 1.78 GiB，约 1.44 GiB 冷匿名页被换出；因此回收并非全来自文件缓存。回收期间出现很低的短暂 PSI，最后 avg10=0；未见持续换页或业务异常，不触发约定回滚条件。再次访问冷页仍可能产生磁盘读入。
- Windows、VM100、VM101、GPU 直通和代理服务完全未改。102/104 QEMU PID 分别仍为 3491537、2882893，运行时长持续增加，没有重启。

VM 配置备份：PVE `/root/homenet-pve-dynamic-memory-20261129/102.conf.before`、`104.conf.before`；连续 QMP/host 记录、最终 40 秒稳定采样与执行摘要保存在同目录。阶段一结束时 Windows 最大内存未改且 12 GiB 锁页仍在；后续已按条件授权移除 GPU+音频直通，VmLck 降至 0，见 [Windows GPU 移除记录](windows-gpu-removal.md)。

回滚方式（未触发）：分别 `qm set 102 --delete balloon` 或 `qm set 104 --delete balloon`，恢复原先未设置最小值的固定范围；设备本身保持启用。不是关闭气球设备，不需要重启。

检查前已发现 root 用户级 hermes-gateway.service 为 failed、MainPID=0，调整后状态和 ActiveEnterTimestampMonotonic 未变；这是基线已有问题，本任务未重启或修复它。系统级业务与代理容器保持原状态。

## 调整前的本机证据

| VM | 名称 | 配置上限 | balloon 最小值 | PCI 直通 | 建议 |
|---|---|---:|---|---|---|
| 100 | iStoreOS | 1 GiB | 未设置 | 无 | 保持固定；核心网络服务 |
| 101 | net-core | 6 GiB | 未设置 | 无 | 当前先保持；含受保护代理服务 |
| 102 | Ubuntu | 16 GiB | 未设置 | 无 | 可先评估 8–16 GiB 动态范围 |
| 103 | Windows | 12 GiB | 未设置 | GPU 04:00.0、音频 04:00.1 | 保留固定；如降低上限需维护窗口冷启动 |
| 104 | hermes-center | 8 GiB | 未设置 | 无 | 可先评估 4–8 GiB 动态范围 |

Windows 运行态 QEMU 参数为 `-m 12288`；已存在 `virtio-balloon-pci,id=balloon0,free-page-reporting=on`。因此不是 PVE 没创建气球设备。Windows 内部的 Balloon 统计服务/驱动需另外检查；Guest Agent 与 Balloon Service 是不同组件。

Windows 两个直通设备的宿主驱动均为 `vfio-pci`。其 QEMU `/proc/<pid>/status`：

- VmLck：12,582,592 KiB，约 12.00 GiB，证明几乎全额锁页；
- VmRSS：12,626,100 KiB，约 12.04 GiB；
- RssAnon：12,619,236 KiB；VmSwap 43,588 KiB 为进程其余可交换部分，不能据此认为 12 GiB 被动态收回。

根代理通过浏览器 VNC 已看到 Windows 真实系统内用量约 5.7/12 GB（48%），6.3 GB 可用。因此“应用用了约一半”和“宿主为直通 VM 锁了全额内存”可以同时成立。不是某个 Windows 程序突然消耗了全部内存，也不是简单统计改准就能释放宿主锁页。

## PVE 现行源码确认

本机版本 PVE 9.2.4、QEMU 11.0.2。

- `/usr/share/perl5/PVE/QemuServer.pm:317`：balloon 设备默认开启，只有显式设为 0 才关闭。
- 同文件约 2563 行：只有配置存在非零 balloon 最小值，才生成 `balloon_min` 与 shares。
- `/usr/share/perl5/PVE/AutoBalloon.pm:95-96`：跳过没有运行气球设备或没有 `balloon_min` 的 VM。因此当前五台都不参与自动动态范围调整。
- `/usr/share/perl5/PVE/Service/pvestatd.pm:308`：宿主自动分配目标默认 80%；此主机没有覆盖 `ballooning-target` 的 node 配置。
- `/usr/share/perl5/PVE/QemuServer.pm:4814-4825`：已启用设备时修改非零 balloon 目标可在线处理；启用/禁用气球设备本身不可热插拔。

## 阶段一方案与实施边界

已保持 Windows、iStoreOS、net-core 配置不变，给不直通且驱动已在工作的 Ubuntu 和 Hermes 配置以下动态范围：

- Ubuntu：最小 8192 MiB，最大保持 16384 MiB；当前系统实际已用约 6.2 GiB，最小值留约 1.8 GiB 当前负载余量。
- Hermes：最小 4096 MiB，最大保持 8192 MiB；当前气球可用统计约 6.7 GiB，真实已用约 1 GiB，最小值相对充裕。

这两台的气球设备已在线，非零最小值可在线配置，无需重启业务；但动态回收仍应观察宿主 available、两台客户机 MemAvailable、swap in/out、PSI 和业务健康，不宜把所有虚拟机一次性收至最低值。

如果两台范围按上述设定，五台配置最小合计为 31 GiB、最大仍为 43 GiB，动态可回收上限约 12 GiB。PVE 默认 80% 宿主使用目标约 34.4 GiB，但实际可回收量以驱动响应和客户机负载为准。该方案可给宿主留出数 GiB 余量，不必为了回收 Windows 的内存而删除 GPU 直通。

Windows 若坚持 GPU 直通且想进一步节省宿主内存，可在观察负载峰值后把固定上限由 12 GiB 调为 10 GiB，预计减少约 2 GiB 锁页；需要完整优雅关机再启动以应用较小的最大内存，不是热调 balloon。是否降到 8 GiB 需更多峰值数据，不建议仅凭一次 5.7 GiB 采样直接决定。

恢复 Windows BalloonService 可改善统计上报，但不会解决当前 VFIO 全额锁页。当前不应把“安装 Guest Agent”误称为可恢复动态分配。

## 官方来源

- [Proxmox 官方虚拟机文档：固定内存、自动分配与默认 80% 目标](https://github.com/proxmox/pve-docs/blob/master/qm.adoc#memory)
- [Proxmox 开发者对 PCI 直通与气球回收冲突的说明](https://lists.proxmox.com/pipermail/pve-devel/2023-November/060055.html)：该链接是开发者文档补丁说明，非声称已合并的现行文档。它解释 DMA 需要映射完整客户机内存，与本机 12 GiB VmLck 观察一致。
- [QEMU 11 VFIO 代码](https://github.com/qemu/qemu/blob/v11.0.0/hw/vfio/container-legacy.c)：VFIO 禁止无协调 RAM discard；普通 virtio-balloon 的释放不能当作可回收直通映射内存。

本任务仅在线新增 VM102 的 balloon=8192 和 VM104 的 balloon=4096；完整配置对比确认其他字段均未改变，没有改最大内存、PCI 设备、宿主目标、驱动或任何生产服务，没有重启客户机或服务。
