import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
export const ROOT_DIR = path.resolve(__dirname, '..');

function parseDotEnvFile(envPath) {
  const result = {};
  if (!fs.existsSync(envPath)) return result;
  const content = fs.readFileSync(envPath, 'utf8');
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const eqIndex = line.indexOf('=');
    if (eqIndex <= 0) continue;
    const key = line.slice(0, eqIndex).trim();
    let val = line.slice(eqIndex + 1).trim();
    if (
      (val.startsWith('"') && val.endsWith('"')) ||
      (val.startsWith("'") && val.endsWith("'"))
    ) {
      val = val.slice(1, -1);
    }
    if (key) result[key] = val;
  }
  return result;
}

function parseBool(value, fallback = false) {
  if (value === undefined || value === null || value === '') return fallback;
  const normalized = String(value).trim().toLowerCase();
  if (['1', 'true', 'yes', 'on'].includes(normalized)) return true;
  if (['0', 'false', 'no', 'off'].includes(normalized)) return false;
  return fallback;
}

function parseIntSafe(value, fallback) {
  const n = Number.parseInt(String(value ?? ''), 10);
  return Number.isFinite(n) ? n : fallback;
}

function parseCsv(value) {
  if (!value) return [];
  return String(value)
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean);
}

function readSecretFromFile(filePath) {
  if (!filePath) return '';
  try {
    if (fs.existsSync(filePath)) {
      return fs.readFileSync(filePath, 'utf8').trim();
    }
  } catch {
    return '';
  }
  return '';
}

export function loadConfig(overrides = {}) {
  const envFileVars = overrides.skipDotEnv ? {} : parseDotEnvFile(path.join(ROOT_DIR, '.env'));
  const merged = {
    ...envFileVars,
    ...process.env,
    ...(overrides.env || {}),
  };

  const get = (key, fallback = '') => {
    if (overrides[key] !== undefined) return overrides[key];
    return merged[key] !== undefined ? merged[key] : fallback;
  };

  const host = String(get('HOST', '0.0.0.0')).trim() || '0.0.0.0';
  const port = parseIntSafe(get('PORT', '8787'), 8787);
  const rawDataDir = String(get('DATA_DIR', './data')).trim() || './data';
  const dataDir = path.isAbsolute(rawDataDir)
    ? rawDataDir
    : path.resolve(ROOT_DIR, rawDataDir);

  const headscaleApiKeyFile = String(get('HEADSCALE_API_KEY_FILE', '')).trim();
  const headscaleApiKey =
    readSecretFromFile(headscaleApiKeyFile) ||
    String(get('HEADSCALE_API_KEY', '')).trim();

  const oidcIssuer = String(get('OIDC_ISSUER', '') || get('OIDC_ISSUER_URL', ''))
    .trim()
    .replace(/\/+$/, '');
  const oidcClientId = String(get('OIDC_CLIENT_ID', '')).trim();
  const oidcClientSecret = String(get('OIDC_CLIENT_SECRET', '')).trim();
  const oidcRedirectUri = String(get('OIDC_REDIRECT_URI', '')).trim();
  const oidcEnabledRaw = get('OIDC_ENABLED', '');
  const demoMode = parseBool(get('DEMO_MODE', 'false'), false);
  const oidcEnabled =
    oidcEnabledRaw !== ''
      ? parseBool(oidcEnabledRaw, false) && (Boolean(oidcIssuer && oidcClientId) || demoMode)
      : Boolean(oidcIssuer && oidcClientId);

  return {
    appName: 'HomeNet Hub',
    version: '1.0.0',
    rootDir: ROOT_DIR,
    publicDir: path.join(ROOT_DIR, 'public'),
    host,
    port,
    dataDir,
    dbPath: path.join(dataDir, 'homenet-hub.sqlite'),
    baseUrl: String(get('BASE_URL', '')).trim().replace(/\/+$/, ''),
    demoMode,

    adminUsername: String(get('ADMIN_USERNAME', '')).trim(),
    adminPassword: String(get('ADMIN_PASSWORD', '')),
    adminToken: String(get('ADMIN_TOKEN', '')).trim(),
    sessionTtlHours: Math.max(1, parseIntSafe(get('SESSION_TTL_HOURS', '168'), 168)),

    oidc: {
      enabled: oidcEnabled,
      issuer: oidcIssuer,
      clientId: oidcClientId,
      clientSecret: oidcClientSecret,
      redirectUri: oidcRedirectUri,
      providerName: String(get('OIDC_PROVIDER_NAME', 'SSO')).trim() || 'SSO',
      scopes: String(get('OIDC_SCOPES', 'openid profile email')).trim() || 'openid profile email',
      allowedUsers: parseCsv(get('OIDC_ALLOWED_USERS', '')).map((s) => s.toLowerCase()),
    },

    trustedProxy: {
      header: String(get('TRUSTED_PROXY_HEADER', '')).trim().toLowerCase(),
      ips: parseCsv(get('TRUSTED_PROXY_IPS', '')),
    },

    headscale: {
      url: String(get('HEADSCALE_URL', '')).trim().replace(/\/+$/, ''),
      controlUrl: String(get('HEADSCALE_CONTROL_URL', '')).trim().replace(/\/+$/, ''),
      apiKey: headscaleApiKey,
      apiKeyFile: headscaleApiKeyFile,
      headplanePublicUrl: String(get('HEADPLANE_PUBLIC_URL', '')).trim().replace(/\/+$/, ''),
    },

    openlucky: {
      url: String(get('OPENLUCKY_URL', '')).trim().replace(/\/+$/, ''),
      username: String(get('OPENLUCKY_USERNAME', '')).trim(),
      password: String(get('OPENLUCKY_PASSWORD', '')),
      publicUrl: String(get('OPENLUCKY_PUBLIC_URL', '')).trim().replace(/\/+$/, ''),
      lanAuthHeader:
        String(get('OPENLUCKY_LAN_AUTH_HEADER', 'X-Lan-Auth-Bypass')).trim() ||
        'X-Lan-Auth-Bypass',
    },

    webhookSecret: String(get('WEBHOOK_SECRET', '')).trim(),
    probeIntervalMin: Math.max(0, parseIntSafe(get('PROBE_INTERVAL_MIN', '15'), 15)),
    enableScheduler: parseBool(get('ENABLE_SCHEDULER', 'true'), true),
  };
}
