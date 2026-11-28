import { formatManualRule } from '../public/js/manual-rule-model.js';
import { resolveRuleTemplate } from './rule-templates.mjs';

/**
 * Clash Verge / Mihomo (Clash Meta) YAML 生成器、响应头构建器与节点链接解析器
 * 零外部依赖，支持 node_static / per_subscription 双凭据模式。
 */

function yamlQuote(value) {
  return JSON.stringify(String(value ?? ''));
}

function stripCrlf(value) {
  return String(value ?? '').replace(/[\r\n\x00-\x1f\x7f]+/g, ' ').trim();
}

const SAFE_YAML_TOKEN_RE = /^[a-z0-9_-]{1,32}$/i;
const SAFE_RULE_DOMAIN_RE = /^[a-z0-9*._-]{1,253}$/i;

function directDomains(settings = {}) {
  return [...new Set((Array.isArray(settings.customDirectDomains) ? settings.customDirectDomains : [])
    .map((value) => String(value || '').trim().toLowerCase().replace(/^(?:\*|\+)\./, '').replace(/\.$/, ''))
    .filter((value) => value && SAFE_RULE_DOMAIN_RE.test(value) && !value.includes('*')))];
}

const PROXY_DOMAINS = [
  'openai.com', 'chatgpt.com', 'oaistatic.com', 'oaiusercontent.com',
  'anthropic.com', 'claude.ai', 'google.com', 'googleapis.com', 'gstatic.com',
  'googleusercontent.com', 'googlevideo.com', 'youtube.com', 'youtube-nocookie.com',
  'ytimg.com', 'ggpht.com', 'github.com', 'githubusercontent.com', 'githubassets.com',
  'githubcopilot.com', 'huggingface.co', 'npmjs.org', 'npmjs.com',
];

export function formatBytesHuman(bytes) {
  const n = Number(bytes || 0);
  if (n >= 1024 ** 3) return `${(n / 1024 ** 3).toFixed(2)} GB`;
  if (n >= 1024 ** 2) return `${(n / 1024 ** 2).toFixed(1)} MB`;
  if (n >= 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${Math.round(n)} B`;
}

function resolveNodeCredential(node, subscription) {
  if (node.credentialMode === 'node_static' && node.staticCredential) {
    return node.staticCredential;
  }
  return subscription.uuid || node.staticCredential || '00000000-0000-4000-8000-000000000000';
}

function renderProxyItem(node, subscription) {
  const lines = [];
  const rawProtocol = String(node.protocol || 'vless').trim().toLowerCase();
  const protocol = SAFE_YAML_TOKEN_RE.test(rawProtocol) ? rawProtocol : 'vless';
  const server = node.domain || node.publicIp || 'example.com';
  const sni = node.sni || server;
  const rawNetwork = String(node.network || 'tcp').trim().toLowerCase();
  const network = SAFE_YAML_TOKEN_RE.test(rawNetwork) ? rawNetwork : 'tcp';
  const credential = resolveNodeCredential(node, subscription);

  lines.push(`  - name: ${yamlQuote(node.name)}`);
  lines.push(`    type: ${protocol}`);
  lines.push(`    server: ${yamlQuote(server)}`);
  lines.push(`    port: ${Number(node.port || 443)}`);

  if (protocol === 'vless') {
    lines.push(`    uuid: ${yamlQuote(credential)}`);
    lines.push(`    udp: ${node.udp !== false ? 'true' : 'false'}`);
    lines.push(`    tls: ${node.tls !== false ? 'true' : 'false'}`);
    lines.push(`    network: ${network}`);
    lines.push(`    servername: ${yamlQuote(sni)}`);
    if (node.flow && network === 'tcp') {
      lines.push(`    flow: ${yamlQuote(node.flow)}`);
    }
    lines.push(`    client-fingerprint: ${yamlQuote(node.fingerprint || 'chrome')}`);
    if (node.realityPublicKey) {
      lines.push(`    reality-opts:`);
      lines.push(`      public-key: ${yamlQuote(node.realityPublicKey)}`);
      if (node.realityShortId) {
        lines.push(`      short-id: ${yamlQuote(node.realityShortId)}`);
      }
    }
    if (network === 'ws') {
      lines.push(`    ws-opts:`);
      lines.push(`      path: ${yamlQuote(node.wsPath || '/')}`);
      lines.push(`      headers:`);
      lines.push(`        Host: ${yamlQuote(node.wsHost || sni)}`);
    }
  } else if (protocol === 'hysteria2') {
    lines.push(`    password: ${yamlQuote(credential)}`);
    lines.push(`    sni: ${yamlQuote(sni)}`);
    lines.push(`    up: ${yamlQuote(`${Number(node.upMbps || 100)} Mbps`)}`);
    lines.push(`    down: ${yamlQuote(`${Number(node.downMbps || 500)} Mbps`)}`);
    lines.push(`    skip-cert-verify: ${node.skipCertVerify ? 'true' : 'false'}`);
    lines.push(`    alpn:`);
    lines.push(`      - "h3"`);
  } else if (protocol === 'trojan') {
    lines.push(`    password: ${yamlQuote(credential)}`);
    lines.push(`    udp: ${node.udp !== false ? 'true' : 'false'}`);
    lines.push(`    sni: ${yamlQuote(sni)}`);
    lines.push(`    skip-cert-verify: ${node.skipCertVerify ? 'true' : 'false'}`);
    if (network === 'ws') {
      lines.push(`    network: ws`);
      lines.push(`    ws-opts:`);
      lines.push(`      path: ${yamlQuote(node.wsPath || '/')}`);
      lines.push(`      headers:`);
      lines.push(`        Host: ${yamlQuote(node.wsHost || sni)}`);
    }
  } else if (protocol === 'vmess') {
    lines.push(`    uuid: ${yamlQuote(credential)}`);
    lines.push(`    alterId: 0`);
    lines.push(`    cipher: "auto"`);
    lines.push(`    udp: ${node.udp !== false ? 'true' : 'false'}`);
    lines.push(`    tls: ${node.tls !== false ? 'true' : 'false'}`);
    lines.push(`    servername: ${yamlQuote(sni)}`);
    lines.push(`    skip-cert-verify: ${node.skipCertVerify ? 'true' : 'false'}`);
    if (network === 'ws') {
      lines.push(`    network: ws`);
      lines.push(`    ws-opts:`);
      lines.push(`      path: ${yamlQuote(node.wsPath || '/')}`);
      lines.push(`      headers:`);
      lines.push(`        Host: ${yamlQuote(node.wsHost || sni)}`);
    }
  }

  return lines.join('\n');
}

function renderBaseHeaderAndDns(subscription, settings = {}) {
  const siteName = stripCrlf(settings.siteName || 'HomeNet Hub') || 'HomeNet Hub';
  const subName = stripCrlf(subscription.name || subscription.id || 'Subscription');
  const subId = stripCrlf(subscription.id || '');
  const subStatus = stripCrlf(subscription.status || 'active');
  const usedHuman = formatBytesHuman((subscription.uploadBytes || 0) + (subscription.downloadBytes || 0));
  const quotaHuman = formatBytesHuman(subscription.quotaBytes || 0);
  const customDomains = directDomains(settings);
  // DNS-only exceptions: do not promote manual rules into protected route priority.
  const manualDns = (settings.manualRules || []).filter(rule => rule.policy === 'DIRECT' && ['DOMAIN','DOMAIN-SUFFIX'].includes(rule.type));
  const manualSuffixes = manualDns.filter(rule => rule.type === 'DOMAIN-SUFFIX').map(rule => rule.content);
  const manualDnsKeys = manualDns.map(rule => rule.type === 'DOMAIN' ? rule.content : `+.${rule.content}`);
  const localDomains = ['localhost', 'local', 'lan', 'home.arpa', 'ts.net'];
  const publicDns = ['https://dns.alidns.com/dns-query', 'https://doh.pub/dns-query'];
  const proxyDns = ['https://1.1.1.1/dns-query#PROXY', 'https://dns.google/dns-query#PROXY'];
  const policies = new Map([...localDomains, ...customDomains].map((domain) => [`+.${domain}`, ['system']]));
  for (const domain of PROXY_DOMAINS) {
    if (![...customDomains,...manualSuffixes].some((direct) => domain === direct || domain.endsWith(`.${direct}`))) {
      policies.set(`+.${domain}`, proxyDns);
    }
  }
  for (const key of manualDnsKeys) policies.set(key, ['system']);
  // The public subscription origin must not inherit a private wildcard DNS rewrite.
  try {
    const origin = new URL(settings.baseUrl || '').hostname;
    if (origin && /[a-z]/i.test(origin) && SAFE_RULE_DOMAIN_RE.test(origin)) policies.set(origin, publicDns);
  } catch { /* No public origin configured. */ }

  return [
    `# Generated by ${siteName} (Clash Verge / Mihomo Ready)`,
    `# Subscription: ${subName} (${subId})`,
    `# Status: ${subStatus} | Usage: ${usedHuman} / ${quotaHuman}`,
    `# Updated: ${new Date().toISOString()}`,
    `mixed-port: 7890`,
    `allow-lan: true`,
    `bind-address: "*"`,
    `mode: rule`,
    `log-level: info`,
    `ipv6: false`,
    `unified-delay: true`,
    `tcp-concurrent: true`,
    `find-process-mode: strict`,
    `external-controller: 127.0.0.1:9090`,
    ``,
    `dns:`,
    `  enable: true`,
    `  listen: 0.0.0.0:1053`,
    `  ipv6: false`,
    `  enhanced-mode: fake-ip`,
    `  fake-ip-range: 198.18.0.1/16`,
    `  fake-ip-filter:`,
    ...[...new Set([...localDomains, ...customDomains].map(domain => `+.${domain}`).concat(manualDnsKeys))].map((domain) => `    - ${yamlQuote(domain)}`),
    `    - "+.msftconnecttest.com"`,
    `    - "+.msftncsi.com"`,
    `  use-hosts: true`,
    `  use-system-hosts: true`,
    `  default-nameserver:`,
    `    - 223.5.5.5`,
    `    - 119.29.29.29`,
    `  nameserver:`,
    ...publicDns.map((server) => `    - ${yamlQuote(server)}`),
    `  proxy-server-nameserver:`,
    ...publicDns.map((server) => `    - ${yamlQuote(server)}`),
    `  nameserver-policy:`,
    ...[...policies].flatMap(([domain, servers]) => [
      `    ${yamlQuote(domain)}:`,
      ...servers.map((server) => `      - ${yamlQuote(server)}`),
    ]),
    `  fallback:`,
    ...proxyDns.map((server) => `    - ${yamlQuote(server)}`),
    `  fallback-filter:`,
    `    geoip: true`,
    `    geoip-code: CN`,
    `    ipcidr:`,
    `      - 240.0.0.0/4`,
  ].join('\n');
}

function renderRuleProviders(sources = null) {
  if (sources) return ['rule-providers:', ...sources.flatMap((source) => [
    `  ${source.providerName}:`, '    type: http', `    behavior: ${source.behavior}`,
    `    format: ${source.format}`, `    url: ${yamlQuote(source.url)}`,
    `    path: ./ruleset/${source.providerName}.${source.format === 'text' ? 'list' : 'yaml'}`,
    '    proxy: PROXY',
    '    interval: 86400',
  ])].join('\n');
  return [
    `rule-providers:`,
    `  acl4ssr-reject:`,
    `    type: http`,
    `    behavior: classical`,
    `    format: text`,
    `    url: "https://raw.githubusercontent.com/ACL4SSR/ACL4SSR/master/Clash/BanAD.list"`,
    `    proxy: PROXY`,
    `    path: ./ruleset/acl4ssr-reject.yaml`,
    `    interval: 86400`,
    `  acl4ssr-china-domain:`,
    `    type: http`,
    `    behavior: classical`,
    `    format: text`,
    `    url: "https://raw.githubusercontent.com/ACL4SSR/ACL4SSR/master/Clash/ChinaDomain.list"`,
    `    proxy: PROXY`,
    `    path: ./ruleset/acl4ssr-china-domain.yaml`,
    `    interval: 86400`,
  ].join('\n');
}

function renderRules(template = 'standard', customDirectDomains = [], directCidrs = [], sources = null, manualRules = []) {
  const prepend = manualRules.filter(rule => rule.position === 'prepend').map(rule => `  - ${yamlQuote(formatManualRule(rule))}`);
  const append = manualRules.filter(rule => rule.position === 'append' && rule.type !== 'MATCH').map(rule => `  - ${yamlQuote(formatManualRule(rule))}`);
  const fallback = manualRules.find(rule => rule.type === 'MATCH');
  const finalRule = fallback ? `  - ${yamlQuote(formatManualRule(fallback))}` : '  - MATCH,PROXY';
  const customLines = directDomains({ customDirectDomains })
    .map((d) => `  - DOMAIN-SUFFIX,${d},DIRECT`);
  const customNetworks = directCidrs.map((cidr) => `  - ${cidr.includes(':') ? 'IP-CIDR6' : 'IP-CIDR'},${cidr},DIRECT,no-resolve`);
  const earlySources = sources?.filter((source) => source.action !== 'DIRECT').map((source) => `  - RULE-SET,${source.providerName},${source.action}`) || [];
  const directSources = sources?.filter((source) => source.action === 'DIRECT').map((source) => `  - RULE-SET,${source.providerName},DIRECT`) || [];

  const lanRules = [
    `  # Private LAN & Tailscale CGNAT direct`,
    `  - DOMAIN-SUFFIX,local,DIRECT`,
    `  - DOMAIN-SUFFIX,lan,DIRECT`,
    `  - DOMAIN,localhost,DIRECT`,
    `  - DOMAIN-SUFFIX,localhost,DIRECT`,
    `  - DOMAIN-SUFFIX,home.arpa,DIRECT`,
    `  - DOMAIN-SUFFIX,ts.net,DIRECT`,
    `  - IP-CIDR,127.0.0.0/8,DIRECT,no-resolve`,
    `  - IP-CIDR,10.0.0.0/8,DIRECT,no-resolve`,
    `  - IP-CIDR,172.16.0.0/12,DIRECT,no-resolve`,
    `  - IP-CIDR,192.168.0.0/16,DIRECT,no-resolve`,
    `  - IP-CIDR,100.64.0.0/10,DIRECT,no-resolve`,
    `  - IP-CIDR,169.254.0.0/16,DIRECT,no-resolve`,
    `  - IP-CIDR,224.0.0.0/4,DIRECT,no-resolve`,
    `  - IP-CIDR,255.255.255.255/32,DIRECT,no-resolve`,
    `  - IP-CIDR6,::1/128,DIRECT,no-resolve`,
    `  - IP-CIDR6,fc00::/7,DIRECT,no-resolve`,
    `  - IP-CIDR6,fe80::/10,DIRECT,no-resolve`,
    `  - IP-CIDR6,ff00::/8,DIRECT,no-resolve`,
  ];

  if (template === 'minimal') {
    return [
      `rules:`,
      ...(customLines.length ? [`  # Custom direct domains`, ...customLines] : []),
      ...customNetworks,
      ...lanRules,
      ...prepend,
      ...earlySources,
      ...directSources,
      `  - DOMAIN-SUFFIX,cn,DIRECT`,
      `  - GEOIP,CN,DIRECT`,
      ...append,
      finalRule,
    ].join('\n');
  }

  return [
    `rules:`,
    ...(customLines.length ? [`  # Custom direct domains`, ...customLines] : []),
    ...customNetworks,
    ...lanRules,
    ...prepend,
    ...(sources === null ? [
      `  # Ad blocking`, `  - DOMAIN-SUFFIX,doubleclick.net,REJECT`,
      `  - DOMAIN-SUFFIX,googlesyndication.com,REJECT`, `  - RULE-SET,acl4ssr-reject,REJECT`,
    ] : earlySources),
    `  # AI & Developer services via PROXY`,
    ...PROXY_DOMAINS.map((domain) => `  - DOMAIN-SUFFIX,${domain},PROXY`),
    `  # Domestic cloud & services direct`,
    `  - DOMAIN-SUFFIX,cn,DIRECT`,
    `  - DOMAIN-SUFFIX,aliyuncs.com,DIRECT`,
    `  - DOMAIN-SUFFIX,aliyun.com,DIRECT`,
    `  - DOMAIN-SUFFIX,myqcloud.com,DIRECT`,
    `  - DOMAIN-SUFFIX,huaweicloud.com,DIRECT`,
    `  - DOMAIN-SUFFIX,volces.com,DIRECT`,
    ...['baidu.com', 'taobao.com', 'qq.com', 'qpic.cn', 'tencent.com',
      'tencentcloud.com', 'tencentcloudapi.com', 'qcloud.com', 'alibabacloud.com',
      'deepseek.com'].map((domain) => `  - DOMAIN-SUFFIX,${domain},DIRECT`),
    ...(sources === null ? ['  - RULE-SET,acl4ssr-china-domain,DIRECT'] : directSources),
    `  - GEOIP,CN,DIRECT`,
    ...append,
    `  # Final fallback`,
    finalRule,
  ].join('\n');
}

export function buildClashYaml(subscription, allNodes = [], settings = {}, ruleTemplates = []) {
  const allowedIds = new Set(Array.isArray(subscription.nodeIds) ? subscription.nodeIds : []);
  const selectedNodes = allNodes.filter(
    (node) => node.enabled !== false && (allowedIds.size === 0 || allowedIds.has(node.id))
  );

  if (selectedNodes.length === 0) {
    return buildNoticeClashYaml(subscription, settings, 'No enabled nodes assigned to this subscription');
  }

  const proxyBlocks = selectedNodes.map((node) => renderProxyItem(node, subscription));
  const proxyNames = selectedNodes.map((node) => node.name);
  const policy = resolveRuleTemplate(subscription, settings, ruleTemplates);
  const template = policy.baseTemplate;
  const routingSettings = { ...settings, customDirectDomains: policy.directDomains, manualRules: policy.manualRules || [] };
  const sources = policy.builtin ? null : policy.remoteSources || [];

  const lines = [
    renderBaseHeaderAndDns(subscription, routingSettings),
    `# Rule template: ${stripCrlf(policy.name)} (${stripCrlf(policy.id)})`,
    ...((policy.groups || []).length ? [`# Rule groups: ${policy.groups.map((group) => stripCrlf(group.name)).join(' | ')}`] : []),
    ``,
    `proxies:`,
    proxyBlocks.join('\n'),
    ``,
    `proxy-groups:`,
    `  - name: "PROXY"`,
    `    type: select`,
    `    proxies:`,
    `      - "AUTO"`,
    ...proxyNames.map((name) => `      - ${yamlQuote(name)}`),
    `      - DIRECT`,
    `  - name: "AUTO"`,
    `    type: url-test`,
    `    url: "https://www.gstatic.com/generate_204"`,
    `    interval: 300`,
    `    tolerance: 50`,
    `    proxies:`,
    ...proxyNames.map((name) => `      - ${yamlQuote(name)}`),
    ``,
    ...((sources === null ? template === 'standard' : sources.length > 0) ? [renderRuleProviders(sources), ``] : []),
    renderRules(template, policy.directDomains, policy.directCidrs, sources, policy.manualRules || []),
    ``,
  ];

  return lines.join('\n');
}

export function getBlockedReason(subscription) {
  if (subscription.status === 'exhausted') {
    return 'Subscription traffic quota exhausted (circuit breaker active)';
  }
  if (subscription.status === 'paused') {
    return 'Subscription has been paused by administrator';
  }
  if (subscription.status === 'expired') {
    return 'Subscription has expired';
  }
  if (subscription.status === 'device_limit') {
    return '已达到该订阅允许的同时登录设备数上限';
  }
  return 'Subscription unavailable';
}

export function buildNoticeClashYaml(subscription, settings = {}, customNotice = '', options = {}) {
  const isDeviceLimit =
    customNotice === 'device_limit' ||
    options.reason === 'device_limit' ||
    subscription.status === 'device_limit';

  const usedHuman = formatBytesHuman((subscription.uploadBytes || 0) + (subscription.downloadBytes || 0));
  const quotaHuman = formatBytesHuman(subscription.quotaBytes || 0);

  let noticeNode1;
  let noticeNode2;

  if (isDeviceLimit) {
    const active = Math.max(0, Number(options.activeDevices ?? subscription.activeDeviceCount ?? 0));
    const max = Math.max(0, Number(options.maxDevices ?? subscription.maxDevices ?? 0));
    noticeNode1 = `[设备数超限] 已达同时设备上限 (${active}/${max})，请调整配额或移除旧设备`;
    noticeNode2 = `流量 ${usedHuman} / ${quotaHuman}`;
  } else {
    const reason = customNotice || getBlockedReason(subscription);
    const statusTag =
      subscription.status === 'exhausted'
        ? 'Quota Exhausted'
        : subscription.status === 'paused'
          ? 'Paused'
          : subscription.status === 'expired'
            ? 'Expired'
            : 'Notice';
    noticeNode1 = `[${statusTag}] ${reason}`;
    noticeNode2 = `Usage ${usedHuman} / ${quotaHuman}`;
  }

  return [
    renderBaseHeaderAndDns(subscription, settings),
    ``,
    `proxies:`,
    `  - name: ${yamlQuote(noticeNode1)}`,
    `    type: socks5`,
    `    server: "127.0.0.1"`,
    `    port: 1`,
    `  - name: ${yamlQuote(noticeNode2)}`,
    `    type: socks5`,
    `    server: "127.0.0.1"`,
    `    port: 1`,
    ``,
    `proxy-groups:`,
    `  - name: "PROXY"`,
    `    type: select`,
    `    proxies:`,
    `      - ${yamlQuote(noticeNode1)}`,
    `      - ${yamlQuote(noticeNode2)}`,
    `      - DIRECT`,
    `  - name: "AUTO"`,
    `    type: select`,
    `    proxies:`,
    `      - ${yamlQuote(noticeNode1)}`,
    `      - DIRECT`,
    ``,
    `rules:`,
    `  - MATCH,DIRECT`,
    ``,
  ].join('\n');
}

export function buildSubscriptionHeaders(subscription, settings = {}, baseUrl = '', extra = {}) {
  const upload = Math.max(0, Math.round(subscription.uploadBytes || 0));
  const download = Math.max(0, Math.round(subscription.downloadBytes || 0));
  const total = Math.max(0, Math.round(subscription.quotaBytes || 0));
  const expire = subscription.expireAt
    ? Math.max(0, Math.floor(Date.parse(subscription.expireAt) / 1000))
    : 0;

  const updateInterval = Number(settings.profileUpdateInterval || 12);
  const cleanName = String(subscription.name || subscription.id || 'homenet-sub')
    .replace(/[\\/:*?"<>|\r\n]+/g, '-')
    .trim();
  const encodedFilename = encodeURIComponent(cleanName || 'homenet-sub');

  const maxDevices = Math.max(0, Math.round(Number(extra.maxDevices ?? subscription.maxDevices ?? 0)));
  const activeDevices = Math.max(
    0,
    Math.round(Number(extra.activeDevices ?? subscription.activeDeviceCount ?? 0))
  );
  const subStatus = stripCrlf(extra.status || subscription.status || 'active') || 'active';

  const headers = {
    'Content-Type': 'text/yaml; charset=utf-8',
    'Profile-Update-Interval': String(updateInterval),
    'Content-Disposition': `attachment; filename="homenet-sub.yaml"; filename*=UTF-8''${encodedFilename}.yaml`,
    'Cache-Control': 'no-store, no-cache, must-revalidate',
    'X-Subscription-Status': subStatus,
    'X-Device-Limit': maxDevices > 0 ? String(maxDevices) : 'unlimited',
    'X-Active-Devices': String(activeDevices),
  };

  if (settings.sendUserInfoHeader !== false) {
    headers['Subscription-Userinfo'] = `upload=${upload}; download=${download}; total=${total}; expire=${expire}`;
  }

  const safeBase = stripCrlf(baseUrl).replace(/\/+$/, '');
  if (safeBase && /^https?:\/\//i.test(safeBase)) {
    headers['Profile-Web-Page-Url'] = `${safeBase}/share/${encodeURIComponent(String(subscription.token || ''))}`;
  }

  return headers;
}

// ==================== Node Import Parser ====================

function unquoteYaml(val) {
  const trimmed = String(val ?? '').trim();
  if (
    (trimmed.startsWith('"') && trimmed.endsWith('"')) ||
    (trimmed.startsWith("'") && trimmed.endsWith("'"))
  ) {
    return trimmed.slice(1, -1);
  }
  return trimmed;
}

function parseInlineYamlObject(text) {
  // Handles single-line Clash proxy like: - { name: US, type: vless, server: us.example.com, port: 443, ... }
  const cleaned = text.trim().replace(/^-\s*/, '');
  if (!cleaned.startsWith('{') || !cleaned.endsWith('}')) return null;

  const out = {};
  const inner = cleaned.slice(1, -1);
  // Extract nested reality-opts / ws-opts simple blocks if present
  const realityMatch = inner.match(/reality-opts\s*:\s*\{([^}]*)\}/i);
  if (realityMatch) {
    for (const part of realityMatch[1].split(',')) {
      const idx = part.indexOf(':');
      if (idx <= 0) continue;
      const k = part.slice(0, idx).trim().toLowerCase();
      const v = unquoteYaml(part.slice(idx + 1));
      if (k === 'public-key') out.realityPublicKey = v;
      if (k === 'short-id') out.realityShortId = v;
    }
  }

  const stripped = inner.replace(/[a-zA-Z0-9_-]+\s*:\s*\{[^}]*\}/g, '');
  for (const part of stripped.split(',')) {
    const idx = part.indexOf(':');
    if (idx <= 0) continue;
    const k = part.slice(0, idx).trim().toLowerCase();
    const v = unquoteYaml(part.slice(idx + 1));
    if (k === 'name') out.name = v;
    else if (k === 'type') out.protocol = v.toLowerCase();
    else if (k === 'server') out.domain = v;
    else if (k === 'port') out.port = Number(v) || 443;
    else if (k === 'uuid' || k === 'password') {
      out.staticCredential = v;
      out.credentialMode = 'node_static';
    } else if (k === 'servername' || k === 'sni') out.sni = v;
    else if (k === 'flow') out.flow = v;
    else if (k === 'client-fingerprint' || k === 'fingerprint') out.fingerprint = v;
    else if (k === 'network') out.network = v.toLowerCase();
    else if (k === 'tls') out.tls = v !== 'false';
    else if (k === 'udp') out.udp = v !== 'false';
  }
  return Object.keys(out).length > 0 ? out : null;
}

function parseBlockYamlProxy(text) {
  const lines = text.split(/\r?\n/);
  const out = {};
  let section = '';

  for (const rawLine of lines) {
    if (!rawLine.trim() || rawLine.trim().startsWith('#')) continue;
    const indent = rawLine.length - rawLine.trimStart().length;
    const line = rawLine.trim().replace(/^-\s+/, '');
    const colonIdx = line.indexOf(':');
    if (colonIdx <= 0) continue;

    const key = line.slice(0, colonIdx).trim().toLowerCase();
    const val = unquoteYaml(line.slice(colonIdx + 1));

    if (!val && (key === 'reality-opts' || key === 'ws-opts' || key === 'headers')) {
      section = key;
      continue;
    }
    if (indent <= 4 && val) {
      section = '';
    }

    if (section === 'reality-opts') {
      if (key === 'public-key') out.realityPublicKey = val;
      else if (key === 'short-id') out.realityShortId = val;
      continue;
    }
    if (section === 'ws-opts' || section === 'headers') {
      if (key === 'path') out.wsPath = val;
      else if (key === 'host') out.wsHost = val;
      continue;
    }

    if (key === 'name') out.name = val;
    else if (key === 'type') out.protocol = val.toLowerCase();
    else if (key === 'server') out.domain = val;
    else if (key === 'port') out.port = Number(val) || 443;
    else if (key === 'uuid' || key === 'password') {
      out.staticCredential = val;
      out.credentialMode = 'node_static';
    } else if (key === 'servername' || key === 'sni') out.sni = val;
    else if (key === 'flow') out.flow = val;
    else if (key === 'client-fingerprint' || key === 'fingerprint') out.fingerprint = val;
    else if (key === 'network') out.network = val.toLowerCase();
    else if (key === 'tls') out.tls = val !== 'false';
    else if (key === 'udp') out.udp = val !== 'false';
    else if (key === 'public-key') out.realityPublicKey = val;
    else if (key === 'short-id') out.realityShortId = val;
  }

  return Object.keys(out).length > 0 ? out : null;
}

export function parseNodeImport(rawText) {
  const input = String(rawText || '').trim();
  if (!input) {
    const err = new Error('Empty import content');
    err.statusCode = 400;
    throw err;
  }

  // 1. URI schemes: vless://, trojan://, hysteria2://, hy2://
  const uriMatch = input.match(/^(vless|trojan|hysteria2|hy2):\/\/.+/i);
  if (uriMatch) {
    const schemeRaw = uriMatch[1].toLowerCase();
    const protocol = schemeRaw === 'hy2' ? 'hysteria2' : schemeRaw;
    // Normalize scheme for URL parser
    const normalized = input.replace(/^[a-z0-9+.-]+:\/\//i, 'https://');
    let parsedUrl;
    try {
      parsedUrl = new URL(normalized);
    } catch {
      const err = new Error('Malformed proxy URI');
      err.statusCode = 400;
      throw err;
    }

    const params = parsedUrl.searchParams;
    const name = parsedUrl.hash ? decodeURIComponent(parsedUrl.hash.slice(1)).trim() : parsedUrl.hostname;
    const credential = decodeURIComponent(parsedUrl.username || '');
    const security = (params.get('security') || '').toLowerCase();
    const network = (params.get('type') || params.get('network') || (protocol === 'hysteria2' ? 'udp' : 'tcp')).toLowerCase();

    return {
      name: name || parsedUrl.hostname,
      protocol,
      domain: parsedUrl.hostname,
      port: Number(parsedUrl.port) || 443,
      network,
      tls: security !== 'none',
      udp: true,
      flow: params.get('flow') || '',
      sni: params.get('sni') || params.get('servername') || parsedUrl.hostname,
      fingerprint: params.get('fp') || params.get('fingerprint') || 'chrome',
      realityPublicKey: params.get('pbk') || params.get('public-key') || '',
      realityShortId: params.get('sid') || params.get('short-id') || '',
      wsPath: params.get('path') || '',
      wsHost: params.get('host') || '',
      credentialMode: credential ? 'node_static' : 'per_subscription',
      staticCredential: credential,
    };
  }

  // 2. VMess base64 JSON URI
  if (/^vmess:\/\//i.test(input)) {
    try {
      const jsonStr = Buffer.from(input.slice(8).trim(), 'base64').toString('utf8');
      const obj = JSON.parse(jsonStr);
      return {
        name: String(obj.ps || obj.add || 'VMess-Node').trim(),
        protocol: 'vmess',
        domain: String(obj.add || '').trim(),
        port: Number(obj.port) || 443,
        network: String(obj.net || 'tcp').toLowerCase(),
        tls: String(obj.tls || '').toLowerCase() === 'tls',
        udp: true,
        sni: String(obj.sni || obj.host || obj.add || '').trim(),
        fingerprint: String(obj.fp || 'chrome'),
        wsPath: String(obj.path || ''),
        wsHost: String(obj.host || ''),
        credentialMode: obj.id ? 'node_static' : 'per_subscription',
        staticCredential: String(obj.id || ''),
      };
    } catch {
      const err = new Error('Malformed vmess:// payload');
      err.statusCode = 400;
      throw err;
    }
  }

  // 3. Inline Clash YAML object
  const inlineParsed = parseInlineYamlObject(input);
  if (inlineParsed && (inlineParsed.domain || inlineParsed.name)) {
    return {
      protocol: 'vless',
      port: 443,
      network: 'tcp',
      tls: true,
      udp: true,
      fingerprint: 'chrome',
      ...inlineParsed,
    };
  }

  // 4. Multi-line Clash YAML proxy snippet
  const blockParsed = parseBlockYamlProxy(input);
  if (blockParsed && (blockParsed.domain || blockParsed.name)) {
    return {
      protocol: 'vless',
      port: 443,
      network: 'tcp',
      tls: true,
      udp: true,
      fingerprint: 'chrome',
      ...blockParsed,
    };
  }

  const err = new Error('Unsupported import format; provide a vless/trojan/hysteria2/vmess URI or Clash proxy YAML snippet');
  err.statusCode = 400;
  throw err;
}
