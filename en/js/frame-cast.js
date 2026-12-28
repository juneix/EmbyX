/**
 * EmbyX Photo Frame Canvas Composition & APK Native DLNA Cast Controller
 */
(function (window) {
    'use strict';

    class FrameCastManager {
        constructor(app) {
            this.app = app;
            this.isCasting = false;
            this.activeDevice = null;
            this._devices = [];
            this._pushing = false;
            this._pendingKey = '';
            this._lastKey = '';
            this._canvas = null;

            this.dom = {
                castBtn: document.getElementById('castBtn'),
                castModal: document.getElementById('castModal'),
                castDeviceList: document.getElementById('castDeviceList'),
                castOverlay: document.getElementById('castScreenOverlay'),
                castDeviceName: document.getElementById('castScreenDeviceName'),
                switchCastBtn: document.getElementById('switchCastDeviceBtn'),
                castPlayPauseBtn: document.getElementById('castPlayPauseBtn')
            };

            this.init();
        }

        getBridge() {
            const b = window.EmbyXCastDlna;
            return b && typeof b.discover === 'function' && typeof b.setFrameImage === 'function' ? b : null;
        }

        init() {
            if (this.dom.castBtn) {
                this.dom.castBtn.onclick = (e) => {
                    e.stopPropagation();
                    if (this.isCasting) {
                        this.disconnect(true);
                    } else {
                        this.showPicker();
                    }
                };
            }
            if (this.dom.castModal) {
                this.dom.castModal.onclick = (e) => {
                    if (e.target === this.dom.castModal) this.closeModal();
                };
            }
            if (this.dom.switchCastBtn) {
                this.dom.switchCastBtn.onclick = (e) => {
                    e.stopPropagation();
                    this.showPicker();
                };
            }
            if (this.dom.castPlayPauseBtn) {
                this.dom.castPlayPauseBtn.onclick = (e) => {
                    e.stopPropagation();
                    if (this.app?.togglePlay) this.app.togglePlay();
                    this.updateCastPlayIcon();
                };
            }
            this.ensureDlnaCallbacks();
            // Pre-scan silently on startup (same as cast.js) so the picker opens immediately
            if (this.getBridge()) {
                this.discoverDevices().then((list) => {
                    this._devices = list;
                });
            }
        }

        ensureDlnaCallbacks() {
            if (!this._discoverResolvers) this._discoverResolvers = new Map();
            if (!this._resultResolvers) this._resultResolvers = new Map();
            if (!window.__embyxDlnaDiscover) {
                window.__embyxDlnaDiscover = (reqId, json) => {
                    const cb = this._discoverResolvers.get(reqId);
                    if (!cb) return;
                    this._discoverResolvers.delete(reqId);
                    try { cb(JSON.parse(json || '[]')); } catch (e) { cb([]); }
                };
            }
            if (!window.__embyxDlnaResult) {
                window.__embyxDlnaResult = (reqId, ok, payload) => {
                    const cb = this._resultResolvers.get(reqId);
                    if (!cb) return;
                    this._resultResolvers.delete(reqId);
                    cb({ ok: !!ok, payload: payload || '' });
                };
            }
        }

        discoverDevices() {
            const bridge = this.getBridge();
            if (!bridge) return Promise.resolve([]);
            this.ensureDlnaCallbacks();
            return new Promise((resolve) => {
                const reqId = `fc_d_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
                const timer = setTimeout(() => {
                    this._discoverResolvers.delete(reqId);
                    resolve([]);
                }, 6000);
                this._discoverResolvers.set(reqId, (list) => {
                    clearTimeout(timer);
                    resolve(Array.isArray(list) ? list : []);
                });
                bridge.discover(reqId);
            });
        }

        sendCommand(device, action, arg) {
            const bridge = this.getBridge();
            if (!bridge || !device) return Promise.resolve({ ok: false, payload: '' });
            this.ensureDlnaCallbacks();
            return new Promise((resolve) => {
                const reqId = `fc_c_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
                const timer = setTimeout(() => {
                    this._resultResolvers.delete(reqId);
                    resolve({ ok: false, payload: '' });
                }, 8000);
                this._resultResolvers.set(reqId, (res) => {
                    clearTimeout(timer);
                    resolve(res);
                });
                bridge.command(reqId, device.udn, action, arg || '');
            });
        }

        isCastLocked() {
            return !!(window.DonateManager && typeof window.DonateManager.isCastLocked === 'function' && window.DonateManager.isCastLocked());
        }

        handleEasterEggClick() {
            if (!this.isCastLocked()) {
                this.refreshDevices();
                return;
            }
            this.closeModal();
            setTimeout(() => {
                window.DonateManager?.showDonateModal();
            }, 150);
        }

        refreshDevices() {
            const bridge = this.getBridge();
            if (!bridge) {
                this.renderBrowserCards();
                return;
            }
            if (this._devices && this._devices.length > 0) {
                this.renderDeviceList(this._devices);
            } else {
                this.renderBrowserCards();
            }
            this.discoverDevices().then((list) => {
                this._devices = list;
                if (this.dom.castModal && !this.dom.castModal.classList.contains('hidden')) {
                    if (list.length > 0) this.renderDeviceList(list);
                }
            });
        }

        showPicker() {
            if (!this.dom.castModal || !this.dom.castDeviceList) return;
            this.dom.castModal.classList.remove('hidden');
            if (window.DonateManager && typeof window.DonateManager.updateUI === 'function') {
                window.DonateManager.updateUI();
            }
            if (this.app?.clearSlideshowTimer) this.app.clearSlideshowTimer();
            const bridge = this.getBridge();
            if (!bridge) {
                this.renderBrowserCards();
                return;
            }
            if (this._devices && this._devices.length > 0) {
                this.renderDeviceList(this._devices);
                this.discoverDevices().then((list) => {
                    if (Array.isArray(list) && list.length > 0) {
                        this._devices = list;
                        if (this.dom.castModal && !this.dom.castModal.classList.contains('hidden')) {
                            this.renderDeviceList(list);
                        }
                    }
                });
                return;
            }
            this.refreshDevices();
        }

        renderBrowserCards() {
            if (!this.dom.castDeviceList) return;
            const isLocked = this.isCastLocked();
            this.dom.castDeviceList.innerHTML = '';

            const sysCard = document.createElement('div');
            sysCard.className = `flex items-center justify-between h-[58px] px-3.5 rounded-xl bg-white/10 hover:bg-white/15 border border-white/10 text-white ${isLocked ? 'opacity-50' : ''} active:scale-[0.98] cursor-pointer transition-all`;
            sysCard.innerHTML = `
                <div class="flex items-center space-x-3 min-w-0">
                    <div class="w-8 h-8 rounded-lg bg-white/10 flex items-center justify-center flex-shrink-0">
                        <i data-lucide="cast" class="w-4 h-4"></i>
                    </div>
                    <div class="min-w-0">
                        <div class="text-white text-sm font-medium truncate">System Cast</div>
                        <div class="text-white/60 text-xs truncate">AirPlay / Chromecast</div>
                    </div>
                </div>
                ${isLocked ? '<i data-lucide="chevron-right" class="w-4 h-4 text-white/30 flex-shrink-0"></i>' : ''}
            `;
            sysCard.onclick = () => {
                this.closeModal();
                if (isLocked) {
                    setTimeout(() => window.DonateManager?.showDonateModal(), 150);
                    return;
                }
                this.app?.showToast?.('Use Screen Mirroring or browser tab casting');
            };
            this.dom.castDeviceList.appendChild(sysCard);

            const apkCard = document.createElement('div');
            apkCard.className = 'flex items-center justify-between h-[58px] px-3.5 rounded-xl bg-white/10 border border-white/10 text-white';
            apkCard.innerHTML = `
                <div class="flex items-center space-x-3 min-w-0">
                    <div class="w-8 h-8 rounded-lg bg-white/10 flex items-center justify-center flex-shrink-0">
                        <i data-lucide="tv" class="w-4 h-4"></i>
                    </div>
                    <div class="min-w-0">
                        <div class="text-white text-sm font-medium truncate">DLNA Cast</div>
                        <div class="text-white/60 text-xs truncate">Frame themes require APK</div>
                    </div>
                </div>
                <a href="https://github.com/juneix/EmbyX/releases" target="_blank" rel="noopener" class="px-2.5 py-0.5 bg-primary/20 hover:bg-primary/30 text-primary text-[11px] font-bold rounded-full border border-primary/30 transition-all active:scale-95 focusable-item inline-flex items-center flex-shrink-0">Download</a>
            `;
            this.dom.castDeviceList.appendChild(apkCard);

            if (window.lucide?.createIcons) lucide.createIcons({ root: this.dom.castDeviceList });
        }

        closeModal() {
            if (!this.dom.castModal) return;
            this.dom.castModal.classList.add('hidden');
            if (this.app?.scheduleSlideshow) this.app.scheduleSlideshow();
        }

        renderHint(title, desc) {
            if (!this.dom.castDeviceList) return;
            this.dom.castDeviceList.innerHTML = '';
            const card = document.createElement('div');
            card.className = 'flex items-center space-x-3 px-3.5 py-3 rounded-xl bg-white/10 border border-white/10 text-white';
            card.innerHTML = `<div class="w-8 h-8 rounded-lg bg-white/10 flex items-center justify-center flex-shrink-0"><i data-lucide="tv" class="w-4 h-4"></i></div><div class="min-w-0"><div class="text-sm font-medium truncate"></div><div class="text-xs text-white/60 mt-0.5 leading-relaxed"></div></div>`;
            card.querySelector('.text-sm').textContent = title;
            card.querySelector('.text-xs').textContent = desc;
            this.dom.castDeviceList.appendChild(card);
            if (window.lucide?.createIcons) lucide.createIcons({ root: this.dom.castDeviceList });
        }

        renderDeviceList(list) {
            if (!this.dom.castDeviceList) return;
            if (!list.length) {
                this.renderHint('No DLNA TV found', 'Ensure TV is on and DLNA renderer is enabled');
                return;
            }
            const isLocked = this.isCastLocked();
            this.dom.castDeviceList.innerHTML = '';
            list.forEach((d) => {
                const isActive = this.isCasting && this.activeDevice && this.activeDevice.udn === d.udn;
                const item = document.createElement('div');
                item.className = `flex items-center justify-between h-[58px] px-3.5 rounded-xl ${isActive ? 'bg-primary/20 border-primary/40 text-primary' : 'bg-white/10 hover:bg-white/15 border-white/10 text-white'} ${isLocked ? 'opacity-50' : ''} active:scale-[0.98] cursor-pointer transition-all border`;
                const rightIcon = isLocked
                    ? '<i data-lucide="chevron-right" class="w-4 h-4 text-white/30 flex-shrink-0"></i>'
                    : (isActive ? '<i data-lucide="check" class="w-5 h-5 text-primary flex-shrink-0"></i>' : '');
                item.innerHTML = `<div class="flex items-center space-x-3 min-w-0"><div class="w-8 h-8 rounded-lg ${isActive ? 'bg-primary/20 text-primary' : 'bg-white/10 text-white'} flex items-center justify-center flex-shrink-0"><i data-lucide="tv" class="w-4 h-4"></i></div><div class="min-w-0"><div class="text-sm font-medium truncate"></div><div class="text-xs text-white/60 truncate"></div></div></div>${rightIcon}`;
                item.querySelector('.text-sm').textContent = d.name || 'DLNA TV';
                item.querySelector('.text-xs').textContent = d.model || d.manufacturer || 'DLNA';
                item.onclick = () => {
                    this.closeModal();
                    if (isLocked) {
                        setTimeout(() => window.DonateManager?.showDonateModal(), 150);
                        return;
                    }
                    this.connect(d);
                };
                this.dom.castDeviceList.appendChild(item);
            });
            if (window.lucide?.createIcons) lucide.createIcons({ root: this.dom.castDeviceList });
        }

        updateCastPlayIcon() {
            if (!this.dom.castPlayPauseBtn) return;
            const paused = !!(this.app?.state?.isSlideshowPaused);
            this.dom.castPlayPauseBtn.innerHTML = `<i id="castPlayPauseIcon" data-lucide="${paused ? 'play' : 'pause'}" class="stroke-white w-7 h-7"></i>`;
            if (window.lucide?.createIcons) lucide.createIcons({ root: this.dom.castPlayPauseBtn });
        }

        connect(device) {
            this.activeDevice = device;
            this.isCasting = true;
            this._lastKey = '';
            const bridge = this.getBridge();
            if (bridge && typeof bridge.setFrameWakeLock === 'function') bridge.setFrameWakeLock(true);
            this.renderPowerButton(true);
            if (this.dom.castDeviceName) this.dom.castDeviceName.textContent = device.name || 'DLNA TV';
            if (this.dom.castOverlay) this.dom.castOverlay.classList.remove('hidden');
            this.updateCastPlayIcon();
            if (this.app?.config?.includeVideos) {
                this.app?.showToast?.('DLNA cast skips videos and sends photos only');
            } else {
                this.app?.showToast?.(`Connected to ${device.name || 'TV'}, sending frame…`);
            }
            this.pushCurrentFrame(true);
        }

        disconnect(stopRemote = true) {
            const dev = this.activeDevice;
            this.isCasting = false;
            this.activeDevice = null;
            this._lastKey = '';
            const bridge = this.getBridge();
            if (bridge && typeof bridge.setFrameWakeLock === 'function') bridge.setFrameWakeLock(false);
            if (this.dom.castOverlay) this.dom.castOverlay.classList.add('hidden');
            if (stopRemote && dev) this.sendCommand(dev, 'stop', '');
            this.renderPowerButton(false);
            if (stopRemote) this.app?.showToast?.('Cast disconnected');
        }

        renderPowerButton(active) {
            if (!this.dom.castBtn) return;
            const icon = active ? 'power' : 'cast';
            const cls = active ? 'stroke-red-400 text-red-400' : 'stroke-white';
            const title = active ? 'Disconnect' : 'Cast';
            this.dom.castBtn.innerHTML = `<div class="w-12 h-12 flex items-center justify-center cursor-pointer active:scale-90 transition-transform bg-black/25 backdrop-blur-xl border border-white/10 shadow-[inset_0_1px_1px_rgba(255,255,255,0.25),0_8px_24px_rgba(0,0,0,0.3)] rounded-full" title="${title}"><i data-lucide="${icon}" class="${cls} w-5 h-5 drop-shadow-md"></i></div>`;
            if (window.lucide?.createIcons) lucide.createIcons({ root: this.dom.castBtn });
        }

        handleSlideChange() {
            if (!this.isCasting || !this.activeDevice) return;
            this.pushCurrentFrame(false);
        }

        getActiveTheme() {
            const isUnlocked = !!(window.DonateManager && window.DonateManager.isPlayerOne());
            const val = this.app?.config?.frameClock || '0';
            return (isUnlocked && ['1', '2', '3', '4'].includes(val)) ? val : '0';
        }

        async pushCurrentFrame(force) {
            if (!this.isCasting || !this.activeDevice) return;
            const bridge = this.getBridge();
            if (!bridge) return;
            const videos = this.app?.state?.videos || [];
            const idx = this.app?.state?.currentIndex || 0;
            const includeVideos = !!this.app?.config?.includeVideos;
            const isPlayerOne = !!(window.DonateManager && window.DonateManager.isPlayerOne());
            const wantSplit = isPlayerOne && !includeVideos && this.app?.config?.magazineMode !== false;
            // Fixed 16:9 cast canvas (1920x1080); keep 2-up split regardless of phone portrait orientation
            const cols = wantSplit ? 2 : 1;
            const isCastable = (it) => !!(it && !(it._isVideo && !it._isLivePhoto));
            const cur = videos[idx];
            // Skip standalone videos during slideshow to avoid TV black flash or fullscreen player jump
            if (!force && cur && !isCastable(cur)) return;
            const items = [];
            for (let i = idx; i < videos.length && items.length < cols; i++) {
                if (isCastable(videos[i])) items.push(videos[i]);
            }
            if (!items.length) return;

            const theme = this.getActiveTheme();
            const now = new Date();
            const minuteKey = `${now.getHours()}:${now.getMinutes()}`;
            const key = `${items.map(i => i.Id).join(',')}|${theme}|${minuteKey}`;
            if (!force && key === this._lastKey) return;
            if (this._pushing) {
                this._pendingKey = key;
                return;
            }
            this._pushing = true;
            this._lastKey = key;

            try {
                const base64 = await this.composeFrameJpeg(items, theme, now);
                if (!this.isCasting || !this.activeDevice) return;
                if (base64) {
                    const frameUrl = bridge.setFrameImage(base64);
                    if (frameUrl) {
                        const res = await this.sendCommand(this.activeDevice, 'playImage', JSON.stringify({
                            url: frameUrl,
                            title: items[0].Name || 'EmbyX Photo Frame'
                        }));
                        if (!res.ok) this.app?.showToast?.('Cast failed. Check if the TV supports DLNA images.');
                    } else {
                        this.app?.showToast?.('Failed to prepare local cast image. Check Wi-Fi.');
                    }
                } else {
                    const fallbackUrl = this.app.getImageSrc(items[0]);
                    const res = await this.sendCommand(this.activeDevice, 'playImage', JSON.stringify({
                        url: fallbackUrl,
                        title: items[0].Name || 'EmbyX Photo Frame'
                    }));
                    if (!res.ok) this.app?.showToast?.('Cast failed. Check network or TV compatibility.');
                }
            } catch (e) {
                try {
                    const fallbackUrl = this.app.getImageSrc(items[0]);
                    await this.sendCommand(this.activeDevice, 'playImage', JSON.stringify({
                        url: fallbackUrl,
                        title: items[0].Name || 'EmbyX Photo Frame'
                    }));
                } catch (_) {}
            } finally {
                this._pushing = false;
                if (this._pendingKey && this._pendingKey !== this._lastKey && this.isCasting) {
                    this._pendingKey = '';
                    this.pushCurrentFrame(true);
                }
            }
        }

        loadCorsImage(url) {
            return new Promise((resolve, reject) => {
                const img = new Image();
                img.crossOrigin = 'anonymous';
                img.onload = () => resolve(img);
                img.onerror = () => reject(new Error('load failed'));
                img.src = url;
            });
        }

        async composeFrameJpeg(items, theme, now) {
            const W = 1920, H = 1080;
            if (!this._canvas) {
                this._canvas = document.createElement('canvas');
                this._canvas.width = W;
                this._canvas.height = H;
            }
            const ctx = this._canvas.getContext('2d');
            ctx.save();
            ctx.clearRect(0, 0, W, H);

            const imgs = [];
            for (const item of items) {
                try {
                    imgs.push(await this.loadCorsImage(this.app.getImageSrc(item)));
                } catch (_) {
                    return '';
                }
            }
            if (!imgs.length) return '';

            if (theme === '2') {
                const bg = ctx.createLinearGradient(0, 0, 0, H);
                bg.addColorStop(0, '#211f1c');
                bg.addColorStop(0.58, '#171615');
                bg.addColorStop(1, '#0f0e0d');
                ctx.fillStyle = bg;
                ctx.fillRect(0, 0, W, H);
                const spot = ctx.createRadialGradient(W / 2, 0, 20, W / 2, 0, W * 0.65);
                spot.addColorStop(0, 'rgba(255,240,210,0.18)');
                spot.addColorStop(0.45, 'rgba(255,240,210,0.05)');
                spot.addColorStop(1, 'rgba(0,0,0,0)');
                ctx.fillStyle = spot;
                ctx.fillRect(0, 0, W, H);
            } else if (theme === '3') {
                ctx.fillStyle = '#9e6c3f';
                ctx.fillRect(0, 0, W, H);
                const vig = ctx.createRadialGradient(W / 2, H / 2, W * 0.15, W / 2, H / 2, W * 0.72);
                vig.addColorStop(0, 'rgba(255,224,180,0.16)');
                vig.addColorStop(1, 'rgba(56,32,14,0.46)');
                ctx.fillStyle = vig;
                ctx.fillRect(0, 0, W, H);
            } else {
                this.drawCover(ctx, imgs[0], 0, 0, W, H, 28);
                ctx.fillStyle = 'rgba(0,0,0,0.42)';
                ctx.fillRect(0, 0, W, H);
            }

            const n = imgs.length;
            const padX = n === 1 ? 100 : 72;
            const padY = 82;
            const gap = n === 1 ? 0 : (theme === '2' ? 68 : 48);
            const cellW = (W - padX * 2 - gap * (n - 1)) / n;
            const cellH = H - padY * 2;

            imgs.forEach((img, idx) => {
                const cx = padX + idx * (cellW + gap) + cellW / 2;
                const cy = H / 2;
                const ratio = img.naturalWidth / Math.max(1, img.naturalHeight);
                const innerMaxW = theme === '2' ? cellW - 76 : (theme === '3' ? cellW - 60 : cellW);
                const innerMaxH = theme === '2' ? cellH - 76 : (theme === '3' ? cellH - 120 : cellH);
                let dw = innerMaxW, dh = dw / ratio;
                if (dh > innerMaxH) { dh = innerMaxH; dw = dh * ratio; }

                ctx.save();
                ctx.translate(cx, cy);
                if (theme === '3') {
                    const rot = ((((this.app?.state?.currentIndex || 0) * 17 + idx * 13 + 3) % 11) - 5) * 0.55;
                    ctx.rotate((rot * Math.PI) / 180);
                    ctx.shadowColor = 'rgba(32,16,4,0.52)';
                    ctx.shadowBlur = 42;
                    ctx.shadowOffsetY = 18;
                    ctx.fillStyle = '#f6f3ec';
                    ctx.fillRect(-dw / 2 - 16, -dh / 2 - 16, dw + 32, dh + 72);
                    ctx.shadowColor = 'transparent';
                    ctx.drawImage(img, -dw / 2, -dh / 2, dw, dh);
                } else if (theme === '2') {
                    ctx.shadowColor = 'rgba(0,0,0,0.68)';
                    ctx.shadowBlur = 48;
                    ctx.shadowOffsetY = 20;
                    const mw = dw + 44, mh = dh + 44, fw = 18;
                    ctx.fillStyle = '#4e311c';
                    ctx.fillRect(-mw / 2 - fw, -mh / 2 - fw, mw + fw * 2, mh + fw * 2);
                    ctx.shadowColor = 'transparent';
                    ctx.fillStyle = '#7c5234';
                    ctx.beginPath();
                    ctx.moveTo(-mw / 2 - fw, -mh / 2 - fw);
                    ctx.lineTo(mw / 2 + fw, -mh / 2 - fw);
                    ctx.lineTo(mw / 2, -mh / 2);
                    ctx.lineTo(-mw / 2, -mh / 2);
                    ctx.closePath();
                    ctx.fill();
                    ctx.fillStyle = '#351f0f';
                    ctx.beginPath();
                    ctx.moveTo(-mw / 2 - fw, mh / 2 + fw);
                    ctx.lineTo(mw / 2 + fw, mh / 2 + fw);
                    ctx.lineTo(mw / 2, mh / 2);
                    ctx.lineTo(-mw / 2, mh / 2);
                    ctx.closePath();
                    ctx.fill();
                    ctx.fillStyle = '#f2ede3';
                    ctx.fillRect(-mw / 2, -mh / 2, mw, mh);
                    ctx.drawImage(img, -dw / 2, -dh / 2, dw, dh);
                } else {
                    ctx.drawImage(img, -dw / 2, -dh / 2, dw, dh);
                }
                ctx.restore();
            });

            if (theme !== '0') {
                const hh = String(now.getHours()).padStart(2, '0');
                const mm = String(now.getMinutes()).padStart(2, '0');
                const dateStr = `${now.toLocaleDateString('en-US', { month: 'short', day: 'numeric' })} ${now.toLocaleDateString('en-US', { weekday: 'short' })}`;
                const corner = Math.floor(Date.now() / 180000) % 4;
                const isRight = corner === 2 || corner === 3;
                const isTop = corner === 1 || corner === 2;
                const x = isRight ? W - 56 : 56;
                const y = isTop ? 120 : H - 84;
                const timeFont = theme === '2' ? "600 84px 'ClockGalleryTime', 'Songti SC', Georgia, serif"
                    : (theme === '3' ? "400 84px 'ClockPolaroid', system-ui, sans-serif" : "500 84px 'ClockAlbumTime', system-ui, sans-serif");
                const dateFont = theme === '2' ? "400 28px 'ClockGalleryDate', 'Songti SC', Georgia, serif"
                    : (theme === '3' ? "400 28px 'ClockPolaroid', system-ui, sans-serif" : "400 28px 'ClockAlbumDate', system-ui, sans-serif");
                if (document.fonts && typeof document.fonts.load === 'function') {
                    try {
                        await Promise.all([document.fonts.load(timeFont), document.fonts.load(dateFont)]);
                    } catch (_) {}
                }

                ctx.textAlign = isRight ? 'right' : 'left';
                ctx.fillStyle = 'rgba(255,255,255,0.94)';
                ctx.shadowColor = 'rgba(0,0,0,0.58)';
                ctx.shadowBlur = 18;
                ctx.font = timeFont;
                ctx.fillText(`${hh}:${mm}`, x, y);
                ctx.fillStyle = 'rgba(255,255,255,0.85)';
                ctx.font = dateFont;
                ctx.fillText(dateStr, x, y + 40);
            }

            ctx.restore();
            return this._canvas.toDataURL('image/jpeg', 0.88);
        }

        drawCover(ctx, img, x, y, w, h, blurPx) {
            ctx.save();
            if (blurPx > 0) ctx.filter = `blur(${blurPx}px)`;
            const s = Math.max(w / img.naturalWidth, h / img.naturalHeight) * 1.12;
            const dw = img.naturalWidth * s;
            const dh = img.naturalHeight * s;
            ctx.drawImage(img, x + (w - dw) / 2, y + (h - dh) / 2, dw, dh);
            ctx.restore();
        }
    }

    window.FrameCastManager = FrameCastManager;
})(window);
