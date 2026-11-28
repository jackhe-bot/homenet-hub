# Windows 最小 Balloon 驱动与动态内存执行结果

验收时间：2026-11-29 01:06:58 +08:00。

## 已完成

1. root 用户通过浏览器 VNC 右键以管理员身份运行受限 `install-balloon.cmd`，仅安装已验证 Microsoft Windows Hardware Compatibility Publisher 签名的 Win10 amd64 balloon.inf/sys/cat 与 blnsvr.exe。没运行全套 MSI，没有安装 QGA、网络、存储或GPU驱动，没有启用测试签名或降低任何安全策略。
2. blnsvr.exe 已复制到 `%ProgramFiles%\Balloon` 后注册 BalloonService，服务可执行路径包含引号、自动启动；VNC控制台明确显示服务运行与 SUCCESS、无重启。
3. QMP 先验证 started=true、DRIVER_OK、fresh last-update 和有效内存统计，之后才在线设置 `qm set 103 --balloon 8192`，最大 memory=12288 不变。
4. 真实 QMP current 从12降到 10.32 GiB，实际退回 1.68 GiB；QEMU RSS 同步下降约 1.68 GiB。当前 VmLck=0，RDP3389 TCP 连通，新实例 PID仍为2931943，没有因驱动或动态范围再重启。
5. 宿主当前可用 8.51 GiB，内存PSI avg10/60=0；其余VM PID和连续uptime均未变化。后续分配继续由原有80%宿主水位自动策略调节，无需人工等待或强制收至8 GiB。
6. `qm set 103 --ide2 none,media=cdrom` 已正常热卸介质；完整diff只有CDROM行。原boot=order=ide0;ide2;net0与ide0系统硬盘保持。

ISO继续保留 `local:iso/homenet-balloon-w10-0.1.302-20261129.iso`（640KiB）。Windows安装日志仍保留 `C:\Windows\Temp\homenet-balloon-install.log`，本任务没有删除；PVE私有备份目录 `/root/homenet-windows-gpu-remove-20261129/` 保留前后完整配置、驱动统计、动态观察、ISO清单与校验记录。原始客户机日志未通过SSH/QGA导出，不声称PVE已有该原始日志副本。

## 口径核验（给面板整合）

官方 blnsvr 源码：[Balloon/app/memstat.cpp](https://github.com/virtio-win/kvm-guest-drivers-windows/blob/master/Balloon/app/memstat.cpp)。

- MEMFREE = GlobalMemoryStatusEx.ullAvailPhys，代表Windows可用物理内存，与Linux MemFree含义不同；应在 ostype=win* 时优先作为面板 available。
- MEMTOT = ullTotalPhys。
- AVAIL = ullAvailPhys + 调整后的 CacheBytes/2，是该驱动另行合成的近似可回收估计，不能拿它严格对齐Windows任务管理器。
- 当前原始 total=12862291968，free=6561054720，available=6724595712。当前Windows任务管理器口径的已用值应为 total-free，约 5.87 GiB。
- Balloon收缩时Windows MEMTOT仍可保持初始物理总量（当前约11.98 GiB），而QMP current约10.32 GiB。这是不同口径，配额应另显；Task Manager口径也可能包含气球驱动已占用的页，不能把它当全部应用工作集。
- 不允许Linux回退到MemFree。Linux必须使用stat-available-memory，否则又会把缓存算成不可用。

本子任务没有修改根代理或实时代理维护的生产采集代码，只提供最小patch建议与fixture。fixture见 `windows-memory-semantics-fixtures.json`；实际最终证据见 `windows-balloon-final-verification.json`。
