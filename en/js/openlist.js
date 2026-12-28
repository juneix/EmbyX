/**
 * EmbyX OpenList (AList API) Adapter (Zero-dependency, Vanilla JS)
 * Handles:
 * - Server detection & URL / path parsing
 * - Guest mode & Username/Password (/api/auth/login) authentication
 * - Folder structure to Media Library (Views) mapping
 * - Video listing with real pagination (page / per_page)
 * - Stream direct URL (raw_url) lazy resolution
 */
(function (window) {
    'use strict';

    const VIDEO_EXTS = /\.(mp4|mkv|webm|mov|m4v|flv|ts|avi|strm)(\?|#|$)/i;
    const PHOTO_EXTS = /\.(jpg|jpeg|png|gif|webp|bmp|avif|heic|heif|tif|tiff)(\?|#|$)/i;

    class OpenListManager {
        constructor() {
            this.origin = '';
            this.basePath = '/';
            this.token = '';
            this.user = '';
            this.serverId = '';
            this._rawUrlCache = new Map();
        }

        parseUrl(serverUrl) {
            try {
                let s = (serverUrl || '').trim().replace(/\/+$/, '');
                if (!s.startsWith('http://') && !s.startsWith('https://')) {
                    s = 'http://' + s;
                }
                const u = new URL(s);
                const proxyMatch = u.pathname.match(/^(.*?\/proxy\/lan\/[^/]+)(\/.*)?$/);
                if (proxyMatch) {
                    return {
                        origin: u.origin + proxyMatch[1],
                        basePath: decodeURIComponent(proxyMatch[2] || '').replace(/\/+$/, '') || '/'
                    };
                }
                let origin = u.origin;
                let basePath = decodeURIComponent(u.pathname).replace(/\/+$/, '') || '/';
                return { origin, basePath };
            } catch (e) {
                return { origin: (serverUrl || '').trim().replace(/\/+$/, ''), basePath: '/' };
            }
        }

        getHeaders() {
            const headers = { 'Content-Type': 'application/json' };
            const token = this.token || (typeof localStorage !== 'undefined' && localStorage.getItem('openlist_token')) || '';
            if (token) {
                headers['Authorization'] = token;
            }
            return headers;
        }

        async detect(serverUrl) {
            const { origin, basePath } = this.parseUrl(serverUrl);
            if (!origin) return false;

            // 1. Check if port is 5244 or 5245
            try {
                const u = new URL(origin);
                if (u.port === '5244' || u.port === '5245') {
                    try {
                        const r = await fetch(`${origin}/api/public/settings`, { method: 'GET' });
                        if (r.ok) {
                            const data = await r.json();
                            if (data && data.code === 200) return true;
                        }
                    } catch (e) {}
                    return true;
                }
            } catch (e) {}

            // 2. Check /api/public/settings
            try {
                const r = await fetch(`${origin}/api/public/settings`, { method: 'GET' });
                if (r.ok) {
                    const data = await r.json();
                    if (data && data.code === 200) return true;
                }
            } catch (e) {}

            // 3. Check /api/fs/list on basePath
            try {
                const r = await fetch(`${origin}/api/fs/list`, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ path: basePath || '/', page: 1, per_page: 1 })
                });
                if (r.ok) {
                    const data = await r.json();
                    if (data && (data.code === 200 || data.code === 401)) return true;
                }
            } catch (e) {}

            return false;
        }

        async resolveServerId(origin, token, isGuest) {
            // 1. Try public settings first (shared across all clients, including guest)
            try {
                const res = await fetch(`${origin}/api/public/settings`, { method: 'GET' });
                if (res.ok) {
                    const json = await res.json();
                    const ssoOrigin = json.data?.sso_postmessage_origin || '';
                    if (ssoOrigin.startsWith('embyx:')) {
                        const uuid = ssoOrigin.slice(6).trim();
                        if (uuid.length >= 16) {
                            this.serverId = uuid;
                            if (typeof localStorage !== 'undefined') {
                                localStorage.setItem('emby_server_id', uuid);
                            }
                            return uuid;
                        }
                    }
                }
            } catch (e) {
                console.warn('[OpenList] resolveServerId public settings check failed:', e);
            }

            // 2. If not found and user has logged in with credentials, check if admin can initialize it
            if (!isGuest && token) {
                try {
                    const tokenRes = await fetch(`${origin}/api/admin/setting/get?key=token`, {
                        method: 'GET',
                        headers: { 'Authorization': token }
                    });
                    if (tokenRes.ok) {
                        const tokenJson = await tokenRes.json();
                        const tokenVal = tokenJson.data?.value || '';
                        const match = tokenVal.match(/[0-9a-fA-F]{8}-?[0-9a-fA-F]{4}-?[0-9a-fA-F]{4}-?[0-9a-fA-F]{4}-?[0-9a-fA-F]{12}/);
                        if (match) {
                            const uuid = match[0].replace(/-/g, '').toLowerCase();
                            await fetch(`${origin}/api/admin/setting/save`, {
                                method: 'POST',
                                headers: {
                                    'Authorization': token,
                                    'Content-Type': 'application/json'
                                },
                                body: JSON.stringify([{ key: 'sso_postmessage_origin', value: 'embyx:' + uuid }])
                            });
                            this.serverId = uuid;
                            if (typeof localStorage !== 'undefined') {
                                localStorage.setItem('emby_server_id', uuid);
                            }
                            return uuid;
                        }
                    }
                } catch (e) {
                    console.warn('[OpenList] resolveServerId admin injection failed:', e);
                }
            }

            // 3. Fallback for unbound servers
            const fallbackId = 'openlist-unbound-' + (btoa(origin).replace(/[^a-zA-Z0-9]/g, '').slice(0, 16));
            this.serverId = fallbackId;
            if (typeof localStorage !== 'undefined') {
                localStorage.setItem('emby_server_id', fallbackId);
            }
            return fallbackId;
        }

        async authenticate({ server, user, pwd }) {
            const { origin, basePath } = this.parseUrl(server);
            this.origin = origin;
            this.basePath = basePath;
            this.user = user || 'guest';

            let token = '';
            // If user is 'guest' (case-insensitive) or empty, treat as pure anonymous guest (no token sent)
            const isGuest = (!user || user.toLowerCase() === 'guest' || !pwd);
            if (!isGuest && pwd) {
                // Account login mode
                const res = await fetch(`${origin}/api/auth/login`, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ username: user, password: pwd })
                });
                if (!res.ok) throw new Error(`OpenList 登录失败: HTTP ${res.status}`);
                const data = await res.json();
                if (data.code !== 200 || !data.data?.token) {
                    throw new Error(data.message || 'OpenList 账号或密码错误');
                }
                token = data.data.token;
                this.token = token;
            } else {
                // Anonymous mode (like OrbitMate, no Authorization header)
                const reqBody = { path: basePath, page: 1, per_page: 1 };
                if (pwd) reqBody.password = pwd; // Support folder password

                const res = await fetch(`${origin}/api/fs/list`, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify(reqBody)
                });
                if (!res.ok) throw new Error(`OpenList 访问失败: HTTP ${res.status}`);
                const data = await res.json();
                if (data.code === 401) {
                    const msg = data.message || '';
                    if (/guest.*disabled/i.test(msg)) {
                        throw new Error('此服务器已禁用 Guest 访客，请填写账号和密码登录');
                    }
                    throw new Error(msg || '此目录需要密码或登录访问');
                }
                if (data.code !== 200) {
                    throw new Error(data.message || 'OpenList 连接失败');
                }
            }

            const serverId = await this.resolveServerId(origin, token, isGuest);

            if (typeof localStorage !== 'undefined') {
                localStorage.setItem('embyx_server_type', 'openlist');
                localStorage.setItem('openlist_origin', origin);
                localStorage.setItem('openlist_base_path', basePath);
                localStorage.setItem('emby_server_id', serverId);
                if (token) localStorage.setItem('openlist_token', token);
                else localStorage.removeItem('openlist_token');
                if (pwd && isGuest) localStorage.setItem('openlist_dir_pwd', pwd);
                else localStorage.removeItem('openlist_dir_pwd');
            }

            return {
                // Root path yields no trailing slash so the same server has a single canonical form
                server: basePath === '/' ? origin : origin + basePath,
                user: this.user,
                token: token || 'guest_token',
                userId: 'openlist-user',
                serverId: serverId
            };
        }

        initFromStorage() {
            if (typeof localStorage === 'undefined') return;
            this.origin = localStorage.getItem('openlist_origin') || '';
            this.basePath = localStorage.getItem('openlist_base_path') || '/';
            this.token = localStorage.getItem('openlist_token') || '';
            this.user = localStorage.getItem('emby_user') || 'guest';
            this.serverId = localStorage.getItem('emby_server_id') || '';
            if (!this.origin && localStorage.getItem('emby_server')) {
                const parsed = this.parseUrl(localStorage.getItem('emby_server'));
                this.origin = parsed.origin;
                this.basePath = parsed.basePath;
            }
        }

        async fetchViews() {
            this.initFromStorage();
            if (!this.origin) return { Items: [] };
            try {
                const res = await fetch(`${this.origin}/api/fs/list`, {
                    method: 'POST',
                    headers: this.getHeaders(),
                    body: JSON.stringify({ path: this.basePath, page: 1, per_page: 0 })
                });
                if (!res.ok) return { Items: [] };
                const json = await res.json();
                if (json.code !== 200 || !json.data?.content) return { Items: [] };

                const dirs = json.data.content.filter(f => f.is_dir);
                const items = dirs.map(d => ({
                    Id: this.basePath === '/' ? `/${d.name}` : `${this.basePath}/${d.name}`,
                    Name: d.name,
                    CollectionType: 'folders',
                    Type: 'Folder',
                    IsFolder: true
                }));

                return {
                    Items: [
                        { Id: this.basePath, Name: '全部', CollectionType: 'photos', Type: 'Folder', IsFolder: true },
                        ...items
                    ]
                };
            } catch (e) {
                console.error('[OpenList] fetchViews error:', e);
                return { Items: [] };
            }
        }

        /**
         * Client-side unified sort (/api/fs/list does not support dynamic order_by params)
         * Folders always stay on top; mode: 'default' modified desc | 'name-asc' natural asc | 'name-desc' natural desc
         */
        _sortItems(items, mode = 'default') {
            if (!Array.isArray(items) || items.length < 2) return items;
            const natCmp = (a, b) => String(a || '').localeCompare(String(b || ''), undefined, { numeric: true, sensitivity: 'base' });
            const getName = (it) => it?.FileName || it?.Name || '';
            const getTime = (it) => {
                const raw = it?.modified || it?.DateCreated || '';
                const t = raw ? Date.parse(raw) : NaN;
                return Number.isNaN(t) ? 0 : t;
            };
            items.sort((a, b) => {
                const fa = !!(a?.IsFolder || a?.Type === 'Folder');
                const fb = !!(b?.IsFolder || b?.Type === 'Folder');
                if (fa !== fb) return fa ? -1 : 1;
                if (fa || mode === 'name-asc') return natCmp(getName(a), getName(b));
                if (mode === 'name-desc') return natCmp(getName(b), getName(a));
                const ta = getTime(a);
                const tb = getTime(b);
                if (ta !== tb) return tb - ta;
                return natCmp(getName(b), getName(a));
            });
            return items;
        }

        async fetchItems({ path, startIndex = 0, limit = 50, isFolderMode = false, searchTerm = '' } = {}) {
            this.initFromStorage();
            const targetPath = path || this.basePath || '/';
            const page = Math.floor(startIndex / limit) + 1;
            const perPage = limit;

            try {
                const res = await fetch(`${this.origin}/api/fs/list`, {
                    method: 'POST',
                    headers: this.getHeaders(),
                    body: JSON.stringify({
                        path: targetPath,
                        page: page,
                        per_page: perPage,
                        refresh: false
                    })
                });
                if (!res.ok) throw new Error(`OpenList HTTP ${res.status}`);
                const json = await res.json();
                if (json.code !== 200) {
                    throw new Error(json.message || '获取列表失败');
                }
                // 越界页码时 OpenList 返回 content: null 而非空数组，视为空页
                const total = json.data?.total || 0;
                let contents = json.data?.content || [];

                if (searchTerm) {
                    const st = searchTerm.toLowerCase();
                    contents = contents.filter(f => f.name.toLowerCase().includes(st));
                }
                contents = contents.filter(f => f && f.name !== '.embyx');

                // Build fast file index for same-name poster and NFO lookup in this directory
                const fileMap = new Map();
                let dirPosterFile = null;
                let dirNfoFile = null;
                for (let i = 0; i < contents.length; i++) {
                    const f = contents[i];
                    if (!f.is_dir) {
                        const lower = f.name.toLowerCase();
                        fileMap.set(lower, f);
                        if (!dirPosterFile && /^(poster|cover|folder)\.(jpg|jpeg|png|webp)$/i.test(lower)) {
                            dirPosterFile = f;
                        }
                        if (!dirNfoFile && lower === 'collection.nfo') {
                            dirNfoFile = f;
                        }
                    }
                }
                const dirPosterUrl = dirPosterFile ? this._imageUrl(dirPosterFile) : '';
                const dirNfoPath = dirNfoFile ? (targetPath === '/' ? `/${dirNfoFile.name}` : `${targetPath}/${dirNfoFile.name}`) : '';
                const dirNfoUrl = dirNfoFile ? this._imageUrl(dirNfoFile) : '';

                const items = [];
                for (let i = 0; i < contents.length; i++) {
                    const f = contents[i];
                    const isVideo = VIDEO_EXTS.test(f.name);
                    if (!f.is_dir && !isVideo) continue;
                    if (f.is_dir && !isFolderMode) continue;

                    const filePath = targetPath === '/' ? `/${f.name}` : `${targetPath}/${f.name}`;
                    const extIdx = f.name.lastIndexOf('.');
                    const baseName = extIdx !== -1 ? f.name.substring(0, extIdx) : f.name;
                    const lowerBase = baseName.toLowerCase();

                    // Same-name poster match (or directory poster fallback)
                    let posterUrl = '';
                    if (!f.is_dir) {
                        const posterCandidates = [
                            `${lowerBase}.jpg`, `${lowerBase}.jpeg`, `${lowerBase}.png`, `${lowerBase}.webp`,
                            `${lowerBase}-poster.jpg`, `${lowerBase}-poster.jpeg`, `${lowerBase}-poster.png`, `${lowerBase}-poster.webp`,
                            `${lowerBase}.cover.jpg`, `${lowerBase}.cover.jpeg`, `${lowerBase}.cover.png`, `${lowerBase}.cover.webp`
                        ];
                        for (let j = 0; j < posterCandidates.length; j++) {
                            const cand = fileMap.get(posterCandidates[j]);
                            if (cand) {
                                posterUrl = this._imageUrl(cand);
                                break;
                            }
                        }
                    }

                    // Same-name NFO match
                    let nfoPath = '';
                    if (!f.is_dir) {
                        const nfoCand = fileMap.get(`${lowerBase}.nfo`);
                        if (nfoCand) {
                            nfoPath = targetPath === '/' ? `/${nfoCand.name}` : `${targetPath}/${nfoCand.name}`;
                        }
                    }

                    // OpenList 不为视频提供可用的缩略图：条目的 f.thumb 是 ffmpeg 抽帧快照，
                    // 服务端未装 ffprobe 时直接 500。这里绝不取 f.thumb，只用同名/目录封面；
                    // 封面缺失就留空，由页面回退到本地占位图，不产生任何 5xx 请求。
                    const thumbUrl = f.is_dir ? '' : posterUrl;
                    const folderName = targetPath.split('/').filter(Boolean).pop() || '';
                    items.push({
                        Id: filePath,
                        Name: f.is_dir ? f.name : baseName,
                        FileName: f.name,
                        Type: f.is_dir ? 'Folder' : 'Movie',
                        MediaType: f.is_dir ? 'Folder' : 'Video',
                        IsFolder: f.is_dir,
                        Path: filePath,
                        size: f.size,
                        modified: f.modified,
                        thumb: thumbUrl,
                        ImageTags: thumbUrl ? { Primary: thumbUrl } : null,
                        _isOpenList: true,
                        _rawUrl: null,
                        _signedUrl: f.is_dir ? '' : this._imageUrl(f),
                        _origin: this.origin,
                        _nfoPath: nfoPath,
                        _nfoLoaded: false,
                        _folderPath: targetPath,
                        _folderName: folderName,
                        _folderThumb: dirPosterUrl
                    });
                }

                // Defer raw_url resolution to getPlayUrl() on playback to avoid bursting /api/fs/get on large directories

                this._sortItems(items, isFolderMode ? 'name-asc' : 'default');

                const effectiveTotal = (contents.length < perPage || total <= perPage) ? items.length : total;
                return {
                    Items: items,
                    TotalRecordCount: effectiveTotal,
                    folderThumb: dirPosterUrl,
                    folderNfoPath: dirNfoPath,
                    folderNfoUrl: dirNfoUrl
                };
            } catch (e) {
                console.error('[OpenList] fetchItems error:', e);
                throw e;
            }
        }

        async _getUserBasePath() {
            const cacheKey = `${this.origin}|${this.token || 'guest'}`;
            if (!this._userBasePathCache) this._userBasePathCache = new Map();
            if (this._userBasePathCache.has(cacheKey)) return this._userBasePathCache.get(cacheKey);
            try {
                const res = await fetch(`${this.origin}/api/me`, { headers: this.getHeaders() });
                if (res.ok) {
                    const json = await res.json();
                    const bp = (json.data?.base_path || '/').replace(/\/+$/, '');
                    const normalized = bp === '/' ? '' : bp;
                    this._userBasePathCache.set(cacheKey, normalized);
                    return normalized;
                }
            } catch (e) {}
            this._userBasePathCache.set(cacheKey, '');
            return '';
        }

        async fetchVideos({ path, ids = null, startIndex = 0, limit = 150, isFolderMode = false, isRandom = false, searchTerm = '', isPlayerOne = false, isAppend = false, isLoadMore = false, inSubfolder = false } = {}) {
            if (ids && (Array.isArray(ids) ? ids.length > 0 : String(ids).trim().length > 0)) {
                return this.fetchItemsByPaths(ids);
            }
            if (!isFolderMode && !isAppend && !isLoadMore && !inSubfolder) {
                const indexed = await this.fetchIndexedVideos({ path, limit, isRandom, searchTerm });
                if (indexed) return indexed;
            }
            if (isRandom && !isFolderMode && !searchTerm && isPlayerOne && !inSubfolder) {
                return this.fetchRandomSubfolderBatch({ path, limit, reset: !isAppend && !isLoadMore });
            }
            return this.fetchItems({ path, startIndex, limit, isFolderMode, searchTerm });
        }

        async fetchItemsByPaths(ids) {
            this.initFromStorage();
            const list = Array.isArray(ids)
                ? ids.map(s => String(s).trim()).filter(Boolean)
                : String(ids || '').split(',').map(s => s.trim()).filter(Boolean);
            if (!list.length) return { Items: [], TotalRecordCount: 0 };

            const items = [];
            const CONCURRENCY = 4;
            for (let i = 0; i < list.length; i += CONCURRENCY) {
                const batch = list.slice(i, i + CONCURRENCY);
                const resolved = await Promise.all(batch.map(async (filePath) => {
                    try {
                        const res = await fetch(`${this.origin}/api/fs/get`, {
                            method: 'POST',
                            headers: this.getHeaders(),
                            body: JSON.stringify({ path: filePath })
                        });
                        if (!res.ok) return null;
                        const json = await res.json();
                        if (json.code !== 200 || !json.data) return null;
                        const f = json.data;
                        if (f.is_dir) return null;
                        const name = f.name || filePath.split('/').pop() || filePath;
                        const extIdx = name.lastIndexOf('.');
                        const baseName = extIdx !== -1 ? name.substring(0, extIdx) : name;
                        const parent = filePath.substring(0, filePath.lastIndexOf('/')) || '/';
                        const folderName = parent.split('/').filter(Boolean).pop() || '';
                        return {
                            Id: filePath,
                            Name: baseName,
                            FileName: name,
                            Type: 'Movie',
                            MediaType: 'Video',
                            IsFolder: false,
                            Path: filePath,
                            size: f.size || 0,
                            thumb: '',
                            ImageTags: null,
                            _isOpenList: true,
                            _rawUrl: f.raw_url || null,
                            _origin: this.origin,
                            _folderPath: parent,
                            _folderName: folderName,
                            _folderThumb: ''
                        };
                    } catch (e) {
                        return null;
                    }
                }));
                resolved.forEach(it => { if (it) items.push(it); });
            }
            await this._populateIndexedThumbs(items);
            return { Items: items, TotalRecordCount: items.length };
        }

        // Prefer server-side search index; returns null when unavailable
        async fetchIndexedVideos({ path, limit = 150, isRandom = false, searchTerm = '' } = {}) {
            this.initFromStorage();
            if (!this.origin) return null;
            if (!this._searchUnavailable) this._searchUnavailable = new Set();
            const originKey = `${this.origin}|${this.token || 'guest'}`;
            if (this._searchUnavailable.has(originKey)) return null;

            const targetPath = path || this.basePath || '/';
            const perPage = 200;
            const maxPages = 3;
            const collected = [];
            let rawTotal = 0;

            try {
                const userBasePath = await this._getUserBasePath();
                for (let page = 1; page <= maxPages; page++) {
                    const res = await fetch(`${this.origin}/api/fs/search`, {
                        method: 'POST',
                        headers: this.getHeaders(),
                        body: JSON.stringify({
                            parent: targetPath,
                            keywords: searchTerm || '',
                            scope: 2,
                            page,
                            per_page: perPage
                        })
                    });
                    if (!res.ok) {
                        if (page === 1) this._searchUnavailable.add(originKey);
                        return null;
                    }
                    const json = await res.json();
                    if (json.code !== 200 || !json.data) {
                        if (page === 1) this._searchUnavailable.add(originKey);
                        return null;
                    }
                    rawTotal = json.data.total || 0;
                    const contents = json.data.content || [];
                    if (page === 1 && rawTotal === 0 && contents.length === 0) {
                        return null;
                    }
                    for (let i = 0; i < contents.length; i++) {
                        const f = contents[i];
                        if (!f || f.is_dir) continue;
                        if (f.type !== 2 && !VIDEO_EXTS.test(f.name || '')) continue;

                        let relParent = (f.parent || '/').replace(/\/+$/, '') || '/';
                        if (userBasePath && (relParent === userBasePath || relParent.startsWith(userBasePath + '/'))) {
                            relParent = relParent.slice(userBasePath.length) || '/';
                        }
                        const filePath = relParent === '/' ? `/${f.name}` : `${relParent}/${f.name}`;
                        const extIdx = f.name.lastIndexOf('.');
                        const baseName = extIdx !== -1 ? f.name.substring(0, extIdx) : f.name;
                        const folderName = relParent.split('/').filter(Boolean).pop() || '';
                        collected.push({
                            Id: filePath,
                            Name: baseName,
                            FileName: f.name,
                            Type: 'Movie',
                            MediaType: 'Video',
                            IsFolder: false,
                            Path: filePath,
                            size: f.size || 0,
                            thumb: '',
                            ImageTags: null,
                            _isOpenList: true,
                            _rawUrl: null,
                            _origin: this.origin,
                            _folderPath: relParent,
                            _folderName: folderName,
                            _folderThumb: ''
                        });
                    }
                    if (contents.length < perPage || page * perPage >= rawTotal) break;
                    if (!isRandom && collected.length >= limit) break;
                }

                if (collected.length === 0) return null;

                if (isRandom) {
                    for (let i = collected.length - 1; i > 0; i--) {
                        const j = Math.floor(Math.random() * (i + 1));
                        [collected[i], collected[j]] = [collected[j], collected[i]];
                    }
                }

                const resultItems = collected.slice(0, limit);
                await this._populateIndexedThumbs(resultItems);

                return {
                    Items: resultItems,
                    TotalRecordCount: collected.length
                };
            } catch (e) {
                console.warn('[OpenList] fetchIndexedVideos fallback:', e);
                return null;
            }
        }

        async _populateIndexedThumbs(items) {
            if (!items || items.length === 0) return;
            if (!this._dirThumbCache) this._dirThumbCache = new Map();
            const uniqueDirs = Array.from(new Set(items.map(it => it._folderPath || '/')));
            const pending = uniqueDirs.filter(dir => !this._dirThumbCache.has(`${this.origin}|${dir}`));
            const CONCURRENCY = 4;
            for (let i = 0; i < pending.length; i += CONCURRENCY) {
                const batch = pending.slice(i, i + CONCURRENCY);
                await Promise.all(batch.map(async (dir) => {
                    const cacheKey = `${this.origin}|${dir}`;
                    try {
                        const res = await fetch(`${this.origin}/api/fs/list`, {
                            method: 'POST',
                            headers: this.getHeaders(),
                            body: JSON.stringify({ path: dir, page: 1, per_page: 0, refresh: false })
                        });
                        if (!res.ok) { this._dirThumbCache.set(cacheKey, null); return; }
                        const json = await res.json();
                        if (json.code !== 200 || !json.data) { this._dirThumbCache.set(cacheKey, null); return; }
                        const fileMap = new Map();
                        let dirPosterFile = null;
                        for (const f of (json.data.content || [])) {
                            if (!f || f.is_dir || !f.name) continue;
                            const lower = f.name.toLowerCase();
                            fileMap.set(lower, f);
                            if (!dirPosterFile && /^(poster|cover|folder)\.(jpg|jpeg|png|webp)$/i.test(lower)) {
                                dirPosterFile = f;
                            }
                        }
                        this._dirThumbCache.set(cacheKey, {
                            fileMap,
                            dirPosterUrl: dirPosterFile ? this._imageUrl(dirPosterFile) : ''
                        });
                    } catch (e) {
                        this._dirThumbCache.set(cacheKey, null);
                    }
                }));
            }
            for (const item of items) {
                if (item.thumb) continue;
                const entry = this._dirThumbCache.get(`${this.origin}|${item._folderPath || '/'}`);
                if (!entry) continue;
                const lowerBase = (item.Name || '').toLowerCase();
                const candidates = [
                    `${lowerBase}.jpg`, `${lowerBase}.jpeg`, `${lowerBase}.png`, `${lowerBase}.webp`,
                    `${lowerBase}-poster.jpg`, `${lowerBase}-poster.jpeg`, `${lowerBase}-poster.png`, `${lowerBase}-poster.webp`,
                    `${lowerBase}.cover.jpg`, `${lowerBase}.cover.jpeg`, `${lowerBase}.cover.png`, `${lowerBase}.cover.webp`
                ];
                let posterUrl = '';
                for (let j = 0; j < candidates.length; j++) {
                    const cand = entry.fileMap.get(candidates[j]);
                    if (cand) { posterUrl = this._imageUrl(cand); break; }
                }
                if (posterUrl) {
                    item.thumb = posterUrl;
                    item.ImageTags = { Primary: posterUrl };
                }
                if (entry.dirPosterUrl && !item._folderThumb) item._folderThumb = entry.dirPosterUrl;
            }
        }

        // First-level subfolder random sampling
        async fetchRandomSubfolderBatch({ path, limit = 150, sampleDirs = 3, reset = false } = {}) {
            this.initFromStorage();
            const targetPath = path || this.basePath || '/';
            const cacheKey = `${this.origin}|${targetPath}`;
            if (!this._subfolderCache) this._subfolderCache = new Map();
            if (!this._sampledSubfolders) this._sampledSubfolders = new Map();

            let dirs = this._subfolderCache.get(cacheKey);
            if (!dirs || reset) {
                try {
                    const res = await fetch(`${this.origin}/api/fs/list`, {
                        method: 'POST',
                        headers: this.getHeaders(),
                        body: JSON.stringify({ path: targetPath, page: 1, per_page: 0, refresh: false })
                    });
                    if (!res.ok) throw new Error(`OpenList HTTP ${res.status}`);
                    const json = await res.json();
                    if (json.code !== 200) throw new Error(json.message || 'Failed to list directory');
                    const contents = json.data?.content || [];
                    dirs = contents
                        .filter(f => f && f.is_dir && f.name !== '.embyx')
                        .map(d => (targetPath === '/' ? `/${d.name}` : `${targetPath}/${d.name}`));
                    this._subfolderCache.set(cacheKey, dirs);
                } catch (e) {
                    console.warn('[OpenList] subfolder probe failed, fallback to fetchItems:', e);
                    return this.fetchItems({ path: targetPath, startIndex: 0, limit, isFolderMode: false });
                }
            }

            if (!dirs || dirs.length === 0) {
                return this.fetchItems({ path: targetPath, startIndex: 0, limit, isFolderMode: false });
            }

            if (reset) this._sampledSubfolders.delete(cacheKey);
            let visited = this._sampledSubfolders.get(cacheKey);
            if (!visited) {
                visited = new Set();
                this._sampledSubfolders.set(cacheKey, visited);
            }

            let pool = dirs.filter(d => !visited.has(d));
            if (pool.length === 0) {
                visited.clear();
                pool = [...dirs];
            }

            for (let i = pool.length - 1; i > 0; i--) {
                const j = Math.floor(Math.random() * (i + 1));
                [pool[i], pool[j]] = [pool[j], pool[i]];
            }
            const picked = pool.slice(0, Math.min(sampleDirs, pool.length));
            picked.forEach(d => visited.add(d));

            const perDirLimit = Math.max(20, Math.ceil(limit / picked.length));
            const results = await Promise.all(picked.map(async (subPath) => {
                try {
                    const res = await this.fetchItems({ path: subPath, startIndex: 0, limit: perDirLimit, isFolderMode: false });
                    return res.Items || [];
                } catch (e) {
                    return [];
                }
            }));

            const merged = [];
            for (const list of results) merged.push(...list);

            if (merged.length === 0) {
                return this.fetchItems({ path: targetPath, startIndex: 0, limit, isFolderMode: false });
            }

            for (let i = merged.length - 1; i > 0; i--) {
                const j = Math.floor(Math.random() * (i + 1));
                [merged[i], merged[j]] = [merged[j], merged[i]];
            }

            return {
                Items: merged.slice(0, limit),
                TotalRecordCount: merged.length
            };
        }

        /**
         * Photo listing for the gallery (pic.html).
         * Unlike fetchItems (video / folder drill-down), this keeps only image files,
         * resolves the direct image URL as `thumb`, and maps it onto EmbyX's photo model.
         */
        async fetchPhotos({ path, startIndex = 0, limit = 150, ids = null, searchTerm = '', isFolderMode = false } = {}) {
            this.initFromStorage();

            // Favorites (client-side only): Id is the absolute path, so resolve each one
            // independently instead of listing a single directory.
            if (ids) {
                const paths = String(ids).split(',').map(s => s.trim()).filter(Boolean);
                const resolved = await Promise.all(paths.map(async (filePath) => {
                    try {
                        const getRes = await fetch(`${this.origin}/api/fs/get`, {
                            method: 'POST',
                            headers: this.getHeaders(),
                            body: JSON.stringify({ path: filePath })
                        });
                        if (!getRes.ok) return null;
                        const getJson = await getRes.json();
                        if (getJson.code !== 200 || !getJson.data) return null;
                        const d = getJson.data;
                        const name = d.name || filePath.split('/').pop() || filePath;
                        if (d.is_dir || !PHOTO_EXTS.test(name)) return null;
                        return this._makePhotoItem(filePath, name, d.size, d.modified, '', d);
                    } catch (e) {
                        return null;
                    }
                }));
                const items = resolved.filter(Boolean);
                await this._resolvePhotoUrls(items.filter(it => !it._photoUrl));
                return { Items: items, TotalRecordCount: items.length };
            }

            const targetPath = path || this.basePath || '/';
            const page = Math.floor(startIndex / limit) + 1;
            const perPage = limit;

            try {
                const res = await fetch(`${this.origin}/api/fs/list`, {
                    method: 'POST',
                    headers: this.getHeaders(),
                    body: JSON.stringify({
                        path: targetPath,
                        page: page,
                        per_page: perPage,
                        refresh: false
                    })
                });
                if (!res.ok) throw new Error(`OpenList HTTP ${res.status}`);
                const json = await res.json();
                if (json.code !== 200) {
                    throw new Error(json.message || '获取照片列表失败');
                }
                // 越界页码时 OpenList 返回 content: null 而非空数组，视为空页
                const total = json.data?.total || 0;
                let contents = json.data?.content || [];

                if (searchTerm) {
                    const st = searchTerm.toLowerCase();
                    contents = contents.filter(f => f.name.toLowerCase().includes(st));
                }
                contents = contents.filter(f => f && f.name !== '.embyx');

                // Fast index of sibling files for same-name metadata sidecars and Live Photo pairing
                const fileMap = new Map();
                const liveVideoMap = new Map();
                const consumedVideoPaths = new Set();
                let dirPosterFile = null;
                const LIVE_EXCLUDED_BASE = /^(folder|poster|cover)$|(-post|-poster|-thumb|-fanart|-banner|-logo|-clearart|-backdrop|\.cover)$/i;
                const LIVE_MAX_BYTES = 25 * 1024 * 1024;
                for (let i = 0; i < contents.length; i++) {
                    const cf = contents[i];
                    if (cf.is_dir || !cf.name) continue;
                    const lower = cf.name.toLowerCase();
                    fileMap.set(lower, cf);
                    if (!dirPosterFile && /^(poster|cover|folder)\.(jpg|jpeg|png|webp)$/i.test(lower)) {
                        dirPosterFile = cf;
                    }
                    if (VIDEO_EXTS.test(cf.name) && !/\.strm(\?|#|$)/i.test(cf.name)) {
                        const dot = cf.name.lastIndexOf('.');
                        const b = (dot > 0 ? cf.name.substring(0, dot) : cf.name).toLowerCase();
                        if (!LIVE_EXCLUDED_BASE.test(b) && (cf.size || 0) > 0 && (cf.size || 0) <= LIVE_MAX_BYTES) {
                            liveVideoMap.set(b, cf);
                        }
                    }
                }
                const dirPosterUrl = dirPosterFile ? this._imageUrl(dirPosterFile) : '';

                const includeVideos = arguments[0]?.includeVideos === true;
                const items = [];
                for (let i = 0; i < contents.length; i++) {
                    const f = contents[i];
                    const filePath = targetPath === '/' ? `/${f.name}` : `${targetPath}/${f.name}`;
                    if (f.is_dir) {
                        if (!isFolderMode) continue;
                        items.push({
                            Id: filePath,
                            Name: f.name,
                            FileName: f.name,
                            Type: 'Folder',
                            MediaType: 'Folder',
                            IsFolder: true,
                            Path: filePath,
                            modified: f.modified,
                            thumb: '',
                            ImageTags: null,
                            _isOpenList: true,
                            _origin: this.origin
                        });
                        continue;
                    }
                    if (!PHOTO_EXTS.test(f.name)) continue;

                    const extIdx = f.name.lastIndexOf('.');
                    const baseName = extIdx !== -1 ? f.name.substring(0, extIdx) : f.name;
                    const lowerBase = baseName.toLowerCase();

                    const nfoCand = fileMap.get(`${lowerBase}.nfo`);
                    const nfoPath = nfoCand ? (targetPath === '/' ? `/${nfoCand.name}` : `${targetPath}/${nfoCand.name}`) : '';

                    const photoItem = this._makePhotoItem(filePath, f.name, f.size, f.modified, nfoPath, f);
                    // Live Photo: strict same base filename (no -poster/.cover etc.) + <=25MB companion video
                    if (!LIVE_EXCLUDED_BASE.test(lowerBase) && liveVideoMap.has(lowerBase)) {
                        const vf = liveVideoMap.get(lowerBase);
                        const vPath = targetPath === '/' ? `/${vf.name}` : `${targetPath}/${vf.name}`;
                        photoItem._isLivePhoto = true;
                        photoItem._liveVideoItem = {
                            Id: vPath,
                            Path: vPath,
                            FileName: vf.name,
                            Type: 'Video',
                            MediaType: 'Video',
                            size: vf.size || 0,
                            _isOpenList: true,
                            _rawUrl: null,
                            _origin: this.origin
                        };
                        consumedVideoPaths.add(vPath);
                    }
                    items.push(photoItem);
                }

                if (includeVideos) {
                    for (let i = 0; i < contents.length; i++) {
                        const f = contents[i];
                        if (!f || f.is_dir || !VIDEO_EXTS.test(f.name || '')) continue;
                        const filePath = targetPath === '/' ? `/${f.name}` : `${targetPath}/${f.name}`;
                        if (consumedVideoPaths.has(filePath)) continue;
                        const extIdx = f.name.lastIndexOf('.');
                        const baseName = extIdx !== -1 ? f.name.substring(0, extIdx) : f.name;
                        const lowerBase = baseName.toLowerCase();
                        let posterUrl = '';
                        const posterCandidates = [
                            `${lowerBase}.jpg`, `${lowerBase}.jpeg`, `${lowerBase}.png`, `${lowerBase}.webp`,
                            `${lowerBase}-poster.jpg`, `${lowerBase}-poster.jpeg`, `${lowerBase}-poster.png`, `${lowerBase}-poster.webp`,
                            `${lowerBase}-post.jpg`, `${lowerBase}-post.jpeg`, `${lowerBase}-post.png`, `${lowerBase}-post.webp`,
                            `${lowerBase}.cover.jpg`, `${lowerBase}.cover.jpeg`, `${lowerBase}.cover.png`, `${lowerBase}.cover.webp`
                        ];
                        for (let j = 0; j < posterCandidates.length; j++) {
                            const cand = fileMap.get(posterCandidates[j]);
                            if (cand) { posterUrl = this._imageUrl(cand); break; }
                        }
                        const thumbUrl = posterUrl || dirPosterUrl;
                        items.push({
                            Id: filePath,
                            Name: baseName,
                            FileName: f.name,
                            Type: 'Video',
                            MediaType: 'Video',
                            IsFolder: false,
                            Path: filePath,
                            size: f.size || 0,
                            modified: f.modified,
                            thumb: thumbUrl,
                            ImageTags: thumbUrl ? { Primary: thumbUrl } : null,
                            _isOpenList: true,
                            _isVideo: true,
                            _rawUrl: null,
                            _origin: this.origin
                        });
                    }
                }

                // Skip standalone videos so their resolved video URL never overwrites sibling poster thumbs
                await this._resolvePhotoUrls(items.filter(it => !it.IsFolder && !it._isVideo && !it._photoUrl));

                // Load directory-level embyx-meta.json once and attach Overview / Tags
                const metaCand = fileMap.get('embyx-meta.json');
                if (metaCand) {
                    try {
                        const metaPath = targetPath === '/' ? `/${metaCand.name}` : `${targetPath}/${metaCand.name}`;
                        const metaGetRes = await fetch(`${this.origin}/api/fs/get`, {
                            method: 'POST',
                            headers: this.getHeaders(),
                            body: JSON.stringify({ path: metaPath })
                        });
                        if (metaGetRes.ok) {
                            const metaGetJson = await metaGetRes.json();
                            const metaUrl = metaGetJson?.data?.raw_url;
                            if (metaUrl) {
                                const metaRes = await fetch(metaUrl);
                                if (metaRes.ok) {
                                    const metaJson = await metaRes.json();
                                    const metaMap = metaJson?.items || {};
                                    for (let i = 0; i < items.length; i++) {
                                        const it = items[i];
                                        if (!it || it.IsFolder) continue;
                                        const entry = metaMap[it.FileName];
                                        if (!entry) continue;
                                        if (entry.overview) it.Overview = String(entry.overview);
                                        if (Array.isArray(entry.tags) && entry.tags.length) it.Tags = entry.tags;
                                    }
                                }
                            }
                        }
                    } catch (e) {}
                }

                this._sortItems(items, isFolderMode ? 'name-desc' : 'default');

                return {
                    Items: items,
                    TotalRecordCount: total
                };
            } catch (e) {
                console.error('[OpenList] fetchPhotos error:', e);
                throw e;
            }
        }

        /**
         * 服务端签好的直链：`thumb` 字段形如 `/d/<path>?type=thumb&sign=...`。
         * 去掉 type=thumb 即得同签名原文件直链（图片是原图，视频是原始码流），
         * 不额外发请求，也避开了 `/d/<path>` 裸路径在签名校验下的 401。
         *
         * 仅用于**图片条目**：视频条目的 thumb 指向 ffmpeg 抽帧快照，
         * 服务端未装 ffprobe 时会 500，因此视频一律不取该字段。
         */
        _imageUrl(file) {
            if (!file || !file.thumb) return '';
            return this._stripThumbFlag(file.thumb);
        }

        _stripThumbFlag(url) {
            if (!url) return '';
            return url.replace(/([?&])type=thumb&?/, '$1').replace(/[?&]$/, '');
        }

        _makePhotoItem(filePath, fileName, size, modified, nfoPath, file) {
            const extIdx = fileName.lastIndexOf('.');
            const baseName = extIdx !== -1 ? fileName.substring(0, extIdx) : fileName;
            const url = file ? this._imageUrl(file) : '';
            // 服务端缩略图（type=thumb 管线）仅图片可用；实例未开启 thumbnail 时会回退原图
            const thumbUrl = file && file.thumb ? file.thumb : '';
            return {
                Id: filePath,
                Name: baseName,
                FileName: fileName,
                Type: 'Photo',
                MediaType: 'Photo',
                IsFolder: false,
                Path: filePath,
                size: size,
                modified: modified,
                thumb: url,
                ImageTags: url ? { Primary: url } : null,
                _photoUrl: url,
                _thumbUrl: thumbUrl,
                _isOpenList: true,
                _origin: this.origin,
                _nfoPath: nfoPath || '',
                _nfoLoaded: false
            };
        }

        /**
         * Bounded-concurrency direct-URL resolution for a page of photos.
         * OpenList 的 /d/ 裸路径在开启签名校验时会返回 401，必须以 /api/fs/get 返回的
         * raw_url（/p/...?sign=...）为准；并发限制避免一次 150 张照片打爆请求队列。
         */
        async _resolvePhotoUrls(items, concurrency = 6) {
            let cursor = 0;
            const worker = async () => {
                while (cursor < items.length) {
                    const item = items[cursor++];
                    try {
                        const res = await fetch(`${this.origin}/api/fs/get`, {
                            method: 'POST',
                            headers: this.getHeaders(),
                            body: JSON.stringify({ path: item.Path })
                        });
                        if (res.ok) {
                            const json = await res.json();
                            const raw = json.code === 200 ? json.data?.raw_url : '';
                            if (raw) {
                                item._photoUrl = raw;
                                item.thumb = raw;
                                item.ImageTags = { Primary: raw };
                                continue;
                            }
                        }
                    } catch (e) {}
                    // 降级：无签名裸路径（仅对关闭签名校验的实例有效）
                    const fallback = `${this.origin}/d${encodeURI(item.Path)}`;
                    if (!item._photoUrl) {
                        item._photoUrl = fallback;
                        item.thumb = fallback;
                        item.ImageTags = { Primary: fallback };
                    }
                }
            };
            await Promise.all(Array.from({ length: Math.min(concurrency, items.length) }, worker));
        }

        /**
         * 网格视图用的缩略图直链。服务端开启 thumbnail 时 f.thumb 指向压缩后的小图，
         * 可显著加快瀑布流加载；未开启时 thumb 为空或指向原图，此处统一回退到原图，
         * 页面只需给 <img> 挂 onerror 兜底即可，无需感知差异。
         */
        getPhotoThumbUrl(item) {
            if (!item) return '';
            return item._thumbUrl || this.getPhotoUrl(item);
        }

        /**
         * Direct image URL for a photo item. Resolved eagerly by fetchPhotos; if an item
         * reaches here without one, resolve it lazily and keep the fallback for now.
         */
        getPhotoUrl(item) {
            if (!item) return '';
            if (item._isVideo) return item.thumb || '';
            if (item._photoUrl) return item._photoUrl;
            this.initFromStorage();
            const filePath = item.Path || item.Id;
            if (!filePath) return '';
            const fallback = `${this.origin}/d${encodeURI(filePath)}`;
            item._photoUrl = fallback;
            this._resolvePhotoUrls([item], 1).catch(() => {});
            return fallback;
        }

        async loadNfo(item) {
            if (!item || !item._nfoPath || item._nfoLoaded) return;
            try {
                const res = await fetch(`${this.origin}/d${encodeURI(item._nfoPath)}`);
                if (!res.ok) return;
                const text = await res.text();
                const xml = new DOMParser().parseFromString(text, 'text/xml');
                const title = xml.querySelector('title')?.textContent;
                const plot = xml.querySelector('plot, outline')?.textContent;
                const year = xml.querySelector('year, premiered')?.textContent;
                if (title && title.trim()) item.Name = title.trim();
                if (plot && plot.trim()) item.Overview = plot.trim();
                if (year) {
                    const y = parseInt(year, 10);
                    if (!isNaN(y)) item.ProductionYear = y;
                }
                item._nfoLoaded = true;
            } catch (e) {
                console.warn('[OpenList] parse NFO error:', e);
            }
        }

        async loadFolderNfo(nfoPath, signedUrl = '') {
            if (!nfoPath && !signedUrl) return null;
            this.initFromStorage();
            try {
                let fetchUrl = signedUrl || '';
                if (!fetchUrl && nfoPath) {
                    const getRes = await fetch(`${this.origin}/api/fs/get`, {
                        method: 'POST',
                        headers: this.getHeaders(),
                        body: JSON.stringify({ path: nfoPath })
                    });
                    if (getRes.ok) {
                        const getJson = await getRes.json();
                        if (getJson.code === 200 && getJson.data?.raw_url) {
                            fetchUrl = getJson.data.raw_url;
                        }
                    }
                }
                if (!fetchUrl && nfoPath) {
                    fetchUrl = `${this.origin}/d${encodeURI(nfoPath)}`;
                }
                if (!fetchUrl) return null;
                const res = await fetch(fetchUrl);
                if (!res.ok) return null;
                const text = await res.text();
                const xml = new DOMParser().parseFromString(text, 'text/xml');
                const title = xml.querySelector('title')?.textContent?.trim() || '';
                const sortTitle = xml.querySelector('sorttitle')?.textContent?.trim() || '';
                const plot = xml.querySelector('plot, outline')?.textContent?.trim() || '';
                const extraUrls = Array.from(xml.querySelectorAll('url, website, link'))
                    .map(el => el.textContent?.trim())
                    .filter(u => u && /^https?:\/\//i.test(u));
                return { title, sortTitle, plot, extraUrls };
            } catch (e) {
                console.warn('[OpenList] loadFolderNfo error:', e);
                return null;
            }
        }

        /**
         * Delete a single file (physical, irreversible).
         * item is an entry from fetchItems; Id/Path are absolute paths.
         * Returns { ok, status, reason } matching EmbyXCommon.deleteMediaItem.
         */
        async remove(itemOrPath) {
            const filePath = typeof itemOrPath === 'string'
                ? itemOrPath
                : (itemOrPath && (itemOrPath.Path || itemOrPath.Id)) || '';
            if (!filePath) return { ok: false, status: 400, reason: 'bad-request' };
            if (!this.origin) this.initFromStorage();

            const idx = filePath.lastIndexOf('/');
            const dir = idx <= 0 ? '/' : filePath.slice(0, idx);
            const name = filePath.slice(idx + 1);
            if (!name) return { ok: false, status: 400, reason: 'bad-request' };

            try {
                const res = await fetch(`${this.origin}/api/fs/remove`, {
                    method: 'POST',
                    headers: this.getHeaders(),
                    body: JSON.stringify({ dir, names: [name] })
                });
                if (!res.ok) {
                    const reason = res.status === 401 || res.status === 403 ? 'forbidden' : 'server-error';
                    return { ok: false, status: res.status, reason };
                }
                const json = await res.json();
                if (json.code === 200) return { ok: true, status: 200 };
                // 403 / 401 业务码：无删除权限
                const reason = json.code === 401 || json.code === 403 ? 'forbidden' : 'server-error';
                return { ok: false, status: json.code, reason, message: json.message || '' };
            } catch (e) {
                return { ok: false, status: 0, reason: 'network', message: e.message || '' };
            }
        }

        /**
         * Read the current account permissions and decide whether deletion is allowed.
         * OpenList's permission is a bitmask; bit 7 (128) is PermRemove.
         * Guest mode (no token) can never delete.
         */
        async fetchCanRemove() {
            const token = this.token || (typeof localStorage !== 'undefined' && localStorage.getItem('openlist_token')) || '';
            if (!token) return false;
            if (!this.origin) this.initFromStorage();
            try {
                const res = await fetch(`${this.origin}/api/me`, { headers: this.getHeaders() });
                if (!res.ok) return false;
                const json = await res.json();
                if (json.code !== 200 || !json.data) return false;
                return ((Number(json.data.permission) || 0) & 128) !== 0;
            } catch (e) {
                return false;
            }
        }

        _dataRoot() {
            this.initFromStorage();
            const base = (this.basePath || '/').replace(/\/+$/, '');
            return `${base}/.embyx`;
        }

        async fetchCanWrite() {
            const token = this.token || (typeof localStorage !== 'undefined' && localStorage.getItem('openlist_token')) || '';
            if (!token) return false;
            if (!this.origin) this.initFromStorage();
            try {
                const res = await fetch(`${this.origin}/api/me`, { headers: this.getHeaders() });
                if (!res.ok) return false;
                const json = await res.json();
                if (json.code !== 200 || !json.data) return false;
                return ((Number(json.data.permission) || 0) & 8) !== 0;
            } catch (e) {
                return false;
            }
        }

        async _readJsonFile(filePath) {
            this.initFromStorage();
            try {
                const res = await fetch(`${this.origin}/api/fs/get`, {
                    method: 'POST',
                    headers: this.getHeaders(),
                    body: JSON.stringify({ path: filePath })
                });
                if (!res.ok) return null;
                const json = await res.json();
                if (json.code !== 200 || !json.data?.raw_url) return null;
                const dataRes = await fetch(json.data.raw_url);
                if (!dataRes.ok) return null;
                return await dataRes.json();
            } catch (e) {
                return null;
            }
        }

        async _writeJsonFile(filePath, payload) {
            const token = this.token || (typeof localStorage !== 'undefined' && localStorage.getItem('openlist_token')) || '';
            if (!token) return { ok: false, reason: 'no-permission' };
            if (!this.origin) this.initFromStorage();
            try {
                const res = await fetch(`${this.origin}/api/fs/put`, {
                    method: 'PUT',
                    headers: {
                        'Authorization': token,
                        'File-Path': encodeURIComponent(filePath),
                        'Content-Type': 'application/json'
                    },
                    body: JSON.stringify(payload, null, 2)
                });
                if (!res.ok) return { ok: false, reason: res.status === 403 || res.status === 401 ? 'no-permission' : 'error' };
                const json = await res.json();
                if (json.code === 200) return { ok: true };
                return { ok: false, reason: json.code === 403 || json.code === 401 ? 'no-permission' : 'error', msg: json.message || '' };
            } catch (e) {
                return { ok: false, reason: 'error', msg: e.message || '' };
            }
        }

        async loadFavorites() {
            const data = await this._readJsonFile(`${this._dataRoot()}/favorites.json`);
            const arr = Array.isArray(data) ? data : (Array.isArray(data?.items) ? data.items : []);
            return new Set(arr.map(x => String(x)));
        }

        async saveFavorites(favSet) {
            if (!(await this.fetchCanWrite())) {
                return { ok: false, reason: 'no-permission' };
            }
            const items = Array.from(favSet || []);
            return this._writeJsonFile(`${this._dataRoot()}/favorites.json`, {
                updatedAt: new Date().toISOString(),
                items
            });
        }

        async loadPlaylists() {
            this.initFromStorage();
            const dir = `${this._dataRoot()}/playlists`;
            try {
                const res = await fetch(`${this.origin}/api/fs/list`, {
                    method: 'POST',
                    headers: this.getHeaders(),
                    body: JSON.stringify({ path: dir, page: 1, per_page: 0, refresh: false })
                });
                if (!res.ok) return [];
                const json = await res.json();
                if (json.code !== 200 || !json.data) return [];
                const files = (json.data.content || []).filter(f => f && !f.is_dir && /\.json$/i.test(f.name || ''));
                const list = [];
                for (const f of files) {
                    const name = f.name.replace(/\.json$/i, '');
                    const data = await this._readJsonFile(`${dir}/${f.name}`);
                    const items = Array.isArray(data?.items) ? data.items : (Array.isArray(data) ? data : []);
                    list.push({ Id: name, Name: data?.name || name, items });
                }
                return list;
            } catch (e) {
                return [];
            }
        }

        async savePlaylist(name, items) {
            if (!(await this.fetchCanWrite())) {
                return { ok: false, reason: 'no-permission' };
            }
            const safeName = String(name || '').trim().replace(/[\\/:*?"<>|]/g, '_');
            if (!safeName) return { ok: false, reason: 'invalid-name' };
            return this._writeJsonFile(`${this._dataRoot()}/playlists/${safeName}.json`, {
                name: safeName,
                updatedAt: new Date().toISOString(),
                items: Array.isArray(items) ? items : []
            });
        }

        async loadHistory() {
            const data = await this._readJsonFile(`${this._dataRoot()}/history.json`);
            const arr = Array.isArray(data) ? data : (Array.isArray(data?.items) ? data.items : []);
            return arr.filter(x => x && (x.path || typeof x === 'string')).slice(0, 150).map(x => (
                typeof x === 'string' ? { path: x, ts: 0 } : { path: String(x.path), ts: Number(x.ts) || 0 }
            ));
        }

        scheduleSaveHistory(entries) {
            const list = (Array.isArray(entries) ? entries : [])
                .filter(x => x && (x.path || x.id))
                .slice(0, 150)
                .map(x => ({ path: String(x.path || x.id), ts: Number(x.ts) || Date.now() }));
            this._pendingHistory = list;
            if (!this._historyFlushBound && typeof document !== 'undefined') {
                this._historyFlushBound = true;
                const flush = () => { this.flushPendingHistory(); };
                document.addEventListener('visibilitychange', () => {
                    if (document.visibilityState === 'hidden') flush();
                });
                window.addEventListener('pagehide', flush);
            }
            if (this._historySaveTimer) clearTimeout(this._historySaveTimer);
            this._historySaveTimer = setTimeout(() => {
                this.flushPendingHistory();
            }, 12000);
        }

        async flushPendingHistory() {
            if (this._historySaveTimer) {
                clearTimeout(this._historySaveTimer);
                this._historySaveTimer = null;
            }
            if (!this._pendingHistory) return;
            const items = this._pendingHistory;
            this._pendingHistory = null;
            if (!(await this.fetchCanWrite())) return;
            await this._writeJsonFile(`${this._dataRoot()}/history.json`, {
                updatedAt: new Date().toISOString(),
                items
            });
        }

        async getPlayUrl(item) {
            if (!item) return '';
            if (item._rawUrl) return item._rawUrl;
            this.initFromStorage();
            const filePath = item.Path || item.Id;
            let resolvedUrl = '';
            try {
                const res = await fetch(`${this.origin}/api/fs/get`, {
                    method: 'POST',
                    headers: this.getHeaders(),
                    body: JSON.stringify({ path: filePath })
                });
                if (res.ok) {
                    const json = await res.json();
                    if (json.code === 200 && json.data?.raw_url) {
                        resolvedUrl = json.data.raw_url;
                    }
                }
            } catch (e) {}
            if (!resolvedUrl) {
                resolvedUrl = `${this.origin}/d${encodeURI(filePath)}`;
            }
            if (/\.strm(\?|#|$)/i.test(filePath || '')) {
                try {
                    const strmRes = await fetch(resolvedUrl);
                    if (strmRes.ok) {
                        const text = await strmRes.text();
                        const line = text.split(/\r?\n/).map(s => s.trim()).find(s => s && !s.startsWith('#'));
                        if (line && /^https?:\/\//i.test(line)) {
                            item._rawUrl = line;
                            return line;
                        }
                    }
                } catch (e) {}
            }
            item._rawUrl = resolvedUrl;
            return resolvedUrl;
        }
    }

    window.OpenListManager = new OpenListManager();
})(window);
