// 全平台更新检查控制器（APK 支持应用内更新，非 APK 仅展示更新日志）
(function () {
    const AUTO_CHECK_INTERVAL_MS = 30 * 60 * 1000;
    const MANIFEST_URL = 'https://github.com/juneix/EmbyX/releases/latest/download/latest.json';
    const PROXY_PREFIX = 'https://gh-proxy.com/';
    const GITHUB_LATEST_API = 'https://api.github.com/repos/juneix/EmbyX/releases/latest';

    class UpdateManager {
        constructor() {
            this.lastCheckAt = 0;
            this.checking = false;
            this.downloading = false;
            this.downloaded = false;
            this.latestInfo = null;
            this.isOpen = false;
            this._dismissedVersion = '';
            this.init();
        }

        isApkEnv() {
            return typeof window.EmbyXUpdater !== 'undefined';
        }

        getCurrentVersion() {
            const el = document.getElementById('appVersionBadge');
            const raw = (window.app?.config?.appVersion || (el ? el.textContent : '') || '').trim();
            return raw.replace(/^v/i, '');
        }

        isNewerVersion(remote, local) {
            const parse = (v) => String(v || '').replace(/^v/i, '').split('.').map(n => parseInt(n, 10) || 0);
            const r = parse(remote);
            const l = parse(local);
            const len = Math.max(r.length, l.length);
            for (let i = 0; i < len; i++) {
                const rv = r[i] || 0;
                const lv = l[i] || 0;
                if (rv !== lv) return rv > lv;
            }
            return false;
        }

        init() {

            const btn = document.getElementById('apkCheckUpdateBtn');
            if (btn) {
                btn.classList.remove('hidden');
                btn.classList.add('flex');
                btn.addEventListener('click', () => this.checkUpdate(true));
            }

            const cancelBtn = document.getElementById('apkUpdateCancelBtn');
            if (cancelBtn) {
                cancelBtn.addEventListener('click', () => this.handleCancel());
            }

            const actionBtn = document.getElementById('apkUpdateActionBtn');
            if (actionBtn) {
                actionBtn.addEventListener('click', () => this.handlePrimaryAction());
            }

            const modal = document.getElementById('apkUpdateModal');
            if (modal) {
                modal.addEventListener('click', (e) => {
                    if (e.target === modal && !this.downloading) this.closeModal();
                });
            }

            window.__embyxUpdaterEvent = (eventName, payload) => {
                this.onNativeEvent(eventName, payload || {});
            };

            document.addEventListener('visibilitychange', () => {
                if (document.visibilityState === 'visible') {
                    this.checkUpdate(false);
                }
            });

            setTimeout(() => this.checkUpdate(false), 1500);
        }

        toast(msg) {
            if (window.app && typeof window.app.showToast === 'function') {
                window.app.showToast(msg);
            } else if (typeof window.showToast === 'function') {
                window.showToast(msg);
            }
        }

        checkUpdate(manual) {
            if (this.checking) return;

            const now = Date.now();
            if (!manual && this.lastCheckAt > 0 && now - this.lastCheckAt < AUTO_CHECK_INTERVAL_MS) {
                if (this.latestInfo && this.latestInfo.hasUpdate && !this.isOpen && this._dismissedVersion !== this.latestInfo.version) {
                    this.openModal(this.latestInfo);
                }
                return;
            }

            this.checking = true;
            if (manual) this.toast('正在检查更新...');
            if (this.isApkEnv()) {
                try {
                    window.EmbyXUpdater.checkUpdate(Boolean(manual));
                } catch (e) {
                    this.checking = false;
                    if (manual) this.toast('检查更新失败，请稍后重试');
                }
            } else {
                this.checkWebUpdate(Boolean(manual));
            }
        }

        async fetchJsonWithTimeout(url, headers = {}) {
            const controller = typeof AbortController === 'function' ? new AbortController() : null;
            const timer = setTimeout(() => controller?.abort(), 8000);
            try {
                const res = await fetch(url, { headers, signal: controller?.signal });
                if (!res.ok) throw new Error('HTTP ' + res.status);
                return await res.json();
            } finally {
                clearTimeout(timer);
            }
        }

        async checkWebUpdate(manual) {
            let version = '';
            let publishedAt = '';
            let notes = '';

            try {
                // 优先与 APK 原生端对齐：通过代理拉取 latest.json（含完整中英文日志）
                const data = await this.fetchJsonWithTimeout(PROXY_PREFIX + MANIFEST_URL);
                version = String(data?.version || '').replace(/^v/i, '').trim();
                publishedAt = data?.published_at ? String(data.published_at).slice(0, 10) : '';
                notes = String(data?.apks?.zh?.notes || data?.notes || '').trim();
            } catch (e) {
                // 代理异常或跨域受限时，降级走 GitHub Releases API（自带 CORS）
                try {
                    const data = await this.fetchJsonWithTimeout(GITHUB_LATEST_API, {
                        Accept: 'application/vnd.github+json'
                    });
                    version = String(data?.tag_name || '').replace(/^v/i, '').trim();
                    publishedAt = data?.published_at ? String(data.published_at).slice(0, 10) : '';
                    notes = String(data?.body || '').trim();
                } catch (err) {
                    this.onNativeEvent('checkResult', {
                        error: '检查更新失败，请检查网络',
                        manual
                    });
                    return;
                }
            }

            if (!version) {
                this.onNativeEvent('checkResult', {
                    error: '检查更新失败，请检查网络',
                    manual
                });
                return;
            }

            const hasUpdate = this.isNewerVersion(version, this.getCurrentVersion());
            this.onNativeEvent('checkResult', { version, publishedAt, notes, hasUpdate, manual });
        }

        onNativeEvent(eventName, data) {
            if (eventName === 'checkResult') {
                this.checking = false;
                if (data.error) {
                    if (data.manual) this.toast(data.error || '检查更新失败，请检查网络');
                    return;
                }
                this.lastCheckAt = Date.now();
                this.latestInfo = data;
                this.setDotVisible(Boolean(data.hasUpdate));
                if (data.hasUpdate) {
                    if (!this.isOpen && (data.manual || this._dismissedVersion !== data.version)) {
                        this.openModal(data);
                    }
                } else if (data.manual) {
                    this.toast('当前已是最新版本');
                }
            } else if (eventName === 'downloadProgress') {
                this.downloading = true;
                this.updateProgress(data.percent || 0, data.downloaded || 0, data.total || 0);
            } else if (eventName === 'downloadComplete') {
                this.downloading = false;
                this.downloaded = true;
                this.updateProgress(100, data.total || 0, data.total || 0);
                this.setStatus('校验通过，正在调起系统安装...');
                this.setPrimaryButton('立即安装', false);
            } else if (eventName === 'installPermissionRequired') {
                this.downloading = false;
                this.downloaded = true;
                this.setStatus('请允许「安装未知应用」权限，返回继续安装');
                this.setPrimaryButton('立即安装', false);
            } else if (eventName === 'downloadError') {
                this.downloading = false;
                this.downloaded = false;
                this.setStatus(data.error || '网络问题或校验失败，已清理缓存，请重试');
                this.setPrimaryButton('重新下载', false);
            }
        }

        setDotVisible(visible) {
            const dot = document.getElementById('apkUpdateDot');
            if (dot) dot.classList.toggle('hidden', !visible);
        }

        openModal(info) {
            const modal = document.getElementById('apkUpdateModal');
            if (!modal) return;
            this.isOpen = true;
            this.downloading = false;
            this.downloaded = false;

            const verEl = document.getElementById('apkUpdateVer');
            const dateEl = document.getElementById('apkUpdateDate');
            const notesEl = document.getElementById('apkUpdateNotes');
            const progWrap = document.getElementById('apkUpdateProgressWrap');
            const statusEl = document.getElementById('apkUpdateStatus');

            const actionBtn = document.getElementById('apkUpdateActionBtn');
            const cancelBtn = document.getElementById('apkUpdateCancelBtn');
            const isApk = this.isApkEnv();

            if (verEl) verEl.textContent = '发现新版本 v' + (info.version || '');
            if (dateEl) dateEl.textContent = info.publishedAt ? ('发布于 ' + info.publishedAt) : '';
            if (notesEl) this.renderNotes(notesEl, (info.notes || '包含多项功能优化与问题修复').trim());
            if (progWrap) progWrap.classList.add('hidden');
            if (statusEl) {
                statusEl.textContent = '';
                statusEl.classList.add('hidden');
            }
            if (actionBtn) actionBtn.classList.toggle('hidden', !isApk);
            if (cancelBtn) cancelBtn.textContent = isApk ? '暂不更新' : '关闭';
            if (isApk) this.setPrimaryButton('立即更新', false);
            modal.classList.remove('hidden');
            modal.classList.add('flex');
        }

        closeModal() {
            const modal = document.getElementById('apkUpdateModal');
            if (!modal) return;
            if (this.latestInfo?.version) this._dismissedVersion = this.latestInfo.version;
            this.isOpen = false;
            modal.classList.add('hidden');
            modal.classList.remove('flex');
        }

        handlePrimaryAction() {
            if (!this.isApkEnv() || this.downloading) return;
            if (this.downloaded) {
                try {
                    window.EmbyXUpdater.installDownloadedApk();
                } catch (e) {
                    this.setStatus('调起安装失败，请重试');
                }
                return;
            }
            this.downloading = true;
            this.updateProgress(0, 0, this.latestInfo?.size || 0);
            this.setStatus('正在下载并校验安装包...');
            this.setPrimaryButton('下载中...', true);
            try {
                window.EmbyXUpdater.startDownload();
            } catch (e) {
                this.downloading = false;
                this.setStatus('启动下载失败');
                this.setPrimaryButton('重新下载', false);
            }
        }

        handleCancel() {
            if (this.downloading && this.isApkEnv()) {
                try { window.EmbyXUpdater.cancelDownload(); } catch (e) {}
                this.downloading = false;
            }
            this.closeModal();
        }

        updateProgress(percent, downloaded, total) {
            const wrap = document.getElementById('apkUpdateProgressWrap');
            const bar = document.getElementById('apkUpdateProgressBar');
            const text = document.getElementById('apkUpdateProgressText');
            if (wrap) wrap.classList.remove('hidden');
            const pct = Math.max(0, Math.min(100, Math.round(percent)));
            if (bar) bar.style.width = pct + '%';
            if (text) {
                const fmt = (b) => (b / (1024 * 1024)).toFixed(1) + ' MB';
                text.textContent = total > 0 ? (pct + '% (' + fmt(downloaded) + ' / ' + fmt(total) + ')') : (pct + '%');
            }
        }

        setStatus(msg) {
            const el = document.getElementById('apkUpdateStatus');
            if (!el) return;
            el.textContent = msg;
            el.classList.toggle('hidden', !msg);
        }

        renderNotes(container, md) {
            container.textContent = '';
            const lines = String(md || '').split(/\r?\n/);
            let listEl = null;
            for (let i = 0; i < lines.length; i++) {
                const line = lines[i].trim();
                if (!line) {
                    listEl = null;
                    continue;
                }
                const heading = line.match(/^#{1,4}\s+(.+)$/);
                if (heading) {
                    listEl = null;
                    const h = document.createElement('div');
                    h.className = 'text-xs font-bold text-primary mt-2.5 mb-1 first:mt-0';
                    h.textContent = heading[1].trim();
                    container.appendChild(h);
                    continue;
                }
                const bullet = line.match(/^[-*•]\s+(.+)$/);
                if (bullet) {
                    if (!listEl) {
                        listEl = document.createElement('ul');
                        listEl.className = 'list-disc pl-4 space-y-1 text-gray-300';
                        container.appendChild(listEl);
                    }
                    const li = document.createElement('li');
                    li.textContent = bullet[1].trim();
                    listEl.appendChild(li);
                    continue;
                }
                listEl = null;
                const p = document.createElement('p');
                p.className = 'text-gray-300 my-1';
                p.textContent = line;
                container.appendChild(p);
            }
        }

        setPrimaryButton(label, disabled) {
            const btn = document.getElementById('apkUpdateActionBtn');
            if (!btn) return;
            btn.textContent = label;
            btn.disabled = Boolean(disabled);
            btn.classList.toggle('opacity-60', Boolean(disabled));
        }
    }

    document.addEventListener('DOMContentLoaded', () => {
        window.UpdateManager = new UpdateManager();
    });
})();
