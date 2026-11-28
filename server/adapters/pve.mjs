import http from 'node:http';
import https from 'node:https';
import { isValidHttpUrl } from '../http-utils.mjs';

const NODE_RE = /^[a-zA-Z0-9._-]{1,64}$/;
const VALID_TYPES = new Set(['qemu', 'lxc']);
const VALID_POWER_ACTIONS = new Set([
  'start',
  'shutdown',
  'stop',
  'reboot',
  'reset',
  'suspend',
  'resume',
]);
const DESTRUCTIVE_POWER_ACTIONS = new Set([
  'shutdown',
  'stop',
  'reboot',
  'reset',
  'suspend',
]);
const SNAPNAME_RE = /^[a-zA-Z][a-zA-Z0-9_-]{0,39}$/;
const PVE_TIMEOUT_MS = 6000;

function createHttpError(statusCode, message, { errorCode = null, extra = null } = {}) {
  const err = new Error(message);
  err.statusCode = statusCode;
  if (errorCode) err.errorCode = errorCode;
  if (extra) err.extra = extra;
  return err;
}

export function validateNodeName(rawNode) {
  const node = String(rawNode ?? '').trim();
  if (!NODE_RE.test(node)) {
    throw createHttpError(400, 'Invalid PVE node name');
  }
  return node;
}

export function validateGuestType(rawType) {
  const type = String(rawType ?? '').trim().toLowerCase();
  if (!VALID_TYPES.has(type)) {
    throw createHttpError(400, 'Invalid PVE guest type (must be qemu or lxc)');
  }
  return type;
}

export function validateVmid(rawVmid) {
  const str = String(rawVmid ?? '').trim();
  if (!/^\d+$/.test(str)) {
    throw createHttpError(400, 'Invalid VMID (must be an integer between 100 and 999999999)');
  }
  const n = Number.parseInt(str, 10);
  if (!Number.isInteger(n) || n < 100 || n > 999999999) {
    throw createHttpError(400, 'Invalid VMID (must be an integer between 100 and 999999999)');
  }
  return n;
}

export function validatePowerAction(rawAction) {
  const action = String(rawAction ?? '').trim().toLowerCase();
  if (!VALID_POWER_ACTIONS.has(action)) {
    throw createHttpError(400, `Invalid power action: ${action || '(empty)'}`);
  }
  return action;
}

export function validateSnapname(rawSnapname) {
  const snapname = String(rawSnapname ?? '').trim();
  if (!SNAPNAME_RE.test(snapname)) {
    throw createHttpError(
      400,
      'Invalid snapshot name (must start with a letter and contain 1-40 letters, digits, _ or -)'
    );
  }
  return snapname;
}

export function parseCapabilities(permsData, vmid = null) {
  if (!permsData || typeof permsData !== 'object') {
    return { canAudit: false, canPower: false, canSnapshot: false, canConsole: false };
  }

  const checkPaths = (priv) => {
    if (permsData['/']?.[priv]) return true;
    if (permsData['/vms']?.[priv]) return true;
    if (vmid !== null && vmid !== undefined) {
      if (permsData[`/vms/${vmid}`]?.[priv]) return true;
      return false;
    }
    for (const [p, map] of Object.entries(permsData)) {
      if (p.startsWith('/vms/') && map && map[priv]) {
        return true;
      }
    }
    return false;
  };

  const canAudit = Boolean(
    permsData['/']?.['Sys.Audit'] ||
      permsData['/']?.['VM.Audit'] ||
      permsData['/nodes']?.['Sys.Audit'] ||
      checkPaths('VM.Audit')
  );
  const canPower = checkPaths('VM.PowerMgmt');
  const canSnapshot = checkPaths('VM.Snapshot');
  const canConsole = checkPaths('VM.Console');

  return { canAudit, canPower, canSnapshot, canConsole };
}

function round1(val) {
  const n = Number(val);
  if (!Number.isFinite(n)) return 0;
  return Math.round(n * 10) / 10;
}

function parseGuestConfig(rawConfig = {}, type = 'qemu') {
  const disks = [];
  const networks = [];
  const pciDevices = [];

  const diskKeyRe = /^(scsi|virtio|ide|sata|efidisk|tpmstate|mp)\d+$|^rootfs$/;
  const netKeyRe = /^net\d+$/;
  const pciKeyRe = /^hostpci\d+$/;

  for (const [key, rawVal] of Object.entries(rawConfig || {})) {
    const val = String(rawVal ?? '');
    if (diskKeyRe.test(key)) {
      const parts = val.split(',');
      const volume = parts[0] || '';
      const opts = {};
      for (const p of parts.slice(1)) {
        const eq = p.indexOf('=');
        if (eq > 0) opts[p.slice(0, eq).trim()] = p.slice(eq + 1).trim();
      }
      disks.push({
        key,
        volume,
        size: opts.size || '',
        media: opts.media || 'disk',
        mountPoint: opts.mp || (key === 'rootfs' ? '/' : ''),
        raw: val,
      });
    } else if (netKeyRe.test(key)) {
      const parts = val.split(',');
      const opts = {};
      let model = '';
      let mac = '';
      for (const p of parts) {
        const eq = p.indexOf('=');
        if (eq > 0) {
          const k = p.slice(0, eq).trim();
          const v = p.slice(eq + 1).trim();
          if (['virtio', 'e1000', 'rtl8139', 'vmxnet3'].includes(k.toLowerCase())) {
            model = k;
            mac = v;
          } else {
            opts[k] = v;
          }
        }
      }
      if (!mac && opts.hwaddr) mac = opts.hwaddr;
      networks.push({
        key,
        name: opts.name || key,
        model: model || (type === 'lxc' ? 'veth' : 'virtio'),
        mac,
        bridge: opts.bridge || '',
        tag: opts.tag || '',
        ip: opts.ip || '',
        gw: opts.gw || '',
        raw: val,
      });
    } else if (pciKeyRe.test(key)) {
      const parts = val.split(',');
      const deviceId = parts[0] || '';
      const opts = {};
      for (const p of parts.slice(1)) {
        const eq = p.indexOf('=');
        if (eq > 0) opts[p.slice(0, eq).trim()] = p.slice(eq + 1).trim();
      }
      pciDevices.push({
        key,
        deviceId,
        pcie: opts.pcie === '1',
        rombar: opts.rombar !== '0',
        mdev: opts.mdev || '',
        raw: val,
      });
    }
  }

  return {
    disks,
    networks,
    pciDevices,
    onboot: Number(rawConfig?.onboot || 0) === 1,
    ostype: String(rawConfig?.ostype || ''),
    bios: String(rawConfig?.bios || ''),
    machine: String(rawConfig?.machine || ''),
    scsihw: String(rawConfig?.scsihw || ''),
    agentEnabled: String(rawConfig?.agent || '').startsWith('1'),
    boot: String(rawConfig?.boot || ''),
    cores: Number(rawConfig?.cores || 0),
    sockets: Number(rawConfig?.sockets || 1),
    memoryMb: Number(rawConfig?.memory || 0),
    description: String(rawConfig?.description || ''),
  };
}

function extractAgentIps(agentData) {
  const ips = [];
  const ifaces = Array.isArray(agentData?.result) ? agentData.result : [];
  for (const iface of ifaces) {
    if (!iface || iface.name === 'lo') continue;
    const addrs = Array.isArray(iface['ip-addresses']) ? iface['ip-addresses'] : [];
    for (const a of addrs) {
      const ip = String(a?.['ip-address'] || '').trim();
      if (!ip || ip === '127.0.0.1' || ip === '::1' || ip.startsWith('fe80:')) continue;
      ips.push({
        interface: String(iface.name || ''),
        type: String(a['ip-address-type'] || (ip.includes(':') ? 'ipv6' : 'ipv4')),
        ip,
        prefix: Number(a.prefix || 0),
      });
    }
  }
  return ips;
}

function normalizeSnapshots(rawSnapshots) {
  if (!Array.isArray(rawSnapshots)) return [];
  return rawSnapshots
    .filter((s) => s && s.name && s.name !== 'current')
    .map((s) => ({
      name: String(s.name),
      description: String(s.description || ''),
      snaptime: Number(s.snaptime || 0),
      vmstate: Boolean(s.vmstate),
      parent: String(s.parent || ''),
    }))
    .sort((a, b) => (b.snaptime || 0) - (a.snaptime || 0));
}

function buildDemoRrd() {
  const nowSec = Math.floor(Date.now() / 1000);
  const points = [];
  for (let i = 23; i >= 0; i--) {
    const t = nowSec - i * 150;
    const dt = new Date(t * 1000);
    const label = `${String(dt.getHours()).padStart(2, '0')}:${String(dt.getMinutes()).padStart(2, '0')}`;
    const idx = 23 - i;
    points.push({
      hostId: 'demo',
      node: 'pve-demo',
      time: t,
      label,
      cpuPct: round1(16 + Math.sin(idx / 3.5) * 6.5 + (idx % 4) * 1.4),
      memPct: round1(62 + Math.cos(idx / 5) * 2.5 + (idx % 3) * 0.4),
      netInMbps: round1(18 + Math.abs(Math.sin(idx / 2.8)) * 42),
      netOutMbps: round1(9 + Math.abs(Math.cos(idx / 3.2)) * 24),
      loadavg: round1(0.55 + Math.abs(Math.sin(idx / 4)) * 0.45),
    });
  }
  return points;
}

export class PveAdapter {
  constructor(config, db = null) {
    this.config = config;
    this.db = db;
    // Dedicated per-TLS-policy HTTPS agents — NEVER touch process.env.NODE_TLS_REJECT_UNAUTHORIZED
    this._secureAgent = new https.Agent({ rejectUnauthorized: true, keepAlive: false });
    this._insecureAgent = new https.Agent({ rejectUnauthorized: false, keepAlive: false });
    this._lastGuestHostIndex = new Map();
    this._initDemoState();
  }

  _initDemoState() {
    const nowSec = Math.floor(Date.now() / 1000);
    const gib = 1024 ** 3;
    this._demoCapabilities = {
      canAudit: true,
      canPower: true,
      canSnapshot: true,
      canConsole: true,
    };
    this._demoVersion = {
      version: '8.3.2',
      release: '8.3',
      repoid: 'demo0001',
    };
    this._demoNode = {
      node: 'pve-demo',
      status: 'online',
      online: true,
      cpu: 0.184,
      maxcpu: 8,
      mem: Math.round(20.4 * gib),
      maxmem: 32 * gib,
      disk: 28 * gib,
      maxdisk: 100 * gib,
      uptime: 1428600,
      loadavg: ['0.68', '0.74', '0.62'],
      pveversion: 'pve-manager/8.3.2/demo',
      kernel: 'Linux 6.8.12-4-pve',
      cpuModel: 'Intel(R) Xeon(R) E-2388G CPU @ 3.20GHz (Demo)',
    };
    this._demoGuests = [
      {
        node: 'pve-demo',
        type: 'qemu',
        vmid: 100,
        name: 'router-gateway',
        status: 'running',
        cpus: 2,
        cpu: 0.062,
        mem: Math.round(1.2 * gib),
        maxmem: 2 * gib,
        maxdisk: 16 * gib,
        uptime: 1428500,
        tags: 'network;gateway',
        ipHint: '10.0.0.1',
        config: {
          cores: 2,
          sockets: 1,
          memory: 2048,
          onboot: 1,
          ostype: 'l26',
          bios: 'ovmf',
          machine: 'q35',
          scsihw: 'virtio-scsi-single',
          agent: '1',
          boot: 'order=scsi0',
          scsi0: 'local-lvm:vm-100-disk-0,size=16G',
          net0: 'virtio=BC:24:11:00:01:00,bridge=vmbr0',
          net1: 'virtio=BC:24:11:00:01:0A,bridge=vmbr1',
          description: 'HomeLab main gateway VM (Demo)',
        },
        agentIps: [{ interface: 'eth0', type: 'ipv4', ip: '10.0.0.1', prefix: 24 }],
        snapshots: [],
      },
      {
        node: 'pve-demo',
        type: 'qemu',
        vmid: 101,
        name: 'core-services',
        status: 'running',
        cpus: 4,
        cpu: 0.241,
        mem: Math.round(6.4 * gib),
        maxmem: 8 * gib,
        maxdisk: 120 * gib,
        uptime: 1428100,
        tags: 'core;protected',
        ipHint: '10.0.0.11',
        config: {
          cores: 4,
          sockets: 1,
          memory: 8192,
          onboot: 1,
          ostype: 'l26',
          bios: 'ovmf',
          machine: 'q35',
          scsihw: 'virtio-scsi-single',
          agent: '1',
          boot: 'order=scsi0',
          scsi0: 'local-lvm:vm-101-disk-0,size=120G',
          net0: 'virtio=BC:24:11:00:01:01,bridge=vmbr0',
          description: 'Protected core services node (Demo)',
        },
        agentIps: [{ interface: 'ens18', type: 'ipv4', ip: '10.0.0.11', prefix: 24 }],
        snapshots: [
          {
            name: 'baseline-clean',
            description: 'Initial verified core services baseline',
            snaptime: nowSec - 86400 * 7,
            vmstate: false,
            parent: '',
          },
        ],
      },
      {
        node: 'pve-demo',
        type: 'qemu',
        vmid: 103,
        name: 'nas-storage',
        status: 'running',
        cpus: 4,
        cpu: 0.145,
        mem: Math.round(10.2 * gib),
        maxmem: 16 * gib,
        maxdisk: 64 * gib,
        uptime: 864200,
        tags: 'storage;pci',
        ipHint: '10.0.0.20',
        config: {
          cores: 4,
          sockets: 1,
          memory: 16384,
          onboot: 1,
          ostype: 'l26',
          bios: 'ovmf',
          machine: 'q35',
          scsihw: 'virtio-scsi-single',
          agent: '1',
          boot: 'order=scsi0',
          scsi0: 'local-lvm:vm-103-disk-0,size=64G',
          net0: 'virtio=BC:24:11:00:01:03,bridge=vmbr0',
          hostpci0: '0000:03:00.0,pcie=1',
          hostpci1: '0000:04:00.0,pcie=1,rombar=1',
          description: 'Storage VM with HBA & NIC PCI passthrough (Demo)',
        },
        agentIps: [{ interface: 'ens18', type: 'ipv4', ip: '10.0.0.20', prefix: 24 }],
        snapshots: [
          {
            name: 'pre-upgrade',
            description: 'Snapshot before storage OS upgrade',
            snaptime: nowSec - 86400 * 2,
            vmstate: false,
            parent: '',
          },
        ],
      },
      {
        node: 'pve-demo',
        type: 'lxc',
        vmid: 201,
        name: 'media-runner',
        status: 'running',
        cpus: 2,
        cpu: 0.088,
        mem: Math.round(1.1 * gib),
        maxmem: 4 * gib,
        maxdisk: 32 * gib,
        uptime: 432100,
        tags: 'lxc;media',
        ipHint: '10.0.0.31',
        config: {
          cores: 2,
          memory: 4096,
          onboot: 1,
          ostype: 'debian',
          rootfs: 'local-lvm:subvol-201-disk-0,size=32G',
          net0: 'name=eth0,bridge=vmbr0,hwaddr=BC:24:11:00:02:01,ip=10.0.0.31/24,gw=10.0.0.1',
          description: 'Lightweight LXC media worker (Demo)',
        },
        agentIps: [],
        snapshots: [],
      },
    ];
    this._demoStorages = [
      {
        hostId: 'demo',
        hostName: 'PVE Demo Cluster',
        node: 'pve-demo',
        storage: 'local',
        type: 'dir',
        content: 'iso,vztmpl,backup',
        active: true,
        enabled: true,
        online: true,
        status: 'available',
        used: 28 * gib,
        total: 100 * gib,
        avail: 72 * gib,
        usedPct: 28,
      },
      {
        hostId: 'demo',
        hostName: 'PVE Demo Cluster',
        node: 'pve-demo',
        storage: 'local-lvm',
        type: 'lvmthin',
        content: 'images,rootdir',
        active: true,
        enabled: true,
        online: true,
        status: 'available',
        used: 412 * gib,
        total: 1000 * gib,
        avail: 588 * gib,
        usedPct: 41.2,
      },
      {
        hostId: 'demo',
        hostName: 'PVE Demo Cluster',
        node: 'pve-demo',
        storage: 'pbs-offsite',
        type: 'pbs',
        content: 'backup',
        active: false,
        enabled: true,
        online: false,
        status: 'offline',
        used: 0,
        total: 2000 * gib,
        avail: 0,
        usedPct: 0,
      },
    ];
    this._demoTasks = [
      {
        hostId: 'demo',
        hostName: 'PVE Demo Cluster',
        node: 'pve-demo',
        upid: `UPID:pve-demo:0000A1B2:00112233:${(nowSec - 1800).toString(16)}:vzdump:103:root@pam:`,
        type: 'vzdump',
        id: '103',
        user: 'root@pam',
        status: 'TASK ERROR: storage pbs-offsite is not online',
        ok: false,
        starttime: nowSec - 1840,
        endtime: nowSec - 1800,
        durationSec: 40,
      },
      {
        hostId: 'demo',
        hostName: 'PVE Demo Cluster',
        node: 'pve-demo',
        upid: `UPID:pve-demo:0000A101:00110011:${(nowSec - 7200).toString(16)}:qmsnapshot:103:root@pam:`,
        type: 'qmsnapshot',
        id: '103',
        user: 'root@pam',
        status: 'OK',
        ok: true,
        starttime: nowSec - 7215,
        endtime: nowSec - 7200,
        durationSec: 15,
      },
      {
        hostId: 'demo',
        hostName: 'PVE Demo Cluster',
        node: 'pve-demo',
        upid: `UPID:pve-demo:0000A088:00109900:${(nowSec - 86400).toString(16)}:qmstart:101:root@pam:`,
        type: 'qmstart',
        id: '101',
        user: 'root@pam',
        status: 'OK',
        ok: true,
        starttime: nowSec - 86408,
        endtime: nowSec - 86400,
        durationSec: 8,
      },
      {
        hostId: 'demo',
        hostName: 'PVE Demo Cluster',
        node: 'pve-demo',
        upid: `UPID:pve-demo:0000A055:00108800:${(nowSec - 172800).toString(16)}:vzstart:201:root@pam:`,
        type: 'vzstart',
        id: '201',
        user: 'root@pam',
        status: 'OK',
        ok: true,
        starttime: nowSec - 172804,
        endtime: nowSec - 172800,
        durationSec: 4,
      },
    ];
    this._demoTaskSeq = 1;
  }

  _getConfiguredHostsWithSecrets() {
    if (this.db && typeof this.db.listPveHostsWithSecrets === 'function') {
      return this.db.listPveHostsWithSecrets();
    }
    if (this.config?.pve?.url) {
      return [
        {
          id: 'env_default',
          name: 'PVE (ENV)',
          url: this.config.pve.url,
          apiToken: this.config.pve.apiToken || '',
          hasToken: Boolean(this.config.pve.apiToken),
          tokenMasked: this.config.pve.apiToken ? 'env=****' : '',
          tlsInsecure: Boolean(this.config.pve.tlsInsecure),
          publicUrl: this.config.pve.publicUrl || '',
          protectedVmids: this.config.pve.protectedVmids || [],
          vmIpHints: this.config.pve.vmIpHints || {},
          enabled: true,
          source: 'env',
        },
      ];
    }
    return [];
  }

  _getDemoProtectedVmids() {
    const base = new Set([101, ...(this.config?.pve?.protectedVmids || [])]);
    return Array.from(base);
  }

  _getDemoIpHints() {
    return {
      '100': '10.0.0.1',
      '101': '10.0.0.11',
      '103': '10.0.0.20',
      '201': '10.0.0.31',
      ...(this.config?.pve?.vmIpHints || {}),
    };
  }

  _isDemoEffective() {
    if (this.config?.demoMode) return true;
    const enabled = this._getConfiguredHostsWithSecrets().filter((h) => h.enabled);
    return enabled.length === 0;
  }

  getHostWithSecret(hostId) {
    if (!hostId || hostId === 'demo') return null;
    if (this.db && typeof this.db.getPveHostWithSecret === 'function') {
      return this.db.getPveHostWithSecret(hostId);
    }
    return this._getConfiguredHostsWithSecrets().find((h) => h.id === hostId) || null;
  }

  _resolveTargetHost({ hostId = '', node = '', type = '', vmid = null } = {}) {
    if (this._isDemoEffective()) {
      return {
        id: 'demo',
        name: 'PVE Demo Cluster',
        url: 'https://10.0.0.10:8006',
        publicUrl: this.config?.pve?.publicUrl || 'https://pve.example.com',
        tlsInsecure: false,
        protectedVmids: this._getDemoProtectedVmids(),
        vmIpHints: this._getDemoIpHints(),
        enabled: true,
        source: 'demo',
        isDemo: true,
      };
    }

    const allHosts = this._getConfiguredHostsWithSecrets();
    const enabledHosts = allHosts.filter((h) => h.enabled);

    if (hostId && hostId !== 'all') {
      const exact = allHosts.find((h) => h.id === hostId);
      if (!exact) {
        throw createHttpError(404, `PVE host not found: ${hostId}`);
      }
      return { ...exact, isDemo: false };
    }

    if (node && type && vmid !== null) {
      const idxKey = `${node}:${type}:${vmid}`;
      const mappedId = this._lastGuestHostIndex.get(idxKey);
      if (mappedId) {
        const mapped = enabledHosts.find((h) => h.id === mappedId);
        if (mapped) return { ...mapped, isDemo: false };
      }
    }

    if (enabledHosts.length === 0) {
      throw createHttpError(503, 'No enabled PVE hosts configured');
    }
    return { ...enabledHosts[0], isDemo: false };
  }

  _requestHost(host, method, apiPath, formParams = null, timeoutMs = PVE_TIMEOUT_MS) {
    return new Promise((resolve, reject) => {
      let targetUrl;
      try {
        targetUrl = new URL(`${String(host.url || '').replace(/\/+$/, '')}${apiPath}`);
      } catch {
        reject(createHttpError(400, 'Invalid PVE host URL'));
        return;
      }

      const isHttps = targetUrl.protocol === 'https:';
      if (!isHttps && targetUrl.protocol !== 'http:') {
        reject(createHttpError(400, 'PVE host URL must use http:// or https://'));
        return;
      }

      const bodyStr =
        formParams && Object.keys(formParams).length > 0
          ? new URLSearchParams(
              Object.entries(formParams)
                .filter(([, v]) => v !== undefined && v !== null)
                .map(([k, v]) => [k, String(v)])
            ).toString()
          : '';

      const headers = {
        Accept: 'application/json',
      };
      if (host.apiToken) {
        headers.Authorization = `PVEAPIToken=${host.apiToken}`;
      }
      if (bodyStr) {
        headers['Content-Type'] = 'application/x-www-form-urlencoded';
        headers['Content-Length'] = String(Buffer.byteLength(bodyStr));
      }

      const transport = isHttps ? https : http;
      const reqOptions = {
        protocol: targetUrl.protocol,
        hostname: targetUrl.hostname,
        port: targetUrl.port || (isHttps ? 443 : 80),
        path: `${targetUrl.pathname}${targetUrl.search}`,
        method: method.toUpperCase(),
        headers,
        ...(isHttps
          ? { agent: host.tlsInsecure ? this._insecureAgent : this._secureAgent }
          : {}),
      };

      const req = transport.request(reqOptions, (res) => {
        const chunks = [];
        let total = 0;
        const maxResponseBytes = 4 * 1024 * 1024;
        res.on('data', (chunk) => {
          total += chunk.length;
          if (total <= maxResponseBytes) chunks.push(chunk);
        });
        res.on('end', () => {
          const raw = Buffer.concat(chunks).toString('utf8');
          let parsed = null;
          try {
            parsed = raw ? JSON.parse(raw) : {};
          } catch {
            parsed = null;
          }
          const code = Number(res.statusCode || 500);
          if (code >= 400) {
            const upstreamMsg =
              parsed?.message ||
              (parsed?.errors ? JSON.stringify(parsed.errors) : '') ||
              res.statusMessage ||
              `HTTP ${code}`;
            reject(
              createHttpError(
                code === 401 || code === 403 || code === 404 || code === 400 ? code : 502,
                `PVE API ${apiPath} failed (HTTP ${code}): ${String(upstreamMsg).slice(0, 180)}`
              )
            );
            return;
          }
          resolve(parsed && parsed.data !== undefined ? parsed.data : parsed);
        });
      });

      req.setTimeout(timeoutMs, () => {
        req.destroy(createHttpError(504, `PVE API ${apiPath} timed out after ${timeoutMs}ms`));
      });
      req.on('error', (err) => {
        if (err.statusCode) {
          reject(err);
        } else {
          reject(createHttpError(502, `PVE connection failed: ${err.code || err.message}`));
        }
      });

      if (bodyStr) req.write(bodyStr);
      req.end();
    });
  }

  _sanitizeHostSummary(host, extra = {}) {
    return {
      id: host.id,
      name: host.name,
      url: host.url,
      publicUrl: host.publicUrl || '',
      tlsInsecure: Boolean(host.tlsInsecure),
      enabled: Boolean(host.enabled),
      source: host.source || 'db',
      hasToken: Boolean(host.hasToken ?? host.apiToken),
      tokenMasked: host.tokenMasked || '',
      protectedVmids: Array.isArray(host.protectedVmids) ? host.protectedVmids : [],
      vmIpHints: host.vmIpHints && typeof host.vmIpHints === 'object' ? host.vmIpHints : {},
      ...extra,
    };
  }

  _buildDemoOverview() {
    const protectedSet = new Set(this._getDemoProtectedVmids());
    const ipHints = this._getDemoIpHints();
    const n = this._demoNode;
    const nodeItem = {
      hostId: 'demo',
      hostName: 'PVE Demo Cluster',
      node: n.node,
      status: n.status,
      online: true,
      cpuPct: round1(n.cpu * 100),
      maxcpu: n.maxcpu,
      mem: n.mem,
      maxmem: n.maxmem,
      memPct: n.maxmem > 0 ? round1((n.mem / n.maxmem) * 100) : 0,
      disk: n.disk,
      maxdisk: n.maxdisk,
      diskPct: n.maxdisk > 0 ? round1((n.disk / n.maxdisk) * 100) : 0,
      uptimeSec: n.uptime,
      loadavg: n.loadavg,
      pveversion: n.pveversion,
      kernel: n.kernel,
      cpuModel: n.cpuModel,
    };

    const vms = this._demoGuests.map((g) => ({
      hostId: 'demo',
      hostName: 'PVE Demo Cluster',
      node: g.node,
      type: g.type,
      vmid: g.vmid,
      name: g.name,
      status: g.status,
      protected: protectedSet.has(g.vmid),
      ipHint: ipHints[String(g.vmid)] || g.ipHint || '',
      cpuPct: g.status === 'running' ? round1(g.cpu * 100) : 0,
      memPct: g.maxmem > 0 && g.status === 'running' ? round1((g.mem / g.maxmem) * 100) : 0,
      uptimeSec: g.status === 'running' ? g.uptime : 0,
      maxmem: g.maxmem,
      mem: g.status === 'running' ? g.mem : 0,
      maxdisk: g.maxdisk,
      cpus: g.cpus,
      tags: g.tags || '',
      snapshotCount: Array.isArray(g.snapshots) ? g.snapshots.length : 0,
      hasPciPassthrough: Object.keys(g.config || {}).some((k) => /^hostpci\d+$/.test(k)),
    }));

    const storages = this._demoStorages.map((s) => ({ ...s }));
    const tasks = this._demoTasks.slice(0, 15).map((t) => ({ ...t }));
    const rrd = buildDemoRrd();

    const dbHostsSanitized = (this.db && typeof this.db.listPveHosts === 'function'
      ? this.db.listPveHosts()
      : []
    ).map((h) => ({
      ...h,
      status: 'demo',
      mode: 'demo',
      version: this._demoVersion.version,
      error: '',
      nodesCount: 0,
      guestsCount: 0,
    }));

    const demoHostEntry = {
      id: 'demo',
      name: 'PVE Demo Cluster',
      url: 'https://10.0.0.10:8006',
      publicUrl: this.config?.pve?.publicUrl || 'https://pve.example.com',
      tlsInsecure: false,
      enabled: true,
      source: 'demo',
      hasToken: true,
      tokenMasked: 'demo@pam!homenet=****',
      protectedVmids: this._getDemoProtectedVmids(),
      vmIpHints: ipHints,
      status: 'demo',
      mode: 'demo',
      version: this._demoVersion.version,
      error: '',
      nodesCount: 1,
      guestsCount: vms.length,
    };

    const summary = this._computeSummary({ nodes: [nodeItem], vms, storages, tasks });

    return {
      mode: 'demo',
      status: 'demo',
      message: '',
      version: this._demoVersion,
      publicUrl: this.config?.pve?.publicUrl || 'https://pve.example.com',
      activeHostId: 'demo',
      hosts: [demoHostEntry, ...dbHostsSanitized],
      capabilities: { ...this._demoCapabilities },
      nodes: [nodeItem],
      vms,
      storages,
      rrd,
      tasks,
      summary,
    };
  }

  _computeSummary({ nodes, vms, storages, tasks }) {
    const nodesTotal = nodes.length;
    const nodesOnline = nodes.filter((n) => n.online).length;
    const qemuList = vms.filter((v) => v.type === 'qemu');
    const lxcList = vms.filter((v) => v.type === 'lxc');
    const vmsTotal = qemuList.length;
    const vmsRunning = qemuList.filter((v) => v.status === 'running').length;
    const lxcTotal = lxcList.length;
    const lxcRunning = lxcList.filter((v) => v.status === 'running').length;

    const totalCores = nodes.reduce((acc, n) => acc + (n.online ? n.maxcpu || 0 : 0), 0);
    const weightedCpu = nodes.reduce(
      (acc, n) => acc + (n.online ? (n.cpuPct || 0) * (n.maxcpu || 1) : 0),
      0
    );
    const cpuPct = totalCores > 0 ? round1(weightedCpu / totalCores) : 0;

    const memUsedBytes = nodes.reduce((acc, n) => acc + (n.online ? n.mem || 0 : 0), 0);
    const memTotalBytes = nodes.reduce((acc, n) => acc + (n.online ? n.maxmem || 0 : 0), 0);
    const memPct = memTotalBytes > 0 ? round1((memUsedBytes / memTotalBytes) * 100) : 0;

    const storageTotal = storages.length;
    const storageOffline = storages.filter((s) => !s.online).length;
    const tasksFailed = tasks.filter((t) => t.ok === false).length;

    return {
      nodesTotal,
      nodesOnline,
      vmsTotal,
      vmsRunning,
      lxcTotal,
      lxcRunning,
      cpuPct,
      memUsedBytes,
      memTotalBytes,
      memPct,
      storageTotal,
      storageOffline,
      tasksFailed,
    };
  }

  async _fetchSingleHostOverview(host) {
    const [versionRes, nodesRes, permsRes] = await Promise.all([
      this._requestHost(host, 'GET', '/api2/json/version').catch(() => null),
      this._requestHost(host, 'GET', '/api2/json/nodes'),
      this._requestHost(host, 'GET', '/api2/json/access/permissions').catch(() => ({})),
    ]);

    const capabilities = parseCapabilities(permsRes);
    const protectedSet = new Set(host.protectedVmids || []);
    const ipHints = host.vmIpHints || {};
    const rawNodes = Array.isArray(nodesRes) ? nodesRes : [];

    const nodes = [];
    const vms = [];
    const storages = [];
    const rrd = [];
    const tasks = [];

    await Promise.all(
      rawNodes.map(async (rawNode) => {
        const nodeName = String(rawNode?.node || '').trim();
        if (!nodeName || !NODE_RE.test(nodeName)) return;
        const isOnline = String(rawNode.status || '').toLowerCase() === 'online';

        const [statusRes, qemuRes, lxcRes, storageRes, tasksRes, rrdRes] = isOnline
          ? await Promise.all([
              this._requestHost(host, 'GET', `/api2/json/nodes/${encodeURIComponent(nodeName)}/status`).catch(() => null),
              this._requestHost(host, 'GET', `/api2/json/nodes/${encodeURIComponent(nodeName)}/qemu`).catch(() => []),
              this._requestHost(host, 'GET', `/api2/json/nodes/${encodeURIComponent(nodeName)}/lxc`).catch(() => []),
              this._requestHost(host, 'GET', `/api2/json/nodes/${encodeURIComponent(nodeName)}/storage`).catch(() => []),
              this._requestHost(host, 'GET', `/api2/json/nodes/${encodeURIComponent(nodeName)}/tasks?limit=15`).catch(() => []),
              this._requestHost(host, 'GET', `/api2/json/nodes/${encodeURIComponent(nodeName)}/rrddata?timeframe=hour`).catch(() => []),
            ])
          : [null, [], [], [], [], []];

        const memUsed = Number(statusRes?.memory?.used ?? rawNode.mem ?? 0);
        const memTotal = Number(statusRes?.memory?.total ?? rawNode.maxmem ?? 0);
        const diskUsed = Number(statusRes?.rootfs?.used ?? rawNode.disk ?? 0);
        const diskTotal = Number(statusRes?.rootfs?.total ?? rawNode.maxdisk ?? 0);
        const cpuRatio = Number(statusRes?.cpu ?? rawNode.cpu ?? 0);
        const maxcpu = Number(statusRes?.cpuinfo?.cpus ?? rawNode.maxcpu ?? 0);

        nodes.push({
          hostId: host.id,
          hostName: host.name,
          node: nodeName,
          status: String(rawNode.status || 'unknown'),
          online: isOnline,
          cpuPct: round1(cpuRatio * 100),
          maxcpu,
          mem: memUsed,
          maxmem: memTotal,
          memPct: memTotal > 0 ? round1((memUsed / memTotal) * 100) : 0,
          disk: diskUsed,
          maxdisk: diskTotal,
          diskPct: diskTotal > 0 ? round1((diskUsed / diskTotal) * 100) : 0,
          uptimeSec: Number(statusRes?.uptime ?? rawNode.uptime ?? 0),
          loadavg: Array.isArray(statusRes?.loadavg) ? statusRes.loadavg.map(String) : [],
          pveversion: String(statusRes?.pveversion || versionRes?.version || ''),
          kernel: String(statusRes?.kversion || ''),
          cpuModel: String(statusRes?.cpuinfo?.model || ''),
        });

        const mapGuest = (g, type) => {
          const vmid = Number(g.vmid);
          if (!Number.isInteger(vmid)) return null;
          this._lastGuestHostIndex.set(`${nodeName}:${type}:${vmid}`, host.id);
          const gMem = Number(g.mem || 0);
          const gMaxMem = Number(g.maxmem || 0);
          return {
            hostId: host.id,
            hostName: host.name,
            node: nodeName,
            type,
            vmid,
            name: String(g.name || `${type}-${vmid}`),
            status: String(g.status || 'unknown'),
            protected: protectedSet.has(vmid),
            ipHint: ipHints[String(vmid)] || '',
            cpuPct: round1(Number(g.cpu || 0) * 100),
            memPct: gMaxMem > 0 ? round1((gMem / gMaxMem) * 100) : 0,
            uptimeSec: Number(g.uptime || 0),
            maxmem: gMaxMem,
            mem: gMem,
            maxdisk: Number(g.maxdisk || 0),
            cpus: Number(g.cpus || 0),
            tags: String(g.tags || ''),
          };
        };

        for (const q of Array.isArray(qemuRes) ? qemuRes : []) {
          if (Number(q.template || 0) === 1) continue;
          const item = mapGuest(q, 'qemu');
          if (item) vms.push(item);
        }
        for (const c of Array.isArray(lxcRes) ? lxcRes : []) {
          if (Number(c.template || 0) === 1) continue;
          const item = mapGuest(c, 'lxc');
          if (item) vms.push(item);
        }

        for (const s of Array.isArray(storageRes) ? storageRes : []) {
          const enabled = Number(s.enabled ?? 1) !== 0;
          const active = Number(s.active ?? 0) === 1;
          const online = enabled ? active : true;
          const total = Number(s.total || 0);
          const used = Number(s.used || 0);
          const avail = Number(s.avail || Math.max(0, total - used));
          storages.push({
            hostId: host.id,
            hostName: host.name,
            node: nodeName,
            storage: String(s.storage || ''),
            type: String(s.type || ''),
            content: String(s.content || ''),
            active,
            enabled,
            online,
            status: online ? 'available' : 'offline',
            used,
            total,
            avail,
            usedPct: total > 0 ? round1((used / total) * 100) : 0,
          });
        }

        for (const t of Array.isArray(tasksRes) ? tasksRes : []) {
          const statusStr = String(t.status || '');
          const running = !t.endtime && !statusStr;
          const ok = running ? true : statusStr === 'OK' || statusStr.startsWith('WARNINGS:');
          const start = Number(t.starttime || 0);
          const end = Number(t.endtime || 0);
          tasks.push({
            hostId: host.id,
            hostName: host.name,
            node: nodeName,
            upid: String(t.upid || ''),
            type: String(t.type || ''),
            id: String(t.id || ''),
            user: String(t.user || ''),
            status: statusStr || (running ? 'running' : 'unknown'),
            ok,
            starttime: start,
            endtime: end,
            durationSec: end > start ? end - start : 0,
          });
        }

        for (const pt of Array.isArray(rrdRes) ? rrdRes.slice(-24) : []) {
          const t = Number(pt.time || 0);
          if (!t) continue;
          const dt = new Date(t * 1000);
          const label = `${String(dt.getHours()).padStart(2, '0')}:${String(dt.getMinutes()).padStart(2, '0')}`;
          const ptMemTotal = Number(pt.memtotal || memTotal || 0);
          const ptMemUsed = Number(pt.memused || 0);
          rrd.push({
            hostId: host.id,
            node: nodeName,
            time: t,
            label,
            cpuPct: round1(Number(pt.cpu || 0) * 100),
            memPct: ptMemTotal > 0 ? round1((ptMemUsed / ptMemTotal) * 100) : 0,
            netInMbps: round1((Number(pt.netin || 0) * 8) / 1_000_000),
            netOutMbps: round1((Number(pt.netout || 0) * 8) / 1_000_000),
            loadavg: round1(Number(pt.loadavg || 0)),
          });
        }
      })
    );

    vms.sort((a, b) => a.vmid - b.vmid);
    tasks.sort((a, b) => (b.starttime || 0) - (a.starttime || 0));

    return {
      host,
      status: 'connected',
      version: versionRes || { version: '', release: '', repoid: '' },
      capabilities,
      nodes,
      vms,
      storages,
      rrd,
      tasks: tasks.slice(0, 15),
    };
  }

  async getOverview({ hostId = '' } = {}) {
    if (this._isDemoEffective()) {
      return this._buildDemoOverview();
    }

    const allHosts = this._getConfiguredHostsWithSecrets();
    const enabledHosts = allHosts.filter((h) => h.enabled);

    let targetHosts;
    if (hostId && hostId !== 'all') {
      const found = allHosts.find((h) => h.id === hostId);
      if (!found) {
        throw createHttpError(404, `PVE host not found: ${hostId}`);
      }
      targetHosts = [found];
    } else {
      targetHosts = enabledHosts;
    }

    const settled = await Promise.all(
      targetHosts.map(async (h) => {
        try {
          return await this._fetchSingleHostOverview(h);
        } catch (err) {
          return {
            host: h,
            status: 'error',
            error: err.message,
            version: { version: '', release: '', repoid: '' },
            capabilities: { canAudit: false, canPower: false, canSnapshot: false, canConsole: false },
            nodes: [],
            vms: [],
            storages: [],
            rrd: [],
            tasks: [],
          };
        }
      })
    );

    const settledById = new Map(settled.map((s) => [s.host.id, s]));
    const hostsSummary = allHosts.map((h) => {
      const st = settledById.get(h.id);
      return this._sanitizeHostSummary(h, {
        mode: 'live',
        status: !h.enabled ? 'disabled' : st ? st.status : 'idle',
        version: st?.version?.version || '',
        error: st?.error || '',
        nodesCount: st ? st.nodes.length : 0,
        guestsCount: st ? st.vms.length : 0,
      });
    });

    const nodes = settled.flatMap((s) => s.nodes);
    const vms = settled.flatMap((s) => s.vms).sort((a, b) => a.vmid - b.vmid);
    const storages = settled.flatMap((s) => s.storages);
    const tasks = settled
      .flatMap((s) => s.tasks)
      .sort((a, b) => (b.starttime || 0) - (a.starttime || 0))
      .slice(0, 20);
    const rrd = settled.find((s) => s.rrd.length > 0)?.rrd || [];

    const capabilities = {
      canAudit: settled.some((s) => s.capabilities.canAudit),
      canPower: settled.some((s) => s.capabilities.canPower),
      canSnapshot: settled.some((s) => s.capabilities.canSnapshot),
      canConsole: settled.some((s) => s.capabilities.canConsole),
    };

    const okCount = settled.filter((s) => s.status === 'connected').length;
    const errList = settled.filter((s) => s.status === 'error');
    const overallStatus =
      okCount === settled.length && settled.length > 0
        ? 'connected'
        : okCount > 0
          ? 'degraded'
          : 'error';
    const primaryHost = targetHosts[0] || enabledHosts[0] || allHosts[0] || null;
    const primarySettled = settled.find((s) => s.status === 'connected') || settled[0];

    return {
      mode: 'live',
      status: overallStatus,
      message: errList.map((e) => `${e.host.name}: ${e.error}`).join('; '),
      version: primarySettled?.version || { version: '', release: '', repoid: '' },
      publicUrl: primaryHost?.publicUrl || this.config?.pve?.publicUrl || '',
      activeHostId: hostId && hostId !== 'all' ? hostId : targetHosts.length === 1 ? targetHosts[0].id : 'all',
      hosts: hostsSummary,
      capabilities,
      nodes,
      vms,
      storages,
      rrd,
      tasks,
      summary: this._computeSummary({ nodes, vms, storages, tasks }),
    };
  }

  async testHostConnection({ id = '', url = '', apiToken = '', tlsInsecure = undefined } = {}) {
    let baseHost = null;
    if (id) {
      baseHost = this.getHostWithSecret(id);
      if (!baseHost && id !== 'demo') {
        throw createHttpError(404, `PVE host not found: ${id}`);
      }
    }

    const effectiveUrl = String(url || baseHost?.url || '').trim().replace(/\/+$/, '');
    if (!effectiveUrl || !isValidHttpUrl(effectiveUrl, { allowEmpty: false })) {
      throw createHttpError(400, 'PVE url must be a valid http:// or https:// URL');
    }
    const effectiveToken = String(apiToken || baseHost?.apiToken || '').trim();
    const effectiveInsecure =
      tlsInsecure !== undefined ? Boolean(tlsInsecure) : Boolean(baseHost?.tlsInsecure);

    const probeHost = {
      id: id || 'test',
      name: baseHost?.name || 'test',
      url: effectiveUrl,
      apiToken: effectiveToken,
      tlsInsecure: effectiveInsecure,
    };

    try {
      const [versionRes, nodesRes, permsRes] = await Promise.all([
        this._requestHost(probeHost, 'GET', '/api2/json/version'),
        this._requestHost(probeHost, 'GET', '/api2/json/nodes'),
        this._requestHost(probeHost, 'GET', '/api2/json/access/permissions').catch(() => ({})),
      ]);
      const nodes = (Array.isArray(nodesRes) ? nodesRes : []).map((n) => ({
        node: String(n.node || ''),
        status: String(n.status || 'unknown'),
        maxcpu: Number(n.maxcpu || 0),
        maxmem: Number(n.maxmem || 0),
      }));
      return {
        ok: true,
        version: versionRes || {},
        nodes,
        capabilities: parseCapabilities(permsRes),
      };
    } catch (err) {
      return {
        ok: false,
        version: null,
        nodes: [],
        capabilities: { canAudit: false, canPower: false, canSnapshot: false, canConsole: false },
        error: err.message,
      };
    }
  }

  _findDemoGuest(node, type, vmid) {
    const guest = this._demoGuests.find(
      (g) => g.node === node && g.type === type && g.vmid === vmid
    );
    if (!guest) {
      throw createHttpError(404, `PVE guest ${type}/${vmid} on node ${node} not found`);
    }
    return guest;
  }

  async getGuestDetail(rawNode, rawType, rawVmid, { hostId = '' } = {}) {
    const node = validateNodeName(rawNode);
    const type = validateGuestType(rawType);
    const vmid = validateVmid(rawVmid);
    const host = this._resolveTargetHost({ hostId, node, type, vmid });
    const protectedSet = new Set(host.protectedVmids || []);
    const ipHints = host.vmIpHints || {};

    if (host.isDemo) {
      const guest = this._findDemoGuest(node, type, vmid);
      const parsedCfg = parseGuestConfig(guest.config, type);
      const ips = [...(guest.agentIps || [])];
      const hint = ipHints[String(vmid)] || guest.ipHint || '';
      if (hint && !ips.some((i) => i.ip === hint)) {
        ips.push({ interface: 'hint', type: hint.includes(':') ? 'ipv6' : 'ipv4', ip: hint, prefix: 0 });
      }
      return {
        hostId: host.id,
        hostName: host.name,
        node: guest.node,
        type: guest.type,
        vmid: guest.vmid,
        name: guest.name,
        status: guest.status,
        protected: protectedSet.has(vmid),
        ipHint: hint,
        ips,
        cpus: guest.cpus,
        cpuPct: guest.status === 'running' ? round1(guest.cpu * 100) : 0,
        mem: guest.status === 'running' ? guest.mem : 0,
        maxmem: guest.maxmem,
        memPct: guest.maxmem > 0 && guest.status === 'running' ? round1((guest.mem / guest.maxmem) * 100) : 0,
        maxdisk: guest.maxdisk,
        uptimeSec: guest.status === 'running' ? guest.uptime : 0,
        tags: guest.tags || '',
        ...parsedCfg,
        snapshots: normalizeSnapshots(guest.snapshots),
        capabilities: { ...this._demoCapabilities },
      };
    }

    const basePath = `/api2/json/nodes/${encodeURIComponent(node)}/${type}/${vmid}`;
    const [cfgRes, snapRes, statusRes, agentRes, permsRes] = await Promise.all([
      this._requestHost(host, 'GET', `${basePath}/config`),
      this._requestHost(host, 'GET', `${basePath}/snapshot`).catch(() => []),
      this._requestHost(host, 'GET', `${basePath}/status/current`),
      type === 'qemu'
        ? this._requestHost(host, 'GET', `${basePath}/agent/network-get-interfaces`).catch(() => null)
        : Promise.resolve(null),
      this._requestHost(host, 'GET', '/api2/json/access/permissions').catch(() => ({})),
    ]);

    const parsedCfg = parseGuestConfig(cfgRes || {}, type);
    const ips = extractAgentIps(agentRes);
    if (type === 'lxc') {
      for (const net of parsedCfg.networks) {
        if (net.ip && net.ip !== 'dhcp') {
          const cleanIp = net.ip.split('/')[0];
          if (cleanIp && !ips.some((i) => i.ip === cleanIp)) {
            ips.push({
              interface: net.name,
              type: cleanIp.includes(':') ? 'ipv6' : 'ipv4',
              ip: cleanIp,
              prefix: Number(net.ip.split('/')[1] || 0),
            });
          }
        }
      }
    }
    const hint = ipHints[String(vmid)] || '';
    if (hint && !ips.some((i) => i.ip === hint)) {
      ips.push({ interface: 'hint', type: hint.includes(':') ? 'ipv6' : 'ipv4', ip: hint, prefix: 0 });
    }

    const mem = Number(statusRes?.mem || 0);
    const maxmem = Number(statusRes?.maxmem || 0);

    return {
      hostId: host.id,
      hostName: host.name,
      node,
      type,
      vmid,
      name: String(statusRes?.name || cfgRes?.name || cfgRes?.hostname || `${type}-${vmid}`),
      status: String(statusRes?.status || 'unknown'),
      protected: protectedSet.has(vmid),
      ipHint: hint,
      ips,
      cpus: Number(statusRes?.cpus || parsedCfg.cores || 0),
      cpuPct: round1(Number(statusRes?.cpu || 0) * 100),
      mem,
      maxmem,
      memPct: maxmem > 0 ? round1((mem / maxmem) * 100) : 0,
      maxdisk: Number(statusRes?.maxdisk || 0),
      uptimeSec: Number(statusRes?.uptime || 0),
      tags: String(statusRes?.tags || cfgRes?.tags || ''),
      ...parsedCfg,
      snapshots: normalizeSnapshots(snapRes),
      capabilities: parseCapabilities(permsRes, vmid),
    };
  }

  async _getLiveGuestMetaAndCaps(host, node, type, vmid) {
    const basePath = `/api2/json/nodes/${encodeURIComponent(node)}/${type}/${vmid}`;
    const [statusRes, permsRes] = await Promise.all([
      this._requestHost(host, 'GET', `${basePath}/status/current`),
      this._requestHost(host, 'GET', '/api2/json/access/permissions').catch(() => ({})),
    ]);
    return {
      guestName: String(statusRes?.name || `${type}-${vmid}`),
      status: String(statusRes?.status || 'unknown'),
      capabilities: parseCapabilities(permsRes, vmid),
    };
  }

  _assertProtectedLock(host, vmid, vmName, action, { forceProtected, confirmVmName } = {}) {
    const protectedSet = new Set(host.protectedVmids || []);
    if (!protectedSet.has(vmid)) return;
    const confirmed =
      forceProtected === true &&
      typeof confirmVmName === 'string' &&
      confirmVmName.trim() === vmName;
    if (!confirmed) {
      throw createHttpError(
        403,
        `Protected VM ${vmid} (${vmName}) requires forceProtected=true and exact confirmVmName="${vmName}" for ${action}`,
        {
          errorCode: 'protected_vm_locked',
          extra: { vmid, vmName, action },
        }
      );
    }
  }

  async powerAction(rawNode, rawType, rawVmid, rawAction, { forceProtected = false, confirmVmName = '', hostId = '' } = {}) {
    const node = validateNodeName(rawNode);
    const type = validateGuestType(rawType);
    const vmid = validateVmid(rawVmid);
    const action = validatePowerAction(rawAction);
    const host = this._resolveTargetHost({ hostId, node, type, vmid });

    if (host.isDemo) {
      if (!this._demoCapabilities.canPower) {
        throw createHttpError(403, 'PVE API token lacks VM.PowerMgmt privilege', {
          errorCode: 'pve_permission_denied',
          extra: { missingPrivilege: 'VM.PowerMgmt' },
        });
      }
      const guest = this._findDemoGuest(node, type, vmid);
      if (DESTRUCTIVE_POWER_ACTIONS.has(action)) {
        this._assertProtectedLock(host, vmid, guest.name, action, { forceProtected, confirmVmName });
      }
      if (action === 'start' || action === 'resume') {
        guest.status = 'running';
        guest.uptime = Math.max(1, guest.uptime || 1);
      } else if (action === 'shutdown' || action === 'stop') {
        guest.status = 'stopped';
        guest.uptime = 0;
      } else if (action === 'suspend') {
        guest.status = 'paused';
      } else if (action === 'reboot' || action === 'reset') {
        guest.status = 'running';
        guest.uptime = 1;
      }
      const nowSec = Math.floor(Date.now() / 1000);
      this._demoTaskSeq += 1;
      const upid = `UPID:${node}:0000D${String(this._demoTaskSeq).padStart(3, '0')}:00120000:${nowSec.toString(16)}:${type === 'qemu' ? 'qm' : 'vz'}${action}:${vmid}:demo@pam:`;
      this._demoTasks.unshift({
        hostId: 'demo',
        hostName: host.name,
        node,
        upid,
        type: `${type === 'qemu' ? 'qm' : 'vz'}${action}`,
        id: String(vmid),
        user: 'demo@pam',
        status: 'OK',
        ok: true,
        starttime: nowSec,
        endtime: nowSec + 1,
        durationSec: 1,
      });
      return { ok: true, upid, hostId: host.id, node, type, vmid, vmName: guest.name, action, status: guest.status };
    }

    const { guestName, capabilities } = await this._getLiveGuestMetaAndCaps(host, node, type, vmid);
    if (!capabilities.canPower) {
      throw createHttpError(403, 'PVE API token lacks VM.PowerMgmt privilege', {
        errorCode: 'pve_permission_denied',
        extra: { missingPrivilege: 'VM.PowerMgmt' },
      });
    }
    if (DESTRUCTIVE_POWER_ACTIONS.has(action)) {
      this._assertProtectedLock(host, vmid, guestName, action, { forceProtected, confirmVmName });
    }

    const upid = await this._requestHost(
      host,
      'POST',
      `/api2/json/nodes/${encodeURIComponent(node)}/${type}/${vmid}/status/${action}`
    );
    return {
      ok: true,
      upid: String(upid || ''),
      hostId: host.id,
      node,
      type,
      vmid,
      vmName: guestName,
      action,
    };
  }

  async createSnapshot(rawNode, rawType, rawVmid, { snapname: rawSnapname, description = '', vmstate = false, hostId = '' } = {}) {
    const node = validateNodeName(rawNode);
    const type = validateGuestType(rawType);
    const vmid = validateVmid(rawVmid);
    const snapname = validateSnapname(rawSnapname);
    const cleanDesc = String(description || '').replace(/[\x00-\x08\x0b\x0c\x0e-\x1f]/g, '').trim().slice(0, 255);
    const host = this._resolveTargetHost({ hostId, node, type, vmid });

    if (host.isDemo) {
      if (!this._demoCapabilities.canSnapshot) {
        throw createHttpError(403, 'PVE API token lacks VM.Snapshot privilege', {
          errorCode: 'pve_permission_denied',
          extra: { missingPrivilege: 'VM.Snapshot' },
        });
      }
      const guest = this._findDemoGuest(node, type, vmid);
      if (guest.snapshots.some((s) => s.name === snapname)) {
        throw createHttpError(409, `Snapshot "${snapname}" already exists`);
      }
      const nowSec = Math.floor(Date.now() / 1000);
      const snap = {
        name: snapname,
        description: cleanDesc,
        snaptime: nowSec,
        vmstate: type === 'qemu' ? Boolean(vmstate) : false,
        parent: guest.snapshots[0]?.name || '',
      };
      guest.snapshots.unshift(snap);
      this._demoTaskSeq += 1;
      const upid = `UPID:${node}:0000S${String(this._demoTaskSeq).padStart(3, '0')}:00120000:${nowSec.toString(16)}:qmsnapshot:${vmid}:demo@pam:`;
      this._demoTasks.unshift({
        hostId: 'demo',
        hostName: host.name,
        node,
        upid,
        type: 'qmsnapshot',
        id: String(vmid),
        user: 'demo@pam',
        status: 'OK',
        ok: true,
        starttime: nowSec,
        endtime: nowSec + 2,
        durationSec: 2,
      });
      return { ok: true, upid, snapname, snapshot: snap, hostId: host.id, vmName: guest.name };
    }

    const { guestName, capabilities } = await this._getLiveGuestMetaAndCaps(host, node, type, vmid);
    if (!capabilities.canSnapshot) {
      throw createHttpError(403, 'PVE API token lacks VM.Snapshot privilege', {
        errorCode: 'pve_permission_denied',
        extra: { missingPrivilege: 'VM.Snapshot' },
      });
    }

    const form = { snapname, description: cleanDesc };
    if (type === 'qemu' && vmstate) form.vmstate = 1;
    const upid = await this._requestHost(
      host,
      'POST',
      `/api2/json/nodes/${encodeURIComponent(node)}/${type}/${vmid}/snapshot`,
      form
    );
    return { ok: true, upid: String(upid || ''), snapname, hostId: host.id, vmName: guestName };
  }

  async rollbackSnapshot(rawNode, rawType, rawVmid, rawSnapname, { forceProtected = false, confirmVmName = '', hostId = '' } = {}) {
    const node = validateNodeName(rawNode);
    const type = validateGuestType(rawType);
    const vmid = validateVmid(rawVmid);
    const snapname = validateSnapname(rawSnapname);
    const host = this._resolveTargetHost({ hostId, node, type, vmid });

    if (host.isDemo) {
      if (!this._demoCapabilities.canSnapshot) {
        throw createHttpError(403, 'PVE API token lacks VM.Snapshot privilege', {
          errorCode: 'pve_permission_denied',
          extra: { missingPrivilege: 'VM.Snapshot' },
        });
      }
      const guest = this._findDemoGuest(node, type, vmid);
      this._assertProtectedLock(host, vmid, guest.name, 'rollback', { forceProtected, confirmVmName });
      const snap = guest.snapshots.find((s) => s.name === snapname);
      if (!snap) {
        throw createHttpError(404, `Snapshot "${snapname}" not found`);
      }
      const nowSec = Math.floor(Date.now() / 1000);
      this._demoTaskSeq += 1;
      const upid = `UPID:${node}:0000R${String(this._demoTaskSeq).padStart(3, '0')}:00120000:${nowSec.toString(16)}:qmrollback:${vmid}:demo@pam:`;
      this._demoTasks.unshift({
        hostId: 'demo',
        hostName: host.name,
        node,
        upid,
        type: 'qmrollback',
        id: String(vmid),
        user: 'demo@pam',
        status: 'OK',
        ok: true,
        starttime: nowSec,
        endtime: nowSec + 2,
        durationSec: 2,
      });
      return { ok: true, upid, snapname, hostId: host.id, vmName: guest.name };
    }

    const { guestName, capabilities } = await this._getLiveGuestMetaAndCaps(host, node, type, vmid);
    if (!capabilities.canSnapshot) {
      throw createHttpError(403, 'PVE API token lacks VM.Snapshot privilege', {
        errorCode: 'pve_permission_denied',
        extra: { missingPrivilege: 'VM.Snapshot' },
      });
    }
    this._assertProtectedLock(host, vmid, guestName, 'rollback', { forceProtected, confirmVmName });

    const upid = await this._requestHost(
      host,
      'POST',
      `/api2/json/nodes/${encodeURIComponent(node)}/${type}/${vmid}/snapshot/${encodeURIComponent(snapname)}/rollback`
    );
    return { ok: true, upid: String(upid || ''), snapname, hostId: host.id, vmName: guestName };
  }

  async deleteSnapshot(rawNode, rawType, rawVmid, rawSnapname, { hostId = '' } = {}) {
    const node = validateNodeName(rawNode);
    const type = validateGuestType(rawType);
    const vmid = validateVmid(rawVmid);
    const snapname = validateSnapname(rawSnapname);
    const host = this._resolveTargetHost({ hostId, node, type, vmid });

    if (host.isDemo) {
      if (!this._demoCapabilities.canSnapshot) {
        throw createHttpError(403, 'PVE API token lacks VM.Snapshot privilege', {
          errorCode: 'pve_permission_denied',
          extra: { missingPrivilege: 'VM.Snapshot' },
        });
      }
      const guest = this._findDemoGuest(node, type, vmid);
      const idx = guest.snapshots.findIndex((s) => s.name === snapname);
      if (idx === -1) {
        throw createHttpError(404, `Snapshot "${snapname}" not found`);
      }
      guest.snapshots.splice(idx, 1);
      const nowSec = Math.floor(Date.now() / 1000);
      this._demoTaskSeq += 1;
      const upid = `UPID:${node}:0000X${String(this._demoTaskSeq).padStart(3, '0')}:00120000:${nowSec.toString(16)}:qmdelsnapshot:${vmid}:demo@pam:`;
      return { ok: true, upid, snapname, hostId: host.id, vmName: guest.name };
    }

    const { guestName, capabilities } = await this._getLiveGuestMetaAndCaps(host, node, type, vmid);
    if (!capabilities.canSnapshot) {
      throw createHttpError(403, 'PVE API token lacks VM.Snapshot privilege', {
        errorCode: 'pve_permission_denied',
        extra: { missingPrivilege: 'VM.Snapshot' },
      });
    }

    const upid = await this._requestHost(
      host,
      'DELETE',
      `/api2/json/nodes/${encodeURIComponent(node)}/${type}/${vmid}/snapshot/${encodeURIComponent(snapname)}`
    );
    return { ok: true, upid: String(upid || ''), snapname, hostId: host.id, vmName: guestName };
  }

  async createVncProxy(rawNode, rawType, rawVmid, { hostId = '' } = {}) {
    const node = validateNodeName(rawNode);
    const type = validateGuestType(rawType);
    const vmid = validateVmid(rawVmid);
    const host = this._resolveTargetHost({ hostId, node, type, vmid });

    if (host.isDemo) {
      if (!this._demoCapabilities.canConsole) {
        throw createHttpError(403, 'PVE API token lacks VM.Console privilege', {
          errorCode: 'pve_permission_denied',
          extra: { missingPrivilege: 'VM.Console' },
        });
      }
      const guest = this._findDemoGuest(node, type, vmid);
      const nowSec = Math.floor(Date.now() / 1000);
      return {
        port: 5900,
        ticket: `PVEVNC:demo-${vmid}-${nowSec}`,
        upid: `UPID:${node}:0000VNC1:00120000:${nowSec.toString(16)}:vncproxy:${vmid}:demo@pam:`,
        hostId: host.id,
        hostName: host.name,
        node,
        type,
        vmid,
        vmName: guest.name,
        isDemo: true,
      };
    }

    const { guestName, capabilities } = await this._getLiveGuestMetaAndCaps(host, node, type, vmid);
    if (!capabilities.canConsole) {
      throw createHttpError(403, 'PVE API token lacks VM.Console privilege', {
        errorCode: 'pve_permission_denied',
        extra: { missingPrivilege: 'VM.Console' },
      });
    }

    const data = await this._requestHost(
      host,
      'POST',
      `/api2/json/nodes/${encodeURIComponent(node)}/${type}/${vmid}/vncproxy`,
      { websocket: 1 }
    );
    const port = Number(data?.port || 0);
    const ticket = String(data?.ticket || '');
    if (!port || !ticket) {
      throw createHttpError(502, 'PVE vncproxy returned incomplete ticket or port');
    }

    return {
      port,
      ticket,
      upid: String(data?.upid || ''),
      hostId: host.id,
      hostName: host.name,
      node,
      type,
      vmid,
      vmName: guestName,
      isDemo: false,
    };
  }
}
