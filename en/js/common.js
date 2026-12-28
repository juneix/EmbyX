/**
 * EmbyX Common Utilities (Zero-dependency, Vanilla JS)
 * 1. Server URL normalization and authentication (Jellyfin 10.x & 12 compatible)
 * 2. Media library Views fetching and caching
 * 3. Favorites synchronization and toggling
 * 4. Media item deletion
 * 5. Poster and person avatar URL builder
 * 6. GitHub release update checker
 */
(function (window) {
    'use strict';

    const SERVER_TYPE_KEY = 'embyx_server_type';

    function getServerType() {
        return (typeof localStorage !== 'undefined' && localStorage.getItem(SERVER_TYPE_KEY)) || 'emby';
    }

    function setServerType(type) {
        if (typeof localStorage !== 'undefined') {
            localStorage.setItem(SERVER_TYPE_KEY, type || 'emby');
        }
    }

    const SERVER_TYPE_ICONS = {
        emby: 'img/emby.webp',
        jellyfin: 'img/jellyfin.webp',
        fnos: 'img/fnos.webp',
        openlist: 'img/openlist.webp'
    };

    // Show the logged-in server type icon at the right edge of the address input (supports explicit preview type)
    function updateServerTypeIcon(imgEl, explicitType = null) {
        if (!imgEl || typeof localStorage === 'undefined') return;
        if (explicitType !== null) {
            if (!explicitType) {
                imgEl.classList.add('hidden');
                return;
            }
            imgEl.src = SERVER_TYPE_ICONS[explicitType] || SERVER_TYPE_ICONS.emby;
            imgEl.classList.remove('hidden');
            return;
        }
        if (!localStorage.getItem('emby_server') || !localStorage.getItem('emby_token')) {
            imgEl.classList.add('hidden');
            return;
        }
        const type = getServerType();
        imgEl.src = SERVER_TYPE_ICONS[type] || SERVER_TYPE_ICONS.emby;
        imgEl.classList.remove('hidden');
    }

    // Page-level utilities shared by both EmbyApp pages; installed on the prototype once
    function installPageUtilities(AppClass) {
        if (!AppClass || !AppClass.prototype) return;
        const proto = AppClass.prototype;
        proto.getAuthHeaders = function (token = '', extra = {}) {
            return Object.assign(getAuthHeaders(this.config, token), extra);
        };
        proto.toggleLoading = function (show) {
            const el = this.dom.loading;
            if (!el) return;
            if (show) {
                el.classList.remove('hidden');
                const slideIdx = (this.state.currentIndex % 3 + 3) % 3;
                const btn = document.getElementById(`playBtn-${slideIdx}`);
                if (btn) btn.classList.remove('paused');
            } else {
                el.classList.add('hidden');
            }
        };
        proto.showToast = function (msg, duration = 3000) {
            if (this._toastTimer) clearTimeout(this._toastTimer);
            const t = this.dom.toast;
            if (!t) return;
            t.textContent = msg;
            t.classList.remove('opacity-0');
            this._toastTimer = setTimeout(() => t.classList.add('opacity-0'), duration);
        };
        proto.escapeHtml = function (str) {
            if (!str) return '';
            return String(str)
                .replace(/&/g, '&amp;')
                .replace(/</g, '&lt;')
                .replace(/>/g, '&gt;')
                .replace(/"/g, '&quot;')
                .replace(/'/g, '&#039;');
        };
    }

    // 1. Jellyfin authentication and route compatibility interceptor
    function enableJellyfinFetchProxy() {
        if (window._jellyfinProxyEnabled) return;
        const origFetch = window.fetch;
        window.fetch = function (url, options) {
            let isTargetReq = false;
            if (getServerType() === 'jellyfin' && typeof url === 'string') {
                const savedServer = localStorage.getItem('emby_server');
                if (savedServer) {
                    try {
                        const target = new URL(savedServer, location.href);
                        const request = new URL(url, location.href);
                        const basePath = target.pathname.replace(/\/+$/, '');
                        isTargetReq = request.origin === target.origin &&
                            (request.pathname === basePath || request.pathname.startsWith(basePath + '/'));
                    } catch (e) {}
                }
            }
            if (isTargetReq) {
                // 1. URL normalization (strip /emby/, rewrite lowercase api_key to ApiKey, inject required Client param for DisplayPreferences)
                if (url.includes('/emby/')) {
                    url = url.replace(/\/emby(?=\/|\?|$)/, '');
                }
                url = url.replace(/([?&])api_key=/i, '$1ApiKey=');
                if (url.includes('/DisplayPreferences/') && !/[?&]client=/i.test(url)) {
                    url += (url.includes('?') ? '&' : '?') + 'Client=EmbyX';
                }

                options = options ? Object.assign({}, options) : {};
                let headers = options.headers;

                let token = (typeof localStorage !== 'undefined' && localStorage.getItem('emby_token')) || '';
                let deviceName = (typeof localStorage !== 'undefined' && localStorage.getItem('emby_device_name')) || 'Web Browser';
                let deviceId = (typeof localStorage !== 'undefined' && localStorage.getItem('emby_device_id')) || '';
                let appVersion = (typeof localStorage !== 'undefined' && localStorage.getItem('emby_app_version')) || '1.1';

                // 检查传入的 headers 中是否已有 token 或 deviceId 信息
                let existingAuth = '';
                if (headers) {
                    if (typeof headers.get === 'function') {
                        existingAuth = headers.get('Authorization') || headers.get('X-Emby-Authorization') || '';
                    } else if (typeof headers === 'object') {
                        existingAuth = headers['Authorization'] || headers['authorization'] || headers['X-Emby-Authorization'] || headers['x-emby-authorization'] || '';
                    }
                }

                if (existingAuth) {
                    const tokenMatch = existingAuth.match(/Token="([^"]+)"/i);
                    if (tokenMatch) token = tokenMatch[1];
                    const deviceMatch = existingAuth.match(/Device="([^"]+)"/i);
                    if (deviceMatch) deviceName = deviceMatch[1];
                    const deviceIdMatch = existingAuth.match(/DeviceId="([^"]+)"/i);
                    if (deviceIdMatch) deviceId = deviceIdMatch[1];
                    const verMatch = existingAuth.match(/Version="([^"]+)"/i);
                    if (verMatch) appVersion = verMatch[1];
                }

                const standardAuth = buildAuthHeader({ client: 'EmbyX', deviceName, deviceId, appVersion, token });

                if (headers && typeof headers.set === 'function') {
                    headers.set('Authorization', standardAuth);
                    headers.set('X-Emby-Authorization', standardAuth);
                } else {
                    headers = Object.assign({}, headers);
                    headers['Authorization'] = standardAuth;
                    headers['X-Emby-Authorization'] = standardAuth;
                    options.headers = headers;
                }
            }
            return origFetch.call(this, url, options);
        };
        window._jellyfinProxyEnabled = true;
    }

    // 2. Media and image URL path normalization
    function normalizeUrl(url) {
        if (typeof url === 'string' && getServerType() === 'jellyfin') {
            return url.replace(/\/emby(?=\/|\?|$)/, '').replace(/([?&])api_key=/i, '$1ApiKey=');
        }
        return url;
    }
    const fixUrlForJellyfin = normalizeUrl;

    // 3. Detect fnOS Video /v endpoint
    async function detectFnOS(server) {
        try {
            const res = await fetch(`${server}/v/api/v1/sys/version`, {
                headers: { 'Accept': 'application/json' }
            });
            if (!res.ok) return false;
            const data = await res.json();
            return data?.code === 0 && !!data?.data?.version;
        } catch (e) {
            return false;
        }
    }

    // 4. Server URL auto-completion and normalization
    // Plaintext candidate ports for a bare IP without port: Emby/Jellyfin first, OpenList last.
    const AUTO_PORTS = ['8096', '8090', '5244'];

    function normalizeServerUrl(rawServer) {
        let server = (rawServer || '').trim().replace(/\/+$/, '');
        let isAutoFilled = false;
        let candidates = [];
        if (server && !server.startsWith('http')) {
            const host = server.split(':')[0];
            const isIP = /^(?:[0-9]{1,3}\.){3}[0-9]{1,3}$/.test(host) || host === 'localhost' || host === '127.0.0.1';
            const hasExplicitPort = server.includes(':');
            const isLocalHost = host === location.hostname;
            const explicitPort = hasExplicitPort ? server.split(':')[1] : '';
            const isPrivateOrVpnIp = (h) => {
                if (h === 'localhost' || h === '127.0.0.1') return true;
                const p = h.split('.').map(Number);
                if (p.length !== 4 || p.some(n => isNaN(n) || n < 0 || n > 255)) return false;
                return p[0] === 10 || p[0] === 127 ||
                    (p[0] === 172 && p[1] >= 16 && p[1] <= 31) ||
                    (p[0] === 192 && p[1] === 168) ||
                    (p[0] === 169 && p[1] === 254) ||
                    (p[0] === 100 && p[1] >= 64 && p[1] <= 127);
            };
            const lanProxyBase = location.pathname.includes('/app/juneix-embyx') ? (location.origin + '/app/juneix-embyx/proxy/lan/') : '';

            if (location.protocol === 'https:' && isIP && isLocalHost && (!explicitPort || explicitPort === '8096')) {
                server = location.origin + '/app/juneix-embyx/proxy/8096';
                isAutoFilled = true;
            } else if (location.protocol === 'https:' && lanProxyBase && isIP && isPrivateOrVpnIp(host)) {
                const targetHost = host === 'localhost' ? '127.0.0.1' : host;
                if (hasExplicitPort) {
                    server = `${lanProxyBase}${targetHost}:${explicitPort}`;
                } else {
                    candidates = AUTO_PORTS.map(port => `${lanProxyBase}${targetHost}:${port}`);
                    server = candidates[0];
                    isAutoFilled = true;
                }
            } else if (isIP && !hasExplicitPort) {
                candidates = AUTO_PORTS.map(port => `http://${host}:${port}`);
                server = candidates[0];
                isAutoFilled = true;
            } else {
                // Domains default to HTTPS/443; explicit ports are kept as-is, never guessed.
                server = (isIP ? 'http://' : 'https://') + server;
            }
        } else if (server && server.startsWith('http://') && location.protocol === 'https:' && location.pathname.includes('/app/juneix-embyx')) {
            try {
                const u = new URL(server);
                const h = u.hostname;
                const p = h.split('.').map(Number);
                const isPriv = h === 'localhost' || (p.length === 4 && (p[0] === 10 || p[0] === 127 || (p[0] === 172 && p[1] >= 16 && p[1] <= 31) || (p[0] === 192 && p[1] === 168) || (p[0] === 169 && p[1] === 254) || (p[0] === 100 && p[1] >= 64 && p[1] <= 127)));
                if (isPriv) {
                    const port = u.port || '80';
                    const targetHost = h === 'localhost' ? '127.0.0.1' : h;
                    const suffix = u.pathname && u.pathname !== '/' ? u.pathname.replace(/\/+$/, '') : '';
                    server = `${location.origin}/app/juneix-embyx/proxy/lan/${targetHost}:${port}${suffix}`;
                }
            } catch (e) {}
        }
        return { server, isAutoFilled, candidates };
    }

    // Build standard and Jellyfin 12 / Emby compatible Authorization header
    function buildAuthHeader({ client = 'EmbyX', deviceName = '', deviceId = '', appVersion = '', token = '' } = {}) {
        const c = client || 'EmbyX';
        const d = deviceName || (typeof localStorage !== 'undefined' && localStorage.getItem('emby_device_name')) || 'Web Browser';
        const id = deviceId || (typeof localStorage !== 'undefined' && localStorage.getItem('emby_device_id')) || ('EmbyX-' + Math.random().toString(36).slice(2, 10));
        const v = appVersion || (typeof localStorage !== 'undefined' && localStorage.getItem('emby_app_version')) || '1.1';
        let header = `MediaBrowser Client="${c}", Device="${d}", DeviceId="${id}", Version="${v}"`;
        if (token) header += `, Token="${token}"`;
        return header;
    }

    // Convenient helper to generate dual-auth headers object
    function getAuthHeaders(config = {}, token = '') {
        const t = token || config.token || (typeof localStorage !== 'undefined' && localStorage.getItem('emby_token')) || '';
        const header = buildAuthHeader({
            client: 'EmbyX',
            deviceName: config.deviceName,
            deviceId: config.deviceId,
            appVersion: config.appVersion,
            token: t
        });
        return {
            'Authorization': header,
            'X-Emby-Authorization': header
        };
    }

    // 5. Core authentication flow with fallback handling
    async function authenticate({ server, user, pwd, deviceName, deviceId, appVersion, isAutoFilled, candidates }) {
        const performAuth = async (targetServer) => {
            const fnOS = await detectFnOS(targetServer);

            // Determine server type (Priority: fnOS > Jellyfin > Emby > OpenList)
            let serverType = 'emby';
            let isEmbyOrJellyfin = false;
            if (fnOS) {
                serverType = 'fnos';
            } else {
                for (const path of ['/System/Info/Public', '/emby/System/Info/Public']) {
                    try {
                        const res = await fetch(`${targetServer}${path}`);
                        if (!res.ok) continue;
                        const d = await res.json();
                        const prod = (d.ProductName || '').toLowerCase();
                        if (prod.includes('jellyfin')) {
                            serverType = 'jellyfin';
                            isEmbyOrJellyfin = true;
                            break;
                        } else if (d.Id || d.Version || prod.includes('emby')) {
                            serverType = 'emby';
                            isEmbyOrJellyfin = true;
                            break;
                        }
                    } catch (e) {}
                }
            }

            // If not fnOS and not Emby/Jellyfin, detect OpenList
            if (!fnOS && !isEmbyOrJellyfin && window.OpenListManager && typeof window.OpenListManager.detect === 'function') {
                try {
                    const isOpenList = await window.OpenListManager.detect(targetServer);
                    if (isOpenList) {
                        setServerType('openlist');
                        const openListAuth = await window.OpenListManager.authenticate({ server: targetServer, user, pwd });
                        return {
                            data: { AccessToken: openListAuth.token, ServerId: openListAuth.serverId },
                            userId: openListAuth.userId,
                            serverType: 'openlist',
                            fnOS: false,
                            finalServer: openListAuth.server
                        };
                    }
                } catch (oe) {
                    console.warn('[OpenList] Detection/Auth error:', oe);
                    throw oe;
                }
            }

            setServerType(serverType);
            if (serverType === 'jellyfin') {
                enableJellyfinFetchProxy();
            }

            const authHeader = buildAuthHeader({ client: 'EmbyX', deviceName, deviceId, appVersion });
            const headers = {
                'Content-Type': 'application/json',
                'X-Emby-Authorization': authHeader,
                'Authorization': authHeader
            };
            const reqBody = JSON.stringify({
                Username: user,
                Pw: pwd || '',
                Password: pwd || ''
            });

            // Jellyfin 12 completely removed the /emby/ route; prefer root path for Jellyfin and fallback on 404
            const primaryPath = serverType === 'jellyfin' ? '/Users/AuthenticateByName' : '/emby/Users/AuthenticateByName';
            const fallbackPath = serverType === 'jellyfin' ? '/emby/Users/AuthenticateByName' : '/Users/AuthenticateByName';

            let res = await fetch(`${targetServer}${primaryPath}`, {
                method: 'POST',
                headers,
                body: reqBody
            });

            // If primary path returns 404, try alternative path
            if (res.status === 404) {
                try {
                    const fallbackRes = await fetch(`${targetServer}${fallbackPath}`, {
                        method: 'POST',
                        headers,
                        body: reqBody
                    });
                    if (fallbackRes.ok) {
                        res = fallbackRes;
                    }
                } catch (e) {}
            }

            if (!res.ok) {
                throw { status: res.status };
            }

            const data = await res.json();
            if (!data.AccessToken) {
                throw { status: 'NO_TOKEN' };
            }

            const userId = (data.SessionInfo && data.SessionInfo.UserId) || (data.User && data.User.Id) || (data.SessionInfo && data.SessionInfo.Id) || '';

            return { data, userId, serverType, fnOS: serverType === 'fnos' };
        };

        // Keep trying the next candidate only when the PORT missed.
        // 401/403/NO_TOKEN stops immediately — never replay the password to another service.
        const isPortMiss = (err) => {
            const status = err && err.status;
            if (status === 401 || status === 403 || status === 'NO_TOKEN') return false;
            if (!status) return true;            // unreachable / CORS / connection refused
            return status === 404 || status >= 500; // route missing / gateway error
        };

        const tryList = (Array.isArray(candidates) && candidates.length)
            ? candidates
            : (isAutoFilled && server.endsWith('/proxy/8096')
                ? [server, server.replace(/\/proxy\/8096$/, '')]
                : [server]);

        let lastErr = null;
        for (let i = 0; i < tryList.length; i++) {
            try {
                const auth = await performAuth(tryList[i]);
                return { ...auth, finalServer: auth.finalServer || tryList[i] };
            } catch (err) {
                lastErr = err;
                if (i === tryList.length - 1 || !isPortMiss(err)) throw err;
            }
        }
        throw lastErr;
    }

    // 6. Media library Views and Playlists fetching
    async function fetchLibrariesData({ server, token, userId, deviceName, deviceId, appVersion }) {
        if (getServerType() === 'openlist') {
            const playlistsData = { Items: [] };
            let viewsDataRaw = { Items: [] };
            if (window.OpenListManager && typeof window.OpenListManager.fetchViews === 'function') {
                viewsDataRaw = await window.OpenListManager.fetchViews();
            }
            // 与 Emby 分支保持同一份缓存键，媒体库弹窗可秒开并复用目录名称
            localStorage.setItem('emby_views_cache', JSON.stringify({ playlists: playlistsData, views: viewsDataRaw }));
            return { playlistsData, viewsDataRaw };
        }
        if (!server || !token || !userId) return { playlistsData: { Items: [] }, viewsDataRaw: { Items: [] } };
        const headers = getAuthHeaders({ deviceName, deviceId, appVersion, token });

        let playlistsData = { Items: [] };
        try {
            const playlistsRes = await fetch(`${server}/emby/Users/${userId}/Items?Recursive=true&IncludeItemTypes=Playlist&api_key=${token}`, {
                headers
            });
            if (playlistsRes.ok) {
                playlistsData = await playlistsRes.json();
            }
        } catch (e) {}

        const viewsRes = await fetch(`${server}/emby/Users/${userId}/Views?api_key=${token}`, {
            headers
        });
        const viewsDataRaw = viewsRes.ok ? await viewsRes.json() : { Items: [] };

        // Cache full views and playlists data
        localStorage.setItem('emby_views_cache', JSON.stringify({ playlists: playlistsData, views: viewsDataRaw }));

        return { playlistsData, viewsDataRaw };
    }

    // 7. Favorites management
    async function fetchFavorites({ server, token, userId, deviceName, deviceId, appVersion }) {
        if (getServerType() === 'openlist') {
            const raw = (typeof localStorage !== 'undefined' && localStorage.getItem('emby_favorites')) || '[]';
            try {
                return new Set(JSON.parse(raw));
            } catch (e) {
                return new Set();
            }
        }
        if (!server || !token || !userId) return null;
        const headers = getAuthHeaders({ deviceName, deviceId, appVersion, token });
        const res = await fetch(`${server}/emby/Users/${userId}/Items?api_key=${token}&Recursive=true&Filters=IsFavorite&Fields=Id`, {
            headers
        });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const data = await res.json();
        const favIds = (data && data.Items) ? data.Items.map(i => String(i.Id)) : [];
        localStorage.setItem('emby_favorites', JSON.stringify(favIds));
        return new Set(favIds);
    }

    async function syncFavoriteStatus({ server, token, userId, itemId, isFav, deviceName, deviceId, appVersion }) {
        if (getServerType() === 'openlist') {
            const raw = (typeof localStorage !== 'undefined' && localStorage.getItem('emby_favorites')) || '[]';
            let list = [];
            try { list = JSON.parse(raw); } catch (e) {}
            const strId = String(itemId);
            if (isFav) {
                if (!list.includes(strId)) list.push(strId);
            } else {
                list = list.filter(id => id !== strId);
            }
            localStorage.setItem('emby_favorites', JSON.stringify(list));
            return true;
        }
        if (!server || !token || !userId || !itemId) return false;
        const method = isFav ? 'POST' : 'DELETE';
        const headers = getAuthHeaders({ deviceName, deviceId, appVersion, token });
        const res = await fetch(`${server}/emby/Users/${userId}/FavoriteItems/${itemId}?api_key=${token}`, {
            method,
            headers
        });
        return res.ok;
    }

    // 8. Delete media item
    // Jellyfin 12 moved deletion to the root path /Items/{id}; the /emby/* compat layer
    // has no DELETE route (returns 404), so Jellyfin must use the root path explicitly.
    // Returns { ok, status, reason } to distinguish permission / server / not-found failures.
    async function deleteMediaItem({ server, token, itemId, deviceName, deviceId, appVersion }) {
        if (!server || !token || !itemId) return { ok: false, status: 400, reason: 'bad-request' };

        const type = getServerType();
        if (type === 'openlist') {
            if (!window.OpenListManager || typeof window.OpenListManager.remove !== 'function') {
                return { ok: false, status: 0, reason: 'unsupported' };
            }
            return window.OpenListManager.remove(itemId);
        }

        const headers = getAuthHeaders({ deviceName, deviceId, appVersion, token });
        const basePath = type === 'jellyfin' ? '' : '/emby';
        const res = await fetch(`${server}${basePath}/Items/${encodeURIComponent(itemId)}?api_key=${token}`, {
            method: 'DELETE',
            headers
        });

        if (res.ok) return { ok: true, status: res.status };

        let reason = 'error';
        if (res.status === 401 || res.status === 403) reason = 'forbidden';
        else if (res.status === 404) reason = 'not-found';
        else if (res.status >= 500) reason = 'server-error';
        return { ok: false, status: res.status, reason };
    }

    // 8.1 Whether the current account may delete (account-level, independent of any library/folder)
    // Emby / Jellyfin / fnOS: User.Policy from the login response (see AuthManager._resolvePolicy)
    // OpenList: bit 7 (128 = PermRemove) of the permission mask from /api/me
    // Unified in emby_can_delete; per-library restriction is decided by the server on DELETE.
    function canDeleteMedia(config = {}) {
        return !!config.canDelete;
    }

    // 9. Poster and avatar URL builder
    function getItemImageUrl(server, item, token, fallback = 'img/poster.webp') {
        if (item && item.thumb) {
            return item.thumb;
        }
        if (item && item.ImageTags && item.ImageTags.Primary) {
            if (item.ImageTags.Primary.startsWith('http://') || item.ImageTags.Primary.startsWith('https://')) {
                return item.ImageTags.Primary;
            }
            return fixUrlForJellyfin(`${server}/emby/Items/${item.Id}/Images/Primary?api_key=${token}`);
        }
        return fallback;
    }

    function getPersonImageUrl(server, personName) {
        if (!server || !personName) return 'img/avatar.webp';
        return fixUrlForJellyfin(`${server}/emby/Persons/${encodeURIComponent(personName)}/Images/Primary`);
    }

    function getFolderImageUrl(server, folderId, token, maxWidth = 160) {
        if (!server || !folderId) return '';
        const q = token ? `?maxWidth=${maxWidth}&api_key=${encodeURIComponent(token)}` : `?maxWidth=${maxWidth}`;
        return fixUrlForJellyfin(`${server}/emby/Items/${encodeURIComponent(folderId)}/Images/Primary${q}`);
    }

    // 10. PWA install prompt & environment controller (Chromium beforeinstallprompt + iOS/other guide, silent in APK)
    const PWA_BANNER_DISMISSED_KEY = 'embyx_pwa_banner_dismissed';
    let _deferredInstallPrompt = null;
    let _pwaInstalled = false;
    let _pwaUiUpdater = null;

    function isApkEnv() {
        try {
            if (window.EmbyXNative || window.EmbyXNativeMedia || window.EmbyXCastDlna || window.Capacitor) {
                return true;
            }
            if (location.protocol === 'file:' || location.protocol === 'capacitor:') {
                return true;
            }
            const ua = navigator.userAgent || '';
            if (/Android/i.test(ua) && /; wv\)/i.test(ua)) {
                return true;
            }
        } catch (e) {}
        return false;
    }

    function isStandalonePwa() {
        if (_pwaInstalled) return true;
        try {
            if (window.navigator.standalone === true) return true;
            if (window.matchMedia) {
                if (window.matchMedia('(display-mode: standalone), (display-mode: window-controls-overlay), (display-mode: minimal-ui)').matches) {
                    return true;
                }
            }
        } catch (e) {}
        return false;
    }

    function isIosDevice() {
        try {
            return /iPad|iPhone|iPod/i.test(navigator.userAgent) ||
                (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1 && /Mobile/i.test(navigator.userAgent));
        } catch (e) {
            return false;
        }
    }

    function isMacSafari() {
        try {
            const ua = navigator.userAgent || '';
            return /Macintosh/i.test(ua) && /Safari/i.test(ua) && !/Chrome|Chromium|Edg|OPR/i.test(ua);
        } catch (e) {
            return false;
        }
    }

    // Attach listener early at script load to avoid missing early beforeinstallprompt events
    try {
        if (!isApkEnv()) {
            window.addEventListener('beforeinstallprompt', (e) => {
                e.preventDefault();
                _deferredInstallPrompt = e;
                if (typeof _pwaUiUpdater === 'function') _pwaUiUpdater();
            });
            window.addEventListener('appinstalled', () => {
                _deferredInstallPrompt = null;
                _pwaInstalled = true;
                if (typeof _pwaUiUpdater === 'function') _pwaUiUpdater(true);
            });
        }
    } catch (e) {}

    function initPwaInstallPrompt(app) {
        const banner = document.getElementById('pwaInstallBanner');
        const bannerInstallBtn = document.getElementById('pwaBannerInstallBtn');
        const bannerCloseBtn = document.getElementById('pwaBannerCloseBtn');

        // Register Service Worker (skip inside cloud-built APK container)
        try {
            if (!isApkEnv() && 'serviceWorker' in navigator) {
                navigator.serviceWorker.register('./sw.js').catch(() => {});
            }
        } catch (e) {}

        const showManualInstallHint = () => {
            if (!app || typeof app.showToast !== 'function') return;
            if (isIosDevice()) {
                app.showToast('📲 Tap the browser "Share" button -> "Add to Home Screen"', 4500);
            } else if (isMacSafari()) {
                app.showToast('💻 Click "File" in the menu bar -> "Add to Dock"', 4500);
            } else {
                app.showToast('💡 Click the install icon in the address bar or browser menu "Install App"', 4500);
            }
        };

        const triggerInstall = async (e) => {
            if (e) e.stopPropagation();
            if (isApkEnv() || isStandalonePwa()) return;

            if (_deferredInstallPrompt) {
                try {
                    _deferredInstallPrompt.prompt();
                    const choiceResult = await _deferredInstallPrompt.userChoice;
                    if (choiceResult && choiceResult.outcome === 'accepted') {
                        _deferredInstallPrompt = null;
                    }
                    syncUi();
                } catch (err) {
                    showManualInstallHint();
                }
            } else {
                showManualInstallHint();
            }
        };

        const syncUi = (justInstalled = false) => {
            const apk = isApkEnv();
            const standalone = isStandalonePwa();

            if (apk) {
                if (banner) banner.classList.add('hidden');
                return;
            }

            if (standalone) {
                if (banner) banner.classList.add('hidden');
                if (justInstalled && app && typeof app.showToast === 'function') {
                    app.showToast('✅ PWA app installed');
                }
                return;
            }

            const dismissed = typeof localStorage !== 'undefined' && localStorage.getItem(PWA_BANNER_DISMISSED_KEY) === 'true';
            const canShowBanner = !dismissed && (Boolean(_deferredInstallPrompt) || isIosDevice() || isMacSafari());
            if (banner) {
                if (canShowBanner) {
                    banner.classList.remove('hidden');
                    if (window.lucide) window.lucide.createIcons();
                } else {
                    banner.classList.add('hidden');
                }
            }
        };

        _pwaUiUpdater = syncUi;

        if (bannerInstallBtn) {
            bannerInstallBtn.onclick = triggerInstall;
        }
        if (bannerCloseBtn) {
            bannerCloseBtn.onclick = (e) => {
                e.stopPropagation();
                try {
                    localStorage.setItem(PWA_BANNER_DISMISSED_KEY, 'true');
                } catch (err) {}
                if (banner) banner.classList.add('hidden');
            };
        }

        try {
            if (window.matchMedia) {
                const mq = window.matchMedia('(display-mode: standalone)');
                if (typeof mq.addEventListener === 'function') {
                    mq.addEventListener('change', () => syncUi());
                }
            }
        } catch (e) {}

        syncUi();
    }

    // Enable fetch proxy on startup if server type is Jellyfin
    try {
        if (getServerType() === 'jellyfin') {
            enableJellyfinFetchProxy();
        }
    } catch (e) {}

    // 检测 iOS PWA (主屏幕应用) 并为 <html> 注入 .ios-pwa 标记
    // 用于精确区分 iOS 状态栏强制避让与其他设备（常规浏览器、Android APK）的自然间距
    try {
        if (isIosDevice() && isStandalonePwa() && document.documentElement) {
            document.documentElement.classList.add('ios-pwa');
        }
    } catch (e) {}

    // Bind profile "Keyboard Shortcuts" accordion
    function initProfileAboutSections() {
        const toggleBtn = document.getElementById('shortcutsToggleBtn');
        const tableWrap = document.getElementById('shortcutsTableWrap');
        if (toggleBtn && tableWrap) {
            toggleBtn.addEventListener('click', () => {
                const expanded = tableWrap.classList.toggle('hidden') === false;
                toggleBtn.setAttribute('aria-expanded', expanded ? 'true' : 'false');
                const icon = document.getElementById('shortcutsToggleIcon');
                if (icon) icon.classList.toggle('rotate-180', expanded);
            });
        }
    }

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', initProfileAboutSections);
    } else {
        initProfileAboutSections();
    }

    // Mount to global window
    function getDeviceName() {
        const ua = navigator.userAgent;
        if (/android/i.test(ua)) {
            const match = ua.match(/\(([^)]+)\)/);
            if (match && match[1]) {
                const parts = match[1].split(';');
                for (let p of parts) {
                    p = p.trim();
                    if (/^linux/i.test(p) || /^u$/i.test(p) || /^android/i.test(p) || /^[a-z]{2}-[a-z]{2}$/i.test(p) || /wv/.test(p)) continue;
                    const model = p.split('Build/')[0].trim();
                    if (model) return `Android (${model})`;
                }
            }
            return 'Android';
        } else if (/ipad|macintosh/i.test(ua) && navigator.maxTouchPoints > 1) {
            return 'iPad';
        } else if (/iphone/i.test(ua)) {
            return 'iPhone';
        } else if (/macintosh/i.test(ua)) {
            return 'macOS';
        } else if (/windows/i.test(ua)) {
            return 'Windows';
        }
        return 'Web Browser';
    }

    function extractFolderName(path) {
        if (!path || typeof path !== 'string') return '';
        const parts = path.replace(/\\/g, '/').split('/').filter(Boolean);
        return parts.length >= 2 ? parts[parts.length - 2] : '';
    }

    function getAvatarInitial(name) {
        if (!name) return '#';
        const cleaned = String(name).replace(/^[\s@#\[\(（【·\-_]+/, '').trim() || String(name).trim();
        const chars = Array.from(cleaned);
        return chars.length > 0 ? chars[0].toUpperCase() : '#';
    }

    function describeDeleteFailure(reason, status) {
        switch (reason) {
            case 'forbidden': return '❌ No permission. Use an account allowed to delete';
            case 'not-found': return '❌ File not found or already deleted';
            case 'server-error': return `❌ Server failed to delete (${status}); check media library file permissions`;
            case 'unsupported': return '❌ This storage backend does not support deletion';
            case 'network': return '❌ Delete failed: network error';
            default: return `❌ Delete failed (${status})`;
        }
    }

    function applyQueueKeepingCurrent(state, items) {
        const idx = state.currentIndex;
        const current = state.videos[idx];
        if (!current) {
            state.videos = items;
            state.currentIndex = 0;
            return;
        }
        const prefix = state.videos.slice(0, idx);
        const seen = new Set(prefix.map(v => String(v.Id)));
        seen.add(String(current.Id));
        const rest = items.filter(v => !seen.has(String(v.Id)));
        state.videos = [...prefix, current, ...rest];
    }

    async function removeAllPlaylistsFromItem(app, itemId) {
        const itemIdStr = String(itemId);
        const set = app.state.itemPlaylistsMap[itemIdStr];
        if (!set || set.size === 0) return;
        const playlistIds = Array.from(set);
        const { server, token } = app.config;
        try {
            app.toggleLoading(true);
            await Promise.all(playlistIds.map(async plId => {
                try {
                    await fetch(
                        `${server}/emby/Playlists/${plId}/Items?ItemIds=${itemId}&EntryIds=${itemId}&api_key=${token}`,
                        {
                            method: 'DELETE',
                            headers: app.getAuthHeaders(token)
                        }
                    );
                } catch (e) {}
            }));
            app.state.itemPlaylistsMap[itemIdStr].clear();
            app.showToast('Cleared all categorized playlists');
            app.updateUI();
        } catch (e) {
            app.showToast('Failed to remove');
        } finally {
            app.toggleLoading(false);
        }
    }

    async function toggleItemPlaylist(app, playlistId, playlistName, itemId, isRemove, isQuickAdd = false) {
        const { server, token, userId } = app.config;
        const itemIdStr = String(itemId);
        const plIdStr = String(playlistId);

        try {
            if (isQuickAdd) app.toggleLoading(true);

            let res;
            if (isRemove) {
                res = await fetch(
                    `${server}/emby/Playlists/${playlistId}/Items?ItemIds=${itemId}&EntryIds=${itemId}&api_key=${token}`,
                    {
                        method: 'DELETE',
                        headers: app.getAuthHeaders(token)
                    }
                );
            } else {
                res = await fetch(
                    `${server}/emby/Playlists/${playlistId}/Items?Ids=${itemId}&UserId=${userId}&api_key=${token}`,
                    {
                        method: 'POST',
                        headers: app.getAuthHeaders(token)
                    }
                );
            }

            if (res.ok) {
                if (!app.state.itemPlaylistsMap[itemIdStr]) app.state.itemPlaylistsMap[itemIdStr] = new Set();

                if (isRemove) {
                    app.state.itemPlaylistsMap[itemIdStr].delete(plIdStr);
                    app.showToast(`Removed from 「${playlistName}」`);
                } else {
                    app.state.itemPlaylistsMap[itemIdStr].add(plIdStr);
                    app.state.lastSelectedPlaylist = { id: playlistId, name: playlistName };
                    app.showToast(`✅ Added to 「${playlistName}」`);
                }

                app.updateUI();
                if (!isQuickAdd) {
                    app.showAddToPlaylist();
                }
            } else {
                app.showToast(isRemove ? 'Failed to remove' : 'Failed to add');
            }
        } catch (e) {
            app.showToast('Network error');
        } finally {
            if (isQuickAdd) app.toggleLoading(false);
        }
    }

    async function initGlobalPlaylistIndex(app) {
        if (getServerType() === 'openlist') return;
        const { server, token, userId } = app.config;
        if (!server || !token || !userId) return;
        try {
            const res = await fetch(`${server}/emby/Users/${userId}/Items?Recursive=true&IncludeItemTypes=Playlist&api_key=${token}`, {
                headers: app.getAuthHeaders(token)
            });
            if (!res.ok) return;
            const data = await res.json();
            const playlists = data.Items || [];
            
            const map = {};
            await Promise.all(playlists.map(async pl => {
                try {
                    const cRes = await fetch(`${server}/emby/Playlists/${pl.Id}/Items?UserId=${userId}&api_key=${token}&Limit=10000&Fields=Id`, {
                        headers: app.getAuthHeaders(token)
                    });
                    if (cRes.ok) {
                        const cData = await cRes.json();
                        if (cData.Items) {
                            cData.Items.forEach(item => {
                                const itemIdStr = String(item.Id);
                                if (!map[itemIdStr]) map[itemIdStr] = new Set();
                                map[itemIdStr].add(String(pl.Id));
                            });
                        }
                    }
                } catch(e) {}
            }));
            app.state.itemPlaylistsMap = map;
            app.updateUI();
        } catch(e) {}
    }

    async function createNewPlaylist(app, itemId, cacheKey = 'emby_views_cache') {
        const name = prompt('Enter new playlist name:');
        if (!name || !name.trim()) return;
        const playlistName = name.trim();
        const { server, token, userId } = app.config;
        try {
            app.toggleLoading(true);
            const res = await fetch(
                `${server}/emby/Playlists?Name=${encodeURIComponent(playlistName)}&Ids=${itemId}&UserId=${userId}&api_key=${token}`,
                {
                    method: 'POST',
                    headers: app.getAuthHeaders(token)
                }
            );
            if (res.ok) {
                const data = await res.json();
                const plId = data.Id;
                app.showToast(`✅ Created & added to 「${playlistName}」`);
                localStorage.removeItem(cacheKey);
                
                // 关联记录
                const itemIdStr = String(itemId);
                if (!app.state.itemPlaylistsMap[itemIdStr]) app.state.itemPlaylistsMap[itemIdStr] = new Set();
                if (plId) app.state.itemPlaylistsMap[itemIdStr].add(String(plId));
                if (plId) app.state.lastSelectedPlaylist = { id: plId, name: playlistName };
                
                app.updateUI();
                app.toggleModal('addToPlaylistModal', false);
            } else {
                app.showToast('Failed to create playlist');
            }
        } catch (e) {
            app.showToast('Network error');
        } finally {
            app.toggleLoading(false);
        }
    }

    async function showAddToPlaylist(app, cacheKey = 'emby_views_cache') {
        if (getServerType() === 'openlist') {
            const canWrite = window.OpenListManager ? await window.OpenListManager.fetchCanWrite() : false;
            if (!canWrite) {
                app.showToast('No write permission');
                return;
            }
            const item = app.state.videos[app.state.currentIndex];
            if (!item) return;
            const playlists = await window.OpenListManager.loadPlaylists();
            const list = document.getElementById('playlistAddList');
            if (!list) return;
            list.innerHTML = '';
            const headerCreateBtn = document.getElementById('modalCreatePlaylistBtn');
            if (headerCreateBtn) {
                headerCreateBtn.onclick = async () => {
                    const name = (prompt('New playlist name') || '').trim();
                    if (!name) return;
                    const r = await window.OpenListManager.savePlaylist(name, [String(item.Id)]);
                    if (!r.ok) { app.showToast('No write permission'); return; }
                    app.showToast(`Added to "${name}"`);
                    app.toggleModal('addToPlaylistModal', false);
                };
            }
            if (!playlists.length) {
                const emptyTip = document.createElement('div');
                emptyTip.className = 'col-span-2 p-3 text-center text-gray-400 text-xs';
                emptyTip.textContent = 'No playlists yet. Tap + to create.';
                list.appendChild(emptyTip);
            } else {
                playlists.forEach(pl => {
                    const has = pl.items.includes(String(item.Id));
                    const div = document.createElement('div');
                    div.setAttribute('tabindex', '0');
                    div.className = `focusable-item p-2.5 rounded cursor-pointer text-sm flex items-center gap-2 ${has ? 'bg-primary/20 text-primary font-bold border border-primary/50' : 'bg-white/10 text-gray-200 hover:bg-white/20'}`;
                    div.textContent = pl.Name;
                    div.onclick = async () => {
                        const nextItems = has ? pl.items.filter(x => x !== String(item.Id)) : [...pl.items, String(item.Id)];
                        const r = await window.OpenListManager.savePlaylist(pl.Name, nextItems);
                        if (!r.ok) { app.showToast('No write permission'); return; }
                        app.showToast(has ? `Removed from "${pl.Name}"` : `Added to "${pl.Name}"`);
                        app.toggleModal('addToPlaylistModal', false);
                    };
                    list.appendChild(div);
                });
            }
            app.toggleModal('addToPlaylistModal', true);
            return;
        }
        const item = app.state.videos[app.state.currentIndex];
        if (!item) return;

        const list = document.getElementById('playlistAddList');
        if (!list) return;

        let playlists = [];
        const cachedStr = localStorage.getItem(cacheKey);
        if (cachedStr) {
            try {
                const cached = JSON.parse(cachedStr);
                playlists = cached.playlists?.Items || [];
            } catch (e) {}
        }

        if (playlists.length === 0) {
            try {
                app.toggleLoading(true);
                const { server, token, userId } = app.config;
                const res = await fetch(
                    `${server}/emby/Users/${userId}/Items?Recursive=true&IncludeItemTypes=Playlist&api_key=${token}`,
                    { headers: app.getAuthHeaders(token) }
                );
                if (res.ok) playlists = (await res.json()).Items || [];
            } catch (e) {
                app.showToast('Failed to get playlists');
            } finally {
                app.toggleLoading(false);
            }
        }

        // 直接从全量内存反向索引中读取当前视频所在的Playlists
        const itemIdStr = String(item.Id);
        const containedSet = app.state.itemPlaylistsMap[itemIdStr] || new Set();

        // 排序：Last选择的Playlists优先置顶
        if (app.state.lastSelectedPlaylist) {
            const lastIdStr = String(app.state.lastSelectedPlaylist.id);
            playlists.sort((a, b) => {
                if (String(a.Id) === lastIdStr) return -1;
                if (String(b.Id) === lastIdStr) return 1;
                return 0;
            });
        }

        list.innerHTML = '';
        const headerCreateBtn = document.getElementById('modalCreatePlaylistBtn');
        if (headerCreateBtn) headerCreateBtn.onclick = () => app.createNewPlaylist(item.Id);

        // 2. 渲染已有Playlists
        if (playlists.length === 0) {
            const emptyTip = document.createElement('div');
            emptyTip.className = 'col-span-2 p-3 text-center text-gray-400 text-xs';
            emptyTip.textContent = 'No playlists yet';
            list.appendChild(emptyTip);
        } else {
            playlists.forEach(pl => {
                const plIdStr = String(pl.Id);
                const isContained = containedSet.has(plIdStr);
                const isLastSelected = app.state.lastSelectedPlaylist && String(app.state.lastSelectedPlaylist.id) === plIdStr;

                const div = document.createElement('div');
                div.setAttribute('tabindex', '0');
                div.className = `focusable-item p-2.5 rounded-xl cursor-pointer text-sm flex items-center gap-2 transition-all active:scale-95 ${
                    isContained 
                        ? 'bg-primary/20 text-primary font-bold border border-primary/40' 
                        : isLastSelected
                            ? 'bg-white/15 text-white border border-primary/40'
                            : 'bg-white/10 text-gray-200 hover:bg-white/15 border border-white/5'
                }`;
                
                div.innerHTML = `
                    <i data-lucide="${isContained ? 'check-circle' : 'list-video'}" class="w-4 h-4 flex-shrink-0 ${isContained ? 'text-primary' : ''}"></i>
                    <span class="flex-1 truncate">${pl.Name}</span>
                    ${isLastSelected ? '<span class="text-[10px] bg-primary/30 text-primary px-1.5 py-0.5 rounded">Last</span>' : ''}
                `;
                div.onclick = () => app.toggleItemPlaylist(pl.Id, pl.Name, item.Id, isContained);
                list.appendChild(div);
            });
        }
        lucide.createIcons({ nameAttr: 'data-lucide', nodes: [document.getElementById('addToPlaylistModal')] });
        app.toggleModal('addToPlaylistModal', true);
    }

    async function toggleFavorite(app) {
        if (EmbyXCommon.getServerType() === 'openlist') {
            const item = app.state.videos[app.state.currentIndex];
            if (!item || !window.OpenListManager) return;
            const id = String(item.Id);
            if (!item.UserData) item.UserData = {};
            const nextFav = item.UserData.IsFavorite !== true;
            const nextSet = new Set(app.state.favorites);
            if (nextFav) nextSet.add(id); else nextSet.delete(id);
            const r = await window.OpenListManager.saveFavorites(nextSet);
            if (!r.ok) {
                app.showToast('No write permission');
                return;
            }
            item.UserData.IsFavorite = nextFav;
            app.state.favorites = nextSet;
            app.showToast(nextFav ? '❤️ Added to favorites' : 'Removed from favorites');
            app.updateUI();
            return;
        }
        const item = app.state.videos[app.state.currentIndex];
        if (!item) return;
        const id = String(item.Id);
        // 以 Emby API 的 UserData.IsFavorite 为单一数据源
        if (!item.UserData) item.UserData = {};
        const isFav = item.UserData.IsFavorite === true;
        const { server, token, userId } = app.config;

        // 乐观更新：先修改内存和 UI
        item.UserData.IsFavorite = !isFav;
        if (!isFav) {
            app.state.favorites.add(id);
            app.showToast('❤️ Favorited');
        } else {
            app.state.favorites.delete(id);
            app.showToast('Removed favorite');
        }
        app.updateUI();

        // 远端Sync Emby API
        if (server && token && userId) {
            try {
                const ok = await EmbyXCommon.syncFavoriteStatus({ ...app.config, itemId: id, isFav: !isFav });
                if (!ok) {
                    // 远端失败，回滚内存状态
                    item.UserData.IsFavorite = isFav;
                    if (isFav) app.state.favorites.add(id); else app.state.favorites.delete(id);
                    app.updateUI();
                    app.showToast('Action failed, try again');
                }
            } catch (e) {
                console.error('Favorite sync failed:', e);
                item.UserData.IsFavorite = isFav;
                if (isFav) app.state.favorites.add(id); else app.state.favorites.delete(id);
                app.updateUI();
                app.showToast('Action failed, try again');
            }
        }
    }

    function shuffleAroundCurrent(state) {
        const idx = state.currentIndex;
        const cur = state.videos[idx];
        // 整体洗牌
        for (let i = state.videos.length - 1; i > 0; i--) {
            const j = Math.floor(Math.random() * (i + 1));
            [state.videos[i], state.videos[j]] = [state.videos[j], state.videos[i]];
        }
        // 将当前视频放回其在数组中的原位置
        const newPos = state.videos.findIndex(v => v.Id === cur.Id);
        [state.videos[newPos], state.videos[idx]] = [state.videos[idx], state.videos[newPos]];
    }

    async function fetchPersonInfo(app, videoData, includePeopleAlways = false) {
        const btn = document.getElementById('personBtn');
        const img = document.getElementById('personAvatar');
        if (!btn || !img) return;

        btn.classList.add('hidden');
        btn.dataset.authorType = '';
        btn.dataset.personName = '';
        btn.dataset.folderId = '';
        btn.dataset.folderName = '';
        app.recalculateMetaInfoHeight();
        if (!videoData || !videoData.Id) return;

        const isPlayerOne = !!(window.DonateManager && window.DonateManager.isPlayerOne());
        const isOpenList = !!(videoData._isOpenList || EmbyXCommon.getServerType() === 'openlist');
        const currentId = String(videoData.Id);
        btn.dataset.videoId = currentId;

        if (isOpenList) {
            if (!isPlayerOne) return;
            const folderPath = videoData._folderPath || '';
            const curLibPath = app.state.currentLibraryId && app.state.currentLibraryId !== 'favorites'
                ? String(app.state.currentLibraryId)
                : (localStorage.getItem('openlist_base_path') || '/');
            if (!folderPath || folderPath === '/' || folderPath === curLibPath) return;
            const folderName = videoData._folderName || app._extractFolderName(videoData.Path) || folderPath.split('/').filter(Boolean).pop() || '';
            if (!folderName) return;
            app._showAuthorAvatar({
                type: 'folder',
                name: folderName,
                imageUrl: videoData._folderThumb || '',
                folderId: folderPath,
                isOpenList: true
            });
            return;
        }

        try {
            const { server, token, userId } = app.config;
            if (!server || !token || !userId) return;

            const fields = (isPlayerOne || includePeopleAlways) ? 'People,Tags,TagItems,ParentId' : 'Tags,TagItems';
            const res = await fetch(`${server}/emby/Users/${userId}/Items/${currentId}?api_key=${token}&Fields=${fields}`, {
                headers: app.getAuthHeaders(token)
            });
            if (res.ok) {
                const data = await res.json();
                if (btn.dataset.videoId !== currentId) return;

                let hasNewTags = false;
                if (data.Tags && data.Tags.length > 0) { videoData.Tags = data.Tags; hasNewTags = true; }
                if (data.TagItems && data.TagItems.length > 0) { videoData.TagItems = data.TagItems; hasNewTags = true; }
                if (hasNewTags) app.updateUI();

                if (!isPlayerOne) return;

                // Prefer collection folder (precise scope & collection.nfo support), fall back to actor when at root
                const parentId = data.ParentId || videoData.ParentId;
                const curLibId = app.state.currentLibraryId ? String(app.state.currentLibraryId) : '';
                if (parentId && String(parentId) !== curLibId) {
                    const folderName = app._extractFolderName(data.Path || videoData.Path);
                    if (folderName) {
                        const isKnownMissing = !!(app._missingFolderThumbs && app._missingFolderThumbs.has(String(parentId)));
                        const folderImgUrl = isKnownMissing ? '' : EmbyXCommon.getFolderImageUrl(server, parentId, token, 160);
                        app._showAuthorAvatar({
                            type: 'folder',
                            name: folderName,
                            imageUrl: folderImgUrl,
                            folderId: parentId,
                            isOpenList: false
                        });
                        return;
                    }
                }

                const person = data.People && data.People.length > 0 ? data.People[0] : null;
                if (person && person.Name) {
                    app._showAuthorAvatar({
                        type: 'person',
                        name: person.Name,
                        imageUrl: EmbyXCommon.getPersonImageUrl(server, person.Name)
                    });
                }
            }
        } catch (e) {
            console.error('Failed to load person metadata:', e);
        }
    }

    async function fetchRandomItems(app, libraryId, limit, isShuffleBatch = false, tag = null, person = null, ids = null, queryOpts = {}) {
        const { server, token, userId } = app.config;
        const headers = app.getAuthHeaders(token);
        let scope = '';
        if (tag) scope += `&Tags=${encodeURIComponent(tag)}`;
        else if (person) scope += `&Person=${encodeURIComponent(person)}`;
        else if (ids) scope += `&Ids=${ids}`;
        else if (libraryId && libraryId !== 'favorites') scope += `&ParentId=${libraryId}`;
        else if (libraryId === 'favorites') scope += `&Filters=IsFavorite`;
        const base = `${server}/emby/Users/${userId}/Items?api_key=${token}&Recursive=true&IncludeItemTypes=${queryOpts.includeItemTypes || 'Movie,Episode,Video,MusicVideo'}&Fields=${queryOpts.fields || 'Overview,Path,RunTimeTicks,MediaSources,Tags,TagItems,SeriesName,ParentIndexNumber,IndexNumber,ParentId'}${scope}`;
        const request = async (extra, count) => {
            const res = await fetch(`${base}${extra}&SortBy=Random&Limit=${count}`, { headers });
            if (!res.ok) throw new Error(`服务器错误: ${res.status}`);
            return res.json();
        };

        const fresh = await request('', limit);
        // Older-item bias only on Emby: MaxDateCreated is unverified on Jellyfin
        const canBiasOlder = isShuffleBatch && !tag && !person && !ids && getServerType() === 'emby';
        if (!canBiasOlder) return fresh;

        const olderLimit = Math.min(50, limit);
        const cutoff = new Date(Date.now() - 180 * 864e5).toISOString();
        const older = await request(`&MaxDateCreated=${cutoff}`, olderLimit);
        const seen = new Set();
        const merged = [];
        for (const item of [...(older.Items || []), ...(fresh.Items || [])]) {
            if (seen.has(item.Id)) continue;
            seen.add(item.Id);
            merged.push(item);
            if (merged.length >= limit) break;
        }
        for (let i = merged.length - 1; i > 0; i--) {
            const j = Math.floor(Math.random() * (i + 1));
            [merged[i], merged[j]] = [merged[j], merged[i]];
        }
        return { Items: merged, TotalRecordCount: fresh.TotalRecordCount };
    }

    function getMetaHeightLimitElement(app) {
        const personBtn = document.getElementById('personBtn');
        if (personBtn && !personBtn.classList.contains('hidden') && personBtn.offsetParent !== null) {
            return personBtn.querySelector('div') || personBtn;
        }
        return Array.from(document.querySelectorAll('.right-toolbar > div'))
            .find(el => !el.classList.contains('hidden') && el.offsetParent !== null);
    }

    function collapseMetaInfo(app) {
        const { videoTitle, videoDescription, videoDescriptionArea, videoDescriptionScroll } = app.dom;
        if (!videoTitle || !videoDescription || !videoDescriptionArea || !videoDescriptionScroll) return;

        videoTitle.classList.add('truncate');
        videoTitle.classList.remove('whitespace-normal', 'break-all');
        videoDescription.classList.add('line-clamp-2');
        videoDescriptionArea.classList.remove('bg-black/60', 'backdrop-blur-md', 'rounded-xl', 'border', 'border-white/10', 'shadow-lg', 'overflow-hidden', 'mt-2');
        videoDescriptionScroll.classList.remove('overflow-y-auto', 'overflow-x-hidden', 'overscroll-contain', 'my-[10px]', 'ml-3', 'mr-1', 'pr-3');
        videoDescriptionArea.style.maxHeight = '';
        videoDescriptionScroll.style.maxHeight = '';
        videoDescriptionScroll.scrollTop = 0;
    }

    function expandMetaInfo(app) {
        const { videoTitle, videoDescription, videoDescriptionArea, videoDescriptionScroll } = app.dom;
        if (!videoTitle || !videoDescription || !videoDescriptionArea || !videoDescriptionScroll) return;

        videoDescription.classList.remove('line-clamp-2');
        videoTitle.classList.remove('truncate');
        videoTitle.classList.add('whitespace-normal', 'break-all');
        videoDescriptionArea.classList.add('bg-black/60', 'backdrop-blur-md', 'rounded-xl', 'border', 'border-white/10', 'shadow-lg', 'overflow-hidden', 'mt-2');
        videoDescriptionScroll.classList.add('overflow-y-auto', 'overflow-x-hidden', 'overscroll-contain', 'my-[10px]', 'ml-3', 'mr-1', 'pr-3');
        app.recalculateMetaInfoHeight();
    }

    function recalculateMetaInfoHeight(app) {
        const { metaInfoContainer, videoTitle, videoDescription, videoDescriptionArea, videoDescriptionScroll } = app.dom;
        if (!metaInfoContainer || !videoTitle || !videoDescription || !videoDescriptionArea || !videoDescriptionScroll) return;
        if (videoDescription.classList.contains('line-clamp-2')) return;

        const limitEl = app.getMetaHeightLimitElement();
        const limitTop = limitEl ? limitEl.getBoundingClientRect().top : 0;
        const metaRect = metaInfoContainer.getBoundingClientRect();
        const titleRect = videoTitle.getBoundingClientRect();
        const areaRect = videoDescriptionArea.getBoundingClientRect();
        const titleGap = Math.max(0, areaRect.top - titleRect.bottom);
        const cardMaxHeight = Math.max(0, Math.floor(metaRect.bottom - limitTop - titleRect.height - titleGap));
        const scrollMaxHeight = Math.max(0, cardMaxHeight - 22);

        videoDescriptionArea.style.maxHeight = `${cardMaxHeight}px`;
        videoDescriptionScroll.style.maxHeight = `${scrollMaxHeight}px`;
    }

    window.EmbyXCommon = {
        fetchPersonInfo,
        fetchRandomItems,
        getMetaHeightLimitElement,
        collapseMetaInfo,
        expandMetaInfo,
        recalculateMetaInfoHeight,
        initGlobalPlaylistIndex,
        createNewPlaylist,
        showAddToPlaylist,
        toggleFavorite,
        shuffleAroundCurrent,
        getDeviceName,
        extractFolderName,
        getAvatarInitial,
        describeDeleteFailure,
        applyQueueKeepingCurrent,
        removeAllPlaylistsFromItem,
        toggleItemPlaylist,
        getServerType,
        setServerType,
        updateServerTypeIcon,
        installPageUtilities,
        normalizeUrl,
        enableFetchProxy: enableJellyfinFetchProxy,
        enableJellyfinFetchProxy,
        fixUrlForJellyfin,
        detectFnOS,
        normalizeServerUrl,
        buildAuthHeader,
        getAuthHeaders,
        authenticate,
        fetchLibrariesData,
        fetchFavorites,
        syncFavoriteStatus,
        deleteMediaItem,
        canDeleteMedia,
        getItemImageUrl,
        getPersonImageUrl,
        getFolderImageUrl,
        isApkEnv,
        isStandalonePwa,
        initPwaInstallPrompt
    };

    // Direct exports for compatibility
    window.enableJellyfinFetchProxy = enableJellyfinFetchProxy;
    window.fixUrlForJellyfin = fixUrlForJellyfin;
    window.normalizeUrl = normalizeUrl;
})(window);
