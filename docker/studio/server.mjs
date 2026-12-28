import http from 'node:http';
import { loginAndFetchLibraries, listModelsWithAI, readOpenListMetaJson, writeOpenListMetaJson } from './ai-sidecar.mjs';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { Readable } from 'node:stream';
import { fileURLToPath } from 'node:url';
import {
  config,
  saveConfig,
  updateAuth,
  proxyFetch,
  initAllPlugins,
  importPluginFromUrl,
  importPluginFromCode,
  updatePluginFromSource,
  togglePlugin,
  setPluginFeed,
  getPluginUseProxy,
  setPluginProxy,
  updateBrowserConfig,
  resolveGlobalCookie,
  pickBestFeed,
  removePlugin,
  listPlugins,
  getEnabledPlugins,
  getPlugin,
  decryptImageBuffer,
} from './park-host.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT || 8091);
const HOST = process.env.HOST || '0.0.0.0';
const ADMIN_PASSWORD = String(process.env.ADMIN_PASSWORD || '');
const adminSessions = new Set();
const gatewayLogs = [];
const streamLogSeen = new Map();

function addLog(level, tag, msg) {
  gatewayLogs.unshift({
    ts: new Date().toISOString(),
    level,
    tag,
    msg: String(msg || ''),
  });
  if (gatewayLogs.length > 300) gatewayLogs.length = 300;
}

function routeMode(key) {
  return key && getPluginUseProxy(key) && config.proxy ? '代理' : '直连';
}

function parseCookies(req) {
  const raw = req.headers.cookie || '';
  const out = {};
  for (const part of raw.split(';')) {
    const idx = part.indexOf('=');
    if (idx > 0) out[part.slice(0, idx).trim()] = decodeURIComponent(part.slice(idx + 1).trim());
  }
  return out;
}

function safeEqual(a, b) {
  const ba = Buffer.from(String(a));
  const bb = Buffer.from(String(b));
  if (ba.length !== bb.length) return false;
  return crypto.timingSafeEqual(ba, bb);
}

function isAdminAuthorized(req) {
  if (!ADMIN_PASSWORD) return true;
  const sid = parseCookies(req).embyx_admin_sid;
  if (sid && adminSessions.has(sid)) return true;
  const hdr = req.headers['x-admin-password'];
  if (hdr && safeEqual(hdr, ADMIN_PASSWORD)) return true;
  return false;
}

// 内存缓存：列表分页缓存、平铺短剧分集缓存、条目缓存、详情缓存、视频流缓存、封面缓存、并发去重
const feedCache = new Map(); // cacheKey -> { items: [], page: 0, hasNext: true, ts: number }
const flatDramaCache = new Map(); // cacheKey -> { episodes: [], dramas: [], expandedCount: 0, feedPage: 0, feedHasNext: true, cursor, ts }
const itemCache = new Map(); // embyId -> { pluginKey, rawId, chapterId?, title, seriesName?, cover, duration, url, overview, tags?, indexNumber? }
const detailCache = new Map(); // `${pluginKey}:${rawId}` -> { detail, ts }
const streamCache = new Map(); // embyId -> { url, headers, format, ts }
const imageCache = new Map(); // coverUrl -> { buf, ct, ts } (上限 200 条)
const inflight = new Map(); // key -> Promise
const favorites = new Set();
const testResults = new Map(); // key -> { status: 'ok'|'partial'|'fail', message: string, ts: number }
const pluginFormatHint = new Map(); // pluginKey -> 'hls' | 'mp4'

function dedup(key, fn) {
  if (inflight.has(key)) return inflight.get(key);
  const p = Promise.resolve().then(fn).finally(() => inflight.delete(key));
  inflight.set(key, p);
  return p;
}

function setImageCache(url, buf, ct) {
  if (imageCache.size >= 200) {
    const firstKey = imageCache.keys().next().value;
    if (firstKey) imageCache.delete(firstKey);
  }
  imageCache.set(url, { buf, ct, ts: Date.now() });
}

function clearAllCaches() {
  feedCache.clear();
  flatDramaCache.clear();
  detailCache.clear();
  streamCache.clear();
  imageCache.clear();
}

function getCacheStats() {
  return {
    feeds: feedCache.size + flatDramaCache.size,
    details: detailCache.size,
    streams: streamCache.size,
    images: imageCache.size,
  };
}

function guessPluginContainer(pluginKey) {
  if (pluginFormatHint.has(pluginKey)) return pluginFormatHint.get(pluginKey);
  const pl = getPlugin(pluginKey);
  if (pl?.manifest?.category === 'aiDrama' || ['rouvideo', 'shorties', 'soop_shortvideo', 'swag_shortvideo'].includes(pluginKey)) {
    return 'hls';
  }
  return 'mp4';
}

function isDramaPlugin(plugin) {
  return plugin?.manifest?.category === 'aiDrama';
}

function makeEmbyId(pluginKey, rawId) {
  const encoded = Buffer.from(String(rawId), 'utf8').toString('base64url');
  return `pk.${pluginKey}.${encoded}`;
}

function makeSeriesId(pluginKey, rawId) {
  const encoded = Buffer.from(String(rawId), 'utf8').toString('base64url');
  return `pks.${pluginKey}.${encoded}`;
}

function makeEpisodeId(pluginKey, rawId, chapterId) {
  const eRaw = Buffer.from(String(rawId), 'utf8').toString('base64url');
  const eCh = Buffer.from(String(chapterId), 'utf8').toString('base64url');
  return `pke.${pluginKey}.${eRaw}.${eCh}`;
}

function makeAlbumId(pluginKey, rawId) {
  const encoded = Buffer.from(String(rawId), 'utf8').toString('base64url');
  return `pka.${pluginKey}.${encoded}`;
}

function parseEmbyId(embyId) {
  if (!embyId) return null;
  if (embyId.startsWith('pka.')) {
    const parts = embyId.split('.');
    if (parts.length < 3) return null;
    return {
      kind: 'album',
      pluginKey: parts[1],
      rawId: Buffer.from(parts[2], 'base64url').toString('utf8'),
    };
  }
  if (embyId.startsWith('pke.')) {
    const parts = embyId.split('.');
    if (parts.length < 4) return null;
    return {
      kind: 'episode',
      pluginKey: parts[1],
      rawId: Buffer.from(parts[2], 'base64url').toString('utf8'),
      chapterId: Buffer.from(parts[3], 'base64url').toString('utf8'),
    };
  }
  if (embyId.startsWith('pks.')) {
    const parts = embyId.split('.');
    if (parts.length < 3) return null;
    return {
      kind: 'series',
      pluginKey: parts[1],
      rawId: Buffer.from(parts[2], 'base64url').toString('utf8'),
    };
  }
  if (embyId.startsWith('pk.')) {
    const rest = embyId.slice(3);
    const idx = rest.indexOf('.');
    if (idx <= 0) return null;
    return {
      kind: 'video',
      pluginKey: rest.slice(0, idx),
      rawId: Buffer.from(rest.slice(idx + 1), 'base64url').toString('utf8'),
    };
  }
  return null;
}

function isPhotoPlugin(plugin) {
  const t = plugin?.manifest?.type;
  const c = plugin?.manifest?.category;
  return t === 'comic' || t === 'image' || c === 'gallery';
}

function makePhotoId(pluginKey, rawId, index) {
  const encoded = Buffer.from(`${rawId}#${index}`, 'utf8').toString('base64url');
  return `pki.${pluginKey}.${encoded}`;
}

async function getGalleryPhotos(plugin, rawId, galleryMeta = {}) {
  const detail = await fetchPluginDetail(plugin, rawId).catch(() => null);
  const title = detail?.title || galleryMeta.title || rawId;
  const overview = detail?.description || galleryMeta.overview || '';
  const chId = detail?.chapters?.[0]?.id;
  let pages = [];
  if (typeof plugin.def.chapter === 'function') {
    const ch = chId !== undefined
      ? await plugin.call('chapter', rawId, chId)
      : await plugin.call('chapter', rawId);
    pages = Array.isArray(ch?.pages) ? ch.pages : (Array.isArray(ch?.images) ? ch.images : []);
  }
  if (!pages.length && galleryMeta.cover) {
    pages = [{ url: galleryMeta.cover }];
  }
  const items = [];
  pages.forEach((pg, idx) => {
    const url = typeof pg === 'string' ? pg : pg?.url;
    if (!url) return;
    const pid = makePhotoId(plugin.key, rawId, idx + 1);
    const meta = {
      pluginKey: plugin.key,
      rawId,
      title: pages.length > 1 ? `${title} · #${idx + 1}` : title,
      cover: url,
      overview,
      width: Number(pg?.width) || 0,
      height: Number(pg?.height) || 0,
      album: title,
    };
    itemCache.set(pid, meta);
    items.push({
      Id: pid,
      Name: meta.title,
      Type: 'Photo',
      MediaType: 'Photo',
      IsFolder: false,
      Album: title,
      Overview: overview,
      Width: meta.width || undefined,
      Height: meta.height || undefined,
      ImageTags: { Primary: 'v1' },
      UserData: { IsFavorite: favorites.has(pid), PlaybackPositionTicks: 0 },
    });
  });
  return items;
}

function isIllustrationPlugin(plugin) {
  return plugin?.manifest?.category === 'illustration';
}

async function fetchPhotoAlbums(plugin, { startIndex = 0, limit = 150, searchTerm = '' }) {
  const feedKey = pickBestFeed(plugin);
  const cacheKey = `album:${plugin.key}:${searchTerm ? 'search:' + searchTerm : 'feed:' + feedKey}`;
  const now = Date.now();
  let state = feedCache.get(cacheKey);
  if (!state || now - state.ts > 10 * 60 * 1000) {
    state = { pages: [], seenIds: new Set(), page: 0, hasNext: true, cursor: undefined, ts: now };
    feedCache.set(cacheKey, state);
  }
  const pageIdx = Math.floor(startIndex / Math.max(1, limit));
  while (state.pages.length <= pageIdx && state.hasNext) {
    const nextPage = state.page + 1;
    const res = searchTerm
      ? (typeof plugin.def.search === 'function' ? await plugin.call('search', { keyword: searchTerm, page: nextPage, cursor: state.cursor }) : { items: [], hasNext: false })
      : await plugin.call('feed', feedKey, { page: nextPage, cursor: state.cursor });
    const rows = Array.isArray(res?.items) ? res.items : [];
    const pageItems = [];
    for (const row of rows) {
      if (!row || !row.id) continue;
      const rawId = String(row.id);
      if (state.seenIds.has(rawId)) continue;
      state.seenIds.add(rawId);
      const aid = makeAlbumId(plugin.key, rawId);
      const meta = {
        pluginKey: plugin.key,
        rawId,
        title: row.title || rawId,
        cover: row.cover || '',
        overview: row.description || '',
      };
      itemCache.set(aid, meta);
      pageItems.push({
        Id: aid,
        Name: meta.title,
        Type: 'PhotoAlbum',
        IsFolder: true,
        Overview: meta.overview,
        ImageTags: { Primary: 'v1' },
        UserData: { IsFavorite: favorites.has(aid), PlaybackPositionTicks: 0 },
      });
    }
    state.page = nextPage;
    state.cursor = res?.cursor;
    state.hasNext = !!res?.hasNext && rows.length > 0;
    if (pageItems.length) state.pages.push(pageItems);
    else if (!state.hasNext) break;
  }
  state.ts = Date.now();
  const items = state.pages[pageIdx] || [];
  const hasMore = pageIdx + 1 < state.pages.length || state.hasNext;
  return { Items: items, TotalRecordCount: hasMore ? startIndex + limit + 1 : startIndex + items.length };
}

async function fetchPhotoItems(plugin, { startIndex = 0, limit = 150, searchTerm = '' }) {
  const feedKey = pickBestFeed(plugin);
  const cacheKey = `photo:${plugin.key}:${searchTerm ? 'search:' + searchTerm : 'feed:' + feedKey}`;
  const now = Date.now();
  let state = feedCache.get(cacheKey);
  if (!state || now - state.ts > 10 * 60 * 1000) {
    state = { pages: [], seenIds: new Set(), galleries: [], expandedCount: 0, page: 0, hasNext: true, cursor: undefined, ts: now };
    feedCache.set(cacheKey, state);
  }
  const pageIdx = Math.floor(startIndex / Math.max(1, limit));
  while (state.pages.length <= pageIdx) {
    if (state.galleries.length - state.expandedCount < 2 && state.hasNext) {
      const nextPage = state.page + 1;
      const res = searchTerm
        ? (typeof plugin.def.search === 'function' ? await plugin.call('search', { keyword: searchTerm, page: nextPage, cursor: state.cursor }) : { items: [], hasNext: false })
        : await plugin.call('feed', feedKey, { page: nextPage, cursor: state.cursor });
      const rows = Array.isArray(res?.items) ? res.items : [];
      for (const row of rows) {
        if (!row || !row.id) continue;
        const rawId = String(row.id);
        if (!state.seenIds.has(rawId)) {
          state.seenIds.add(rawId);
          state.galleries.push({ rawId, title: row.title || rawId, cover: row.cover || '', overview: row.description || '' });
        }
      }
      state.page = nextPage;
      state.cursor = res?.cursor;
      state.hasNext = !!res?.hasNext && rows.length > 0;
    }
    const batch = state.galleries.slice(state.expandedCount, state.expandedCount + 2);
    if (!batch.length) break;
    state.expandedCount += batch.length;
    const expanded = await Promise.all(batch.map((g) => getGalleryPhotos(plugin, g.rawId, g).catch(() => [])));
    const pageItems = expanded.flat();
    if (pageItems.length) state.pages.push(pageItems);
    else if (!state.hasNext && state.expandedCount >= state.galleries.length) break;
  }
  state.ts = Date.now();
  const items = state.pages[pageIdx] || [];
  const hasMore = pageIdx + 1 < state.pages.length || state.expandedCount < state.galleries.length || state.hasNext;
  return { Items: items, TotalRecordCount: hasMore ? startIndex + limit + 1 : startIndex + items.length };
}

async function fetchPluginDetail(plugin, rawId) {
  const key = `${plugin.key}:${rawId}`;
  const cached = detailCache.get(key);
  if (cached && Date.now() - cached.ts < 10 * 60 * 1000) return cached.detail;
  if (typeof plugin.def.detail !== 'function') return null;
  return dedup(`detail:${key}`, async () => {
    const detail = await plugin.call('detail', rawId);
    if (detail) detailCache.set(key, { detail, ts: Date.now() });
    return detail;
  });
}

function extractTagNames(detail) {
  const out = [];
  if (Array.isArray(detail?.tags)) {
    for (const group of detail.tags) {
      if (typeof group === 'string') out.push(group);
      else if (group?.name) out.push(group.name);
      else if (Array.isArray(group?.tags)) {
        for (const t of group.tags) {
          if (t?.name) out.push(t.name);
        }
      }
    }
  }
  return [...new Set(out)].slice(0, 12);
}

function toEmbySeries(seriesId, meta, detail = null) {
  const chaptersCount = Array.isArray(detail?.chapters) ? detail.chapters.length : 0;
  const overview = detail?.description || meta.overview || '';
  const tags = detail ? extractTagNames(detail) : (meta.tags || []);
  return {
    Id: seriesId,
    Name: detail?.title || meta.title || meta.rawId,
    Type: 'Series',
    IsFolder: true,
    Overview: overview,
    Path: meta.url || `park://${meta.pluginKey}/${meta.rawId}`,
    ChildCount: 1,
    RecursiveItemCount: chaptersCount || undefined,
    Tags: tags,
    TagItems: tags.map((Name) => ({ Name })),
    ImageTags: (detail?.cover || meta.cover) ? { Primary: 'v1' } : {},
    UserData: { IsFavorite: favorites.has(seriesId) },
  };
}

function toEmbyItem(embyId, meta) {
  const ticks = meta.duration ? Math.round(Number(meta.duration) * 10_000_000) : 0;
  const container = guessPluginContainer(meta.pluginKey);
  const isHls = container === 'hls';
  const tags = meta.tags || [];
  const isEpisode = !!meta.chapterId;
  return {
    Id: embyId,
    Name: meta.title || meta.rawId,
    SeriesName: meta.seriesName || undefined,
    SeriesId: meta.seriesId || undefined,
    ParentId: meta.seriesId || undefined,
    ParentIndexNumber: isEpisode ? 1 : undefined,
    IndexNumber: meta.indexNumber || undefined,
    Type: isEpisode ? 'Episode' : 'Video',
    MediaType: 'Video',
    IsFolder: false,
    Overview: meta.overview || '',
    Path: meta.url || `park://${meta.pluginKey}/${meta.rawId}`,
    RunTimeTicks: ticks,
    Tags: tags,
    TagItems: tags.map((Name) => ({ Name })),
    ImageTags: meta.cover ? { Primary: 'v1' } : {},
    UserData: { IsFavorite: favorites.has(embyId), PlaybackPositionTicks: 0 },
    MediaSources: [
      {
        Id: embyId,
        Name: meta.title || meta.rawId,
        Type: 'Default',
        Protocol: 'Http',
        IsRemote: false,
        Path: meta.url || `park://${meta.pluginKey}/${meta.rawId}`,
        Container: container,
        SupportsDirectPlay: true,
        SupportsDirectStream: true,
        SupportsTranscoding: isHls,
        MediaStreams: [
          { Index: 0, Type: 'Video', Codec: 'h264', Width: 720, Height: 1280, IsDefault: true },
          { Index: 1, Type: 'Audio', Codec: 'aac', Channels: 2, IsDefault: true },
        ],
      },
    ],
  };
}

async function getSeriesEpisodes(plugin, rawId, seriesId, includeSeriesInTitle = false) {
  const detail = await fetchPluginDetail(plugin, rawId);
  const baseMeta = itemCache.get(seriesId) || itemCache.get(makeEmbyId(plugin.key, rawId)) || {};
  const seriesTitle = detail?.title || baseMeta.title || rawId;
  const overview = detail?.description || baseMeta.overview || '';
  const cover = detail?.cover || baseMeta.cover || '';
  const tags = extractTagNames(detail);
  const chapters = Array.isArray(detail?.chapters) && detail.chapters.length
    ? detail.chapters
    : [{ id: '1', title: '第1集' }];

  const items = chapters.map((ch, idx) => {
    const chId = String(ch.id ?? idx + 1);
    const chTitle = ch.title || `第${idx + 1}集`;
    const epId = makeEpisodeId(plugin.key, rawId, chId);
    const epMeta = {
      pluginKey: plugin.key,
      rawId,
      chapterId: chId,
      seriesId,
      seriesName: seriesTitle,
      indexNumber: idx + 1,
      title: includeSeriesInTitle ? `${seriesTitle} · ${chTitle}` : chTitle,
      cover: ch.cover || cover,
      duration: Number(ch.duration) || 0,
      url: ch.url || baseMeta.url || '',
      overview,
      tags,
    };
    itemCache.set(epId, epMeta);
    return toEmbyItem(epId, epMeta);
  });
  return { Items: items, TotalRecordCount: items.length };
}

// 默认模式（Recursive=true）下，按页批展开剧集分集（每批 3 部剧），避免硬凑 150 条拖慢上游
async function expandDramaPage(plugin, state, batchSize = 3) {
  const batch = state.dramas.slice(state.expandedCount, state.expandedCount + batchSize);
  if (!batch.length) return [];
  state.expandedCount += batch.length;
  const expandedList = await Promise.all(
    batch.map(async (d) => {
      try {
        const { Items } = await getSeriesEpisodes(plugin, d.rawId, d.seriesId, true);
        return Items;
      } catch {
        return [toEmbyItem(makeEmbyId(plugin.key, d.rawId), d.meta)];
      }
    }),
  );
  const pageItems = [];
  for (const eps of expandedList) {
    for (const ep of eps) {
      if (!state.seenIds.has(ep.Id)) {
        state.seenIds.add(ep.Id);
        pageItems.push(ep);
      }
    }
  }
  state.ts = Date.now();
  return pageItems;
}

async function fetchFlattenedDramaEpisodes(plugin, { startIndex = 0, limit = 150, searchTerm = '' }) {
  const feedKey = pickBestFeed(plugin);
  const cacheKey = `${plugin.key}:${searchTerm ? 'search:' + searchTerm : 'feed:' + feedKey}`;
  const now = Date.now();
  let state = flatDramaCache.get(cacheKey);
  if (!state || now - state.ts > 10 * 60 * 1000) {
    state = { pages: [], seenIds: new Set(), dramas: [], expandedCount: 0, feedPage: 0, feedHasNext: true, cursor: undefined, ts: now };
    flatDramaCache.set(cacheKey, state);
  }

  const pageIdx = Math.floor(startIndex / Math.max(1, limit));
  const ensureFlatPage = async (targetIdx) => {
    while (state.pages.length <= targetIdx) {
      if (state.dramas.length - state.expandedCount < 3 && state.feedHasNext) {
        const nextPage = state.feedPage + 1;
        let res;
        if (searchTerm) {
          if (typeof plugin.def.search !== 'function') { state.feedHasNext = false; break; }
          res = await plugin.call('search', { keyword: searchTerm, page: nextPage, cursor: state.cursor });
        } else {
          res = await plugin.call('feed', feedKey, { page: nextPage, cursor: state.cursor });
        }
        const rows = Array.isArray(res?.items) ? res.items : [];
        for (const row of rows) {
          if (!row || !row.id) continue;
          const rawId = String(row.id);
          const seriesId = makeSeriesId(plugin.key, rawId);
          const embyId = makeEmbyId(plugin.key, rawId);
          const meta = {
            pluginKey: plugin.key,
            rawId,
            title: row.title || rawId,
            cover: row.cover || '',
            duration: Number(row.duration) || 0,
            url: row.url || '',
            overview: row.description || '',
          };
          itemCache.set(seriesId, meta);
          itemCache.set(embyId, meta);
          if (!state.dramas.some((d) => d.rawId === rawId)) {
            state.dramas.push({ rawId, seriesId, meta });
          }
        }
        state.feedPage = nextPage;
        state.cursor = res?.cursor;
        state.feedHasNext = !!res?.hasNext && rows.length > 0;
      }
      const pageItems = await expandDramaPage(plugin, state, 3);
      if (!pageItems.length) {
        if (!state.feedHasNext && state.expandedCount >= state.dramas.length) break;
        continue;
      }
      state.pages.push(pageItems);
    }
  };

  await dedup(`flat:${cacheKey}`, () => ensureFlatPage(pageIdx));

  // 后台静默预展开下一 Emby 页
  if (state.pages.length <= pageIdx + 1 && (state.expandedCount < state.dramas.length || state.feedHasNext)) {
    dedup(`flat-bg:${cacheKey}`, () => ensureFlatPage(pageIdx + 1)).catch(() => {});
  }

  const items = state.pages[pageIdx] || [];
  const hasMore = pageIdx + 1 < state.pages.length || state.expandedCount < state.dramas.length || state.feedHasNext;
  const total = hasMore ? startIndex + limit + 1 : startIndex + items.length;
  return { Items: items, TotalRecordCount: total };
}

async function fetchPluginItems(plugin, { startIndex = 0, limit = 150, searchTerm = '', asSeries = false }) {
  const feedKey = pickBestFeed(plugin);
  const cacheKey = `${plugin.key}:${searchTerm ? 'search:' + searchTerm : 'feed:' + feedKey}`;
  const now = Date.now();
  let entry = feedCache.get(cacheKey);
  if (!entry || now - entry.ts > 10 * 60 * 1000) {
    entry = { pages: [], seenIds: new Set(), page: 0, hasNext: true, cursor: undefined, ts: now };
    feedCache.set(cacheKey, entry);
  }

  const pageIdx = Math.floor(startIndex / Math.max(1, limit));
  const fetchNextPage = async () => {
    const batch = [];
    // 单页不足 10 条且上游还有下一页时，最多再补 1 次上游分页，避免卡片太少
    for (let attempt = 0; attempt < 2 && entry.hasNext; attempt++) {
      const nextPage = entry.page + 1;
      let res;
      if (searchTerm) {
        if (typeof plugin.def.search !== 'function') { entry.hasNext = false; break; }
        res = await plugin.call('search', { keyword: searchTerm, page: nextPage, cursor: entry.cursor });
      } else {
        res = await plugin.call('feed', feedKey, { page: nextPage, cursor: entry.cursor });
      }
      const rows = Array.isArray(res?.items) ? res.items : [];
      for (const row of rows) {
        if (!row || !row.id) continue;
        const embyId = makeEmbyId(plugin.key, row.id);
        const seriesId = makeSeriesId(plugin.key, row.id);
        const meta = {
          pluginKey: plugin.key,
          rawId: String(row.id),
          title: row.title || String(row.id),
          cover: row.cover || '',
          duration: Number(row.duration) || 0,
          url: row.url || '',
          overview: row.description || '',
        };
        itemCache.set(embyId, meta);
        itemCache.set(seriesId, meta);
        if (!entry.seenIds.has(embyId)) {
          entry.seenIds.add(embyId);
          batch.push({ embyId, seriesId, meta });
        }
      }
      entry.page = nextPage;
      entry.cursor = res?.cursor;
      entry.hasNext = !!res?.hasNext && rows.length > 0;
      entry.ts = Date.now();
      if (batch.length >= 10) break;
    }
    if (batch.length) entry.pages.push(batch);
    return batch.length;
  };

  await dedup(`feed:${cacheKey}`, async () => {
    while (entry.pages.length <= pageIdx && entry.hasNext) {
      const n = await fetchNextPage();
      if (!n) break;
    }
  });

  // 后台静默预取下一 Emby 页
  if (entry.hasNext && entry.pages.length <= pageIdx + 1) {
    dedup(`feed-bg:${cacheKey}`, fetchNextPage).catch(() => {});
  }

  const slice = entry.pages[pageIdx] || [];
  const hasMore = pageIdx + 1 < entry.pages.length || entry.hasNext;
  const total = hasMore ? startIndex + limit + 1 : startIndex + slice.length;
  return {
    Items: slice.map((x) => {
      if (asSeries) {
        const cachedDetail = detailCache.get(`${plugin.key}:${x.meta.rawId}`)?.detail || null;
        return toEmbySeries(x.seriesId, x.meta, cachedDetail);
      }
      return toEmbyItem(x.embyId, x.meta);
    }),
    TotalRecordCount: total,
  };
}

async function resolveVideoStream(embyId) {
  const cached = streamCache.get(embyId);
  if (cached && Date.now() - cached.ts < 5 * 60 * 1000) return cached;

  const parsed = parseEmbyId(embyId);
  if (!parsed) throw new Error('无效的视频 ID');
  const plugin = getPlugin(parsed.pluginKey);
  if (!plugin) throw new Error(`插件未加载: ${parsed.pluginKey}`);

  let list = [];
  if (typeof plugin.def.videos === 'function') {
    if (parsed.kind === 'episode' && parsed.chapterId) {
      list = await plugin.call('videos', parsed.rawId, parsed.chapterId);
    } else {
      try {
        list = await plugin.call('videos', parsed.rawId);
      } catch (e) {
        // 短剧类插件可能需要先查 detail 获取第一章再调 videos(id, chapterId)
        if (typeof plugin.def.detail === 'function') {
          const detail = await fetchPluginDetail(plugin, parsed.rawId);
          const firstCh = detail?.chapters?.[0];
          if (firstCh?.id) {
            list = await plugin.call('videos', parsed.rawId, firstCh.id);
          } else {
            throw e;
          }
        } else {
          throw e;
        }
      }
    }
  }
  if (!Array.isArray(list) || !list.length) throw new Error('插件未返回可用视频流');
  const picked = list.find((v) => v.preferred) || list.find((v) => v.format === 'mp4') || list[0];
  const format = picked.format || (/\.m3u8/i.test(picked.url) ? 'hls' : 'mp4');
  const resolved = {
    url: picked.url,
    headers: picked.headers || {},
    format,
    label: picked.label || '',
    ts: Date.now(),
  };
  pluginFormatHint.set(parsed.pluginKey, format === 'hls' ? 'hls' : 'mp4');
  streamCache.set(embyId, resolved);
  return resolved;
}

// 起播当前视频时，后台静默预解析后续 3 条流地址，滑到下一条可直接命中缓存
function prefetchNextStreams(currentId, count = 3) {
  const parsed = parseEmbyId(currentId);
  if (!parsed) return;
  const candidates = [];
  const prefix = `${parsed.pluginKey}:`;

  for (const [k, state] of flatDramaCache.entries()) {
    if (!k.startsWith(prefix)) continue;
    const flat = (state.pages || []).flat();
    const idx = flat.findIndex((x) => x.Id === currentId);
    if (idx >= 0) {
      for (const item of flat.slice(idx + 1, idx + 1 + count)) candidates.push(item.Id);
      break;
    }
  }
  if (!candidates.length) {
    for (const [k, entry] of feedCache.entries()) {
      if (!k.startsWith(prefix)) continue;
      const flat = (entry.pages || []).flat();
      const idx = flat.findIndex((x) => x.embyId === currentId);
      if (idx >= 0) {
        for (const item of flat.slice(idx + 1, idx + 1 + count)) candidates.push(item.embyId);
        break;
      }
    }
  }
  const targets = candidates.filter((id) => {
    const c = streamCache.get(id);
    return !c || Date.now() - c.ts >= 5 * 60 * 1000;
  });
  if (!targets.length) return;

  dedup(`prefetch-seq:${currentId}`, async () => {
    for (const id of targets) {
      await dedup(`stream:${id}`, () => resolveVideoStream(id)).catch(() => {});
    }
  }).catch(() => {});
}

function sendJson(res, status, data) {
  const body = JSON.stringify(data);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Headers': '*',
    'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS',
  });
  res.end(body);
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf8');
      if (!raw) return resolve({});
      try { resolve(JSON.parse(raw)); } catch (e) { reject(e); }
    });
    req.on('error', reject);
  });
}

function extractEmbyToken(req, url) {
  const q = url.searchParams.get('api_key') || url.searchParams.get('ApiKey');
  if (q) return q;
  const h = req.headers['x-emby-token'] || req.headers['x-mediabrowser-token'];
  if (h) return String(h);
  const authHeader = String(req.headers['x-emby-authorization'] || req.headers.authorization || '');
  const m = authHeader.match(/Token="([^"]+)"/i);
  return m ? m[1] : '';
}

function isEmbyAuthorized(req, url) {
  const token = extractEmbyToken(req, url);
  return !!token && token === config.auth.token;
}

async function handleMediaProxy(req, res, targetUrl, extraHeaders = {}, isM3u8 = false, pluginKey = '') {
  const looksM3u8 = isM3u8 || /\.m3u8(\?|$)/i.test(targetUrl);
  const headers = { ...extraHeaders };
  if (config.browser?.userAgent && !headers['User-Agent']) {
    headers['User-Agent'] = config.browser.userAgent;
  }
  const manualCookie = resolveGlobalCookie(targetUrl);
  if (manualCookie && !headers.Cookie && !headers.cookie) {
    headers.Cookie = manualCookie;
  }
  // m3u8 播放列表绝不透传 Range 头，避免上游返回 206 导致 hls.js / 播放器解析失败
  if (!looksM3u8 && req.headers.range) headers.Range = req.headers.range;

  const ac = new AbortController();
  res.on('close', () => {
    if (!res.writableEnded) ac.abort();
  });

  const upstream = await proxyFetch(targetUrl, {
    headers,
    timeout: looksM3u8 ? 25000 : 0,
    signal: ac.signal,
    useProxy: pluginKey ? getPluginUseProxy(pluginKey) : true,
  });
  const contentType = upstream.headers.get('content-type') || (looksM3u8 ? 'application/vnd.apple.mpegurl' : 'video/mp4');
  if (!upstream.ok) {
    addLog('error', 'Stream', `[${routeMode(pluginKey)}] ${pluginKey || '-'} 上游返回 HTTP ${upstream.status}`);
    res.writeHead(upstream.status, {
      'Content-Type': 'text/plain; charset=utf-8',
      'Access-Control-Allow-Origin': '*',
    });
    return res.end(`Upstream HTTP ${upstream.status}`);
  }

  if (looksM3u8 || /mpegurl/i.test(contentType)) {
    const text = await upstream.text();
    const base = new URL(upstream.url || targetUrl);
    const ref = extraHeaders.Referer || extraHeaders.referer || '';
    const rewritten = text
      .split('\n')
      .map((line) => {
        const trimmed = line.trim();
        if (!trimmed || trimmed.startsWith('#')) {
          return line.replace(/URI="([^"]+)"/g, (_, u) => {
            const abs = new URL(u, base).href;
            return `URI="/proxy/media?u=${encodeURIComponent(abs)}&k=${encodeURIComponent(pluginKey)}&ref=${encodeURIComponent(ref)}"`;
          });
        }
        const abs = new URL(trimmed, base).href;
        return `/proxy/media?u=${encodeURIComponent(abs)}&k=${encodeURIComponent(pluginKey)}&ref=${encodeURIComponent(ref)}`;
      })
      .join('\n');
    res.writeHead(upstream.ok ? 200 : upstream.status, {
      'Content-Type': 'application/vnd.apple.mpegurl; charset=utf-8',
      'Cache-Control': 'no-cache',
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Headers': '*',
    });
    return res.end(rewritten);
  }

  const outHeaders = {
    'Content-Type': contentType,
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Headers': '*',
    'Access-Control-Expose-Headers': 'Content-Length, Content-Range, Accept-Ranges',
    'Accept-Ranges': upstream.headers.get('accept-ranges') || 'bytes',
  };
  if (upstream.headers.get('content-length')) outHeaders['Content-Length'] = upstream.headers.get('content-length');
  if (upstream.headers.get('content-range')) outHeaders['Content-Range'] = upstream.headers.get('content-range');

  res.writeHead(upstream.status, outHeaders);
  if (upstream.body) {
    const nodeStream = Readable.fromWeb(upstream.body);
    nodeStream.on('error', () => {
      if (!res.writableEnded) res.destroy();
    });
    res.on('close', () => nodeStream.destroy());
    nodeStream.pipe(res);
  } else {
    res.end();
  }
}

const server = http.createServer(async (req, res) => {
  // CORS 预检统一放行
  if (req.method === 'OPTIONS') {
    res.writeHead(204, {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Headers': '*',
      'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS',
    });
    return res.end();
  }

  const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  const p = url.pathname;
  // 去掉可选的 /emby 前缀方便统一路由
  const ep = p.startsWith('/emby/') ? p.slice(5) : p;

  try {
    // ── 管理后台界面与 API ──
    if (p === '/' || p === '/admin' || p === '/admin/') {
      const html = fs.readFileSync(path.join(__dirname, 'admin.html'), 'utf8');
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      return res.end(html);
    }

    if (p.startsWith('/admin/img/') && req.method === 'GET') {
      const fileName = path.basename(p.slice('/admin/img/'.length));
      const mimeMap = { '.png': 'image/png', '.webp': 'image/webp', '.svg': 'image/svg+xml' };
      const ext = path.extname(fileName).toLowerCase();
      if (!mimeMap[ext]) {
        res.writeHead(404);
        return res.end('Not Found');
      }
      const imgPath = path.join(__dirname, 'img', fileName);
      if (!fs.existsSync(imgPath)) {
        res.writeHead(404);
        return res.end('Not Found');
      }
      res.writeHead(200, { 'Content-Type': mimeMap[ext], 'Cache-Control': 'public, max-age=86400' });
      return res.end(fs.readFileSync(imgPath));
    }

    if (p === '/admin/api/login' && req.method === 'POST') {
      if (!ADMIN_PASSWORD) return sendJson(res, 200, { ok: true, adminAuthEnabled: false });
      const body = await readJsonBody(req);
      if (!safeEqual(body.password || '', ADMIN_PASSWORD)) {
        return sendJson(res, 401, { error: '访问密码错误' });
      }
      const sid = crypto.randomBytes(24).toString('hex');
      adminSessions.add(sid);
      res.writeHead(200, {
        'Content-Type': 'application/json; charset=utf-8',
        'Set-Cookie': `embyx_admin_sid=${sid}; HttpOnly; SameSite=Lax; Path=/; Max-Age=604800`,
      });
      return res.end(JSON.stringify({ ok: true }));
    }

    if (p === '/admin/api/logout' && req.method === 'POST') {
      const sid = parseCookies(req).embyx_admin_sid;
      if (sid) adminSessions.delete(sid);
      res.writeHead(200, {
        'Content-Type': 'application/json; charset=utf-8',
        'Set-Cookie': 'embyx_admin_sid=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0',
      });
      return res.end(JSON.stringify({ ok: true }));
    }

    if (p.startsWith('/admin/api/') && !isAdminAuthorized(req)) {
      return sendJson(res, 401, { error: '请先输入管理后台访问密码', authRequired: true });
    }

    if (p === '/admin/api/status' && req.method === 'GET') {
      const plugins = listPlugins().map((pl) => ({
        ...pl,
        test: testResults.get(pl.key) || null,
      }));
      return sendJson(res, 200, {
        serverId: config.serverId,
        serverName: config.serverName,
        proxy: config.proxy || '',
        port: PORT,
        adminAuthEnabled: !!ADMIN_PASSWORD,
        cache: getCacheStats(),
        browser: config.browser,
        auth: {
          username: config.auth.username,
          password: config.auth.password,
        },
        plugins,
        meta: config.meta ? {
          server: config.meta.server || '',
          serverId: config.meta.serverId || '',
          serverName: config.meta.serverName || '',
          serverType: config.meta.serverType || (config.meta.isJellyfin ? 'jellyfin' : 'emby'),
          username: config.meta.username || '',
          isJellyfin: !!config.meta.isJellyfin,
          libraries: Array.isArray(config.meta.libraries) ? config.meta.libraries : [],
        } : null,
        ai: config.ai ? {
          baseUrl: config.ai.baseUrl || '',
          model: config.ai.model || '',
          selectedModels: Array.isArray(config.ai.selectedModels) ? config.ai.selectedModels : [],
          apiKey: config.ai.apiKey || '',
          useProxy: !!config.ai.useProxy,
          prompt: config.ai.prompt || '',
          libraryId: config.ai.libraryId || '',
          onlyIfEmpty: config.ai.onlyIfEmpty !== false,
        } : null,
      });
    }

    if (p === '/admin/api/cache/clear' && req.method === 'POST') {
      clearAllCaches();
      addLog('info', 'Cache', '已手动清理全量缓存');
      return sendJson(res, 200, { ok: true, cache: getCacheStats() });
    }

    if (p === '/admin/api/logs' && req.method === 'GET') {
      return sendJson(res, 200, { logs: gatewayLogs });
    }

    if (p === '/admin/api/logs/clear' && req.method === 'POST') {
      gatewayLogs.length = 0;
      return sendJson(res, 200, { ok: true });
    }

    if (p === '/admin/api/auth' && req.method === 'POST') {
      const body = await readJsonBody(req);
      if (body.serverName !== undefined) {
        config.serverName = String(body.serverName || 'EmbyX Gateway').trim() || 'EmbyX Gateway';
      }
      const auth = updateAuth(body.username, body.password);
      return sendJson(res, 200, {
        ok: true,
        serverName: config.serverName,
        auth: { username: auth.username, password: auth.password },
      });
    }

    if (p === '/admin/api/browser' && req.method === 'POST') {
      const body = await readJsonBody(req);
      const browser = updateBrowserConfig(body.userAgent, body.cookiesText);
      feedCache.clear();
      flatDramaCache.clear();
      streamCache.clear();
      addLog('info', 'Browser', browser.cookiesText ? '已更新全局 Cookie / UA 配置' : '已清空全局 Cookie 配置');
      return sendJson(res, 200, { ok: true, browser });
    }

    if (p === '/admin/api/proxy' && req.method === 'POST') {
      const body = await readJsonBody(req);
      config.proxy = String(body.proxy || '').trim();
      saveConfig();
      addLog('info', 'Proxy', `出站代理已更新为: ${config.proxy || '直连'}`);
      return sendJson(res, 200, { ok: true, proxy: config.proxy });
    }

    if (p === '/admin/api/meta/login' && req.method === 'POST') {
      const body = await readJsonBody(req);
      try {
        const meta = await loginAndFetchLibraries({
          server: body.server,
          username: body.username,
          password: body.password || '',
        });
        config.meta = meta;
        saveConfig();
        addLog('info', 'Meta', `已登录目标服务器 ${meta.server} (${meta.libraries.length} 个媒体库)`);
        return sendJson(res, 200, {
          ok: true,
          meta: {
            server: meta.server,
            serverId: meta.serverId,
            serverName: meta.serverName,
            serverType: meta.serverType || (meta.isJellyfin ? 'jellyfin' : 'emby'),
            username: meta.username,
            isJellyfin: meta.isJellyfin,
            libraries: meta.libraries,
          },
        });
      } catch (e) {
        addLog('error', 'Meta', `目标服务器登录失败: ${e.message}`);
        return sendJson(res, 400, { error: e.message });
      }
    }

    if (p === '/admin/api/meta/logout' && req.method === 'POST') {
      config.meta = null;
      saveConfig();
      addLog('info', 'Meta', '已退出目标服务器');
      return sendJson(res, 200, { ok: true });
    }

    if (p === '/admin/api/meta/openlist' && req.method === 'GET') {
      if (!config.meta || config.meta.serverType !== 'openlist') {
        return sendJson(res, 400, { error: '当前未登录 OpenList 服务器' });
      }
      const dirPath = u.searchParams.get('dir') || config.ai?.libraryId || '/';
      try {
        const data = await readOpenListMetaJson({
          server: config.meta.server,
          token: config.meta.token,
          dirPath,
        });
        return sendJson(res, 200, { ok: true, dirPath, data });
      } catch (e) {
        return sendJson(res, 500, { error: e.message });
      }
    }

    if (p === '/admin/api/meta/openlist' && req.method === 'POST') {
      if (!config.meta || config.meta.serverType !== 'openlist') {
        return sendJson(res, 400, { error: '当前未登录 OpenList 服务器' });
      }
      const body = await readJsonBody(req);
      try {
        const result = await writeOpenListMetaJson({
          server: config.meta.server,
          token: config.meta.token,
          dirPath: body.dirPath || config.ai?.libraryId || '/',
          items: body.items || {},
          onlyIfEmpty: body.onlyIfEmpty !== false,
        });
        addLog('info', 'Meta', `已写入 ${result.filePath} (更新 ${result.updatedCount} / 跳过 ${result.skippedCount})`);
        return sendJson(res, 200, result);
      } catch (e) {
        addLog('error', 'Meta', `写入 embyx-meta.json 失败: ${e.message}`);
        return sendJson(res, 400, { error: e.message });
      }
    }

    if (p === '/admin/api/ai/models' && req.method === 'POST') {
      const body = await readJsonBody(req);
      try {
        const useProxy = !!body.useProxy;
        const models = await listModelsWithAI({
          baseUrl: body.baseUrl,
          apiKey: body.apiKey || '',
          fetchFn: useProxy ? proxyFetch : fetch,
          useProxy,
        });
        addLog('info', 'AI', `已读取 ${models.length} 个模型 (${useProxy ? '走代理' : '直连'})`);
        return sendJson(res, 200, { ok: true, models });
      } catch (e) {
        addLog('error', 'AI', `读取模型失败: ${e.message}`);
        return sendJson(res, 400, { error: e.message });
      }
    }

    if (p === '/admin/api/ai/config' && req.method === 'POST') {
      const body = await readJsonBody(req);
      const selectedModels = Array.isArray(body.selectedModels)
        ? Array.from(new Set(body.selectedModels.map((m) => String(m || '').trim()).filter(Boolean)))
        : [];
      config.ai = {
        baseUrl: String(body.baseUrl || '').trim(),
        model: String(body.model || selectedModels[0] || '').trim(),
        selectedModels,
        apiKey: String(body.apiKey || '').trim(),
        useProxy: !!body.useProxy,
        prompt: String(body.prompt || '').trim(),
        libraryId: String(body.libraryId || '').trim(),
        onlyIfEmpty: body.onlyIfEmpty !== false,
      };
      saveConfig();
      addLog('info', 'AI', `已保存视觉模型配置 (${selectedModels.length} 个模型 · ${config.ai.useProxy ? '走代理' : '直连'})`);
      return sendJson(res, 200, { ok: true, ai: config.ai });
    }

    if (p === '/admin/api/plugins/import' && req.method === 'POST') {
      const body = await readJsonBody(req);
      let rec;
      if (body.url) {
        rec = await importPluginFromUrl(String(body.url).trim());
      } else if (body.code) {
        rec = await importPluginFromCode(String(body.code), body.filename || 'custom.js');
      } else {
        return sendJson(res, 400, { error: '请提供 url 或 code' });
      }
      feedCache.clear();
      flatDramaCache.clear();
      return sendJson(res, 200, { ok: true, plugin: listPlugins().find((x) => x.key === rec.key) });
    }

    if (p === '/admin/api/plugins/batch-import' && req.method === 'POST') {
      const body = await readJsonBody(req);
      const rawText = String(body.text || '').trim();
      if (!rawText) return sendJson(res, 400, { error: '导入内容不能为空' });

      const ALLOWED_TYPES = new Set(['video', 'gallery', 'photo', 'image']);
      let skipped = 0;
      const normalizeEntries = (arr) =>
        arr
          .map((item) => {
            if (typeof item === 'string') return { url: item.trim(), enabled: true };
            if (item && typeof item === 'object' && item.url) {
              const t = item.type == null ? '' : String(item.type).trim().toLowerCase();
              if (t && !ALLOWED_TYPES.has(t)) {
                skipped++;
                return null;
              }
              return { url: String(item.url).trim(), enabled: item.enabled !== false };
            }
            return null;
          })
          .filter((x) => x && /^https?:\/\//i.test(x.url));

      let entries = [];
      if (rawText.startsWith('{') || rawText.startsWith('[')) {
        const parsed = JSON.parse(rawText);
        const list = Array.isArray(parsed) ? parsed : (parsed.plugins || parsed.sources);
        if (!Array.isArray(list)) return sendJson(res, 400, { error: 'JSON 中缺少 plugins 或 sources 数组' });
        entries = normalizeEntries(list);
      } else {
        const lines = rawText
          .split(/\r?\n/)
          .map((s) => s.trim())
          .filter((s) => s && !s.startsWith('#') && !s.startsWith('//'));
        if (lines.length === 1 && /\.json(\?|#|$)/i.test(lines[0])) {
          const r = await proxyFetch(lines[0], { timeout: 20000 });
          if (!r.ok) return sendJson(res, 400, { error: `订阅拉取失败: HTTP ${r.status}` });
          const parsed = await r.json();
          const list = Array.isArray(parsed) ? parsed : (parsed.plugins || parsed.sources);
          if (!Array.isArray(list)) return sendJson(res, 400, { error: '订阅 JSON 中缺少 plugins 或 sources 数组' });
          entries = normalizeEntries(list);
        } else {
          entries = normalizeEntries(lines);
        }
      }

      if (!entries.length) return sendJson(res, 400, { error: '未解析到有效的插件 URL' });

      const results = new Array(entries.length);
      let cursor = 0;
      const worker = async () => {
        while (cursor < entries.length) {
          const idx = cursor++;
          const item = entries[idx];
          try {
            const rec = await importPluginFromUrl(item.url);
            // 批量导入默认停用，由用户测活后手动开启
            togglePlugin(rec.key, false);
            results[idx] = { url: item.url, ok: true, key: rec.key, name: rec.manifest.name, enabled: false };
          } catch (e) {
            results[idx] = { url: item.url, ok: false, error: e?.message || String(e) };
          }
        }
      };
      await Promise.all(Array.from({ length: Math.min(4, entries.length) }, worker));
      feedCache.clear();
      flatDramaCache.clear();
      const success = results.filter((x) => x.ok).length;
      return sendJson(res, 200, {
        ok: true,
        total: entries.length,
        success,
        failed: entries.length - success,
        skipped,
        results,
      });
    }

    if (p === '/admin/api/plugins/update-all' && req.method === 'POST') {
      const plugins = listPlugins();
      const results = new Array(plugins.length);
      let idx = 0;
      const worker = async () => {
        while (idx < plugins.length) {
          const i = idx++;
          const pl = plugins[i];
          try {
            results[i] = await updatePluginFromSource(pl.key);
          } catch (e) {
            results[i] = { key: pl.key, name: pl.name, status: 'fail', error: e?.message || String(e) };
          }
        }
      };
      await Promise.all(Array.from({ length: Math.min(4, plugins.length || 1) }, worker));
      const updated = results.filter((x) => x?.status === 'updated').length;
      const failed = results.filter((x) => x?.status === 'fail').length;
      if (updated) {
        feedCache.clear();
        flatDramaCache.clear();
        streamCache.clear();
        detailCache.clear();
      }
      addLog('info', 'Update', `检查更新完成：更新 ${updated} 个，失败 ${failed} 个`);
      return sendJson(res, 200, { ok: true, total: plugins.length, updated, failed, results });
    }

    if (p === '/admin/api/plugins/batch-toggle' && req.method === 'POST') {
      const body = await readJsonBody(req);
      const keys = Array.isArray(body.keys) ? body.keys : [];
      const enabled = !!body.enabled;
      let changed = 0;
      for (const k of keys) {
        if (getPlugin(k)) {
          togglePlugin(k, enabled);
          changed++;
        }
      }
      return sendJson(res, 200, { ok: true, changed });
    }

    if (p === '/admin/api/plugins/batch-remove' && req.method === 'POST') {
      const body = await readJsonBody(req);
      const keys = Array.isArray(body.keys) ? body.keys : [];
      let removed = 0;
      for (const k of keys) {
        if (getPlugin(k)) {
          removePlugin(k);
          testResults.delete(k);
          removed++;
        }
      }
      if (removed) feedCache.clear();
      return sendJson(res, 200, { ok: true, removed });
    }

    const toggleMatch = p.match(/^\/admin\/api\/plugins\/([^/]+)\/toggle$/);
    if (toggleMatch && req.method === 'POST') {
      const body = await readJsonBody(req);
      togglePlugin(toggleMatch[1], body.enabled);
      return sendJson(res, 200, { ok: true });
    }

    const proxyMatch = p.match(/^\/admin\/api\/plugins\/([^/]+)\/proxy$/);
    if (proxyMatch && req.method === 'POST') {
      const key = proxyMatch[1];
      const body = await readJsonBody(req);
      setPluginProxy(key, !!body.useProxy);
      feedCache.clear();
      flatDramaCache.clear();
      streamCache.clear();
      addLog('info', 'Route', `${key} 切换为 [${getPluginUseProxy(key) ? '代理' : '直连'}]`);
      return sendJson(res, 200, { ok: true, useProxy: getPluginUseProxy(key) });
    }

    const feedMatch = p.match(/^\/admin\/api\/plugins\/([^/]+)\/feed$/);
    if (feedMatch && req.method === 'POST') {
      const body = await readJsonBody(req);
      const activeFeed = setPluginFeed(feedMatch[1], String(body.feedKey || '').trim());
      feedCache.clear();
      flatDramaCache.clear();
      return sendJson(res, 200, { ok: true, activeFeed });
    }

    const testMatch = p.match(/^\/admin\/api\/plugins\/([^/]+)\/test$/);
    if (testMatch && req.method === 'POST') {
      const key = testMatch[1];
      const plugin = getPlugin(key);
      if (!plugin) return sendJson(res, 404, { error: '插件不存在' });
      try {
        if (isPhotoPlugin(plugin)) {
          const data = await fetchPhotoItems(plugin, { startIndex: 0, limit: 150 });
          const status = data.Items.length > 0 ? 'ok' : 'fail';
          const message = status === 'ok' ? `图集/${data.Items.length}张` : '图集为空';
          testResults.set(key, { status, message, ts: Date.now() });
          return sendJson(res, 200, { ok: true, status, message, count: data.Items.length, sampleTitles: data.Items.slice(0, 3).map((x) => x.Name) });
        }
        const data = await fetchPluginItems(plugin, { startIndex: 0, limit: 5 });
        let sampleVideo = null;
        if (data.Items[0]) {
          try {
            const stream = await resolveVideoStream(data.Items[0].Id);
            sampleVideo = { format: stream.format, label: stream.label, hasUrl: !!stream.url };
          } catch (err) {
            sampleVideo = { error: err.message };
          }
        }
        const status = data.Items.length > 0 && sampleVideo && !sampleVideo.error ? 'ok' : (data.Items.length > 0 ? 'partial' : 'fail');
        const message = status === 'ok'
          ? `${sampleVideo.format}/${sampleVideo.label || '可用'}`
          : (sampleVideo?.error || '列表为空');
        testResults.set(key, { status, message, ts: Date.now() });
        return sendJson(res, 200, {
          ok: true,
          status,
          message,
          count: data.Items.length,
          sampleTitles: data.Items.slice(0, 3).map((x) => x.Name),
          sampleVideo,
        });
      } catch (err) {
        testResults.set(key, { status: 'fail', message: err.message, ts: Date.now() });
        throw err;
      }
    }

    const delMatch = p.match(/^\/admin\/api\/plugins\/([^/]+)$/);
    if (delMatch && req.method === 'DELETE') {
      removePlugin(delMatch[1]);
      testResults.delete(delMatch[1]);
      feedCache.clear();
      return sendJson(res, 200, { ok: true });
    }

    // ── 通用媒体反代（用于 HLS 分片） ──
    if (p === '/proxy/media') {
      const target = url.searchParams.get('u');
      const ref = url.searchParams.get('ref');
      const k = url.searchParams.get('k') || '';
      if (!target) return sendJson(res, 400, { error: 'missing u' });
      const hdrs = ref ? { Referer: ref } : {};
      return await handleMediaProxy(req, res, target, hdrs, false, k);
    }

    // ── 虚拟 Emby API ──
    if (ep === '/System/Info/Public') {
      return sendJson(res, 200, {
        ProductName: 'Emby Server',
        ServerName: config.serverName || 'EmbyX Gateway',
        Id: config.serverId,
        Version: '3.1.4',
      });
    }

    if (ep === '/Users/AuthenticateByName' && req.method === 'POST') {
      const body = await readJsonBody(req);
      const username = String(body.Username || '').trim();
      const password = body.Pw !== undefined ? String(body.Pw) : (body.Password !== undefined ? String(body.Password) : '');
      if (username !== config.auth.username || password !== config.auth.password) {
        addLog('error', 'Auth', `登录失败 (401): ${username || '(空)'}`);
        return sendJson(res, 401, { error: '用户名或密码错误' });
      }
      addLog('info', 'Auth', `EmbyX 登录成功: ${username}`);
      return sendJson(res, 200, {
        AccessToken: config.auth.token,
        ServerId: config.serverId,
        User: {
          Id: 'park-user-1',
          Name: config.auth.username,
          Policy: { IsAdministrator: false, EnableContentDeletion: false },
        },
        SessionInfo: { UserId: 'park-user-1' },
      });
    }

    // 其余虚拟 Emby 接口需要校验 AccessToken（原生 Emby 图片端点免鉴权）
    if (!/^\/Items\/[^/]+\/Images\/Primary/.test(ep) && !isEmbyAuthorized(req, url)) {
      return sendJson(res, 401, { error: 'Unauthorized' });
    }

    if (ep === '/System/Info') {
      return sendJson(res, 200, {
        ProductName: 'Emby Server',
        ServerName: config.serverName || 'EmbyX Gateway',
        Id: config.serverId,
        Version: '3.1.4',
      });
    }

    if (/^\/Users\/[^/]+$/.test(ep) && req.method === 'GET') {
      return sendJson(res, 200, {
        Id: 'park-user-1',
        Name: config.auth.username,
        Policy: { IsAdministrator: false, EnableContentDeletion: false },
      });
    }

    if (/^\/Users\/[^/]+\/Views$/.test(ep)) {
      const items = getEnabledPlugins().map((pl) => ({
        Id: `lib_${pl.key}`,
        Name: pl.manifest.name,
        CollectionType: isPhotoPlugin(pl) ? 'photos' : (isDramaPlugin(pl) ? 'tvshows' : 'movies'),
        Type: 'CollectionFolder',
      }));
      return sendJson(res, 200, { Items: items, TotalRecordCount: items.length });
    }

    // ── 短剧剧季与分集端点（适配 EmbyX 短剧模式） ──
    const seasonsMatch = ep.match(/^\/Shows\/([^/]+)\/Seasons$/);
    if (seasonsMatch) {
      const seriesId = decodeURIComponent(seasonsMatch[1]);
      const parsed = parseEmbyId(seriesId);
      if (!parsed) return sendJson(res, 200, { Items: [], TotalRecordCount: 0 });
      return sendJson(res, 200, {
        Items: [{ Id: seriesId, Name: '第 1 季', Type: 'Season', IndexNumber: 1, SeriesId: seriesId }],
        TotalRecordCount: 1,
      });
    }

    const episodesMatch = ep.match(/^\/Shows\/([^/]+)\/Episodes$/);
    if (episodesMatch) {
      const seriesId = decodeURIComponent(episodesMatch[1]);
      const parsed = parseEmbyId(seriesId);
      if (!parsed) return sendJson(res, 200, { Items: [], TotalRecordCount: 0 });
      const plugin = getPlugin(parsed.pluginKey);
      if (!plugin) return sendJson(res, 200, { Items: [], TotalRecordCount: 0 });
      const result = await getSeriesEpisodes(plugin, parsed.rawId, seriesId);
      return sendJson(res, 200, result);
    }

    if (/^\/Users\/[^/]+\/Items$/.test(ep)) {
      const includeTypes = url.searchParams.get('IncludeItemTypes') || '';
      const filters = url.searchParams.get('Filters') || '';
      if (includeTypes === 'Playlist') {
        return sendJson(res, 200, { Items: [], TotalRecordCount: 0 });
      }
      if (filters.includes('IsFavorite')) {
        const favItems = [...favorites]
          .map((id) => (itemCache.has(id) ? toEmbyItem(id, itemCache.get(id)) : null))
          .filter(Boolean);
        return sendJson(res, 200, { Items: favItems, TotalRecordCount: favItems.length });
      }

      const idsParam = (url.searchParams.get('Ids') || '').trim();
      if (idsParam) {
        const list = idsParam
          .split(',')
          .map((s) => decodeURIComponent(s.trim()))
          .filter(Boolean)
          .map((id) => {
            let meta = itemCache.get(id);
            const parsed = parseEmbyId(id);
            if (!meta && parsed) {
              meta = { pluginKey: parsed.pluginKey, rawId: parsed.rawId, chapterId: parsed.chapterId, title: parsed.rawId };
            }
            if (!meta) return null;
            return id.startsWith('pks.') ? toEmbySeries(id, meta) : toEmbyItem(id, meta);
          })
          .filter(Boolean);
        return sendJson(res, 200, { Items: list, TotalRecordCount: list.length });
      }

      const parentId = url.searchParams.get('ParentId') || '';
      const recursive = url.searchParams.get('Recursive') !== 'false';
      const startIndex = Math.max(0, Number(url.searchParams.get('StartIndex') || 0));
      const limit = Math.max(1, Math.min(150, Number(url.searchParams.get('Limit') || 30)));
      const searchTerm = (url.searchParams.get('SearchTerm') || '').trim();

      // 下钻进入短剧子文件夹（Series）时直接返回分集列表
      if (parentId.startsWith('pks.')) {
        const parsed = parseEmbyId(parentId);
        const plugin = parsed ? getPlugin(parsed.pluginKey) : null;
        if (!plugin) return sendJson(res, 200, { Items: [], TotalRecordCount: 0 });
        const result = await getSeriesEpisodes(plugin, parsed.rawId, parentId);
        return sendJson(res, 200, result);
      }

      let plugin = null;
      if (parentId.startsWith('lib_')) {
        plugin = getPlugin(parentId.slice(4));
      }
      if (!plugin) plugin = getEnabledPlugins()[0];
      if (!plugin) return sendJson(res, 200, { Items: [], TotalRecordCount: 0 });

      // 下钻进入图集子文件夹（PhotoAlbum）时按需展开该套图
      if (parentId.startsWith('pka.')) {
        const parsed = parseEmbyId(parentId);
        const plugin = parsed ? getPlugin(parsed.pluginKey) : null;
        if (!plugin) return sendJson(res, 200, { Items: [], TotalRecordCount: 0 });
        const t0 = Date.now();
        const cached = itemCache.get(parentId) || {};
        const items = await getGalleryPhotos(plugin, parsed.rawId, cached);
        addLog('info', 'Items', `[${routeMode(plugin.key)}] ${plugin.key} 套图展开 -> ${items.length}张 (${Date.now() - t0}ms)`);
        return sendJson(res, 200, { Items: items, TotalRecordCount: items.length });
      }

      // 短剧类 / 图集类 / 普通视频类分流
      const t0 = Date.now();
      const wantsSeries = !recursive && !searchTerm && isDramaPlugin(plugin) && includeTypes.includes('Series');
      const wantsAlbums = !recursive && !searchTerm && isPhotoPlugin(plugin) && !isIllustrationPlugin(plugin) && (includeTypes.includes('PhotoAlbum') || includeTypes.includes('Folder'));
      const result = isPhotoPlugin(plugin)
        ? (wantsAlbums
          ? await fetchPhotoAlbums(plugin, { startIndex, limit, searchTerm })
          : await fetchPhotoItems(plugin, { startIndex, limit, searchTerm }))
        : (recursive && isDramaPlugin(plugin))
          ? await fetchFlattenedDramaEpisodes(plugin, { startIndex, limit, searchTerm })
          : await fetchPluginItems(plugin, { startIndex, limit, searchTerm, asSeries: wantsSeries });
      const pageNo = Math.floor(startIndex / Math.max(1, limit)) + 1;
      addLog('info', 'Items', `[${routeMode(plugin.key)}] ${plugin.key} 第${pageNo}页 -> ${result.Items.length}条 (${Date.now() - t0}ms)${searchTerm ? ` 搜索:${searchTerm}` : ''}`);
      return sendJson(res, 200, result);
    }

    const singleItemMatch = ep.match(/^\/Users\/[^/]+\/Items\/([^/]+)$/);
    if (singleItemMatch) {
      const id = decodeURIComponent(singleItemMatch[1]);
      let meta = itemCache.get(id);
      const parsed = parseEmbyId(id);
      if (!meta && parsed) {
        meta = { pluginKey: parsed.pluginKey, rawId: parsed.rawId, chapterId: parsed.chapterId, title: parsed.rawId };
      }
      if (!meta) return sendJson(res, 404, { error: 'Not found' });
      // 按需补全视频简介与标签
      if ((!meta.overview || !meta.tags?.length) && parsed) {
        const plugin = getPlugin(parsed.pluginKey);
        if (plugin) {
          try {
            const detail = await fetchPluginDetail(plugin, parsed.rawId);
            if (detail) {
              if (!meta.overview && detail.description) meta.overview = detail.description;
              if (!meta.tags?.length) meta.tags = extractTagNames(detail);
              if (!meta.cover && detail.cover) meta.cover = detail.cover;
              if (parsed.kind === 'episode' && !meta.seriesName && detail.title) meta.seriesName = detail.title;
              if (parsed.kind !== 'episode' && detail.title) meta.title = detail.title;
              itemCache.set(id, meta);
            }
          } catch {}
        }
      }
      if (parsed?.kind === 'series') {
        const cachedDetail = detailCache.get(`${parsed.pluginKey}:${parsed.rawId}`)?.detail || null;
        return sendJson(res, 200, toEmbySeries(id, meta, cachedDetail));
      }
      return sendJson(res, 200, toEmbyItem(id, meta));
    }

    const favMatch = ep.match(/^\/Users\/[^/]+\/FavoriteItems\/([^/]+)$/);
    if (favMatch) {
      const id = decodeURIComponent(favMatch[1]);
      if (req.method === 'POST') favorites.add(id);
      if (req.method === 'DELETE') favorites.delete(id);
      return sendJson(res, 200, { IsFavorite: favorites.has(id) });
    }

    const imgMatch = ep.match(/^\/Items\/([^/]+)\/Images\/Primary/);
    if (imgMatch) {
      const id = decodeURIComponent(imgMatch[1]);
      let meta = itemCache.get(id);
      if (!meta) {
        const parsed = parseEmbyId(id);
        if (parsed) {
          meta = itemCache.get(makeSeriesId(parsed.pluginKey, parsed.rawId)) || itemCache.get(makeEmbyId(parsed.pluginKey, parsed.rawId));
        }
      }
      if (!meta || !meta.cover) {
        res.writeHead(404);
        return res.end();
      }
      const plugin = getPlugin(meta.pluginKey);
      const cachedImg = imageCache.get(meta.cover);
      if (cachedImg && Date.now() - cachedImg.ts < 30 * 60 * 1000) {
        res.writeHead(200, {
          'Content-Type': cachedImg.ct,
          'Cache-Control': 'public, max-age=3600',
          'Access-Control-Allow-Origin': '*',
        });
        return res.end(cachedImg.buf);
      }
      const headers = { ...(plugin?.manifest?.imageHeaders || {}) };
      const imgRes = await proxyFetch(meta.cover, {
        headers,
        timeout: 20000,
        useProxy: getPluginUseProxy(meta.pluginKey),
      });
      if (!imgRes.ok) {
        res.writeHead(imgRes.status);
        return res.end();
      }
      let buf = Buffer.from(await imgRes.arrayBuffer());
      buf = decryptImageBuffer(buf, plugin?.manifest?.imageDecrypt);
      let ct = imgRes.headers.get('content-type') || 'image/jpeg';
      if (buf[0] === 0xff && buf[1] === 0xd8) ct = 'image/jpeg';
      else if (buf[0] === 0x89 && buf[1] === 0x50) ct = 'image/png';
      else if (buf[0] === 0x52 && buf[1] === 0x49) ct = 'image/webp';
      setImageCache(meta.cover, buf, ct);
      res.writeHead(200, {
        'Content-Type': ct,
        'Cache-Control': 'public, max-age=3600',
        'Access-Control-Allow-Origin': '*',
      });
      return res.end(buf);
    }

    const pbMatch = ep.match(/^\/Items\/([^/]+)\/PlaybackInfo$/);
    if (pbMatch) {
      const id = decodeURIComponent(pbMatch[1]);
      const parsed = parseEmbyId(id);
      const stream = await resolveVideoStream(id);
      const isHls = stream.format === 'hls';
      const title = itemCache.get(id)?.title || parsed?.rawId || id;
      addLog('info', 'Play', `[${routeMode(parsed?.pluginKey)}] ${parsed?.pluginKey || '-'} · ${title} (${isHls ? 'HLS' : 'MP4'})`);
      prefetchNextStreams(id, 3);
      const encId = encodeURIComponent(id);
      const encKey = encodeURIComponent(config.auth.token);
      const mp4Path = `/emby/Videos/${encId}/stream.mp4?Static=true&MediaSourceId=${encId}&api_key=${encKey}`;
      const hlsPath = `/emby/Videos/${encId}/master.m3u8?MediaSourceId=${encId}&api_key=${encKey}`;
      const source = {
        Id: id,
        Name: title,
        Type: 'Default',
        Protocol: 'Http',
        IsRemote: false,
        Path: stream.url,
        Container: isHls ? 'hls' : 'mp4',
        SupportsDirectPlay: true,
        SupportsDirectStream: true,
        SupportsTranscoding: isHls,
        DirectStreamUrl: isHls ? hlsPath : mp4Path,
        TranscodingUrl: isHls ? hlsPath : undefined,
        TranscodingSubProtocol: isHls ? 'hls' : undefined,
        TranscodingContainer: isHls ? 'ts' : undefined,
        DefaultAudioStreamIndex: 1,
        MediaStreams: [
          { Index: 0, Type: 'Video', Codec: 'h264', Width: 720, Height: 1280, IsDefault: true },
          { Index: 1, Type: 'Audio', Codec: 'aac', Channels: 2, IsDefault: true },
        ],
      };
      return sendJson(res, 200, { MediaSources: [source], PlaySessionId: `ps_${Date.now()}` });
    }

    const vidMatch = ep.match(/^\/Videos\/([^/]+)\/(stream(?:\.[^/]+)?|master\.m3u8|main\.m3u8)$/);
    if (vidMatch) {
      const id = decodeURIComponent(vidMatch[1]);
      const mode = vidMatch[2];
      const parsed = parseEmbyId(id);
      const stream = await resolveVideoStream(id);
      const isM3u8Req = mode.endsWith('.m3u8');
      if (!isM3u8Req && stream.format === 'hls') {
        return sendJson(res, 415, { error: 'HLS stream requires master.m3u8' });
      }
      const lk = `${id}:${mode}`;
      const now = Date.now();
      if (!streamLogSeen.has(lk) || now - streamLogSeen.get(lk) > 10000) {
        streamLogSeen.set(lk, now);
        if (streamLogSeen.size > 200) streamLogSeen.clear();
        const title = itemCache.get(id)?.title || parsed?.rawId || id;
        addLog('info', 'Stream', `[${routeMode(parsed?.pluginKey)}] ${parsed?.pluginKey || '-'} · ${title} -> ${mode}`);
      }
      return await handleMediaProxy(req, res, stream.url, stream.headers, isM3u8Req || stream.format === 'hls', parsed?.pluginKey || '');
    }

    // 静默兜底会话、转码清理与偏好接口
    if (ep.startsWith('/Sessions/Playing') || ep === '/Sessions/Capabilities/Full' || ep === '/Videos/ActiveEncodings') {
      res.writeHead(204, { 'Access-Control-Allow-Origin': '*' });
      return res.end();
    }
    if (ep === '/Sessions') {
      return sendJson(res, 200, []);
    }
    if (ep.startsWith('/DisplayPreferences/')) {
      return sendJson(res, 200, { Id: 'usersettings', CustomPrefs: {} });
    }

    sendJson(res, 404, { error: `Unknown endpoint: ${p}` });
  } catch (err) {
    console.error(`[Error] ${req.method} ${p}:`, err.message);
    addLog('error', `${req.method} ${p}`, err.message);
    sendJson(res, 500, { error: err.message });
  }
});

process.on('unhandledRejection', (err) => {
  console.error('[UnhandledRejection]', err?.message || err);
  addLog('error', 'UnhandledRejection', err?.message || err);
});
process.on('uncaughtException', (err) => {
  console.error('[UncaughtException]', err?.message || err);
  addLog('error', 'UncaughtException', err?.message || err);
});

// 启动后低优先级后台静默预热已启用的非 browser 插件首屏（并发 2，避免阻塞）
async function warmupPlugins() {
  const queue = getEnabledPlugins().filter((p) => (p.manifest.network?.mode || 'auto') !== 'browser');
  const worker = async () => {
    while (queue.length) {
      const pl = queue.shift();
      try {
        if (isDramaPlugin(pl)) {
          await fetchFlattenedDramaEpisodes(pl, { startIndex: 0, limit: 12 });
        } else {
          await fetchPluginItems(pl, { startIndex: 0, limit: 12 });
        }
      } catch {}
    }
  };
  await Promise.all([worker(), worker()]);
}

await initAllPlugins();
server.listen(PORT, HOST, () => {
  console.log(`[EmbyX Studio] listening on http://${HOST}:${PORT}`);
  console.log(`[EmbyX Studio] Admin UI: http://127.0.0.1:${PORT}/admin`);
  console.log(`[EmbyX Studio] Admin Auth: ${ADMIN_PASSWORD ? 'enabled (ADMIN_PASSWORD)' : 'disabled'}`);
  console.log(`[EmbyX Studio] Proxy: ${config.proxy || '(direct)'}`);
  addLog('info', 'Gateway', `服务已启动 (${PORT})，已加载 ${listPlugins().length} 个插件，代理: ${config.proxy || '直连'}`);
  setTimeout(() => warmupPlugins().catch(() => {}), 1500);
});
