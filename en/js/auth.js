/**
 * EmbyX Authentication & Configuration Controller (Zero-dependency, Vanilla JS)
 * Handles:
 * - LocalStorage configuration loading, saving, and reset
 * - Multi-server 3-slot storage (embyx_servers / embyx_active_slot) with preview-then-save switching
 * - Emby / Jellyfin / fnOS / OpenList authentication with dual headers & fallback
 * - fnOS gateway OAuth handshake & token exchange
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
         * @param {object} app EmbyApp instance
         * @param {object} [options]
         * @param {string} [options.keyPrefix='emby'] Page-private localStorage prefix; derives <prefix>_autoplay and <prefix>_lib_id/_lib_type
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

            // Persist the outgoing slot's library selection before switching so switching back restores it
            if (prevIndex !== targetIndex && list[prevIndex] && list[prevIndex].token) {
                list[prevIndex] = {
                    ...list[prevIndex],
                    lib: this._readActiveLibSnapshot(list[prevIndex].lib || {})
                };
            }

            // Clear all active runtime and cache keys to prevent cross-server bleed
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
         * Determine whether the currently previewed slot should show unlocked Pro controls:
         * - Active slot: live online-verified DonateManager.isPlayerOne()
         * - Empty slot: always locked (free preview)
         * - Configured non-active slot: reflects last known state; real validity is verified online after switching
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
         * Preview the target server slot in the form without mutating active storage or reloading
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
            // Show slot tabs when Player One is active OR >1 slots are already configured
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
                            ? `Server ${idx + 1} (Active)`
                            : (isFilled ? `Server ${idx + 1} (Configured)` : `Server ${idx + 1} (Empty)`);
                    });
                }
            }

            const saveBtn = document.getElementById('saveConfigBtn');
            if (saveBtn) {
                const isSwitching = showTabs && this.editingSlot !== this.activeSlot;
                saveBtn.textContent = isSwitching ? 'Save & Switch' : 'Save';
            }
        }

        loadConfig() {
            if (!this.app) return;
            const app = this.app;

            // /bing is a temporary demo source for pic.html: silently clear it when returning to index.html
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
            // Play quality and drama mode are index.html only; pic.html has no such controls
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
            // Account-level delete permission (unified in emby_can_delete from Policy / /api/me)
            app.config.canDelete = localStorage.getItem('emby_can_delete') === 'true';

            // fnOS is video-only: keep its slot intact for index.html, silently clear runtime state in pic.html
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

            // Sync active slot snapshot
            this.activeSlot = this.getActiveSlot();
            this.editingSlot = this.activeSlot;
            this._syncCurrentSlotFromActiveStorage();

            // Generate or load device unique ID
            if (!localStorage.getItem('emby_device_id')) {
                const randomId = Math.random().toString(36).slice(2, 10);
                localStorage.setItem('emby_device_id', `EmbyX-${randomId}`);
            }
            app.config.deviceId = localStorage.getItem('emby_device_id');

            // Load interaction states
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

            // Populate UI
            if (app.dom.configServer) app.dom.configServer.value = app.config.server;
            if (app.dom.configUser) app.dom.configUser.value = app.config.user;
            this._syncPwdPlaceholder();
            if (app.dom.configPlayQuality) app.dom.configPlayQuality.value = app.config.playQuality;
            if (app.dom.configEndBehavior) {
                app.dom.configEndBehavior.value = app.config.sleepTimer > 0 ? String(app.config.sleepTimer) : 'continuous';
            }
            if (app.dom.configShortDrama) app.dom.configShortDrama.checked = app.config.shortDrama;
            if (app.dom.configDeleteMode) app.dom.configDeleteMode.checked = app.config.deleteMode;

            // Page-private settings (pic.html slideshow interval / magazine mode) are handled by the page
            if (typeof app.loadPageConfig === 'function') app.loadPageConfig();

            // Sync UI state from config
            this.syncDeleteBtnVisibility();
            this.syncServerSlotsUI();
            // Only re-check the account permission when the delete switch is on
            if (app.config.deleteMode) this.refreshDeletePermission();
            if (app.dom.playModeBtn) {
                const modeIcon = app.state.playMode === 'random' ? 'shuffle' : (app.state.playMode === 'loop' ? 'repeat-1' : 'repeat');
                app.dom.playModeBtn.innerHTML = `<i data-lucide="${modeIcon}" class="stroke-current w-5 h-5"></i>`;
                if (window.lucide) lucide.createIcons();
            }

            // Mount Jellyfin proxy when needed
            if (window.EmbyXCommon && EmbyXCommon.getServerType() === 'jellyfin' && window.enableJellyfinFetchProxy) {
                enableJellyfinFetchProxy();
            }

            // Echo server type icon
            EmbyXCommon.updateServerTypeIcon(document.getElementById('serverTypeIcon'));

            // Sync activation status
            if (window.DonateManager && typeof window.DonateManager.syncFromServer === 'function') {
                return window.DonateManager.syncFromServer();
            }
            return false;
        }

        /**
         * Password field echo: show a same-length mask once logged in and flag it as masked.
         * Any user input clears the flag, which is how saveConfig() tells whether
         * the password was actually edited (mask length alone is not reliable).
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
            // 1. Redirect code in URL
            const urlParams = new URLSearchParams(window.location.search);
            const code = urlParams.get('code');
            if (code) {
                window.history.replaceState({}, document.title, window.location.pathname);
                this.handleFnosOAuthCode(code);
                return;
            }

            // 2. postMessage & storage listeners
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

            // 3. Probe gateway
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
                        titleEl.textContent = `${isPic ? 'fnOS Photos detected' : 'fnOS Video detected'}: ${config.server_name}`;
                    }
                    if (!this._fnosOAuthDismissed) {
                        box.classList.remove('hidden');
                    }
                    if (window.lucide) lucide.createIcons({ root: box });
                }
            } catch (e) {
                // Silent ignore
            }
        }

        openFnosOAuth(oauthUrl) {
            // Always navigate in the current page to avoid unclosable WebView tabs on mobile
            window.location.href = oauthUrl;
            return null;
        }

        async handleFnosOAuthCode(code) {
            if (!this.app || !code || this._oauthExchanging) return;
            const app = this.app;
            this._oauthExchanging = true;
            app.toggleLoading(true);
            app.showToast('Completing fnOS authorization...');

            try {
                let base = window.location.pathname.replace(/\/[^/]*\.[^/]+$/, '');
                base = base.endsWith('/') ? base : base + '/';
                const res = await fetch(base + 'api/fnos/oauth-exchange', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ code })
                });
                if (!res.ok) throw new Error(`Token exchange failed: ${res.status}`);
                const data = await res.json();
                if (!data.AccessToken) throw new Error('No valid AccessToken returned');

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

                app.showToast('✅ fnOS authorized, loading...', 2000);
                setTimeout(() => location.reload(), 800);
            } catch (e) {
                console.error('OAuth exchange error:', e);
                app.showToast(`❌ fnOS authorization failed: ${e.message || 'Unknown error'}`);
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
            // Leading/trailing spaces are legal password characters — never trim.
            const pwdEl = app.dom.configPwd;
            const pwd = pwdEl ? pwdEl.value : '';

            const playQuality = app.dom.configPlayQuality ? app.dom.configPlayQuality.value : 'direct';
            const isStatic = playQuality === 'direct';
            const sleepTimer = app.dom.configEndBehavior
                ? (Number(app.dom.configEndBehavior.value) || 0)
                : 0;
            const shortDrama = app.dom.configShortDrama ? app.dom.configShortDrama.checked : false;
            const deleteMode = app.dom.configDeleteMode ? app.dom.configDeleteMode.checked : false;

            if (!server || !user) return app.showToast('Please fill in server and username');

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

            // Rollback snapshot in case probing mutates active keys before auth fails
            const backupBeforeAuth = {
                embyx_server_type: localStorage.getItem('embyx_server_type'),
                openlist_origin: localStorage.getItem('openlist_origin'),
                openlist_base_path: localStorage.getItem('openlist_base_path'),
                openlist_token: localStorage.getItem('openlist_token'),
                openlist_dir_pwd: localStorage.getItem('openlist_dir_pwd')
            };

            try {
                const basePwdLen = baseSlot ? (baseSlot.pwdLen || 0) : 0;
                // Untouched mask echo = password unchanged
                const isMasked = !!(pwdEl && pwdEl.dataset.masked === '1' && /^\*+$/.test(pwd));
                const isUnchangedPwd = isMasked || (pwd === '' && basePwdLen === 0);
                // Identity comparison ignores trailing slashes (OpenList root path)
                const trimSlash = (s) => String(s || '').replace(/\/+$/, '');
                const identityChanged = !baseSlot || trimSlash(baseSlot.url) !== trimSlash(server) || (baseSlot.user || '') !== user;

                // Never guess the password from a mask: require re-entry when identity changed or the token is gone
                if (isMasked && (identityChanged || !baseSlot?.token)) {
                    app.showToast('❌ Server or account changed, please re-enter the password');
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

                    // Account delete permission: Emby/Jellyfin from User.Policy, OpenList from /api/me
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
                // Restore temporary keys mutated during probing on auth failure
                Object.entries(backupBeforeAuth).forEach(([k, v]) => {
                    if (v === null) localStorage.removeItem(k);
                    else localStorage.setItem(k, v);
                });
                console.error('saveConfig error:', e);
                const status = e?.status;
                if (status === 401 || status === 'NO_TOKEN') {
                    app.showToast('❌ Auth failed: invalid username or password');
                } else if (status === 404) {
                    app.showToast('❌ Connection failed: please check the port');
                } else if (status) {
                    app.showToast('❌ Connection failed (' + status + '), please check server logs');
                } else {
                    const msg = e?.message || '';
                    const isHttps = location.protocol === 'https:';
                    const targetHttp = server.startsWith('http:');
                    if (isHttps && targetHttp) {
                        app.showToast('❌ Connection blocked (HTTPS -> HTTP)');
                    } else if (msg.includes('Failed to fetch') || msg.includes('NetworkError') || msg.includes('ERR_CONNECTION')) {
                        app.showToast('❌ Unable to connect to server');
                    } else {
                        app.showToast('❌ Connection failed: ' + (msg || 'Unknown error'));
                    }
                }
            } finally {
                app.toggleLoading(false);
            }
        }

        /**
         * Emby / Jellyfin delete capability (shared by login response and the /Users/{id} re-check).
         * IsAdministrator or EnableContentDeletion grants deletion; a non-empty
         * EnableContentDeletionFromFolders (per-library grant) counts as deletable too —
         * which libraries are restricted is enforced by the server on DELETE.
         */
        _resolvePolicy(policy) {
            if (!policy) return false;
            const scoped = Array.isArray(policy.EnableContentDeletionFromFolders)
                && policy.EnableContentDeletionFromFolders.length > 0;
            return policy.IsAdministrator === true || policy.EnableContentDeletion === true || scoped;
        }

        /**
         * Resolve the account's delete permission (persisted to emby_can_delete by saveConfig).
         * Emby / Jellyfin: User.Policy (see _resolvePolicy).
         * OpenList: bit 7 (128 = PermRemove) of the permission mask from /api/me.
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
         * Re-check delete permission on startup: server-side grants may come after login,
         * so the cached value goes stale. Only fires for Emby/Jellyfin when the delete
         * switch is on and silently keeps the cache on failure.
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
                // Silent: keep the cached value on network/auth errors
            }
        }

        /**
         * Delete button visibility: requires BOTH the "allow deletion" preference
         * and an account that actually has delete permission. Otherwise hide it entirely.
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

        // Persist page preferences isolated by keyPrefix without overwriting saved values from locked controls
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

            // In multi-server mode (multiple slots configured or editing a non-active slot), clear only the current slot
            if (configuredCount > 1 || isSecondarySlot) {
                const slotNum = this.editingSlot + 1;
                if (!slots[this.editingSlot]) {
                    this.selectSlot(this.editingSlot);
                    return;
                }
                if (!confirm(`Clear Server ${slotNum} configuration?`)) return;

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
                    if (this.app?.showToast) this.app.showToast(`Server ${slotNum} cleared`);
                    return;
                }
            }

            if (confirm('Reset all configuration?')) {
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
                    // 1. Clear Android APK native private cache & WebView disk cache
                    if (window.EmbyXNative && typeof window.EmbyXNative.clearAppCache === 'function') {
                        window.EmbyXNative.clearAppCache();
                    }
                } catch (e) {
                    console.warn('Native clearAppCache failed:', e);
                }

                try {
                    // 2. Clear PWA / Service Worker offline cache (CacheStorage)
                    if (typeof window !== 'undefined' && window.caches && typeof window.caches.keys === 'function') {
                        const cacheKeys = await window.caches.keys();
                        await Promise.all(cacheKeys.map(key => window.caches.delete(key)));
                    }
                } catch (e) {
                    console.warn('Clear CacheStorage failed:', e);
                }

                try {
                    // 3. Clear IndexedDB databases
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
