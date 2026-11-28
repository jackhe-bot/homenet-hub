import { isIP } from 'node:net';
import { domainToASCII } from 'node:url';
import { normalizeManualRules, formatManualRule, referencedRuleProviders } from '../public/js/manual-rule-model.js';

export const BUILTIN_RULE_TEMPLATES = [
  { id: 'standard', name: '标准分流', description: '内网直连、广告过滤、国内直连，国外服务走代理。兼容站点默认直连域名。', baseTemplate: 'standard', builtin: true },
  { id: 'minimal', name: '极简分流', description: '内网和国内直连，其余走代理，不加载广告规则集。兼容站点默认直连域名。', baseTemplate: 'minimal', builtin: true },
];

export const PRIVATE_DIRECT_CIDRS = [
  '127.0.0.0/8', '10.0.0.0/8', '172.16.0.0/12', '192.168.0.0/16',
  '100.64.0.0/10', '169.254.0.0/16', '::1/128', 'fc00::/7', 'fe80::/10',
];

function invalid(message, statusCode = 400) {
  return Object.assign(new Error(message), { statusCode });
}

function list(value, field) {
  if (!Array.isArray(value) || value.length > 200) throw invalid(`${field} 应为不超过 200 条的列表`);
  return value.map((item) => String(item).trim()).filter(Boolean);
}

export function normalizeRuleTemplate(input = {}) {
  const name = String(input.name || '').trim();
  const description = String(input.description || '').trim();
  if (!name || name.length > 80 || /[\x00-\x1f\x7f]/.test(name)) throw invalid('请输入 1–80 字的模板名称');
  if (description.length > 500) throw invalid('模板说明不能超过 500 字');
  const baseTemplate = input.baseTemplate ?? 'standard';
  if (!['standard', 'minimal'].includes(baseTemplate)) throw invalid('请选择标准分流或极简分流');
  const directDomains = [...new Set(list(input.directDomains ?? [], '直连域名').map((raw) => {
    const domain = domainToASCII(raw.toLowerCase().replace(/^(?:\*|\+)\./, '').replace(/\.$/, ''));
    if (!domain || domain.length > 253 || !domain.split('.').every((label) => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label))) {
      throw invalid(`域名格式不正确：${raw.slice(0, 60)}`);
    }
    return domain;
  }))];
  const directCidrs = [...new Set(list(input.directCidrs ?? [], '直连网段').map((raw) => {
    const parts = raw.split('/');
    const version = isIP(parts[0]);
    const bits = Number(parts[1]);
    if (parts.length !== 2 || !version || !/^\d{1,3}$/.test(parts[1]) || bits < 0 || bits > (version === 4 ? 32 : 128)) {
      throw invalid(`网段格式不正确：${raw.slice(0, 60)}`);
    }
    return `${parts[0].toLowerCase()}/${bits}`;
  }))];
  const groupIds = [...new Set(list(input.groupIds ?? [], '规则分组').map((id) => {
    if (!/^grp_[a-z0-9_-]{1,80}$/i.test(id)) throw invalid('规则分组标识不正确');
    return id;
  }))];
  return { name, description, baseTemplate, directDomains, directCidrs, groupIds };
}

export function normalizeSourceUrl(value) {
  let url;
  try { url = new URL(String(value || '').trim()); } catch { throw invalid('请输入有效的 GitHub 规则源 HTTPS 链接'); }
  if (url.protocol !== 'https:' || url.username || url.password || (url.port && url.port !== '443')) throw invalid('规则源仅支持无登录凭据的 HTTPS 链接');
  if (url.hostname === 'github.com') {
    const parts = url.pathname.split('/').filter(Boolean);
    if (parts[2] !== 'blob' || parts.length < 5) throw invalid('请填写 GitHub 文件链接，而不是仓库或目录链接');
    parts.splice(2, 1); url = new URL('https://raw.githubusercontent.com/' + parts.join('/'));
  }
  if (!['raw.githubusercontent.com', 'cdn.jsdelivr.net', 'fastly.jsdelivr.net', 'gcore.jsdelivr.net'].includes(url.hostname)) throw invalid('规则源须来自 GitHub Raw 或 jsDelivr 的 GitHub 镜像');
  if (url.hostname !== 'raw.githubusercontent.com' && !url.pathname.startsWith('/gh/')) throw invalid('jsDelivr 链接须指向 GitHub 文件（/gh/）');
  url.hash = '';
  return url.href;
}

export function normalizeRuleGroup(input = {}) {
  const kind = input.kind || 'direct';
  if (!['direct', 'remote', 'manual'].includes(kind)) throw invalid('请选择直连、GitHub 来源或手动规则分组');
  const common = normalizeRuleTemplate(input);
  const remoteSources = kind === 'remote' ? listSources(input.remoteSources) : [];
  let manualRules = [];
  if (kind === 'manual') { try { manualRules = normalizeManualRules(input.manualRules); } catch (error) { throw invalid(error.message); } }
  if (kind === 'direct' && !common.directDomains.length && !common.directCidrs.length) throw invalid('请至少填写一个直连域名或网段');
  return { name: common.name, description: common.description, kind,
    directDomains: kind === 'direct' ? common.directDomains : [],
    directCidrs: kind === 'direct' ? common.directCidrs : [], remoteSources, manualRules };
}

function listSources(value) {
  if (!Array.isArray(value) || !value.length || value.length > 20) throw invalid('请添加 1–20 个有效规则源');
  const seen = new Set();
  return value.map((source) => {
    const url = normalizeSourceUrl(source.url), action = source.action || 'DIRECT';
    const behavior = source.behavior || 'classical', format = source.format || 'text';
    if (!['DIRECT', 'PROXY', 'REJECT'].includes(action) || !['classical', 'domain', 'ipcidr'].includes(behavior) || !['text', 'yaml'].includes(format)) throw invalid('规则源的策略或格式不正确');
    if (seen.has(url)) throw invalid('同一分组内不需要重复添加相同规则源');
    seen.add(url);
    return { name: String(source.name || 'GitHub 规则').trim().slice(0, 80), url, action, behavior, format };
  });
}

export function composeTemplateGroups(template, groups = []) {
  const selected = (template.groupIds || []).map((id) => {
    const group = groups.find((item) => item.id === id);
    if (!group) throw invalid('模板中的规则分组不存在，请重新选择');
    return group;
  });
  const sources = selected.flatMap((group) => (group.remoteSources || []).map((source, index) => ({ ...source, providerName: `${group.id}_${index}` })));
  const seen = new Map();
  const remoteSources = sources.filter((source) => {
    const key = `${source.url}|${source.behavior}|${source.format}`;
    if (seen.has(key) && seen.get(key) !== source.action) throw invalid('多个分组对同一规则源设置了不同策略，请先统一');
    if (seen.has(key)) return false;
    seen.set(key, source.action); return true;
  });
  let manualRules = selected.flatMap((group) => group.manualRules || []);
  if (manualRules.length) {
    const seenRules = new Set();
    manualRules = manualRules.filter(rule => { const key = rule.position + ':' + formatManualRule(rule); if (seenRules.has(key)) return false; seenRules.add(key); return true; });
    const matches = manualRules.filter(rule => rule.type === 'MATCH');
    if (matches.length > 1) throw invalid('多个分组设置了不同的 MATCH 兜底策略，请仅保留一个');
    // MATCH is the template's final fallback even when its group was chosen first.
    manualRules = [...manualRules.filter(rule => rule.type !== 'MATCH'), ...matches];
    try { manualRules = normalizeManualRules(manualRules); } catch (error) { throw invalid(error.message); }
    const providers = new Set(remoteSources.map(source => source.providerName));
    for (const rule of manualRules) for (const name of referencedRuleProviders(rule)) if (!providers.has(name)) throw invalid(`手动规则引用了未选择的规则源：${name}，请将对应 GitHub 分组加入模板`);
  }
  return { ...template, groups: selected.map(({ id, name, kind }) => ({ id, name, kind })),
    directDomains: [...new Set([...(template.directDomains || []), ...selected.flatMap((g) => g.directDomains || [])])],
    directCidrs: [...new Set([...(template.directCidrs || []), ...selected.flatMap((g) => g.directCidrs || [])])], remoteSources, manualRules };
}

export function resolveRuleTemplate(subscription, settings = {}, templates = []) {
  const id = subscription.ruleTemplate || 'standard';
  const builtin = BUILTIN_RULE_TEMPLATES.find((item) => item.id === id);
  if (builtin) return { ...builtin, directDomains: settings.customDirectDomains || [], directCidrs: [] };
  const template = templates.find((item) => item.id === id && !item.builtin);
  if (!template) throw invalid('订阅引用的规则模板不存在，请重新选择模板');
  return template;
}
