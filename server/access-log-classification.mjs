// Keep optional-resource misses out of anomalies; the original access log stays intact.
export function isExpectedMissingFavicon(item = {}) {
  if (Number(item.statusCode) !== 404 || item.viaWaf) return false;
  const method = String(item.method || 'GET').trim().toUpperCase();
  if (method !== 'GET' && method !== 'HEAD') return false;
  if (String(item.path || '').split('?')[0] !== '/favicon.ico') return false;
  const error = String(item.error || '').trim();
  return !error || /^(?:上游返回\s*)?(?:HTTP\s*)?404(?:\s+Not Found)?$/i.test(error);
}
