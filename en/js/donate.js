/**
 * EmbyX Donate & Player One Passcode Engine (DonateManager)
 *
 * ────────────────────────────────────────────────────────────────────────────
 * An open-source project. The ¥9.9 is just "support it if you like it", not a defense.
 * Modify it, fork it, ship a competitor — none of that is a problem.
 *
 * Thinking about working around it? You can, but there is no point.
 * Just have your AI build you a custom player — it fits your needs better
 * and costs far fewer tokens.
 *
 * This lock will not stop anyone determined. It only asks: would you like to support it?
 * ────────────────────────────────────────────────────────────────────────────
 */

(function () {
    const _eggProofs = Object.create(null);
    const _limitExceededTargets = Object.create(null);
    const _cloudCheckPromises = new Map();
    const _cloudFetch = window.fetch.bind(window);
    const _cloudEncode = encodeURIComponent;
    const _readResponseJson = Function.call.bind(Response.prototype.json);

    async function _readCloudJson(response) {
        try {
            return await _readResponseJson(response);
        } catch (e) {
            return {};
        }
    }

    function _setEggProof(targetId) {
        if (!targetId || donateInstance.getCurrentTargetId() !== targetId) return;
        _eggProofs[targetId] = true;
    }

    class DonateManager {
        constructor() {
            this.API_VERIFY_URL = 'https://key.5nav.eu.org/api/verify';
            this.API_CHECK_URL = 'https://key.5nav.eu.org/api/check';
        }

        getCurrentTargetId() {
            const storedId = localStorage.getItem('emby_server_id') || '';
            const configuredId = window.app?.config?.serverId || '';
            if (storedId && configuredId && storedId !== configuredId) return '';
            return storedId || configuredId;
        }

        getBoundCode(targetId) {
            const tid = targetId || this.getCurrentTargetId();
            if (!tid) return '';
            return localStorage.getItem(`_p1_code_${tid}`) || '';
        }

        _clearEggProof(targetId, clearCode = true) {
            if (!targetId) return;
            delete _eggProofs[targetId];
            if (clearCode) {
                try {
                    localStorage.removeItem(`_p1_code_${targetId}`);
                } catch (e) {}
            }
        }

        _clearAllEggProofs() {
            Object.keys(_eggProofs).forEach(targetId => delete _eggProofs[targetId]);
            try {
                const keys = Object.keys(localStorage);
                keys.forEach(k => {
                    if (k.startsWith('_p1_code_')) {
                        localStorage.removeItem(k);
                    }
                });
            } catch (e) {}
        }

        hasEggAccess() {
            const targetId = this.getCurrentTargetId();
            if (!targetId) return false;
            return _eggProofs[targetId] === true;
        }

        isPlayerOne() {
            return this.hasEggAccess();
        }

        isActivated() {
            return this.hasEggAccess();
        }

        isCastLocked() {
            return !this.hasEggAccess();
        }

        renderDonateModalState() {
            const input = document.getElementById('donateCodeInput');
            const btn = document.getElementById('submitDonateCodeBtn');
            const err = document.getElementById('donateCodeError');
            if (!input || !btn) return;

            if (err) err.classList.add('hidden');

            const isP1 = this.isPlayerOne();
            const targetId = this.getCurrentTargetId();
            const boundCode = this.getBoundCode(targetId);

            if (isP1) {
                input.value = boundCode || 'Activated';
                input.readOnly = true;
                input.classList.remove('border-gray-700', 'focus:border-amber-400');
                input.classList.add('border-amber-500/40', 'bg-amber-500/10', 'text-amber-300', 'font-bold', 'text-center');
                btn.disabled = true;
                btn.textContent = 'Active';
                btn.className = 'absolute right-1 px-3 py-1.5 bg-amber-500/20 text-amber-300 border border-amber-500/30 rounded-md text-xs font-bold cursor-default';
            } else {
                input.value = '';
                input.readOnly = false;
                input.placeholder = 'activation code';
                input.classList.add('border-gray-700', 'focus:border-amber-400');
                input.classList.remove('border-amber-500/40', 'bg-amber-500/10', 'text-amber-300', 'font-bold', 'text-center');
                btn.disabled = false;
                btn.textContent = 'Confirm';
                btn.className = 'absolute right-1 px-3 py-1.5 bg-amber-500 hover:bg-amber-400 text-slate-950 rounded-md text-xs font-bold active:scale-95 transition-all shadow';
                if (targetId && targetId.startsWith('openlist-unbound-') && err) {
                    err.textContent = 'OpenList server ID is not bound. Please login once with an admin account to initialize it.';
                    err.classList.remove('hidden');
                } else if (targetId && _limitExceededTargets[targetId] && err) {
                    err.textContent = '⚠️ Too many active devices. Please do not share.';
                    err.classList.remove('hidden');
                }
            }
        }

        showDonateModal() {
            const modal = document.getElementById('donateModal');
            if (!modal) return;
            const profilePage = document.getElementById('profilePage');
            const isProfileActive = profilePage && profilePage.classList.contains('active');

            if (window.app?.closeAllModals) {
                window.app.closeAllModals(isProfileActive ? ['donateModal', 'profilePage'] : 'donateModal');
            }

            this.renderDonateModalState();

            modal.classList.remove('hidden', 'opacity-0', 'pointer-events-none');
            modal.classList.add('opacity-100');
            if (window.lucide && window.lucide.createIcons) {
                window.lucide.createIcons({ root: modal });
            }

            if (window.app?.input && typeof window.app.input.pushLayer === 'function') {
                window.app.input.pushLayer('modal', { id: 'donateModal' });
            }

            const targetId = this.getCurrentTargetId();
            this.checkCloudEggStatus().then(() => {
                if (this.getCurrentTargetId() === targetId) {
                    this.renderDonateModalState();
                }
            });
        }

        hideDonateModal() {
            if (window.app?.input && window.app.input.hasHistoryLayer('modal', 'donateModal') && !window.app.input._isHandlingPop) {
                window.history.back();
                return;
            }
            const modal = document.getElementById('donateModal');
            if (!modal) return;
            modal.classList.add('opacity-0', 'pointer-events-none');
            modal.classList.remove('opacity-100');
            setTimeout(() => modal.classList.add('hidden'), 200);

            const profilePage = document.getElementById('profilePage');
            if (profilePage && profilePage.classList.contains('active')) {
                if (window.app?.nav && typeof window.app.nav.focusModal === 'function') {
                    window.app.nav.focusModal(profilePage);
                }
            }
        }

        async verifySecretCode(code) {
            const cleanCode = String(code || '').replace(/[^A-Za-z0-9]/g, '').toUpperCase();
            const errEl = document.getElementById('donateCodeError');
            const btn = document.getElementById('submitDonateCodeBtn');

            if (!cleanCode || cleanCode.length < 4) {
                if (errEl) {
                    errEl.textContent = 'Please enter a valid 8-digit activation code';
                    errEl.classList.remove('hidden');
                }
                return false;
            }

            if (btn) {
                btn.disabled = true;
                btn.innerHTML = `<i data-lucide="loader-2" class="w-3.5 h-3.5 animate-spin inline-block"></i>`;
                if (window.lucide && window.lucide.createIcons) window.lucide.createIcons({ root: btn });
            }

            const targetId = this.getCurrentTargetId();
            if (!targetId) {
                if (errEl) {
                    errEl.textContent = 'Server ID is unavailable. Please sign in to your media server first';
                    errEl.classList.remove('hidden');
                }
                if (btn) {
                    btn.disabled = false;
                    btn.textContent = 'Confirm';
                }
                return false;
            }
            if (targetId.startsWith('openlist-unbound-')) {
                if (errEl) {
                    errEl.textContent = 'OpenList server ID is not bound. Please login once with an admin account to initialize it.';
                    errEl.classList.remove('hidden');
                }
                if (btn) {
                    btn.disabled = false;
                    btn.textContent = 'Confirm';
                }
                return false;
            }

            try {
                const resp = await _cloudFetch(this.API_VERIFY_URL, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({
                        app: 'embyx',
                        code: cleanCode,
                        target_id: targetId
                    })
                });

                const data = await _readCloudJson(resp);

                if (resp.ok && data.status === 'ok') {
                    _setEggProof(targetId);
                    const formattedCode = data.code || (cleanCode.length === 8 ? `${cleanCode.slice(0, 4)}-${cleanCode.slice(4)}` : cleanCode);
                    try {
                        localStorage.setItem(`_p1_code_${targetId}`, formattedCode);
                    } catch (e) {}

                    if (this.getCurrentTargetId() === targetId) {
                        this.saveToServerPrefs(true);
                        this.updateUI();
                        this.renderDonateModalState();

                        if (window.app && window.app.showToast) {
                            window.app.showToast('🎉 Congratulations! You have unlocked Player One privileges!');
                        } else {
                            alert('🎉 Congratulations! You have unlocked Player One privileges!');
                        }
                        return true;
                    }
                    return false;
                } else {
                    if (errEl) {
                        errEl.textContent = data.message || 'Activation code is invalid or expired';
                        errEl.classList.remove('hidden');
                    }
                    return false;
                }
            } catch (err) {
                if (errEl) {
                    errEl.textContent = 'Verification timed out. Please check your connection.';
                    errEl.classList.remove('hidden');
                }
                return false;
            } finally {
                if (btn && !this.isPlayerOne()) {
                    btn.disabled = false;
                    btn.textContent = 'Confirm';
                }
            }
        }

        async saveToServerPrefs(isPro) {
            try {
                if (window.EmbyXCommon && EmbyXCommon.getServerType() === 'openlist') return;
                const server = localStorage.getItem('emby_server') || (window.app && window.app.config && window.app.config.server);
                const mediaToken = localStorage.getItem('emby_token') || (window.app && window.app.config && window.app.config.token);
                const userId = localStorage.getItem('emby_uid') || (window.app && window.app.config && window.app.config.userId);
                if (!server || !mediaToken || !userId) return;

                const isJellyfin = window.EmbyXCommon && EmbyXCommon.getServerType() === 'jellyfin';
                const base = server.replace(/\/+$/, '');
                const url = `${base}${isJellyfin ? '' : '/emby'}/DisplayPreferences/usersettings?userId=${userId}&Client=EmbyX`;
                const mediaHeaders = EmbyXCommon.getAuthHeaders({}, mediaToken);

                const getRes = await fetch(url, { headers: mediaHeaders });
                if (!getRes.ok) throw new Error(`HTTP ${getRes.status}`);
                const prefs = await getRes.json().catch(() => ({}));
                const customPrefs = prefs.CustomPrefs || {};
                customPrefs.player_one = isPro ? 'true' : 'false';

                await fetch(url, {
                    method: 'POST',
                    headers: { ...mediaHeaders, 'Content-Type': 'application/json' },
                    body: JSON.stringify({
                        Id: prefs.Id || 'usersettings',
                        Client: 'EmbyX',
                        CustomPrefs: customPrefs
                    })
                });
            } catch (e) {
                console.warn('Sync to server prefs failed (silent):', e);
            }
        }

        async resolveServerVersion(srv) {
            const server = (localStorage.getItem('emby_server') || '').replace(/\/+$/, '');
            if (!srv || !server) return '';
            const key = `${srv}|${server}`;
            try {
                const cached = JSON.parse(localStorage.getItem('embyx_srv_ver') || 'null');
                if (cached && cached.k === key && cached.v) return cached.v;
            } catch (e) {}
            const get = async (url) => {
                const r = await fetch(url, { signal: AbortSignal.timeout(1000) });
                return r.ok ? r.json() : null;
            };
            let ver = '';
            try {
                if (srv === 'fnos') {
                    ver = (await get(`${server}/v/api/v1/sys/version`))?.data?.version || '';
                } else if (srv === 'openlist') {
                    const v = (await get(`${new URL(server).origin}/api/public/settings`))?.data?.version || '';
                    ver = (String(v).match(/\d+\.\d+(?:\.\d+)?/) || [''])[0];
                } else {
                    const paths = srv === 'jellyfin' ? ['/System/Info/Public'] : ['/emby/System/Info/Public', '/System/Info/Public'];
                    for (const p of paths) {
                        ver = (await get(`${server}${p}`))?.Version || '';
                        if (ver) break;
                    }
                }
            } catch (e) {}
            ver = String(ver);
            if (ver) {
                try { localStorage.setItem('embyx_srv_ver', JSON.stringify({ k: key, v: ver })); } catch (e) {}
            }
            return ver;
        }

        detectClientType() {
            try {
                if (window.EmbyXCommon && typeof EmbyXCommon.isApkEnv === 'function' && EmbyXCommon.isApkEnv()) return 'apk';
                const path = window.location?.pathname || '';
                const ua = navigator.userAgent || '';
                if (path.includes('/app/juneix-embyx')) {
                    return /Mobile|Android|iPhone|iPad|Trim/i.test(ua) ? 'fnos-app' : 'fnos-web';
                }
                if (window.EmbyXCommon && typeof EmbyXCommon.isStandalonePwa === 'function' && EmbyXCommon.isStandalonePwa()) return 'pwa';
                if (/Edg\//i.test(ua)) return 'edge';
                if (/Firefox\//i.test(ua)) return 'firefox';
                if (/Chrome\//i.test(ua) || /CriOS\//i.test(ua)) return 'chrome';
                if (/Safari\//i.test(ua)) return 'safari';
            } catch (e) {}
            return 'other';
        }

        async checkCloudEggStatus() {
            const targetId = this.getCurrentTargetId();
            if (!targetId) return false;

            let checkPromise = _cloudCheckPromises.get(targetId);
            if (!checkPromise) {
                const controller = typeof AbortController === 'function' ? new AbortController() : null;
                let expired = false;
                let timeoutId;
                const timeout = new Promise(resolve => {
                    timeoutId = setTimeout(() => {
                        expired = true;
                        controller?.abort();
                        this._clearEggProof(targetId, false);
                        if (this.getCurrentTargetId() === targetId) this.updateUI();
                        resolve(false);
                    }, 2000);
                });
                const request = (async () => {
                    let verified = false;
                    try {
                        const deviceId = localStorage.getItem('emby_device_id') || window.app?.config?.deviceId || '';
                        const clientType = this.detectClientType();
                        const appVer = window.app?.config?.appVersion
                            || (document.getElementById('appVersionBadge')?.textContent || '').replace(/^v/i, '').trim()
                            || '';
                        const srv = (window.EmbyXCommon && typeof EmbyXCommon.getServerType === 'function' ? EmbyXCommon.getServerType() : '') || '';
                        const srvVer = await this.resolveServerVersion(srv);
                        const lang = (document.documentElement?.lang || 'en').toLowerCase().startsWith('zh') ? 'zh' : 'en';
                        const params = [
                            'app=embyx',
                            `target_id=${_cloudEncode(targetId)}`,
                            deviceId ? `device_id=${_cloudEncode(deviceId)}` : '',
                            clientType ? `client=${_cloudEncode(clientType)}` : '',
                            appVer ? `app_ver=${_cloudEncode(appVer)}` : '',
                            srv ? `srv=${_cloudEncode(srv)}` : '',
                            srvVer ? `srv_ver=${_cloudEncode(srvVer)}` : '',
                            `lang=${lang}`
                        ].filter(Boolean).join('&');
                        const checkUrl = `${this.API_CHECK_URL}?${params}`;
                        const res = await _cloudFetch(checkUrl, { cache: 'no-store', signal: controller?.signal });
                        const data = await _readCloudJson(res);
                        if (expired) return false;

                        verified = res.ok && data.status === 'ok' && data.player_one === true;
                        if (verified) {
                            delete _limitExceededTargets[targetId];
                            _setEggProof(targetId);
                            if (data.code) {
                                try {
                                    localStorage.setItem(`_p1_code_${targetId}`, data.code);
                                } catch (e) {}
                            }
                        } else if (res.ok && data.status === 'limit_exceeded') {
                            const firstNotice = !_limitExceededTargets[targetId];
                            _limitExceededTargets[targetId] = true;
                            this._clearEggProof(targetId, false);
                            if (firstNotice && this.getCurrentTargetId() === targetId && window.app && typeof window.app.showToast === 'function') {
                                window.app.showToast('⚠️ Too many active devices. Please do not share.');
                            }
                        } else {
                            delete _limitExceededTargets[targetId];
                            this._clearEggProof(targetId, res.ok);
                        }
                    } catch (e) {
                        if (expired) return false;
                        this._clearEggProof(targetId, false);
                    }

                    if (this.getCurrentTargetId() === targetId) {
                        this.updateUI();
                        return verified;
                    }
                    return false;
                })();
                checkPromise = Promise.race([request, timeout]).finally(() => clearTimeout(timeoutId));
                _cloudCheckPromises.set(targetId, checkPromise);
            }

            try {
                const verified = await checkPromise;
                return this.getCurrentTargetId() === targetId && verified === true && this.hasEggAccess();
            } finally {
                if (_cloudCheckPromises.get(targetId) === checkPromise) {
                    _cloudCheckPromises.delete(targetId);
                }
            }
        }

        async syncFromServer() {
            try {
                const targetId = this.getCurrentTargetId();
                if (!targetId) return false;

                const verified = await this.checkCloudEggStatus();
                return this.getCurrentTargetId() === targetId && verified === true;
            } catch (e) {
                console.warn('Sync from server error (silent):', e);
                return false;
            }
        }

        updateUI() {
            const isP1 = this.isPlayerOne();
            const formUnlocked = (window.app?.auth && typeof window.app.auth.isEditingSlotUnlocked === 'function')
                ? window.app.auth.isEditingSlotUnlocked()
                : isP1;

            const playerOneBadge = document.getElementById('playerOneBadge');
            if (playerOneBadge) {
                if (isP1) {
                    playerOneBadge.classList.remove('hidden');
                    playerOneBadge.classList.add('flex');
                } else {
                    playerOneBadge.classList.add('hidden');
                    playerOneBadge.classList.remove('flex');
                }
            }

            const qualitySelect = document.getElementById('configPlayQuality');
            const qualityLock = document.getElementById('playQualityLockIcon');
            const qualityMask = document.getElementById('playQualityLockMask');
            const editingSlotObj = window.app?.auth?.getSlots?.()[window.app?.auth?.editingSlot];
            const isOpenList = (editingSlotObj && editingSlotObj.token
                ? editingSlotObj.type
                : (window.EmbyXCommon?.getServerType?.() || '')) === 'openlist';

            if (qualitySelect) {
                if (isOpenList) {
                    qualitySelect.value = 'direct';
                    qualitySelect.setAttribute('disabled', 'disabled');
                    qualitySelect.classList.add('opacity-60', 'cursor-not-allowed');
                    if (qualityLock) qualityLock.classList.add('hidden');
                    if (qualityMask) qualityMask.classList.add('hidden');
                } else if (formUnlocked) {
                    qualitySelect.removeAttribute('disabled');
                    qualitySelect.classList.remove('opacity-60', 'cursor-not-allowed');
                    if (qualityLock) qualityLock.classList.add('hidden');
                    if (qualityMask) qualityMask.classList.add('hidden');
                } else {
                    qualitySelect.setAttribute('disabled', 'disabled');
                    qualitySelect.classList.add('opacity-60', 'cursor-not-allowed');
                    if (qualityLock) qualityLock.classList.remove('hidden');
                    if (qualityMask) qualityMask.classList.remove('hidden');
                }
            }

            const dramaCheckbox = document.getElementById('configShortDrama') || document.getElementById('configAlbumMode');
            const dramaLock = document.getElementById('shortDramaLockIcon') || document.getElementById('albumModeLockIcon');
            const dramaMask = document.getElementById('shortDramaLockMask') || document.getElementById('albumModeLockMask');

            if (dramaCheckbox) {
                if (formUnlocked) {
                    dramaCheckbox.removeAttribute('disabled');
                    if (dramaLock) dramaLock.classList.add('hidden');
                    if (dramaMask) dramaMask.classList.add('hidden');
                } else {
                    dramaCheckbox.setAttribute('disabled', 'disabled');
                    if (dramaLock) dramaLock.classList.remove('hidden');
                    if (dramaMask) dramaMask.classList.remove('hidden');
                }
            }

            const frameClockSelect = document.getElementById('configFrameClock');
            const frameClockLock = document.getElementById('frameClockLockIcon');
            const frameClockMask = document.getElementById('frameClockLockMask');
            if (frameClockSelect) {
                if (formUnlocked) {
                    frameClockSelect.removeAttribute('disabled');
                    frameClockSelect.classList.remove('opacity-60', 'cursor-not-allowed');
                    if (frameClockLock) frameClockLock.classList.add('hidden');
                    if (frameClockMask) frameClockMask.classList.add('hidden');
                } else {
                    frameClockSelect.value = '0';
                    frameClockSelect.setAttribute('disabled', 'disabled');
                    frameClockSelect.classList.add('opacity-60', 'cursor-not-allowed');
                    if (frameClockLock) frameClockLock.classList.remove('hidden');
                    if (frameClockMask) frameClockMask.classList.remove('hidden');
                }
                if (typeof window.app?.syncFrameClock === 'function') {
                    window.app.syncFrameClock();
                }
            }

            const magazineBtn = document.getElementById('magazineBtn');
            if (magazineBtn) {
                magazineBtn.classList.toggle('landscape:flex', formUnlocked && !window.app?.config?.includeVideos);
            }

            const easterEggBtn = document.getElementById('castModalEasterEggBtn');
            if (easterEggBtn) {
                if (isP1) {
                    easterEggBtn.innerHTML = `<i data-lucide="rotate-cw" class="w-3.5 h-3.5 text-primary"></i><span>Refresh</span>`;
                } else {
                    easterEggBtn.innerHTML = `<i data-lucide="flask-conical" class="w-3.5 h-3.5 text-primary"></i><span>Lab</span>`;
                }
                easterEggBtn.classList.remove('hidden');
            }

            if (window.app?.auth && typeof window.app.auth.syncServerSlotsUI === 'function') {
                window.app.auth.syncServerSlotsUI();
            }

            if (window.app && typeof window.app.fetchPersonInfo === 'function' && window.app.state?.videos?.length > 0) {
                const curVideo = window.app.state.videos[window.app.state.currentIndex];
                if (curVideo) window.app.fetchPersonInfo(curVideo);
            }

            if (window.lucide && window.lucide.createIcons) {
                window.lucide.createIcons();
            }
        }

        init() {
            this.updateUI();

            const donateModal = document.getElementById('donateModal');
            if (donateModal) {
                donateModal.addEventListener('click', (e) => {
                    if (e.target === donateModal) {
                        this.hideDonateModal();
                    }
                });
            }

            const handleLockedControlClick = (e) => {
                e.preventDefault();
                e.stopPropagation();
                if (window.app?.auth && window.app.auth.editingSlot !== window.app.auth.activeSlot) {
                    if (window.app.showToast) window.app.showToast('Please save and switch to this server first to activate Player One');
                    return;
                }
                if (!this.isPlayerOne()) {
                    this.showDonateModal();
                }
            };

            const qualityMask = document.getElementById('playQualityLockMask');
            if (qualityMask) qualityMask.addEventListener('click', handleLockedControlClick);

            const dramaMaskClick = document.getElementById('shortDramaLockMask') || document.getElementById('albumModeLockMask');
            if (dramaMaskClick) dramaMaskClick.addEventListener('click', handleLockedControlClick);

            const frameClockMask = document.getElementById('frameClockLockMask');
            if (frameClockMask) frameClockMask.addEventListener('click', handleLockedControlClick);

            const input = document.getElementById('donateCodeInput');
            if (input) {
                input.addEventListener('keydown', (e) => {
                    if (e.key === 'Enter') {
                        e.preventDefault();
                        if (!this.isPlayerOne()) {
                            this.verifySecretCode(input.value);
                        }
                    }
                });
            }

            this.checkCloudEggStatus();
        }
    }

    const donateInstance = new DonateManager();

    Object.freeze(DonateManager.prototype);
    Object.freeze(donateInstance);

    Object.defineProperty(window, 'DonateManager', {
        value: donateInstance,
        writable: false,
        configurable: false,
        enumerable: true
    });

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', () => window.DonateManager.init());
    } else {
        window.DonateManager.init();
    }
})();
