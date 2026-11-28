# Windows 客户端 RDP 与 GPU 直通：只读判定依据

日期：2026-11-29。未访问浏览器或更改任何主机配置。

## 不应据“策略未配置”断定没有 GPU 收益

微软 Windows 客户端 ADMX_TerminalServer 文档适用于 Windows 10/11 Pro、Enterprise、Education 等版本。

- `bEnumerateHWBeforeSW` 控制应用图形渲染：启用使用硬件，禁用使用 Basic Render Driver；未配置时，RD Session Host Server 默认软件，但其他情形默认硬件。因此 Windows 客户端不能套用 Windows Server RDSH 的默认行为。
- `AVCHardwareEncodePreferred` 控制 H.264 编码：启用后尝试硬件，失败可回退；未配置/禁用时使用软件 H.264 编码。编码走 CPU 不表示应用渲染也走 CPU。
- `fEnableWddmDriver` 未配置/启用时使用 WDDM，禁用则改用 XDDM。GPU 正常驱动及暴露合适 Media Foundation 编码器是硬件编码的条件，启用策略本身不是已经使用 AMD 的证明。

依据：[Windows 客户端 ADMX_TerminalServer](https://learn.microsoft.com/en-us/windows/client-management/mdm/policy-csp-admx-terminalserver#ts_dx_use_full_hwgpu)。

## 实际证据

微软 RDP 团队同时讨论 Windows 10 mstsc 和服务器，并说明直接 RDP 日志为 `Microsoft-Windows-RemoteDesktopServices-RdpCoreTS/Operational`。170 事件显示 `AVC hardware encoder enabled: 1` 可确认硬件编码；若事件还列 AMD 编码器名，可和直通设备对应。162 的 AVC444/profile 只反映图像编码模式，不能单独证明 AMD 在运行。事件应对应最近一次连接与现有驱动/配置，而非旧会话。

仅凭找不到170不能否定 GPU：日志可能停用、轮转或会话未选择相应模式。仅观察 VNC/控制台空闲时 GPU=0，也不能替代真实 mstsc 会话测试。判断应用渲染，应在实际 RDP 会话运行用户常用应用，观察任务管理器对应 GPU 的 3D/GPU Engine；判断编码则看 Video Encode 或170事件。必须分清本机 mstsc 的 GPU 解码和客户机 AMD 的渲染/编码，两者不相同。

依据：[微软 RDP 团队 H.264 说明](https://techcommunity.microsoft.com/blog/microsoft-security-blog/remote-desktop-protocol-rdp-10-avch-264-improvements-in-windows-10-and-windows-s/249588)、[微软 GPU 验证方法](https://learn.microsoft.com/en-us/azure/virtual-desktop/graphics-enable-gpu-acceleration#verify-gpu-acceleration)。后者包含 Azure 默认设置，不能拿 Azure 的默认行为替代本地 Windows 客户端默认行为；这里只采用验证方法。

## VNC 可输入的三组只读命令

避免星号、管道、花括号和需要 Shift 的 XPath。大小写反转不影响这些命令。

```powershell
reg query 'HKLM\SOFTWARE\Policies\Microsoft\Windows NT\Terminal Services'
```

```powershell
wevtutil qe Microsoft-Windows-RemoteDesktopServices-RdpCoreTS/Operational /q:Event[System[EventID=170]] /c:3 /rd:true /f:text
```

```powershell
Get-PnpDevice -Class Display; qwinsta
```

已在本机用 System/EventID6005 验证第二条 XPath 的无星号写法和 PowerShell 参数语法，可正常读取事件。它只查日志，不启用日志、不更改策略。第三组用于核对 AMD 显示设备状态和活跃 RDP 会话；设备存在不等于已用于当前远程会话。

## 对去掉 GPU 直通的判断

如果仅发现 H.264 策略不存在，可得出的结论最多是没有显式启用该 H.264 硬编策略，不能确认“直通完全无收益”。若170证明AMD硬编已用，或实际RDP应用的GPU Engine证明AMD渲染有用，则用户“没收益才去掉”的条件尚不满足。若设备在现配置下不可用，且实际RDP渲染/编码均证实走软件，才有更充分依据说当前直通没有提供预期收益。是否牺牲可能的未来GPU功能以释放宿主内存，是另一项取舍，不能伪装成已证明的事实。
