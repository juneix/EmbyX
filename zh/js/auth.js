/**
 * EmbyX Authentication & Configuration Controller (Zero-dependency, Vanilla JS)
 * Handles:
 * - LocalStorage configuration loading, saving, and reset
 * - Multi-server 3-slot storage (embyx_servers / embyx_active_slot) with preview-then-save switching
 * - Emby / Jellyfin / fnOS / OpenList authentication with dual headers & fallback
 * - fnOS (飞牛影视) gateway OAuth handshake & token exchange
 */
(function (window) {
    'use strict';

    const SERVERS_KEY = 'embyx_servers';
    const ACTIVE_SLOT_KEY = 'embyx_active_slot';
    const MAX_SLOTS = 3;

    const ACTIVE_STORAGE_KEYS = [
        'emby_server',
        'emby_user',
        'emby_token',
        'emby_uid',
        'emby_server_id',
        'emby_pwd_len',
        'embyx_server_type',
        'emby_can_delete',
        'openlist_origin',
        'openlist_base_path',
        'openlist_token',
        'openlist_dir_pwd',
        'emby_views_cache',
        'emby_favorites',
        'emby_lib_id',
        'emby_lib_type',
        'emby_pic_lib_id',
        'emby_pic_lib_type'
    ];

    class AuthManager {
        /**
         * @param {object} app EmbyApp 实例
         * @param {object} [options]
         * @param {string} [options.keyPrefix='emby'] 页面私有的 localStorage 前缀，派生 <prefix>_autoplay 与 <prefix>_lib_id/_lib_type
         */
        constructor(app, options) {
            this.app = app || null;
            this.keyPrefix = (options && options.keyPrefix) || 'emby';
            this._oauthExchanging = false;
            this._fnosOAuthUrl = null;
            this.activeSlot = 0;
            this.editingSlot = 0;
            this._slotTabsBound = false;
        }

        isFnosGatewayEnv() {
            try {
                return (window.location?.pathname || '').includes('/app/juneix-embyx');
            } catch (e) {
                return false;
            }
        }

        getActiveSlot() {
            const raw = parseInt(localStorage.getItem(ACTIVE_SLOT_KEY) || '0', 10);
            return Number.isInteger(raw) && raw >= 0 && raw < MAX_SLOTS ? raw : 0;
        }

        getSlots() {
            const empty = [null, null, null];
            try {
                const parsed = JSON.parse(localStorage.getItem(SERVERS_KEY) || 'null');
                if (Array.isArray(parsed)) {
                    for (let i = 0; i < MAX_SLOTS; i++) {
                        empty[i] = parsed[i] && typeof parsed[i] === 'object' ? parsed[i] : null;
                    }
                }
            } catch (e) {}
            return empty;
        }

        saveSlots(slots) {
            const normalized = [null, null, null];
            for (let i = 0; i < MAX_SLOTS; i++) {
                normalized[i] = slots && slots[i] && typeof slots[i] === 'object' ? slots[i] : null;
            }
            try {
                localStorage.setItem(SERVERS_KEY, JSON.stringify(normalized));
            } catch (e) {}
            return normalized;
        }

        isSlotConfigured(slot) {
            return !!(slot && slot.url && (slot.token || slot.type === 'bing'));
        }

        getConfiguredSlotCount(slots = null) {
            const list = slots || this.getSlots();
            return list.filter(s => this.isSlotConfigured(s)).length;
        }

        _readActiveLibSnapshot(prevLib = {}) {
            return {
                videoId: localStorage.getItem('emby_lib_id') || prevLib.videoId || '',
                videoType: localStorage.getItem('emby_lib_type') || prevLib.videoType || '',
                picId: localStorage.getItem('emby_pic_lib_id') || prevLib.picId || '',
                picType: localStorage.getItem('emby_pic_lib_type') || prevLib.picType || ''
            };
        }

        _readOpenListSnapshot() {
            return {
                origin: localStorage.getItem('openlist_origin') || '',
                basePath: localStorage.getItem('openlist_base_path') || '/',
                dirPwd: localStorage.getItem('openlist_dir_pwd') || ''
            };
        }

        _syncCurrentSlotFromActiveStorage() {
            const server = localStorage.getItem('emby_server') || '';
            const token = localStorage.getItem('emby_token') || '';
            if (!server || !token) return;

            const activeIdx = this.getActiveSlot();
            const slots = this.getSlots();
            const existing = slots[activeIdx];
            const type = EmbyXCommon.getServerType();

            if (!existing || !existing.token) {
                slots[activeIdx] = {
                    type,
                    url: server,
                    user: localStorage.getItem('emby_user') || '',
                    token,
                    userId: localStorage.getItem('emby_uid') || '',
                    targetId: localStorage.getItem('emby_server_id') || '',
                    pwdLen: parseInt(localStorage.getItem('emby_pwd_len') || '0', 10) || 0,
                    canDelete: localStorage.getItem('emby_can_delete') === 'true',
                    openlist: type === 'openlist' ? this._readOpenListSnapshot() : null,
                    lib: this._readActiveLibSnapshot()
                };
                this.saveSlots(slots);
            }
        }

        applySlotToActiveStorage(targetIndex, slots = null) {
            const list = slots ? [...slots] : this.getSlots();
            const prevIndex = this.getActiveSlot();

            // 切出前把当前激活槽位的媒体库选择回写到快照，切回时保持记忆
            if (prevIndex !== targetIndex && list[prevIndex] && list[prevIndex].token) {
                list[prevIndex] = {
                    ...list[prevIndex],
                    lib: this._readActiveLibSnapshot(list[prevIndex].lib || {})
                };
            }

            // 彻底清理活跃运行态与缓存键，避免跨服务器串库或污染
            ACTIVE_STORAGE_KEYS.forEach(k => localStorage.removeItem(k));

            const slot = list[targetIndex];
            if (this.isSlotConfigured(slot)) {
                const type = slot.type || 'emby';
                localStorage.setItem('embyx_server_type', type);
                localStorage.setItem('emby_server', slot.url);
                localStorage.setItem('emby_user', slot.user || '');
                localStorage.setItem('emby_token', slot.token || '');
                localStorage.setItem('emby_uid', slot.userId || '');
                localStorage.setItem('emby_server_id', type === 'bing' ? '' : (slot.targetId || ''));
                localStorage.setItem('emby_pwd_len', String(slot.pwdLen || 0));
                localStorage.setItem('emby_can_delete', slot.canDelete ? 'true' : 'false');

                if (type === 'openlist') {
                    const ol = slot.openlist || {};
                    if (ol.origin) localStorage.setItem('openlist_origin', ol.origin);
                    if (ol.basePath) localStorage.setItem('openlist_base_path', ol.basePath);
                    localStorage.setItem('openlist_token', slot.token);
                    if (ol.dirPwd) localStorage.setItem('openlist_dir_pwd', ol.dirPwd);
                }

                const lib = slot.lib || {};
                if (lib.videoId) {
                    localStorage.setItem('emby_lib_id', lib.videoId);
                    localStorage.setItem('emby_lib_type', lib.videoType || 'library');
                }
                if (lib.picId) {
                    localStorage.setItem('emby_pic_lib_id', lib.picId);
                    localStorage.setItem('emby_pic_lib_type', lib.picType || 'library');
                }
            }

            localStorage.setItem(ACTIVE_SLOT_KEY, String(targetIndex));
            this.saveSlots(list);
            this.activeSlot = targetIndex;
            this.editingSlot = targetIndex;
        }

        bindSlotTabs() {
            const container = document.getElementById('serverSlotTabs');
            if (!container || this._slotTabsBound) return;
            this._slotTabsBound = true;
            container.querySelectorAll('[data-slot]').forEach(btn => {
                btn.addEventListener('click', (e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    const idx = parseInt(btn.dataset.slot, 10);
                    if (Number.isInteger(idx) && idx >= 0 && idx < MAX_SLOTS) {
                        this.selectSlot(idx);
                    }
                });
            });
            this.syncServerSlotsUI();
        }

        /**
         * 判断当前预览槽位在个人中心表单中的 Pro 锁态：
         * - 活跃槽位：严格以当前在线核验结果 DonateManager.isPlayerOne() 为准
         * - 空槽位：默认未激活（加锁）
         * - 已配置非活跃槽位：按上次已知状态回显，切换保存后由整页刷新联网核验真实有效性
         */
        isEditingSlotUnlocked() {
            const isActivePro = !!(window.DonateManager && typeof window.DonateManager.isPlayerOne === 'function' && window.DonateManager.isPlayerOne());
            if (this.editingSlot === this.activeSlot) return isActivePro;
            const slot = this.getSlots()[this.editingSlot];
            if (!slot || !slot.token || !slot.targetId) return false;
            const activeTargetId = window.DonateManager && typeof window.DonateManager.getCurrentTargetId === 'function'
                ? window.DonateManager.getCurrentTargetId()
                : '';
            if (activeTargetId && slot.targetId === activeTargetId) return isActivePro;
            return !!(window.DonateManager && typeof window.DonateManager.getBoundCode === 'function' && window.DonateManager.getBoundCode(slot.targetId));
        }

        /**
         * 预览指定服务器槽位（仅切换表单回显，不修改活跃运行态、不刷新页面）
         */
        selectSlot(index) {
            if (!this.app) return;
            const targetIdx = Number.isInteger(index) && index >= 0 && index < MAX_SLOTS ? index : this.getActiveSlot();
            this.editingSlot = targetIdx;

            const app = this.app;
            const slots = this.getSlots();
            const slot = slots[targetIdx];

            if (app.dom.configServer) {
                app.dom.configServer.value = slot?.url || (targetIdx === this.activeSlot ? app.config.server : '');
            }
            if (app.dom.configUser) {
                app.dom.configUser.value = slot?.user || (targetIdx === this.activeSlot ? app.config.user : '');
            }

            const hasToken = !!(slot?.token || (targetIdx === this.activeSlot && app.config.token));
            const pwdLen = slot ? (slot.pwdLen || 0) : (targetIdx === this.activeSlot ? parseInt(localStorage.getItem('emby_pwd_len') || '0', 10) : 0);
            this._syncPwdPlaceholder(hasToken, pwdLen);

            const iconEl = document.getElementById('serverTypeIcon');
            if (iconEl) {
                if (slot && slot.token) {
                    EmbyXCommon.updateServerTypeIcon(iconEl, slot.type || 'emby');
                } else if (targetIdx === this.activeSlot && app.config.token) {
                    EmbyXCommon.updateServerTypeIcon(iconEl);
                } else {
                    EmbyXCommon.updateServerTypeIcon(iconEl, '');
                }
            }

            const unlocked = this.isEditingSlotUnlocked();
            const isSlotOpenList = (slot && slot.token
                ? slot.type
                : (targetIdx === this.activeSlot ? EmbyXCommon.getServerType() : '')) === 'openlist';
            if (app.dom.configPlayQuality) {
                app.dom.configPlayQuality.value = (!isSlotOpenList && unlocked) ? (app.config.playQuality || 'direct') : 'direct';
            }
            if (app.dom.configShortDrama) {
                app.dom.configShortDrama.checked = unlocked ? !!app.config.shortDrama : false;
            }

            if (window.DonateManager && typeof window.DonateManager.updateUI === 'function') {
                window.DonateManager.updateUI();
            } else {
                this.syncServerSlotsUI();
            }
        }

        syncServerSlotsUI() {
            const container = document.getElementById('serverSlotTabs');
            const slots = this.getSlots();
            const configuredCount = this.getConfiguredSlotCount(slots);
            const isPaid = !!(window.DonateManager && typeof window.DonateManager.isPlayerOne === 'function' && window.DonateManager.isPlayerOne());
            // 头号玩家已激活，或本地已配置多于 1 个槽位时均展示切换 Tab
            const showTabs = isPaid || configuredCount > 1;

            if (container) {
                container.classList.toggle('hidden', !showTabs);
                container.classList.toggle('inline-flex', showTabs);
                if (showTabs) {
                    const indicator = document.getElementById('serverSlotIndicator');
                    if (indicator) {
                        indicator.style.transform = `translateX(${this.editingSlot * 100}%)`;
                    }
                    container.querySelectorAll('[data-slot]').forEach(btn => {
                        const idx = parseInt(btn.dataset.slot, 10);
                        const isEditing = idx === this.editingSlot;
                        const isActive = idx === this.activeSlot;
                        const isFilled = !!(slots[idx] && slots[idx].token);

                        btn.classList.remove(
                            'text-primary', 'bg-white/10', 'text-white/90', 'text-white/40',
                            'hover:text-white', 'hover:text-white/75'
                        );

                        if (isEditing) {
                            btn.classList.add('text-primary');
                        } else if (isActive) {
                            btn.classList.add('bg-white/10', 'text-white/90', 'hover:text-white');
                        } else if (isFilled) {
                            btn.classList.add('text-white/90', 'hover:text-white');
                        } else {
                            btn.classList.add('text-white/40', 'hover:text-white/75');
                        }

                        btn.textContent = String(idx + 1);
                        btn.setAttribute('aria-pressed', isEditing ? 'true' : 'false');
                        btn.title = isActive
                            ? `服务器 ${idx + 1}（当前使用）`
                            : (isFilled ? `服务器 ${idx + 1}（已配置）` : `服务器 ${idx + 1}（未配置）`);
                    });
                }
            }

            const saveBtn = document.getElementById('saveConfigBtn');
            if (saveBtn) {
                const isSwitching = showTabs && this.editingSlot !== this.activeSlot;
                saveBtn.textContent = isSwitching ? '保存并切换' : '保存';
            }
        }

        loadConfig() {
            if (!this.app) return;
            const app = this.app;

            // /bing 仅为电子相框临时演示源：切回短视频模式时静默清空该槽位
            if (this.keyPrefix === 'emby' && localStorage.getItem('embyx_server_type') === 'bing') {
                const slots = this.getSlots();
                const curIdx = this.getActiveSlot();
                slots.forEach((s, idx) => {
                    if (s && s.type === 'bing') slots[idx] = null;
                });
                const fallbackIdx = slots.findIndex(s => s && s.url && s.token);
                this.saveSlots(slots);
                if (fallbackIdx !== -1) {
                    this.applySlotToActiveStorage(fallbackIdx, slots);
                } else {
                    ACTIVE_STORAGE_KEYS.forEach(k => localStorage.removeItem(k));
                    localStorage.setItem(ACTIVE_SLOT_KEY, String(curIdx));
                }
            }

            app.config.server = localStorage.getItem('emby_server') || '';
            app.config.user = localStorage.getItem('emby_user') || '';
            app.config.token = localStorage.getItem('emby_token') || '';
            app.config.userId = localStorage.getItem('emby_uid') || '';
            // 播放质量与短剧模式仅 index.html 使用，pic.html 无对应控件，按需跳过
            if (app.dom.configPlayQuality) {
                const isOpenList = EmbyXCommon.getServerType() === 'openlist';
                app.config.playQuality = isOpenList ? 'direct' : (localStorage.getItem('emby_play_quality') || 'direct');
                app.config.useStatic = (app.config.playQuality === 'direct');
            }
            if (app.dom.configShortDrama) app.config.shortDrama = localStorage.getItem('emby_shortdrama') === 'true';
            app.config.deleteMode = localStorage.getItem(this.keyPrefix + '_delete_mode') === 'true';
            app.config.serverType = EmbyXCommon.getServerType();
            app.config.fnOS = (app.config.serverType === 'fnos');
            app.config.serverId = localStorage.getItem('emby_server_id') || '';
            // 账号级删除权限（登录时由服务端 Policy / /api/me 统一落库至 emby_can_delete）
            app.config.canDelete = localStorage.getItem('emby_can_delete') === 'true';

            // fnOS 仅用于短视频模式：电子相框页保留原槽位不动，仅在本页静默置空运行态
            if (this.keyPrefix === 'emby_pic' && app.config.serverType === 'fnos') {
                app.config.server = '';
                app.config.user = '';
                app.config.token = '';
                app.config.userId = '';
                app.config.serverId = '';
                app.config.canDelete = false;
                app.config.fnOS = false;
                app.config.serverType = 'emby';
            }

            // 同步当前激活槽位快照
            this.activeSlot = this.getActiveSlot();
            this.editingSlot = this.activeSlot;
            this._syncCurrentSlotFromActiveStorage();

            // 生成或读取设备唯一 ID
            if (!localStorage.getItem('emby_device_id')) {
                const randomId = Math.random().toString(36).slice(2, 10);
                localStorage.setItem('emby_device_id', `EmbyX-${randomId}`);
            }
            app.config.deviceId = localStorage.getItem('emby_device_id');

            // 读取交互状态（按 keyPrefix 隔离，杜绝短视频与电子相框互串）
            const savedScale = localStorage.getItem(this.keyPrefix + '_is_scale_fill');
            if (savedScale !== null) app.state.isScaleFill = savedScale === 'true';

            const savedMute = localStorage.getItem('emby_is_muted');
            if (savedMute !== null && 'isMuted' in app.state) app.state.isMuted = savedMute === 'true';

            const savedPlayMode = localStorage.getItem(this.keyPrefix + '_play_mode');
            if (savedPlayMode !== null) app.state.playMode = savedPlayMode;
            if (this.keyPrefix === 'emby' && app.config.shortDrama) app.state.playMode = 'sequence';

            const savedLibId = localStorage.getItem(this.keyPrefix + '_lib_id');
            const savedLibType = localStorage.getItem(this.keyPrefix + '_lib_type');
            if (savedLibId) {
                app.state.currentLibraryId = savedLibId;
                app.state.currentLibraryType = savedLibType || 'library';
            } else if (EmbyXCommon.getServerType() === 'openlist') {
                const openlistBase = localStorage.getItem('openlist_base_path') || '/';
                app.state.currentLibraryId = openlistBase;
                app.state.currentLibraryType = 'library';
            } else if (EmbyXCommon.getServerType() === 'bing') {
                app.state.currentLibraryId = 'bing';
                app.state.currentLibraryType = 'library';
            } else {
                app.state.currentLibraryId = 'favorites';
                app.state.currentLibraryType = 'favorites';
            }

            // 填充 UI
            if (app.dom.configServer) app.dom.configServer.value = app.config.server;
            if (app.dom.configUser) app.dom.configUser.value = app.config.user;
            this._syncPwdPlaceholder();
            if (app.dom.configPlayQuality) app.dom.configPlayQuality.value = app.config.playQuality;
            if (app.dom.configEndBehavior) {
                app.dom.configEndBehavior.value = app.config.sleepTimer > 0 ? String(app.config.sleepTimer) : 'continuous';
            }
            if (app.dom.configShortDrama) app.dom.configShortDrama.checked = app.config.shortDrama;
            if (app.dom.configDeleteMode) app.dom.configDeleteMode.checked = app.config.deleteMode;

            // 页面私有配置（pic.html 的轮播间隔与杂志模式），由页面自行接管
            if (typeof app.loadPageConfig === 'function') app.loadPageConfig();

            // 基于配置同步 UI
            this.syncDeleteBtnVisibility();
            this.syncServerSlotsUI();
            // 删除开关打开时才回查一次账号权限（服务端授权可能晚于登录）
            if (app.config.deleteMode) this.refreshDeletePermission();
            if (app.dom.playModeBtn) {
                const modeIcon = app.state.playMode === 'random' ? 'shuffle' : (app.state.playMode === 'loop' ? 'repeat-1' : 'repeat');
                app.dom.playModeBtn.innerHTML = `<i data-lucide="${modeIcon}" class="stroke-current w-5 h-5"></i>`;
                if (window.lucide) lucide.createIcons();
            }

            // Jellyfin 初始化挂载
            if (window.EmbyXCommon && EmbyXCommon.getServerType() === 'jellyfin' && window.enableJellyfinFetchProxy) {
                enableJellyfinFetchProxy();
            }

            // 服务器类型图标回显
            EmbyXCommon.updateServerTypeIcon(document.getElementById('serverTypeIcon'));

            // 同步配置
            if (window.DonateManager && typeof window.DonateManager.syncFromServer === 'function') {
                return window.DonateManager.syncFromServer();
            }
            return false;
        }

        /**
         * 密码框回显：已登录时用等长掩码占位，并标记 masked，
         * 用户一旦输入就清除该标记，保存时据此判断「密码是否真的被改过」。
         */
        _syncPwdPlaceholder(explicitHasToken = null, explicitPwdLen = null) {
            const app = this.app;
            const pwdEl = app && app.dom && app.dom.configPwd;
            if (!pwdEl) return;
            const hasToken = explicitHasToken !== null ? explicitHasToken : !!(app && app.config && app.config.token);
            const pwdLen = explicitPwdLen !== null ? explicitPwdLen : (parseInt(localStorage.getItem('emby_pwd_len') || '0', 10) || 0);
            if (hasToken && pwdLen > 0) {
                pwdEl.value = '*'.repeat(pwdLen);
                pwdEl.dataset.masked = '1';
            } else {
                pwdEl.value = '';
                delete pwdEl.dataset.masked;
                if (explicitHasToken === null && !hasToken) localStorage.removeItem('emby_pwd_len');
            }
            if (!pwdEl._maskBound) {
                pwdEl.addEventListener('input', () => { delete pwdEl.dataset.masked; });
                pwdEl._maskBound = true;
            }
        }

        initFnosOAuth() {
            // 1. URL 中的重定向 code
            const urlParams = new URLSearchParams(window.location.search);
            const code = urlParams.get('code');
            if (code) {
                window.history.replaceState({}, document.title, window.location.pathname);
                this.handleFnosOAuthCode(code);
                return;
            }

            // 2. postMessage 与 storage 监听
            window.addEventListener('message', (e) => {
                if (e.data && e.data.type === 'FNOS_OAUTH_CODE' && e.data.code) {
                    this.handleFnosOAuthCode(e.data.code);
                }
            });
            window.addEventListener('storage', (e) => {
                if (e.key === 'fnos_oauth_code' && e.newValue) {
                    try {
                        const parsed = JSON.parse(e.newValue);
                        if (parsed && parsed.code) {
                            localStorage.removeItem('fnos_oauth_code');
                            this.handleFnosOAuthCode(parsed.code);
                        }
                    } catch (err) {}
                }
            });

            // 3. 探测网关
            this.detectFnosGateway();
        }

        async detectFnosGateway() {
            if (!this.app) return;
            const app = this.app;
            try {
                if (app.config.token && app.config.fnOS) return;

                let base = window.location.pathname.replace(/\/[^/]*\.[^/]+$/, '');
                base = base.endsWith('/') ? base : base + '/';
                const res = await fetch(base + 'api/fnos/oauth-config');
                if (!res.ok) return;
                const config = await res.json();
                if (!config.is_gateway || (!config.app_id && !config.oauth_url)) return;

                if (config.app_id) {
                    const origin = window.location.origin;
                    const redirectUri = origin + base + 'oauth/callback';
                    this._fnosOAuthUrl = `${origin}/signin?client_id=${encodeURIComponent(config.app_id)}&app_name=EmbyX&client_name=EmbyX&redirect_uri=${encodeURIComponent(redirectUri)}`;
                } else {
                    this._fnosOAuthUrl = config.oauth_url;
                }
                const box = document.getElementById('fnosOAuthBox');
                const titleEl = document.getElementById('fnosOAuthTitle');
                const closeBtn = document.getElementById('closeFnosOAuthBoxBtn');
                if (closeBtn && !closeBtn._bound) {
                    closeBtn._bound = true;
                    closeBtn.addEventListener('click', (e) => {
                        e.stopPropagation();
                        this._fnosOAuthDismissed = true;
                        if (box) box.classList.add('hidden');
                    });
                }
                if (box) {
                    if (titleEl && config.server_name) {
                        const isPic = /pic\.html$/i.test(location.pathname);
                        titleEl.textContent = `${isPic ? '已发现飞牛相册' : '已发现飞牛影视'}：${config.server_name}`;
                    }
                    if (!this._fnosOAuthDismissed) {
                        box.classList.remove('hidden');
                    }
                    if (window.lucide) lucide.createIcons({ root: box });
                }
            } catch (e) {
                // 静默忽略
            }
        }

        openFnosOAuth(oauthUrl) {
            // 统一走当前页跳转，避免移动端/WebView 弹出无法关闭的新标签页
            window.location.href = oauthUrl;
            return null;
        }

        async handleFnosOAuthCode(code) {
            if (!this.app || !code || this._oauthExchanging) return;
            const app = this.app;
            this._oauthExchanging = true;
            app.toggleLoading(true);
            app.showToast('正在完成飞牛影视认证...');

            try {
                let base = window.location.pathname.replace(/\/[^/]*\.[^/]+$/, '');
                base = base.endsWith('/') ? base : base + '/';
                const res = await fetch(base + 'api/fnos/oauth-exchange', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ code })
                });
                if (!res.ok) throw new Error(`换票请求失败: ${res.status}`);
                const data = await res.json();
                if (!data.AccessToken) throw new Error('未能获取有效 AccessToken');

                const cleanPath = window.location.pathname.replace(/\/[^/]*\.[^/]+$/, '').replace(/\/+$/, '');
                const serverUrl = window.location.origin + cleanPath;
                const userId = (data.SessionInfo && data.SessionInfo.UserId) || (data.User && data.User.Id) || '1';
                const userName = (data.User && data.User.Name) || 'fnos_user';
                const serverId = data.ServerId || (data.User && data.User.ServerId) || (data.SessionInfo && data.SessionInfo.ServerId) || '';
                const canDelete = this._resolvePolicy(data && data.User && data.User.Policy);

                const targetIdx = this.getActiveSlot();
                const slots = this.getSlots();
                slots[targetIdx] = {
                    type: 'fnos',
                    url: serverUrl,
                    user: userName,
                    token: data.AccessToken,
                    userId,
                    targetId: serverId,
                    pwdLen: 0,
                    canDelete,
                    openlist: null,
                    lib: { videoId: '', videoType: '', picId: '', picType: '' }
                };
                this.applySlotToActiveStorage(targetIdx, slots);

                app.showToast('✅ 飞牛影视授权成功，正在加载...', 2000);
                setTimeout(() => location.reload(), 800);
            } catch (e) {
                console.error('OAuth exchange error:', e);
                app.showToast(`❌ 飞牛授权失败: ${e.message || '未知错误'}`);
                app.toggleLoading(false);
            } finally {
                this._oauthExchanging = false;
            }
        }

        async saveConfig() {
            if (!this.app) return;
            const app = this.app;

            let server = app.dom.configServer.value.trim().replace(/\/$/, "");
            if (this.keyPrefix === 'emby_pic' && server.toLowerCase() === '/bing') {
                const slots = this.getSlots();
                const targetIdx = this.editingSlot;
                const prevType = localStorage.getItem('embyx_server_type') || '';
                const shouldReload = targetIdx !== this.activeSlot || prevType !== 'bing';
                slots[targetIdx] = {
                    type: 'bing',
                    url: '/bing',
                    user: '',
                    token: '',
                    userId: '',
                    targetId: '',
                    pwdLen: 0,
                    canDelete: false
                };
                this.saveSlots(slots);
                this.applySlotToActiveStorage(targetIdx, slots);
                this.activeSlot = targetIdx;
                this.editingSlot = targetIdx;
                this.loadConfig();
                if (app.dom.configPwd) app.dom.configPwd.value = '';
                return { shouldReload, sourceChanged: true, isBing: true };
            }
            const user = app.dom.configUser.value.trim();
            // 密码首尾空格是合法字符，不做 trim
            const pwdEl = app.dom.configPwd;
            const pwd = pwdEl ? pwdEl.value : '';

            const playQuality = app.dom.configPlayQuality ? app.dom.configPlayQuality.value : 'direct';
            const isStatic = playQuality === 'direct';
            const sleepTimer = app.dom.configEndBehavior
                ? (Number(app.dom.configEndBehavior.value) || 0)
                : 0;
            const shortDrama = app.dom.configShortDrama ? app.dom.configShortDrama.checked : false;
            const deleteMode = app.dom.configDeleteMode ? app.dom.configDeleteMode.checked : false;

            if (!server || !user) return app.showToast('请填写完整信息');

            app.toggleLoading(true);

            const { server: normalizedServer, isAutoFilled, candidates } = EmbyXCommon.normalizeServerUrl(server);
            server = normalizedServer;

            const slots = this.getSlots();
            const targetIdx = this.editingSlot;
            const slotSwitched = targetIdx !== this.activeSlot;
            const baseSlot = slots[targetIdx] || (targetIdx === this.activeSlot && app.config.token ? {
                type: EmbyXCommon.getServerType(),
                url: app.config.server,
                user: app.config.user,
                token: app.config.token,
                userId: app.config.userId,
                targetId: app.config.serverId,
                pwdLen: parseInt(localStorage.getItem('emby_pwd_len') || '0', 10) || 0,
                canDelete: app.config.canDelete,
                openlist: EmbyXCommon.getServerType() === 'openlist' ? this._readOpenListSnapshot() : null,
                lib: this._readActiveLibSnapshot()
            } : null);

            // 认证失败时用于还原活跃槽位可能被探测过程改写的键
            const backupBeforeAuth = {
                embyx_server_type: localStorage.getItem('embyx_server_type'),
                openlist_origin: localStorage.getItem('openlist_origin'),
                openlist_base_path: localStorage.getItem('openlist_base_path'),
                openlist_token: localStorage.getItem('openlist_token'),
                openlist_dir_pwd: localStorage.getItem('openlist_dir_pwd')
            };

            try {
                const basePwdLen = baseSlot ? (baseSlot.pwdLen || 0) : 0;
                // 密码框仍是回显掩码（用户没动过）才视为「未修改密码」
                const isMasked = !!(pwdEl && pwdEl.dataset.masked === '1' && /^\*+$/.test(pwd));
                const isUnchangedPwd = isMasked || (pwd === '' && basePwdLen === 0);
                // 身份比较对尾斜杠不敏感，避免 OpenList 根路径 / 历史脏数据导致误判
                const trimSlash = (s) => String(s || '').replace(/\/+$/, '');
                const identityChanged = !baseSlot || trimSlash(baseSlot.url) !== trimSlash(server) || (baseSlot.user || '') !== user;

                // 掩码状态下不猜密码：身份已变或缺 Token 时要求重输，不发无效认证
                if (isMasked && (identityChanged || !baseSlot?.token)) {
                    app.showToast('❌ 服务器或账号已变更，请重新输入密码');
                    return null;
                }

                const isSameSlotLogin = isUnchangedPwd && !!(baseSlot && baseSlot.token) && !identityChanged;
                let sourceChanged = false;

                if (isSameSlotLogin) {
                    if (slotSwitched) {
                        this.applySlotToActiveStorage(targetIdx, slots);
                        sourceChanged = true;
                    }
                } else {
                    const auth = await EmbyXCommon.authenticate({
                        server,
                        user,
                        pwd,
                        deviceName: app.config.deviceName,
                        deviceId: app.config.deviceId,
                        appVersion: app.config.appVersion,
                        isAutoFilled,
                        candidates
                    });

                    const { data, userId, serverType, finalServer } = auth;
                    server = finalServer;
                    const resolvedType = serverType || 'emby';
                    const serverId = data.ServerId || (data.User && data.User.ServerId) || (data.SessionInfo && data.SessionInfo.ServerId) || (baseSlot && trimSlash(baseSlot.url) === trimSlash(server) ? baseSlot.targetId : '') || '';
                    sourceChanged = slotSwitched || !baseSlot || trimSlash(baseSlot.url) !== trimSlash(server) || (baseSlot.user || '') !== user || (baseSlot.userId || '') !== userId || (baseSlot.targetId && baseSlot.targetId !== serverId);

                    // 账号删除权限：Emby/Jellyfin 取登录响应的 User.Policy，OpenList 反查 /api/me
                    const canDelete = await this.resolveDeletePermission(resolvedType, data);
                    const newPwdLen = pwd.length;
                    const openlistSnapshot = resolvedType === 'openlist' ? this._readOpenListSnapshot() : null;

                    slots[targetIdx] = {
                        type: resolvedType,
                        url: server,
                        user,
                        token: data.AccessToken,
                        userId,
                        targetId: serverId,
                        pwdLen: newPwdLen,
                        canDelete,
                        openlist: openlistSnapshot,
                        lib: sourceChanged ? { videoId: '', videoType: '', picId: '', picType: '' } : (baseSlot?.lib || this._readActiveLibSnapshot())
                    };

                    this.applySlotToActiveStorage(targetIdx, slots);
                    app.config = {
                        ...app.config,
                        server,
                        user,
                        token: data.AccessToken,
                        userId,
                        serverId,
                        serverType: resolvedType,
                        fnOS: resolvedType === 'fnos',
                        canDelete
                    };

                    if (pwdEl) {
                        pwdEl.value = newPwdLen > 0 ? '*'.repeat(newPwdLen) : '';
                        if (newPwdLen > 0) pwdEl.dataset.masked = '1';
                        else delete pwdEl.dataset.masked;
                    }
                }

                this.savePrefs({ playQuality, shortDrama, deleteMode });
                if (typeof app.savePageConfig === 'function') app.savePageConfig();
                app.config = { ...app.config, playQuality, useStatic: isStatic, shortDrama, deleteMode };
                if (typeof app.setSleepTimer === 'function') app.setSleepTimer(sleepTimer);
                this.syncDeleteBtnVisibility();

                const cleanSlots = this.getSlots();
                let removedBing = false;
                cleanSlots.forEach((s, idx) => {
                    if (s && s.type === 'bing') {
                        cleanSlots[idx] = null;
                        removedBing = true;
                    }
                });
                if (removedBing) this.saveSlots(cleanSlots);

                const shouldReload = slotSwitched || sourceChanged;
                return { sourceChanged, shouldReload };
            } catch (e) {
                // 认证失败时还原可能被探测过程写入的临时键值，避免污染当前活跃服务器
                Object.entries(backupBeforeAuth).forEach(([k, v]) => {
                    if (v === null) localStorage.removeItem(k);
                    else localStorage.setItem(k, v);
                });
                console.error('saveConfig error:', e);
                const status = e?.status;
                if (status === 401 || status === 'NO_TOKEN') {
                    app.showToast('❌ 认证失败：用户名或密码错误');
                } else if (status === 404) {
                    app.showToast('❌ 连接失败：请检查端口号');
                } else if (status) {
                    app.showToast('❌ 连接失败 ' + status + '，请检查 Emby 日志');
                } else {
                    const msg = e?.message || '';
                    const isHttps = location.protocol === 'https:';
                    const targetHttp = server.startsWith('http:');
                    if (isHttps && targetHttp) {
                        app.showToast('❌ 连接失败：请求被拦截 (HTTPS -> HTTP)');
                    } else if (msg.includes('Failed to fetch') || msg.includes('NetworkError') || msg.includes('ERR_CONNECTION')) {
                        app.showToast('❌ 无法连接服务器');
                    } else {
                        app.showToast('❌ 连接失败：' + (msg || '未知错误'));
                    }
                }
            } finally {
                app.toggleLoading(false);
            }
        }

        /**
         * Emby / Jellyfin 删除能力判定（登录响应与 /Users/{id} 回查共用）。
         * IsAdministrator 或 EnableContentDeletion 为真即可删；
         * 仅配置了 EnableContentDeletionFromFolders（按媒体库授权）时同样视为可删，
         * 具体哪个库受限由服务端在 DELETE 时执行。
         */
        _resolvePolicy(policy) {
            if (!policy) return false;
            const scoped = Array.isArray(policy.EnableContentDeletionFromFolders)
                && policy.EnableContentDeletionFromFolders.length > 0;
            return policy.IsAdministrator === true || policy.EnableContentDeletion === true || scoped;
        }

        /**
         * 解析账号删除权限（统一由 saveConfig 落盘至 emby_can_delete）。
         * Emby / Jellyfin：User.Policy（见 _resolvePolicy）。
         * OpenList：/api/me 的 permission 第 7 位（128 = PermRemove）。
         */
        async resolveDeletePermission(serverType, data) {
            if (serverType === 'openlist') {
                if (window.OpenListManager && typeof window.OpenListManager.fetchCanRemove === 'function') {
                    return !!(await window.OpenListManager.fetchCanRemove());
                }
                return false;
            }

            const policy = data && data.User && data.User.Policy;
            return this._resolvePolicy(policy);
        }

        /**
         * 启动时回查账号删除权限：服务端授权可能晚于登录，本地缓存会过期。
         * 仅在「允许删除媒体」开关打开且为 Emby/Jellyfin 时发一次只读请求，失败静默沿用缓存。
         */
        async refreshDeletePermission() {
            const app = this.app;
            if (!app || !window.EmbyXCommon) return;
            const type = EmbyXCommon.getServerType();
            if (type !== 'emby' && type !== 'jellyfin') return;
            const { server, token, userId } = app.config;
            if (!server || !token || !userId) return;

            try {
                const base = type === 'jellyfin' ? '' : '/emby';
                const url = `${server}${base}/Users/${encodeURIComponent(userId)}?api_key=${token}`;
                const res = await fetch(url, { headers: EmbyXCommon.getAuthHeaders({}, token) });
                if (!res.ok) return;
                const data = await res.json();
                if (!data || !data.Policy) return;
                const canDelete = this._resolvePolicy(data.Policy);
                app.config.canDelete = canDelete;
                localStorage.setItem('emby_can_delete', canDelete ? 'true' : 'false');
                const slots = this.getSlots();
                if (slots[this.activeSlot]) {
                    slots[this.activeSlot].canDelete = canDelete;
                    this.saveSlots(slots);
                }
                this.syncDeleteBtnVisibility();
            } catch (e) {
                // 静默：网络或鉴权异常时沿用本地缓存
            }
        }

        /**
         * 删除按钮显隐：必须同时满足「用户开启了允许删除媒体」与「账号本身有删除权限」。
         * 没有权限时按钮彻底不出现，避免用户误以为可以删。
         */
        syncDeleteBtnVisibility() {
            const app = this.app;
            if (!app || !app.dom.deleteBtn) return;
            const canDelete = window.EmbyXCommon
                ? EmbyXCommon.canDeleteMedia(app.config)
                : false;
            const visible = app.config.deleteMode && canDelete;
            app.dom.deleteBtn.style.display = visible ? 'flex' : 'none';
        }

        // 统一落盘页面偏好；按 keyPrefix 隔离，锁定控件不覆盖已存偏好
        savePrefs({ playQuality, shortDrama, deleteMode }) {
            const dom = (this.app && this.app.dom) || {};
            if (this.keyPrefix === 'emby') {
                if (dom.configPlayQuality && !dom.configPlayQuality.disabled) {
                    localStorage.setItem('emby_play_quality', playQuality);
                }
                if (dom.configShortDrama && !dom.configShortDrama.disabled) {
                    localStorage.setItem('emby_shortdrama', shortDrama);
                }
            }
            localStorage.setItem(this.keyPrefix + '_delete_mode', deleteMode);
        }

        async resetConfig() {
            const slots = this.getSlots();
            const configuredCount = this.getConfiguredSlotCount(slots);
            const isSecondarySlot = this.editingSlot !== this.activeSlot;

            // 多服务器模式下（已配置多个槽位，或正在编辑非活跃槽位），优先只清空当前槽位
            if (configuredCount > 1 || isSecondarySlot) {
                const slotNum = this.editingSlot + 1;
                if (!slots[this.editingSlot]) {
                    this.selectSlot(this.editingSlot);
                    return;
                }
                if (!confirm(`确定要清除服务器 ${slotNum} 的配置吗？`)) return;

                const wasActive = this.editingSlot === this.activeSlot;
                slots[this.editingSlot] = null;
                this.saveSlots(slots);

                if (wasActive) {
                    const nextIdx = slots.findIndex(s => this.isSlotConfigured(s));
                    if (nextIdx !== -1) {
                        this.applySlotToActiveStorage(nextIdx, slots);
                        location.reload();
                        return;
                    }
                } else {
                    this.selectSlot(this.editingSlot);
                    if (this.app?.showToast) this.app.showToast(`已清除服务器 ${slotNum}`);
                    return;
                }
            }

            if (confirm('确定要重置所有配置吗？')) {
                try {
                    if (window.DonateManager) {
                        if (typeof window.DonateManager.saveToServerPrefs === 'function') {
                            await window.DonateManager.saveToServerPrefs(false);
                        }
                        if (typeof window.DonateManager._clearAllEggProofs === 'function') {
                            window.DonateManager._clearAllEggProofs();
                        }
                    }
                } catch (e) {
                    console.warn('Reset server prefs failed (silent):', e);
                }

                try {
                    // 1. Android APK 原生私有缓存目录与 WebView 磁盘缓存彻底清除
                    if (window.EmbyXNative && typeof window.EmbyXNative.clearAppCache === 'function') {
                        window.EmbyXNative.clearAppCache();
                    }
                } catch (e) {
                    console.warn('Native clearAppCache failed:', e);
                }

                try {
                    // 2. 深度清理 PWA / Service Worker 离线缓存 (CacheStorage)
                    if (typeof window !== 'undefined' && window.caches && typeof window.caches.keys === 'function') {
                        const cacheKeys = await window.caches.keys();
                        await Promise.all(cacheKeys.map(key => window.caches.delete(key)));
                    }
                } catch (e) {
                    console.warn('Clear CacheStorage failed:', e);
                }

                try {
                    // 3. 深度清理 IndexedDB 本地数据库
                    if (typeof window !== 'undefined' && window.indexedDB && typeof window.indexedDB.databases === 'function') {
                        const dbs = await window.indexedDB.databases();
                        if (Array.isArray(dbs)) {
                            dbs.forEach(db => {
                                if (db.name) window.indexedDB.deleteDatabase(db.name);
                            });
                        }
                    }
                } catch (e) {
                    console.warn('Clear IndexedDB failed:', e);
                }

                try {
                    if (typeof sessionStorage !== 'undefined') {
                        sessionStorage.clear();
                    }
                } catch (e) {}

                localStorage.clear();
                location.reload();
            }
        }
    }

    window.AuthManager = AuthManager;
})(window);
