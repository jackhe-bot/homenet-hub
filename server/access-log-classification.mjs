// Keep optional-resource misses and normal protocol-upgrade disconnects out of anomalies;
// the original access log stays intact.

export const BENIGN_404_PATHS = new Set([
  '/favicon.ico',
  '/robots.txt',
  '/sitemap.xml',
  '/-/metrics',
  '/machine/ping-response',
]);

export function isNormalUpgradeDisconnect(item = {}) {
  return Number(item.statusCode) === 101;
}

export function isBenignProbe404(item = {}) {
  if (Number(item.statusCode) !== 404 || item.viaWaf) return false;
  const method = String(item.method || 'GET').trim().toUpperCase();
  if (method !== 'GET' && method !== 'HEAD') return false;
  const pathname = String(item.path || '').split('?')[0].trim().toLowerCase();
  if (!BENIGN_404_PATHS.has(pathname)) return false;
  const error = String(item.error || '').trim();
  return !error || /^(?:上游返回\s*)?(?:HTTP\s*)?404(?:\s+Not Found)?$/i.test(error);
}

export function isExpectedMissingFavicon(item = {}) {
  return isBenignProbe404(item);
}

export function isIgnorableAccessLogAnomaly(item = {}) {
  return isNormalUpgradeDisconnect(item) || isBenignProbe404(item);
}
