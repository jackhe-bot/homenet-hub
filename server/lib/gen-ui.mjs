export const MAX_UI_BLOCKS = 4;

const VALID_TONES = new Set(['blue', 'indigo', 'teal', 'ok', 'warn', 'danger', 'neutral']);
const VALID_CHART_TYPES = new Set(['bar', 'line', 'donut']);
const VALID_STEP_STATUSES = new Set(['done', 'in_progress', 'todo', 'warn']);
const VALID_ACTION_KINDS = new Set(['navigate', 'prompt', 'copy']);
const VALID_ALIGN = new Set(['left', 'center', 'right']);
const SAFE_VIEW_RE = /^[a-z0-9_-]{1,40}$/i;
const SAFE_COL_KEY_RE = /^[a-zA-Z0-9_.-]{1,32}$/;

export const GEN_UI_SYSTEM_PROMPT = [
  '[Generative UI 声明式视图规范]',
  '当你的回复涉及系统指标/状态、方案对比、趋势/分布图表、结构化明细表格、排障/实施步骤或推荐后续操作时，请无需用户手动要求，自动在精炼中文结论后输出 1~2 个 ```genui 代码块作为主要可视化呈现（JSON 对象或数组，支持以下 7 种组件 type）：',
  '1) metrics: {"type":"metrics","title":"","badge":"","tone":"blue|indigo|teal|ok|warn|danger|neutral","items":[{"label":"","value":"","sub":"","delta":"","tone":""}],"action":{"label":"","view":"","prompt":""}}',
  '2) chart: {"type":"chart","chartType":"bar|line|donut","title":"","subtitle":"","unit":"","data":[{"label":"","value":0,"tone":""}]}',
  '3) table: {"type":"table","title":"","columns":[{"key":"","label":"","align":"left|center|right"}],"rows":[{}],"statusCol":""}',
  '4) comparison: {"type":"comparison","title":"","options":[{"name":"","recommended":true,"tag":"","summary":"","pros":[],"cons":[],"metrics":[{"label":"","value":""}]}]}',
  '5) steps: {"type":"steps","title":"","items":[{"title":"","detail":"","status":"done|in_progress|todo|warn","owner":""}]}',
  '6) kv: {"type":"kv","title":"","badge":"","items":[{"label":"","value":"","tone":"","mono":false}]}',
  '7) actions: {"type":"actions","title":"","items":[{"label":"","kind":"navigate|prompt|copy","view":"","prompt":"","value":"","tone":""}]}',
  '注意：普通短寒暄（如“你好”“在吗”“谢谢”）直接用自然中文回复，不要输出 ```genui 块；所有字段只填纯文本或数字，禁止嵌入 HTML/脚本。',
].join('\n');

function stripHtmlAndControl(raw) {
  return String(raw ?? '')
    .replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/g, '')
    .replace(/<\s*script[\s\S]*?<\s*\/\s*script\s*>/gi, '')
    .replace(/<\s*style[\s\S]*?<\s*\/\s*style\s*>/gi, '')
    .replace(/<\/?[a-z][^>]*>/gi, '')
    .replace(/\b(?:javascript|vbscript|data\s*:\s*text\/html)\s*:/gi, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function cleanStr(raw, maxLen = 120) {
  const s = stripHtmlAndControl(raw);
  if (!s) return '';
  return s.length > maxLen ? s.slice(0, maxLen) : s;
}

function cleanTone(raw, fallback = 'neutral') {
  const t = String(raw ?? '').trim().toLowerCase();
  if (VALID_TONES.has(t)) return t;
  if (t === 'success' || t === 'green') return 'ok';
  if (t === 'warning' || t === 'amber' || t === 'yellow') return 'warn';
  if (t === 'error' || t === 'red' || t === 'rose') return 'danger';
  return fallback;
}

function cleanFiniteNumber(raw) {
  if (typeof raw === 'number') {
    return Number.isFinite(raw) ? Math.round(raw * 100) / 100 : null;
  }
  if (typeof raw === 'string' && raw.trim() !== '') {
    const n = Number(raw.trim());
    return Number.isFinite(n) ? Math.round(n * 100) / 100 : null;
  }
  return null;
}

function cleanView(raw) {
  const v = String(raw ?? '').trim().toLowerCase();
  return SAFE_VIEW_RE.test(v) ? v : '';
}

function sanitizeMetricsBlock(raw) {
  const rawItems = Array.isArray(raw.items) ? raw.items : [];
  const items = [];
  for (const it of rawItems.slice(0, 8)) {
    if (!it || typeof it !== 'object') continue;
    const label = cleanStr(it.label, 48);
    const value = cleanStr(it.value, 48);
    if (!label || !value) continue;
    const sub = cleanStr(it.sub, 64);
    const delta = cleanStr(it.delta, 32);
    items.push({
      label,
      value,
      ...(sub ? { sub } : {}),
      ...(delta ? { delta } : {}),
      tone: cleanTone(it.tone, 'neutral'),
    });
  }
  if (items.length === 0) return null;

  const title = cleanStr(raw.title, 80);
  const badge = cleanStr(raw.badge, 40);
  const block = {
    type: 'metrics',
    ...(title ? { title } : {}),
    ...(badge ? { badge } : {}),
    tone: cleanTone(raw.tone, 'neutral'),
    items,
  };

  if (raw.action && typeof raw.action === 'object') {
    const aLabel = cleanStr(raw.action.label, 40);
    const aView = cleanView(raw.action.view);
    const aPrompt = cleanStr(raw.action.prompt, 240);
    if (aLabel && (aView || aPrompt)) {
      block.action = {
        label: aLabel,
        ...(aView ? { view: aView } : {}),
        ...(aPrompt ? { prompt: aPrompt } : {}),
      };
    }
  }
  return block;
}

function sanitizeChartBlock(raw) {
  const chartType = VALID_CHART_TYPES.has(String(raw.chartType || '').toLowerCase())
    ? String(raw.chartType).toLowerCase()
    : 'bar';
  const rawData = Array.isArray(raw.data) ? raw.data : [];
  const data = [];
  for (const pt of rawData.slice(0, 24)) {
    if (!pt || typeof pt !== 'object') continue;
    const label = cleanStr(pt.label, 40);
    const value = cleanFiniteNumber(pt.value);
    if (!label || value === null) continue;
    data.push({
      label,
      value,
      tone: cleanTone(pt.tone, 'blue'),
    });
  }
  if (data.length === 0) return null;
  const title = cleanStr(raw.title, 80);
  const subtitle = cleanStr(raw.subtitle, 100);
  const unit = cleanStr(raw.unit, 16);
  return {
    type: 'chart',
    chartType,
    ...(title ? { title } : {}),
    ...(subtitle ? { subtitle } : {}),
    ...(unit ? { unit } : {}),
    data,
  };
}

function sanitizeTableBlock(raw) {
  const rawCols = Array.isArray(raw.columns) ? raw.columns : [];
  const columns = [];
  const seenKeys = new Set();
  for (const col of rawCols.slice(0, 8)) {
    if (!col || typeof col !== 'object') continue;
    const key = String(col.key ?? '').trim();
    const label = cleanStr(col.label, 40);
    if (!SAFE_COL_KEY_RE.test(key) || !label || seenKeys.has(key)) continue;
    seenKeys.add(key);
    const align = VALID_ALIGN.has(String(col.align || '').toLowerCase())
      ? String(col.align).toLowerCase()
      : 'left';
    columns.push({ key, label, align });
  }
  if (columns.length === 0) return null;

  const rawRows = Array.isArray(raw.rows) ? raw.rows : [];
  const rows = [];
  for (const row of rawRows.slice(0, 30)) {
    if (!row || typeof row !== 'object' || Array.isArray(row)) continue;
    const cleanRow = {};
    for (const col of columns) {
      const val = row[col.key];
      if (typeof val === 'number' && Number.isFinite(val)) {
        cleanRow[col.key] = Math.round(val * 100) / 100;
      } else {
        cleanRow[col.key] = cleanStr(val ?? '', 120);
      }
    }
    rows.push(cleanRow);
  }
  if (rows.length === 0) return null;

  const title = cleanStr(raw.title, 80);
  const statusCol = seenKeys.has(String(raw.statusCol || '').trim())
    ? String(raw.statusCol).trim()
    : '';
  return {
    type: 'table',
    ...(title ? { title } : {}),
    columns,
    rows,
    ...(statusCol ? { statusCol } : {}),
  };
}

function sanitizeComparisonBlock(raw) {
  const rawOpts = Array.isArray(raw.options) ? raw.options : [];
  const options = [];
  for (const opt of rawOpts.slice(0, 5)) {
    if (!opt || typeof opt !== 'object') continue;
    const name = cleanStr(opt.name, 60);
    if (!name) continue;
    const tag = cleanStr(opt.tag, 32);
    const summary = cleanStr(opt.summary, 180);
    const pros = (Array.isArray(opt.pros) ? opt.pros : [])
      .map((x) => cleanStr(x, 100))
      .filter(Boolean)
      .slice(0, 6);
    const cons = (Array.isArray(opt.cons) ? opt.cons : [])
      .map((x) => cleanStr(x, 100))
      .filter(Boolean)
      .slice(0, 6);
    const metrics = (Array.isArray(opt.metrics) ? opt.metrics : [])
      .map((m) => {
        if (!m || typeof m !== 'object') return null;
        const label = cleanStr(m.label, 36);
        const value = cleanStr(m.value, 48);
        return label && value ? { label, value } : null;
      })
      .filter(Boolean)
      .slice(0, 6);
    options.push({
      name,
      recommended: Boolean(opt.recommended),
      ...(tag ? { tag } : {}),
      ...(summary ? { summary } : {}),
      pros,
      cons,
      metrics,
    });
  }
  if (options.length === 0) return null;
  const title = cleanStr(raw.title, 80);
  return {
    type: 'comparison',
    ...(title ? { title } : {}),
    options,
  };
}

function sanitizeStepsBlock(raw) {
  const rawItems = Array.isArray(raw.items) ? raw.items : [];
  const items = [];
  for (const it of rawItems.slice(0, 12)) {
    if (!it || typeof it !== 'object') continue;
    const title = cleanStr(it.title, 96);
    if (!title) continue;
    const detail = cleanStr(it.detail, 200);
    const status = VALID_STEP_STATUSES.has(String(it.status || '').toLowerCase())
      ? String(it.status).toLowerCase()
      : 'todo';
    const owner = cleanStr(it.owner, 40);
    items.push({
      title,
      ...(detail ? { detail } : {}),
      status,
      ...(owner ? { owner } : {}),
    });
  }
  if (items.length === 0) return null;
  const title = cleanStr(raw.title, 80);
  return {
    type: 'steps',
    ...(title ? { title } : {}),
    items,
  };
}

function sanitizeKvBlock(raw) {
  const rawItems = Array.isArray(raw.items) ? raw.items : [];
  const items = [];
  for (const it of rawItems.slice(0, 16)) {
    if (!it || typeof it !== 'object') continue;
    const label = cleanStr(it.label, 48);
    const value = cleanStr(it.value, 160);
    if (!label || !value) continue;
    items.push({
      label,
      value,
      tone: cleanTone(it.tone, 'neutral'),
      mono: Boolean(it.mono),
    });
  }
  if (items.length === 0) return null;
  const title = cleanStr(raw.title, 80);
  const badge = cleanStr(raw.badge, 40);
  return {
    type: 'kv',
    ...(title ? { title } : {}),
    ...(badge ? { badge } : {}),
    items,
  };
}

function sanitizeActionsBlock(raw) {
  const rawItems = Array.isArray(raw.items) ? raw.items : [];
  const items = [];
  for (const it of rawItems.slice(0, 6)) {
    if (!it || typeof it !== 'object') continue;
    const label = cleanStr(it.label, 48);
    if (!label) continue;
    const rawKind = String(it.kind || '').toLowerCase();
    const kind = VALID_ACTION_KINDS.has(rawKind)
      ? rawKind
      : it.view
        ? 'navigate'
        : it.prompt
          ? 'prompt'
          : it.value
            ? 'copy'
            : '';
    if (!kind) continue;
    const view = kind === 'navigate' ? cleanView(it.view) : '';
    const prompt = kind === 'prompt' ? cleanStr(it.prompt, 240) : '';
    const value = kind === 'copy' ? cleanStr(it.value, 300) : '';
    if (kind === 'navigate' && !view) continue;
    if (kind === 'prompt' && !prompt) continue;
    if (kind === 'copy' && !value) continue;
    items.push({
      label,
      kind,
      ...(view ? { view } : {}),
      ...(prompt ? { prompt } : {}),
      ...(value ? { value } : {}),
      tone: cleanTone(it.tone, 'blue'),
    });
  }
  if (items.length === 0) return null;
  const title = cleanStr(raw.title, 80);
  return {
    type: 'actions',
    ...(title ? { title } : {}),
    items,
  };
}

export function sanitizeGenUiBlocks(blocks) {
  const list = Array.isArray(blocks) ? blocks : blocks && typeof blocks === 'object' ? [blocks] : [];
  const out = [];
  for (const raw of list) {
    if (out.length >= MAX_UI_BLOCKS) break;
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) continue;
    const type = String(raw.type || '').trim().toLowerCase();
    let sanitized = null;
    if (type === 'metrics') sanitized = sanitizeMetricsBlock(raw);
    else if (type === 'chart') sanitized = sanitizeChartBlock(raw);
    else if (type === 'table') sanitized = sanitizeTableBlock(raw);
    else if (type === 'comparison') sanitized = sanitizeComparisonBlock(raw);
    else if (type === 'steps') sanitized = sanitizeStepsBlock(raw);
    else if (type === 'kv') sanitized = sanitizeKvBlock(raw);
    else if (type === 'actions') sanitized = sanitizeActionsBlock(raw);
    if (sanitized) out.push(sanitized);
  }
  return out;
}

function tryParseGenUiJson(rawJson) {
  const trimmed = String(rawJson || '').trim();
  if (!trimmed) return [];
  const attempts = [
    trimmed,
    // Mild tolerance for trailing commas before ] or }
    trimmed.replace(/,\s*([}\]])/g, '$1'),
  ];
  for (const cand of attempts) {
    try {
      const parsed = JSON.parse(cand);
      if (Array.isArray(parsed)) return parsed;
      if (parsed && typeof parsed === 'object') {
        if (Array.isArray(parsed.uiBlocks)) return parsed.uiBlocks;
        if (Array.isArray(parsed.blocks)) return parsed.blocks;
        return [parsed];
      }
    } catch {
      // Try next tolerant attempt
    }
  }
  return [];
}

export function extractGenUiFromText(rawText) {
  const text = String(rawText ?? '');
  if (!text) return { cleanedContent: '', uiBlocks: [] };

  const fenceRe = /```(?:json:)?genui[^\r\n]*\r?\n([\s\S]*?)```/gi;
  const rawBlocks = [];
  let hadFence = false;

  const stripped = text.replace(fenceRe, (_match, inner) => {
    hadFence = true;
    rawBlocks.push(...tryParseGenUiJson(inner));
    return '';
  });

  if (!hadFence) {
    return { cleanedContent: text.trim(), uiBlocks: [] };
  }

  const uiBlocks = sanitizeGenUiBlocks(rawBlocks);
  let cleanedContent = stripped
    .replace(/\n{3,}/g, '\n\n')
    .trim();

  if (uiBlocks.length > 0 && !cleanedContent) {
    cleanedContent = '已为你生成结构化视图如下：';
  }
  return { cleanedContent, uiBlocks };
}

function deriveChartFromPanelCard(card) {
  if (!card || typeof card !== 'object') return null;

  // Explicit chartData attached by snapshot collector (e.g. PVE VM memory / node CPU)
  if (Array.isArray(card.chartData) && card.chartData.length > 0) {
    return {
      type: 'chart',
      chartType: card.chartType || 'bar',
      title: card.chartTitle || `${card.title || '节点'} 指标对比`,
      subtitle: card.chartSubtitle || '',
      unit: card.chartUnit || '%',
      data: card.chartData,
    };
  }

  // Auto-derive mini chart from numeric items when available (e.g. SSL cert days left, VPS latency ms)
  const items = Array.isArray(card.items) ? card.items : [];
  if (card.view === 'openlucky' && items.length > 0) {
    const data = [];
    for (const it of items.slice(0, 6)) {
      const m = String(it.status || '').match(/(\d+)\s*天/);
      if (m) {
        data.push({ label: it.name, value: Number(m[1]), tone: it.tone || 'ok' });
      }
    }
    if (data.length >= 2) {
      return {
        type: 'chart',
        chartType: 'bar',
        title: 'SSL 证书剩余有效期',
        subtitle: '按到期紧迫度排序',
        unit: '天',
        data,
      };
    }
  }

  if (card.view === 'vps-sub' && items.length > 0) {
    const data = [];
    for (const it of items.slice(0, 6)) {
      const m = String(it.status || '').match(/(\d+)\s*ms/i);
      if (m) {
        data.push({ label: it.name, value: Number(m[1]), tone: it.tone || 'blue' });
      }
    }
    if (data.length >= 2) {
      return {
        type: 'chart',
        chartType: 'bar',
        title: 'VPS 节点探测延迟',
        subtitle: '实时 TCP 延迟对比',
        unit: 'ms',
        data,
      };
    }
  }

  return null;
}

export function panelCardsToGenUiBlocks(panelCards = []) {
  const cards = (Array.isArray(panelCards) ? panelCards : []).filter((c) => c && typeof c === 'object');
  if (cards.length === 0) return [];

  const blocks = [];
  const actionItems = [];

  for (const card of cards.slice(0, 2)) {
    const kpis = Array.isArray(card.kpis) ? card.kpis : [];
    if (kpis.length > 0) {
      blocks.push({
        type: 'metrics',
        title: card.title || '实时运行指标',
        badge: card.badge || '',
        tone: card.tone || 'blue',
        items: kpis.slice(0, 6).map((k) => ({
          label: k.label,
          value: k.value,
          sub: k.sub || '',
          tone: k.tone || 'neutral',
        })),
        ...(card.actionView
          ? {
              action: {
                label: String(card.actionLabel || '查看面板').replace(/\s*↗$/, ''),
                view: card.actionView,
              },
            }
          : {}),
      });
    }

    const chart = deriveChartFromPanelCard(card);
    if (chart) {
      blocks.push(chart);
    }

    const items = Array.isArray(card.items) ? card.items : [];
    if (items.length > 0 && blocks.length < MAX_UI_BLOCKS - 1) {
      blocks.push({
        type: 'table',
        title: `${card.title || '资源'}明细`,
        columns: [
          { key: 'name', label: '名称', align: 'left' },
          { key: 'meta', label: '详情', align: 'left' },
          { key: 'status', label: '状态', align: 'right' },
        ],
        rows: items.slice(0, 8).map((it) => ({
          name: it.name || '',
          meta: it.meta || '',
          status: it.status || '',
        })),
        statusCol: 'status',
      });
    }

    if (card.actionView) {
      actionItems.push({
        label: String(card.actionLabel || `打开 ${card.title || card.actionView}`).replace(/\s*↗$/, ''),
        kind: 'navigate',
        view: card.actionView,
        tone: 'blue',
      });
    }
  }

  if (actionItems.length > 0 && blocks.length < MAX_UI_BLOCKS) {
    actionItems.push({
      label: '继续深度巡检异常项',
      kind: 'prompt',
      prompt: '基于以上实时状态，请给出按优先级排序的优化与风险排查步骤',
      tone: 'teal',
    });
    blocks.push({
      type: 'actions',
      title: '快捷操作',
      items: actionItems.slice(0, 4),
    });
  }

  return sanitizeGenUiBlocks(blocks);
}

const DEMO_COMPARISON_RE = /(?:对比|选型|方案对比|评测|哪个更好|优缺点)/i;
const DEMO_STEPS_RE = /(?:排查步骤|排障步骤|实施步骤|执行计划|加固方案|重构方案|迁移方案|怎么做|分步)/i;
const DEMO_METRICS_RE = /(?:巡检|状态|概览|分析|监控|趋势|图表|指标|性能|报告|健康|负载|内存|磁盘|日志|流量)/i;

export function buildDemoGenUiBlocks({
  userContent = '',
  role = {},
  panelCards = [],
  isChitchat = false,
} = {}) {
  if (isChitchat) return [];
  if (Array.isArray(panelCards) && panelCards.length > 0) {
    return panelCardsToGenUiBlocks(panelCards);
  }

  const text = String(userContent || '').trim();
  if (!text) return [];
  const roleName = role?.name || role?.id || '助手';

  if (DEMO_COMPARISON_RE.test(text)) {
    return sanitizeGenUiBlocks([
      {
        type: 'comparison',
        title: `${roleName} · 方案对比评估`,
        options: [
          {
            name: '方案 A：轻量原生集成',
            recommended: true,
            tag: '推荐',
            summary: '零外部重依赖、维护成本低，适合家庭网络长期稳定运行',
            pros: ['启动耗时 < 1 秒，内存占用极低', '配置与数据完全本地可控'],
            cons: ['极大规模分布式场景需后续扩展'],
            metrics: [
              { label: '实施周期', value: '短 (1 天)' },
              { label: '运维成本', value: '低' },
            ],
          },
          {
            name: '方案 B：外部独立中间件',
            recommended: false,
            tag: '备选',
            summary: '扩展能力强，但引入额外容器与运维复杂度',
            pros: ['生态插件丰富', '支持多节点横向扩展'],
            cons: ['增加内存与端口暴露面', '故障排查链路变长'],
            metrics: [
              { label: '实施周期', value: '中 (3 天)' },
              { label: '运维成本', value: '中高' },
            ],
          },
        ],
      },
      {
        type: 'actions',
        title: '下一步动作',
        items: [
          { label: '按推荐方案生成实施步骤', kind: 'prompt', prompt: '请按推荐方案给出分步实施清单与验收项', tone: 'blue' },
          { label: '查看系统概览', kind: 'navigate', view: 'home', tone: 'neutral' },
        ],
      },
    ]);
  }

  if (DEMO_STEPS_RE.test(text)) {
    return sanitizeGenUiBlocks([
      {
        type: 'steps',
        title: `${roleName} · 执行与排查步骤`,
        items: [
          { title: '采集当前基线与异常日志', detail: '确认核心服务连通性与近 24h 错误分布', status: 'done', owner: roleName },
          { title: '定位根因并验证最小改动', detail: '对比配置变更与上游超时阈值', status: 'in_progress', owner: roleName },
          { title: '执行回归校验与产物归档', detail: '保留变更前后快照并确认零告警', status: 'todo', owner: '审核员' },
        ],
      },
      {
        type: 'actions',
        title: '快捷操作',
        items: [
          { label: '查看异常与日志', kind: 'navigate', view: 'logs', tone: 'blue' },
          { label: '生成详细巡检报告', kind: 'prompt', prompt: '请输出一份完整的 Markdown 巡检报告并归档到产物库', tone: 'teal' },
        ],
      },
    ]);
  }

  if (DEMO_METRICS_RE.test(text)) {
    return sanitizeGenUiBlocks([
      {
        type: 'metrics',
        title: `${roleName} · 实时健康概览`,
        badge: '运行健康',
        tone: 'ok',
        items: [
          { label: '核心服务可用率', value: '99.8%', sub: '近 24 小时', tone: 'ok' },
          { label: '平均响应延迟', value: '24ms', sub: '内网直连', tone: 'blue' },
          { label: '待处理风险', value: '0 项', sub: '安全护栏就绪', tone: 'teal' },
        ],
        action: { label: '打开首页概览', view: 'home' },
      },
      {
        type: 'chart',
        chartType: 'bar',
        title: '核心资源占用分布',
        subtitle: '实时采样占比',
        unit: '%',
        data: [
          { label: 'CPU 负载', value: 28, tone: 'blue' },
          { label: '内存占用', value: 62, tone: 'indigo' },
          { label: '磁盘使用', value: 41, tone: 'teal' },
          { label: '缓存命中', value: 78, tone: 'ok' },
        ],
      },
      {
        type: 'actions',
        title: '一键操作',
        items: [
          { label: '打开虚拟机 PVE', kind: 'navigate', view: 'pve', tone: 'blue' },
          { label: '打开安全日志', kind: 'navigate', view: 'logs', tone: 'neutral' },
          { label: '深入分析内存热点', kind: 'prompt', prompt: '请按实例明细排查内存占用最高的服务并给出优化建议', tone: 'teal' },
        ],
      },
    ]);
  }

  return [];
}
