import { readJsonBody, sendJson, sendError } from '../http-utils.mjs';
import crypto from 'node:crypto';
import fs from 'node:fs';

const catalog = JSON.parse(
  fs.readFileSync(new URL('../../public/portal-icons/catalog.json', import.meta.url), 'utf8').replace(/^\uFEFF/, '')
);
const stableId = (value) => crypto.createHash('sha256').update(value).digest('hex').slice(0, 20);

function isValidIconPath(icon) {
  if (!icon) return true;
  if (/^\/portal-icons\/[a-z0-9-]+\.(png|svg|webp)$/i.test(icon)) return true;
  if (icon.startsWith('/i/') && icon.length > 3 && icon.length <= 256) {
    const slugPart = icon.slice(3);
    if (slugPart.includes('/') || slugPart.includes('\\') || slugPart.includes('..') || /[\x00-\x1f\x7f\s]/.test(slugPart)) {
      return false;
    }
    try {
      const decoded = decodeURIComponent(slugPart);
      if (!decoded || decoded.includes('/') || decoded.includes('\\') || decoded.includes('..')) return false;
      return true;
    } catch {
      return false;
    }
  }
  if (icon.startsWith('/icons/') && icon.length > 7 && icon.length <= 512) {
    const relPart = icon.slice(7);
    if (
      !relPart ||
      relPart.includes('\\') ||
      relPart.includes('..') ||
      relPart.includes('//') ||
      /[\x00-\x1f\x7f\s]/.test(relPart)
    ) {
      return false;
    }
    try {
      const decoded = decodeURIComponent(relPart);
      if (
        !decoded ||
        decoded.includes('\\') ||
        decoded.includes('..') ||
        decoded.includes('//') ||
        /[\x00-\x1f\x7f]/.test(decoded)
      ) {
        return false;
      }
      const segments = decoded.split('/');
      if (segments.some((seg) => !seg || seg === '.' || seg === '..')) {
        return false;
      }
      return true;
    } catch {
      return false;
    }
  }
  return false;
}

export function portalFromRules(overview) {
  const result = structuredClone(EMPTY_PORTAL);
  for (const p of overview?.pairedDomains || []) {
    if (!p.domain || p.domain.includes('*')) continue;
    const name = String(p.defaultRule?.name || p.homeRule?.name || p.domain).slice(0, 80);
    const groupName = String(p.groupName || '常用服务').trim().slice(0, 40) || '常用服务';
    let group = result.groups.find((g) => g.name === groupName);
    if (!group) {
      if (result.groups.length >= 30) group = result.groups[0];
      else {
        group = { id: 'g-' + stableId(groupName), name: groupName };
        result.groups.push(group);
      }
    }
    const item = {
      id: 's-' + stableId(p.domain),
      name,
      href: `https://${p.domain}`,
      groupId: group.id,
      pinned: true,
      icon: catalog.find((i) => name.toLowerCase().includes(i.name.toLowerCase()))?.icon || '',
    };
    try {
      validatePortal({ ...result, services: [...result.services, item] });
      result.services.push(item);
    } catch {
      /* Unsupported or duplicate rules remain in the original management view. */
    }
    if (result.services.length >= 300) break;
  }
  return result;
}

export const EMPTY_PORTAL = { revision: 0, groups: [{ id: 'default', name: '常用服务' }], services: [] };

export function validatePortal(input) {
  if (
    !input ||
    !Number.isInteger(input.revision) ||
    input.revision < 0 ||
    !Array.isArray(input.groups) ||
    !Array.isArray(input.services)
  ) {
    throw new Error('门户配置格式不正确');
  }
  if (!input.groups.length || input.groups.length > 30 || input.services.length > 300) {
    throw new Error('分组应为 1–30 个，服务最多 300 项');
  }
  const ids = new Set();
  const names = new Set();
  const groups = input.groups.map((g) => {
    if (
      !g ||
      typeof g.id !== 'string' ||
      !/^[\w-]{1,80}$/.test(g.id) ||
      ids.has(g.id) ||
      typeof g.name !== 'string' ||
      !g.name.trim() ||
      g.name.length > 40 ||
      names.has(g.name.trim())
    ) {
      throw new Error('分组名称或标识重复、为空或过长');
    }
    ids.add(g.id);
    names.add(g.name.trim());
    return { id: g.id, name: g.name.trim() };
  });
  const serviceIds = new Set();
  const services = input.services.map((s) => {
    if (
      !s ||
      typeof s.id !== 'string' ||
      !/^[\w-]{1,80}$/.test(s.id) ||
      serviceIds.has(s.id) ||
      typeof s.name !== 'string' ||
      !s.name.trim() ||
      s.name.length > 80 ||
      !ids.has(s.groupId)
    ) {
      throw new Error('服务名称、标识或所属分组不正确');
    }
    let url;
    try {
      url = new URL(s.href);
    } catch {
      throw new Error('请输入完整的 http(s) 服务地址');
    }
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || String(s.href).length > 2048) {
      throw new Error('服务地址仅支持不含账号密码的 http(s) 链接');
    }
    const icon = String(s.icon || '');
    if (!isValidIconPath(icon)) {
      throw new Error('请选择内置或 IconHub 图标库中的图标');
    }
    const description = typeof s.description === 'string' ? s.description.trim().slice(0, 120) : '';
    serviceIds.add(s.id);
    return {
      id: s.id,
      name: s.name.trim(),
      href: url.href,
      groupId: s.groupId,
      icon,
      pinned: s.pinned === true,
      ...(description ? { description } : {}),
    };
  });
  return { revision: input.revision, groups, services };
}

export async function handlePortalRoutes({ req, res, pathname, db, user, openlucky }) {
  if (pathname !== '/api/portal') return false;
  if (!user) return sendError(res, 401, 'Authentication required');
  db.db.exec('CREATE TABLE IF NOT EXISTS portal_config (id INTEGER PRIMARY KEY CHECK(id=1), revision INTEGER NOT NULL, body TEXT NOT NULL)');
  const read = () => {
    const row = db.db.prepare('SELECT revision, body FROM portal_config WHERE id=1').get();
    return row ? { ...JSON.parse(row.body), revision: row.revision } : structuredClone(EMPTY_PORTAL);
  };
  if (req.method === 'GET') {
    const saved = read();
    if (saved.revision === 0 && openlucky) {
      try {
        const source = await openlucky.getOverview();
        if (source.status === 'error') throw new Error('source unavailable');
        return sendJson(res, 200, portalFromRules(source));
      } catch {
        return sendJson(res, 200, { ...saved, sourceWarning: '暂时无法读取反代服务。可稍后刷新，或手动添加入口。' });
      }
    }
    return sendJson(res, 200, saved);
  }
  if (req.method !== 'PUT') return sendError(res, 405, 'Method not allowed');
  let next;
  try {
    next = validatePortal(await readJsonBody(req));
  } catch (e) {
    return sendError(res, 400, e.message);
  }
  db.db.exec('BEGIN IMMEDIATE');
  try {
    const current = read();
    if (current.revision !== next.revision) {
      db.db.exec('ROLLBACK');
      return sendError(res, 409, '配置已在其他页面更新，请刷新后重试');
    }
    next.revision++;
    db.db
      .prepare('INSERT INTO portal_config(id,revision,body) VALUES(1,?,?) ON CONFLICT(id) DO UPDATE SET revision=excluded.revision,body=excluded.body')
      .run(next.revision, JSON.stringify(next));
    db.db.exec('COMMIT');
  } catch (e) {
    db.db.exec('ROLLBACK');
    throw e;
  }
  return sendJson(res, 200, next);
}
