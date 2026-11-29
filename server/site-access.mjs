import { createHash } from 'node:crypto';
import { isValidHttpUrl } from './http-utils.mjs';

export const siteError = (message, statusCode = 400) => Object.assign(new Error(message), { statusCode });
export function siteRevision(rules) {
  const keys = ['id', 'name', 'domain', 'listener', 'target', 'certificateId', 'groupId', 'enabled', 'httpsRedirect', 'preserveHost'];
  return createHash('sha256').update(JSON.stringify([...rules].sort((a, b) => a.listener.localeCompare(b.listener)).map((r) => keys.map((k) => r[k])))).digest('hex');
}
export function describeSite(rules) {
  const pub = rules.find((r) => r.listener === 'default');
  const lan = rules.find((r) => r.listener === 'home');
  const base = pub || lan;
  if (!base) return null;
  return { domain: base.domain, name: base.name, target: base.target, groupId: base.groupId, certificateId: base.certificateId,
    publicEnabled: pub?.enabled === true, lanEnabled: lan?.enabled === true, revision: siteRevision(rules),
    splitTargets: Boolean(pub && lan && pub.target !== lan.target), publicRule: pub || null, lanRule: lan || null };
}
export function validateSitePatch(input, create = false) {
  const out = {};
  for (const key of ['publicEnabled', 'lanEnabled']) {
    if (input[key] !== undefined) {
      if (typeof input[key] !== 'boolean') throw siteError('访问开关必须为布尔值');
      out[key] = input[key];
    } else if (create) out[key] = key === 'lanEnabled';
  }
  for (const key of ['name', 'groupId', 'certificateId', 'target']) if (input[key] !== undefined) {
    if (typeof input[key] !== 'string' || input[key].length > (key === 'target' ? 2048 : 200) || /[\x00-\x1f\x7f]/.test(input[key])) throw siteError('站点字段格式不正确');
    out[key] = input[key].trim();
  }
  if (out.target !== undefined && !isValidHttpUrl(out.target, { allowEmpty: false })) throw siteError('服务地址需填写有效的 http:// 或 https:// URL');
  return out;
}
