import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { DOMParser } from 'linkedom';
import { Cookie, CookieJar, domainMatch } from 'tough-cookie';
import { Impit, Browser } from 'impit';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, 'data');
export const PLUGINS_DIR = process.env.PLUGINS_DIR || path.join(__dirname, 'plugins');
const CONFIG_PATH = path.join(DATA_DIR, 'config.json');

fs.mkdirSync(DATA_DIR, { recursive: true });
fs.mkdirSync(PLUGINS_DIR, { recursive: true });

const UA = 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Mobile Safari/537.36';

// 读取宿主机主板/硬件唯一标识，派生稳定 serverId（用于 EmbyX target_id 绑定）
function isValidHwValue(val) {
  const s = String(val || '').trim();
  if (!s || s.length < 6) return false;
  if (/^(0+|f+|none|default|to be filled|not specified|unknown|n\/a|-+)$/i.test(s.replace(/[-:\s]/g, ''))) return false;
  return true;
}

function detectHardwareId() {
  const platform = process.platform;
  try {
    if (platform === 'darwin') {
      const out = execFileSync('ioreg', ['-rd1', '-c', 'IOPlatformExpertDevice'], { encoding: 'utf8', timeout: 3000 });
      const m = out.match(/"IOPlatformUUID"\s*=\s*"([^"]+)"/);
      if (m && isValidHwValue(m[1])) return { raw: m[1].trim(), source: 'macOS IOPlatformUUID' };
    } else if (platform === 'linux') {
      const candidates = [
        ['/sys/class/dmi/id/product_uuid', 'Linux DMI product_uuid'],
        ['/sys/class/dmi/id/board_serial', 'Linux DMI board_serial'],
        ['/etc/machine-id', 'Linux machine-id'],
        ['/var/lib/dbus/machine-id', 'Linux dbus machine-id'],
      ];
      for (const [fp, label] of candidates) {
        try {
          const val = fs.readFileSync(fp, 'utf8').trim();
          if (isValidHwValue(val)) return { raw: val, source: label };
        } catch {}
      }
    } else if (platform === 'win32') {
      const out = execFileSync('wmic', ['csproduct', 'get', 'uuid'], { encoding: 'utf8', timeout: 3000 });
      const line = out.split(/\r?\n/).map((l) => l.trim()).find((l) => l && !/^uuid$/i.test(l));
      if (isValidHwValue(line)) return { raw: line, source: 'Windows SMBIOS UUID' };
    }
  } catch {}
  return null;
}

export function deriveHardwareServerId() {
  const hw = detectHardwareId();
  if (!hw) return null;
  const hash = crypto.createHash('sha256').update(`embyx-park-gateway:${hw.raw}`).digest('hex').slice(0, 32);
  return { serverId: hash };
}

// 持久化配置
function loadConfig() {
  let cfg;
  try {
    cfg = JSON.parse(fs.readFileSync(CONFIG_PATH, 'utf8'));
  } catch {
    cfg = {
      serverId: '',
      proxy: process.env.HTTPS_PROXY || process.env.HTTP_PROXY || '',
      plugins: {}, // key -> { enabled: true, file: 'key.js', sourceUrl: '' }
      persisted: {},
    };
  }
  delete cfg.serverIdSource;
  const hw = deriveHardwareServerId();
  if (hw) {
    cfg.serverId = hw.serverId;
  } else if (!/^[0-9a-f]{32}$/.test(cfg.serverId || '')) {
    cfg.serverId = crypto.randomBytes(16).toString('hex');
  }
  if (!cfg.auth || typeof cfg.auth !== 'object') {
    cfg.auth = {
      username: 'demo',
      password: '',
      token: crypto.randomBytes(16).toString('hex'),
    };
  } else {
    cfg.auth.username = String(cfg.auth.username || 'demo').trim() || 'demo';
    cfg.auth.password = cfg.auth.password == null ? '' : String(cfg.auth.password);
    if (!cfg.auth.token) cfg.auth.token = crypto.randomBytes(16).toString('hex');
  }
  cfg.serverName = String(cfg.serverName || 'EmbyX Gateway').trim() || 'EmbyX Gateway';
  if (!cfg.browser || typeof cfg.browser !== 'object') {
    cfg.browser = { userAgent: '', cookiesText: '' };
  } else {
    cfg.browser.userAgent = String(cfg.browser.userAgent || '').trim();
    cfg.browser.cookiesText = String(cfg.browser.cookiesText || '');
  }
  return cfg;
}

export const config = loadConfig();
export function saveConfig() {
  fs.writeFileSync(CONFIG_PATH, JSON.stringify(config, null, 2));
}
saveConfig();

export function updateAuth(username, password) {
  const u = String(username || '').trim();
  if (!u) throw new Error('用户名不能为空');
  const p = password == null ? '' : String(password);
  config.auth = {
    username: u,
    password: p,
    token: crypto.randomBytes(16).toString('hex'),
  };
  saveConfig();
  return config.auth;
}

const impitClients = new Map();
function getImpitClient(useProxy = true) {
  const proxyUrl = useProxy ? (config.proxy || '').trim() : '';
  const key = proxyUrl || '__direct__';
  if (!impitClients.has(key)) {
    impitClients.set(key, new Impit({
      browser: Browser.Chrome,
      proxyUrl: proxyUrl || undefined,
    }));
  }
  return impitClients.get(key);
}

const jars = new Map();
export function getCookieJar(source = '') {
  if (!jars.has(source)) jars.set(source, new CookieJar());
  return jars.get(source);
}

export async function proxyFetch(url, opts = {}) {
  const headers = { 'User-Agent': UA, ...(opts.headers || {}) };
  const fetchOpts = {
    method: opts.method || 'GET',
    headers,
    body: opts.body,
    redirect: opts.redirect || 'follow',
  };
  if (opts.signal) {
    fetchOpts.signal = opts.signal;
  } else if (opts.timeout !== 0) {
    fetchOpts.timeout = opts.timeout || 30000;
  }
  const client = getImpitClient(opts.useProxy !== false);
  return client.fetch(url, fetchOpts);
}

export function resolveGlobalCookie(targetUrl) {
  const raw = (config.browser?.cookiesText || '').trim();
  if (!raw) return '';
  let host = '';
  try { host = new URL(targetUrl).hostname.toLowerCase(); } catch { return ''; }
  const matched = [];
  for (const line of raw.split(/\r?\n/)) {
    const s = line.trim();
    if (!s || s.startsWith('#')) continue;
    const colon = s.indexOf(':');
    const eq = s.indexOf('=');
    if (colon > 0 && (eq < 0 || colon < eq)) {
      const dom = s.slice(0, colon).trim().toLowerCase().replace(/^\./, '');
      const val = s.slice(colon + 1).trim();
      if (val && (dom === '*' || host === dom || host.endsWith('.' + dom))) matched.push(val);
    } else if (eq > 0) {
      matched.push(s);
    }
  }
  return matched.join('; ');
}

export function updateBrowserConfig(userAgent, cookiesText) {
  config.browser = {
    userAgent: String(userAgent || '').trim(),
    cookiesText: String(cookiesText || '').trim(),
  };
  saveConfig();
  return config.browser;
}

// Park 原生桥实现
const native = {
  async request(o) {
    const jar = getCookieJar(o.source);
    const headers = { 'User-Agent': config.browser?.userAgent || UA, ...(o.headers || {}) };
    const jarStr = jar.getCookieStringSync(o.url);
    const manualCookie = resolveGlobalCookie(o.url);
    const combinedCookie = [jarStr, manualCookie].filter(Boolean).join('; ');
    if (combinedCookie && !headers.Cookie && !headers.cookie) {
      headers.Cookie = combinedCookie;
    }

    let res;
    try {
      res = await proxyFetch(o.url, {
        method: o.method || 'GET',
        headers,
        body: o.bodyBase64 === undefined ? o.body : Buffer.from(o.bodyBase64, 'base64'),
        redirect: o.followRedirects === false ? 'manual' : 'follow',
        timeout: o.timeout || 30000,
        useProxy: o.source ? getPluginUseProxy(o.source) : true,
      });
    } catch (err) {
      throw { code: 'NETWORK', message: `站点请求失败: ${err.message}` };
    }

    // 写入响应 Cookie
    const setCookies = typeof res.headers.getSetCookie === 'function' ? res.headers.getSetCookie() : [];
    for (const sc of setCookies) {
      try { jar.setCookieSync(sc, res.url || o.url); } catch {}
    }

    const outHeaders = {};
    res.headers.forEach((v, k) => { outHeaders[k] = v; });

    const body = o.responseType === 'base64'
      ? Buffer.from(await res.arrayBuffer()).toString('base64')
      : await res.text();

    if ((res.status === 403 || res.status === 503) && /cloudflare|cf-ray|Just a moment/i.test(body + (outHeaders.server || ''))) {
      if (outHeaders['cf-mitigated'] === 'challenge' || /Just a moment|Attention Required/i.test(body)) {
        throw { code: 'CLOUDFLARE', message: `Cloudflare 拦截：${o.url}`, url: o.url };
      }
    }
    return { status: res.status, headers: outHeaders, body, url: res.url || o.url };
  },

  async crypto(op, a) {
    switch (op) {
      case 'randomBytes':
        return Array.from(crypto.randomBytes(a.length));
      case 'digestBytes':
        return Array.from(crypto.createHash(a.algorithm).update(Buffer.from(a.bytes)).digest());
      case 'md5Hex':
        return Array.isArray(a.text)
          ? a.text.map((t) => crypto.createHash('md5').update(t, 'utf8').digest('hex'))
          : crypto.createHash('md5').update(a.text, 'utf8').digest('hex');
      case 'sha256Hex':
        return crypto.createHash('sha256').update(a.text, 'utf8').digest('hex');
      case 'hmacSha256Hex':
        return crypto.createHmac('sha256', Buffer.from(a.key, 'utf8')).update(a.text, 'utf8').digest('hex');
      case 'aesEcbDecrypt': {
        const key = Buffer.from(a.key, 'utf8');
        const decipher = crypto.createDecipheriv(`aes-${key.length * 8}-ecb`, key, null);
        decipher.setAutoPadding(false);
        let out = Buffer.concat([decipher.update(Buffer.from(a.base64, 'base64')), decipher.final()]);
        const pad = out[out.length - 1];
        if (pad > 0 && pad <= 16) out = out.subarray(0, out.length - pad);
        return out.toString('utf8');
      }
      case 'aesGcmEncrypt':
      case 'aesGcmDecrypt': {
        const encrypt = op === 'aesGcmEncrypt';
        const key = Buffer.from(a.key, 'hex');
        const iv = Buffer.from(a.iv, 'hex');
        const data = Buffer.from(encrypt ? a.plaintext : a.ciphertext, 'hex');
        const aad = a.aad ? Buffer.from(a.aad, 'hex') : Buffer.alloc(0);
        const cipher = encrypt
          ? crypto.createCipheriv(`aes-${key.length * 8}-gcm`, key, iv)
          : crypto.createDecipheriv(`aes-${key.length * 8}-gcm`, key, iv);
        cipher.setAAD(aad);
        if (encrypt) return Array.from(Buffer.concat([cipher.update(data), cipher.final(), cipher.getAuthTag()]));
        cipher.setAuthTag(data.subarray(-16));
        return Array.from(Buffer.concat([cipher.update(data.subarray(0, -16)), cipher.final()]));
      }
      case 'uuid':
        return crypto.randomUUID();
      default:
        throw { code: 'UNSUPPORTED', message: `crypto op ${op}` };
    }
  },

  async cookies(op, a) {
    const jar = getCookieJar(a.source);
    if (op === 'get') {
      const cookies = {};
      for (const c of jar.getCookiesSync(a.url)) {
        if (!Object.hasOwn(cookies, c.key)) cookies[c.key] = c.value;
      }
      return cookies;
    }
    if (op === 'set') {
      for (const [key, value] of Object.entries(a.cookies || {})) {
        jar.setCookieSync(new Cookie({ key, value: String(value), path: '/', secure: new URL(a.url).protocol === 'https:' }), a.url);
      }
      return true;
    }
    if (op === 'clear') {
      const host = new URL(a.url).hostname;
      for (const c of jar.serializeSync().cookies) {
        if (c.domain === host || (!c.hostOnly && domainMatch(host, c.domain))) {
          await jar.store.removeCookie(c.domain, c.path, c.key);
        }
      }
      return true;
    }
    return null;
  },

  persist(key, data) {
    config.persisted[key] = data;
    saveConfig();
  },

  log(key, level, message) {
    console.log(`[Park:${key}]`, typeof message === 'object' ? JSON.stringify(message) : message);
  },
};

// 初始化 Park 运行时
globalThis.DOMParser = DOMParser;
globalThis.Park = { __native: native };
vm.runInThisContext(fs.readFileSync(path.join(__dirname, 'runtime/park_runtime.js'), 'utf8'), {
  filename: 'park_runtime.js',
});
const Park = globalThis.Park;

// 已加载插件注册表: key -> { manifest, def, call, enabled, file, sourceUrl, error }
const loadedPlugins = new Map();

export async function loadPluginCode(code, filename, meta = {}) {
  Park.__pending = null;
  vm.runInThisContext(code, { filename });
  const def = Park.__pending;
  if (!def || typeof def.key !== 'string' || !def.key) {
    throw new Error('插件未通过 Park.register() 注册有效定义');
  }
  const state = config.persisted[def.key] || {};
  const manifest = await Park.setup(def.key, state);
  const call = async (method, ...args) => {
    const res = await Park.invoke(def.key, method, args);
    if (!res.ok) {
      const err = new Error(`${res.error.code}: ${res.error.message}`);
      err.code = res.error.code;
      throw err;
    }
    return res.value;
  };
  const record = {
    key: def.key,
    manifest,
    def,
    call,
    enabled: meta.enabled !== false,
    file: meta.file || `${def.key}.js`,
    sourceUrl: meta.sourceUrl || '',
    error: null,
  };
  loadedPlugins.set(def.key, record);
  return record;
}

export async function initAllPlugins() {
  const files = fs.readdirSync(PLUGINS_DIR).filter((f) => f.endsWith('.js'));
  for (const file of files) {
    const full = path.join(PLUGINS_DIR, file);
    const code = fs.readFileSync(full, 'utf8');
    try {
      const keyGuess = file.replace(/\.js$/, '');
      const meta = config.plugins[keyGuess] || {};
      const rec = await loadPluginCode(code, file, { ...meta, file });
      if (!config.plugins[rec.key]) {
        config.plugins[rec.key] = { enabled: true, file, sourceUrl: '' };
        saveConfig();
      }
      console.log(`[Gateway] Loaded plugin: ${rec.key} (${rec.manifest.name} v${rec.manifest.version}, mode=${rec.manifest.network?.mode || 'auto'})`);
    } catch (err) {
      console.error(`[Gateway] Failed to load ${file}:`, err.message);
    }
  }
}

export async function importPluginFromUrl(url) {
  const res = await proxyFetch(url, { timeout: 20000 });
  if (!res.ok) throw new Error(`下载插件失败: HTTP ${res.status}`);
  const code = await res.text();
  return importPluginFromCode(code, path.basename(new URL(url).pathname) || 'plugin.js', url);
}

export async function importPluginFromCode(code, filename = 'plugin.js', sourceUrl = '') {
  const rec = await loadPluginCode(code, filename, { enabled: true, sourceUrl });
  const targetFile = `${rec.key}.js`;
  const prev = config.plugins[rec.key] || {};
  fs.writeFileSync(path.join(PLUGINS_DIR, targetFile), code, 'utf8');
  rec.file = targetFile;
  config.plugins[rec.key] = { ...prev, enabled: prev.enabled !== undefined ? prev.enabled : true, file: targetFile, sourceUrl: sourceUrl || prev.sourceUrl || '' };
  rec.enabled = config.plugins[rec.key].enabled;
  rec.sourceUrl = config.plugins[rec.key].sourceUrl;
  saveConfig();
  return rec;
}

export async function updatePluginFromSource(key) {
  const rec = loadedPlugins.get(key);
  if (!rec) throw new Error(`插件不存在: ${key}`);
  const url = rec.sourceUrl || config.plugins[key]?.sourceUrl || '';
  if (!url) return { key, name: rec.manifest.name, status: 'skipped', reason: '无源地址' };
  const oldVersion = rec.manifest.version || '';
  const res = await proxyFetch(url, { timeout: 20000, useProxy: getPluginUseProxy(key) });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const code = await res.text();
  const prev = config.plugins[key] || {};
  const loaded = await loadPluginCode(code, `${key}.js`, { ...prev, file: `${key}.js`, sourceUrl: url });
  const newVersion = loaded.manifest.version || '';
  if (oldVersion && newVersion && oldVersion === newVersion) {
    return { key, name: loaded.manifest.name, status: 'unchanged', version: newVersion };
  }
  const targetFile = `${loaded.key}.js`;
  fs.writeFileSync(path.join(PLUGINS_DIR, targetFile), code, 'utf8');
  loaded.file = targetFile;
  config.plugins[loaded.key] = { ...prev, enabled: prev.enabled !== undefined ? prev.enabled : true, file: targetFile, sourceUrl: url };
  saveConfig();
  return { key: loaded.key, name: loaded.manifest.name, status: 'updated', oldVersion, version: newVersion };
}

export function togglePlugin(key, enabled) {
  const rec = loadedPlugins.get(key);
  if (!rec) throw new Error(`插件不存在: ${key}`);
  rec.enabled = !!enabled;
  config.plugins[key] = { ...(config.plugins[key] || {}), enabled: rec.enabled, file: rec.file, sourceUrl: rec.sourceUrl };
  saveConfig();
  return rec;
}

export function pickBestFeed(plugin) {
  const feeds = plugin?.manifest?.feeds || [];
  const saved = config.plugins[plugin.key]?.feedKey;
  if (saved && feeds.some((f) => f.key === saved)) return saved;

  const has = (k) => feeds.some((f) => f.key === k);
  // 短剧类默认 recommend 往往只有首页 5~8 部且不翻页，优先选全量可翻页栏目
  if (plugin?.manifest?.category === 'aiDrama') {
    for (const k of ['category', 'latest', 'ranking', 'popular', 'hot']) {
      if (has(k)) return k;
    }
  }
  // Pornhub 的 recommend 只有 61 条且不翻页，优先切到 categories
  if (plugin.key === 'pornhub' && has('categories')) return 'categories';
  return plugin.manifest.defaultFeed || feeds[0]?.key || 'popular';
}

export function setPluginFeed(key, feedKey) {
  const rec = loadedPlugins.get(key);
  if (!rec) throw new Error(`插件不存在: ${key}`);
  const feeds = rec.manifest.feeds || [];
  if (!feeds.some((f) => f.key === feedKey)) throw new Error(`栏目不存在: ${feedKey}`);
  config.plugins[key] = { ...(config.plugins[key] || {}), enabled: rec.enabled, file: rec.file, sourceUrl: rec.sourceUrl, feedKey };
  saveConfig();
  return feedKey;
}

export function removePlugin(key) {
  const rec = loadedPlugins.get(key);
  if (rec) {
    const full = path.join(PLUGINS_DIR, rec.file);
    if (fs.existsSync(full)) fs.unlinkSync(full);
    loadedPlugins.delete(key);
  }
  delete config.plugins[key];
  saveConfig();
}

export function getPluginUseProxy(key) {
  const saved = config.plugins[key]?.useProxy;
  if (typeof saved === 'boolean') return saved;
  const rec = loadedPlugins.get(key);
  return rec ? !!rec.manifest.network?.vpnHint : true;
}

export function setPluginProxy(key, useProxy) {
  if (config.plugins[key]) {
    config.plugins[key].useProxy = !!useProxy;
    saveConfig();
  }
}

function comparePluginName(aName, bName) {
  const isZh = (s) => /^[\u4e00-\u9fa5]/.test(String(s || '').trim());
  const az = isZh(aName);
  const bz = isZh(bName);
  if (az !== bz) return az ? -1 : 1;
  return az
    ? aName.localeCompare(bName, 'zh-Hans-CN', { numeric: true, sensitivity: 'base' })
    : aName.localeCompare(bName, 'en', { numeric: true, sensitivity: 'base' });
}

export function listPlugins() {
  return [...loadedPlugins.values()]
    .map((p) => ({
      key: p.key,
      name: p.manifest.name,
      version: p.manifest.version,
      type: p.manifest.type,
      category: p.manifest.category,
      description: p.manifest.description || '',
      networkMode: p.manifest.network?.mode || 'auto',
      vpnHint: !!p.manifest.network?.vpnHint,
      useProxy: getPluginUseProxy(p.key),
      feeds: p.manifest.feeds || [],
      defaultFeed: p.manifest.defaultFeed || '',
      activeFeed: pickBestFeed(p),
      enabled: p.enabled,
      sourceUrl: p.sourceUrl,
    }))
    .sort((a, b) => comparePluginName(a.name, b.name));
}

export function getEnabledPlugins() {
  return [...loadedPlugins.values()]
    .filter((p) => p.enabled)
    .sort((a, b) => comparePluginName(a.manifest.name, b.manifest.name));
}

export function getPlugin(key) {
  return loadedPlugins.get(key) || null;
}

// 解密 AES-CBC 封面图片（如 drama91）
export function decryptImageBuffer(buf, imageDecrypt) {
  if (!imageDecrypt || imageDecrypt.type !== 'aes-cbc') return buf;
  try {
    // 若已是明文图片魔数则直接返回
    if ((buf[0] === 0xff && buf[1] === 0xd8) || (buf[0] === 0x89 && buf[1] === 0x50) || (buf[0] === 0x52 && buf[1] === 0x49)) {
      return buf;
    }
    const key = Buffer.from(imageDecrypt.key, 'utf8');
    const iv = Buffer.from(imageDecrypt.iv, 'utf8');
    const decipher = crypto.createDecipheriv(`aes-${key.length * 8}-cbc`, key, iv);
    return Buffer.concat([decipher.update(buf), decipher.final()]);
  } catch {
    return buf;
  }
}
