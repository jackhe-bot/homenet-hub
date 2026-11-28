import { isIP } from 'node:net';
import { normalizeSourceUrl } from './rule-templates.mjs';

const MAX_BYTES = 1024 * 1024;
const CLASSICAL_TYPES = new Set(['DOMAIN', 'DOMAIN-SUFFIX', 'DOMAIN-KEYWORD', 'DOMAIN-WILDCARD', 'DOMAIN-REGEX', 'IP-CIDR', 'IP-CIDR6', 'IP-ASN', 'GEOIP', 'GEOSITE', 'PROCESS-NAME', 'PROCESS-PATH', 'DST-PORT', 'SRC-PORT', 'NETWORK']);
const fail = (message) => Object.assign(new Error(message), { statusCode: 400 });

export function inspectRuleSource(text, source) {
  if (/^\s*(?:<!doctype|<html|\{|\[)/i.test(text)) throw fail('规则源返回了网页或接口内容，不是规则文件');
  let lines = text.replace(/^\uFEFF/, '').split(/\r?\n/).map((line) => line.trim()).filter((line) => line && !line.startsWith('#'));
  if (source.format === 'yaml') {
    if (lines.shift() !== 'payload:') throw fail('YAML 规则源必须包含 payload 列表');
    lines = lines.map((line) => {
      if (!line.startsWith('- ')) throw fail('YAML 规则源包含不支持的列表格式');
      const value = line.slice(2).trim();
      if (value.startsWith('"')) { try { return JSON.parse(value); } catch { throw fail('规则源包含无效的 YAML 字符串'); } }
      return value.startsWith("'") && value.endsWith("'") ? value.slice(1, -1).replace(/''/g, "'") : value;
    });
  }
  if (!lines.length) throw fail('规则源为空，未找到有效规则');
  for (const line of lines) {
    if (source.behavior === 'classical') {
      const parts = line.split(',');
      if (!CLASSICAL_TYPES.has(parts[0]) || !parts[1]) throw fail('规则源包含不支持或无效的 Clash 规则');
      if (['IP-CIDR', 'IP-CIDR6'].includes(parts[0])) validateCidr(parts[1]);
    } else if (source.behavior === 'ipcidr') validateCidr(line);
    else if (!/^[a-z0-9_+*.-]+$/i.test(line)) throw fail('域名规则源包含无效域名');
  }
  return { ruleCount: lines.length, checkedAt: new Date().toISOString() };
}

function validateCidr(value) {
  const [ip, mask, extra] = value.split('/'), version = isIP(ip), bits = Number(mask);
  if (extra !== undefined || !version || !/^\d+$/.test(mask || '') || bits < 0 || bits > (version === 4 ? 32 : 128)) throw fail('规则源包含无效 IP 网段');
}

export async function validateRuleSources(sources, fetcher = fetch) {
  return Promise.all(sources.map(async (source) => {
    let url = normalizeSourceUrl(source.url), response;
    const signal = AbortSignal.timeout(10000);
    try {
      for (let redirect = 0; redirect <= 3; redirect++) {
        response = await fetcher(url, { redirect: 'manual', signal });
        if (![301,302,303,307,308].includes(response.status)) break;
        if (redirect === 3) throw fail('规则源重定向次数过多');
        url = normalizeSourceUrl(new URL(response.headers.get('location'), url).href);
      }
      if (!response.ok) throw fail(`规则源下载失败（HTTP ${response.status}）`);
      if (Number(response.headers.get('content-length')) > MAX_BYTES) throw fail('规则源超过 1 MB，请使用更精简的规则文件');
      const reader = response.body.getReader(), chunks = []; let size = 0;
      while (true) {
        const { done, value } = await reader.read(); if (done) break;
        size += value.length;
        if (size > MAX_BYTES) { await reader.cancel(); throw fail('规则源超过 1 MB'); }
        chunks.push(Buffer.from(value));
      }
      const text = new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks));
      return { ...source, url, ...inspectRuleSource(text, source) };
    } catch (error) {
      if (error.statusCode) throw error;
      throw fail('规则源暂时无法下载或内容不是 UTF-8 文本，请检查链接后重试');
    }
  }));
}
