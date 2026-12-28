/**
 * EmbyX Gallery Controller (Zero-dependency, Vanilla JS)
 * Handles:
 * - Slideshow auto-advance timer & magazine mode calculation
 * - Ken Burns / photo motion animation orchestration
 * - EXIF (TIFF / IFD) and XMP embedded metadata extraction & caching
 * - Swipe gestures (pan left/right) and double-tap heart animations
 */
(function (window) {
    'use strict';

    class Gallery {
        constructor(options = {}) {
            this.app = options.app || null;
            this.container = options.container || null;
            this.slideshowTimer = null;
            this.photoMetadataCache = new Map();
            this.photoMetadataControllers = new Map();

            if (this.container) {
                this.bindGestures(this.container);
            }
        }

        clampSlideshowInterval(value) {
            const raw = String(value ?? '').trim();
            if (!raw) return 15;
            const num = parseInt(raw, 10);
            if (isNaN(num)) return 15;
            if (num < 5) return 5;
            return Math.min(86400, num);
        }

        getGalleryColumns() {
            if (!this.app) return 1;
            const len = this.app.state.videos.length;
            if (this.app.state.viewMode !== 'stream' || window.innerWidth <= window.innerHeight || len <= 1) return 1;
            if (this.app.config.includeVideos) return 1;
            if (!window.DonateManager || !window.DonateManager.isPlayerOne()) return 1;
            if (!this.app.config.magazineMode) return 1;
            return (window.innerWidth / window.innerHeight >= 2.1 && len >= 3) ? 3 : 2;
        }

        isMagazineModeActive() {
            return this.getGalleryColumns() > 1;
        }

        getGalleryStep() {
            return this.getGalleryColumns();
        }

        getSlideshowIntervalMs() {
            if (!this.app) return 15000;
            return this.clampSlideshowInterval(this.app.config.slideshowInterval) * 1000;
        }

        clearSlideshowTimer() {
            if (this.slideshowTimer) {
                clearTimeout(this.slideshowTimer);
                this.slideshowTimer = null;
            }
        }

        isSlideshowAllowed() {
            if (!this.app) return false;
            return !!(
                this.app.state.playMode !== 'loop' &&
                !this.app.state.isSlideshowPaused &&
                this.app.state.viewMode === 'stream' &&
                this.app.state.videos.length > 1 &&
                !this.app.isAnyModalOpen()
            );
        }

        scheduleSlideshow() {
            this.clearSlideshowTimer();
            if (!this.isSlideshowAllowed()) return;
            const cur = this.app.state.videos[this.app.state.currentIndex];
            if (cur && cur._isVideo && !cur._isLivePhoto) return;
            const step = this.getGalleryStep();
            if (this.app.state.currentIndex + step >= this.app.state.videos.length) return;
            this.slideshowTimer = setTimeout(() => {
                this.slideshowTimer = null;
                if (typeof this.app.nextVideo === 'function') {
                    this.app.nextVideo(true);
                }
            }, this.getSlideshowIntervalMs());
        }

        restartPhotoMotion(img) {
            if (!img || !this.app) return;
            const intervalSec = this.clampSlideshowInterval(this.app.config.slideshowInterval);
            const clockStyle = document.getElementById('app')?.dataset.clockStyle || '0';
            if (clockStyle !== '1' || intervalSec > 120 || window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
                img.classList.remove('photo-motion');
                img.style.transform = '';
                return;
            }
            img.style.setProperty('--photo-motion-duration', '15s');
            img.classList.remove('photo-motion');
            void img.offsetWidth;
            img.classList.add('photo-motion');
        }

        restartSlideMotion(slotIndex) {
            ['', '2', '3'].forEach((suffix) => {
                const img = document.getElementById(`thumb${suffix}-${slotIndex}`);
                if (img && img.getAttribute('src')) this.restartPhotoMotion(img);
            });
        }

        abortInactivePhotoMetadata(activePhotoIds) {
            this.photoMetadataControllers.forEach((controller, id) => {
                if (!activePhotoIds.has(id)) controller.abort();
            });
        }

        getPhotoDisplayName(item) {
            const raw = item?.Path || item?.Name || '';
            let name = String(raw).split(/[\\/]/).pop() || String(raw);
            try { name = decodeURIComponent(name); } catch (e) { }
            name = name.split(/[?#]/)[0].trim();
            name = name.replace(/\.[^./\\]+$/, '').trim();
            return name || '-';
        }

        getPhotoMetadataText(item) {
            if (!item?.Id) return '-';
            const cached = this.photoMetadataCache.get(String(item.Id));
            if (cached?.text && cached.text !== '-') return cached.text;
            const summary = this.getPhotoMetaSummary(item);
            if (!summary.hasAny) return cached?.text || '-';
            const parts = [];
            if (summary.desc) parts.push(summary.desc);
            if (summary.exif) parts.push(summary.exif);
            if (summary.tags) parts.push(summary.tags);
            return parts.join('\n') || '-';
        }

        formatMetaDate(raw) {
            if (!raw) return '';
            const s = String(raw).trim();
            const m = s.match(/^(\d{4})[-:/](\d{2})[-:/](\d{2})(?:[T\s]+(\d{2}):(\d{2}))?/);
            if (!m) return '';
            return m[4] ? `${m[1]}.${m[2]}.${m[3]} ${m[4]}:${m[5]}` : `${m[1]}.${m[2]}.${m[3]}`;
        }

        getBrandIconSlug(item, raw = {}) {
            const make = String(item?.CameraMake || raw.make || '');
            const model = String(item?.CameraModel || raw.model || '');
            const text = `${make} ${model}`.toLowerCase().trim();
            if (!text) return '';
            const rules = [
                [/\b(leica|d-lux|q2|q3|m10|m11|sl2|sl3)\b/, 'leica'],
                [/\b(fujifilm|fuji|x-t|x-h|x-s|x-e|x-pro|x100|gfx)\b/, 'fujifilm'],
                [/\b(nikon|coolpix|z\s?[5-9]|d[3-8]\d\d)\b/, 'nikon'],
                [/\b(sony|ilce|zv-|dsc-|alpha)\b/, 'sony'],
                [/\b(panasonic|lumix|dc-s|dc-g|dmc-)\b/, 'panasonic'],
                [/\b(dji|osmo|mavic|hasselblad.*l\d)\b/, 'dji'],
                [/\b(apple|iphone|ipad)\b/, 'apple'],
                [/\b(huawei|honor.*magic\s?0|mate\s?\d|pura\s?\d|p\d\d\s?pro)\b/, 'huawei'],
                [/\b(honor)\b/, 'honor'],
                [/\b(xiaomi|redmi|poco|mi\s?\d|mix\s?\d)\b/, 'xiaomi'],
                [/\b(oneplus)\b/, 'oneplus'],
                [/\b(oppo|find\s?x|reno)\b/, 'oppo'],
                [/\b(vivo|iqoo|x\d\d\d?\s?(pro|ultra)?)\b/, 'vivo'],
                [/\b(samsung|galaxy|sm-[a-z]\d)\b/, 'samsung'],
                [/\b(google|pixel)\b/, 'google'],
                [/\b(motorola|moto\s)\b/, 'motorola'],
                [/\b(nokia)\b/, 'nokia']
            ];
            for (const [re, slug] of rules) {
                if (re.test(text)) return slug;
            }
            return '';
        }

        getBrandIconHtml(slug) {
            if (!slug) return '';
            return `<span class="brand-icon" style="--brand-url:url('img/brands/${slug}.svg')" role="img" aria-label="${slug}"></span>`;
        }

        getPhotoMetaSummary(item) {
            if (!item) return { title: '', label: '', desc: '', params: '', paramItems: [], dateText: '', exif: '', tags: '', model: '', badgeSvg: '', hasAny: false };
            const cached = item.Id ? this.photoMetadataCache.get(String(item.Id)) : null;
            const raw = cached?.raw || {};
            const title = (item._isBing && item.Name) ? String(item.Name).trim() : (this.getPhotoDisplayName(item) || '');
            const cleanTitle = title === '-' ? '' : title;
            const overview = (item.Overview || raw.description || '').toString().trim();
            const tagsArr = Array.isArray(item.Tags) ? item.Tags.filter(Boolean) : [];
            const tags = tagsArr.length ? tagsArr.join(' · ') : (raw.keywords ? String(raw.keywords).trim() : '');
            const make = item.CameraMake || raw.make || '';
            const model = item.CameraModel || raw.model || '';
            const camera = [make, model && !String(model).toLowerCase().startsWith(String(make).toLowerCase()) ? model : (make ? '' : model)].filter(Boolean).join(' ').trim();
            const pArr = [];
            const focal = item.FocalLength ?? raw.focalLength;
            const fNum = item.Aperture ?? raw.fNumber;
            const exp = item.ExposureTime ?? raw.exposureTime;
            const iso = item.IsoSpeedRating ?? (Array.isArray(raw.iso) ? raw.iso[0] : raw.iso);
            if (focal) pArr.push(`${Number(focal).toFixed(0)}mm`);
            if (fNum) pArr.push(`f/${Number(fNum).toFixed(1).replace(/\.0$/, '')}`);
            if (exp) pArr.push(this.formatExposure(exp));
            if (iso) pArr.push(`ISO\u00a0${iso}`);
            const params = pArr.join('  ');
            const dateText = this.formatMetaDate(raw.dateTimeOriginal || raw.dateTime || item.PremiereDate || item.DateCreated || '');
            const exif = [camera, params].filter(Boolean).join(' · ');
            const label = camera || cleanTitle;
            const hasAny = Boolean(overview || exif || tags || dateText || label);
            return {
                title: cleanTitle,
                label,
                desc: overview,
                params,
                paramItems: pArr,
                dateText,
                exif,
                tags,
                model: camera,
                badgeSvg: this.getBrandIconHtml(this.getBrandIconSlug(item, raw)),
                hasAny
            };
        }

        buildPhotoDownloadUrl(item) {
            if (!item?.Id) return '';
            // OpenList 直链：不经 Emby 下载路由，也不需要 api_key
            if (item._isOpenList) {
                return window.OpenListManager?.getPhotoUrl?.(item) || '';
            }
            if (!this.app || !this.app.config.server || !this.app.config.token) return '';
            const fixUrl = window.EmbyXCommon?.fixUrlForJellyfin || ((u) => u);
            return fixUrl(`${this.app.config.server}/emby/Items/${item.Id}/Download?api_key=${this.app.config.token}`);
        }

        ensurePhotoMetadata(item, shouldRefreshUi = false) {
            if (!item?.Id || !this.app || item._isVideo) return;
            const id = String(item.Id);
            const cached = this.photoMetadataCache.get(id);
            if (cached) return;
            if (this.photoMetadataControllers.has(id)) return;

            this.photoMetadataCache.set(id, { status: 'loading', text: '-' });
            const controller = new AbortController();
            this.photoMetadataControllers.set(id, controller);
            this.loadPhotoMetadata(item, controller.signal)
                .then(res => {
                    const text = typeof res === 'string' ? res : (res?.text || '-');
                    const raw = (res && typeof res === 'object' && res.raw) ? res.raw : {};
                    this.photoMetadataCache.set(id, { status: 'done', text, raw });
                })
                .catch((error) => {
                    if (error?.name === 'AbortError') this.photoMetadataCache.delete(id);
                    else this.photoMetadataCache.set(id, { status: 'error', text: '-', raw: {} });
                })
                .finally(() => {
                    this.photoMetadataControllers.delete(id);
                    if (typeof this.app.refreshFrameMeta === 'function') this.app.refreshFrameMeta(item);
                    if (this.app.state.videos[this.app.state.currentIndex]?.Id === item.Id && typeof this.app.updateUI === 'function') {
                        this.app.updateUI();
                    }
                });
        }

        async loadPhotoMetadata(item, signal) {
            if (item?._isVideo) return '-';
            const url = this.buildPhotoDownloadUrl(item);
            if (!url) return '-';
            // OpenList 直链只带 Range，避免把 Emby 鉴权头泄露给存储源并触发无谓的 CORS 预检
            const headers = item._isOpenList
                ? { 'Range': 'bytes=0-262143' }
                : this.app.getAuthHeaders(this.app.config.token, { 'Range': 'bytes=0-262143' });
            const res = await fetch(url, {
                headers,
                signal
            });
            if (!res.ok && res.status !== 206) return '-';
            const buffer = await res.arrayBuffer();
            return this.parseEmbeddedImageMetadata(buffer);
        }

        parseEmbeddedImageMetadata(buffer) {
            const bytes = new Uint8Array(buffer);
            if (bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8) return '-';

            const exifChunks = [];
            const xmpChunks = [];
            let offset = 2;
            while (offset + 4 < bytes.length) {
                if (bytes[offset] !== 0xff) break;
                const marker = bytes[offset + 1];
                if (marker === 0xda || marker === 0xd9) break;
                const length = (bytes[offset + 2] << 8) + bytes[offset + 3];
                if (length < 2 || offset + 2 + length > bytes.length) break;
                if (marker === 0xe1) {
                    const dataStart = offset + 4;
                    const dataEnd = offset + 2 + length;
                    const header = this.asciiFromBytes(bytes, dataStart, Math.min(dataStart + 35, dataEnd));
                    if (header.startsWith('Exif\0\0')) {
                        exifChunks.push(bytes.slice(dataStart + 6, dataEnd));
                    } else if (header.startsWith('http://ns.adobe.com/xap/1.0/\0')) {
                        xmpChunks.push(bytes.slice(dataStart + 29, dataEnd));
                    }
                }
                offset += 2 + length;
            }

            const exif = exifChunks.length ? this.parseExifTiff(exifChunks[0]) : {};
            const xmp = xmpChunks.length ? this.parseXmpPacket(xmpChunks[0]) : {};
            const raw = { ...exif, ...xmp };
            return { text: this.formatPhotoMetadata(raw), raw };
        }

        asciiFromBytes(bytes, start, end) {
            let out = '';
            for (let i = start; i < end; i++) out += String.fromCharCode(bytes[i]);
            return out;
        }

        decodeTextBytes(bytes) {
            try {
                return new TextDecoder('utf-8').decode(bytes).replace(/\0+$/g, '').trim();
            } catch (e) {
                return this.asciiFromBytes(bytes, 0, bytes.length).replace(/\0+$/g, '').trim();
            }
        }

        parseExifTiff(tiffBytes) {
            const view = new DataView(tiffBytes.buffer, tiffBytes.byteOffset, tiffBytes.byteLength);
            if (view.byteLength < 8) return {};
            const little = view.getUint16(0, false) === 0x4949;
            if (view.getUint16(2, little) !== 42) return {};
            const firstIfd = view.getUint32(4, little);
            const tags = {};
            const tagNames = {
                0x010f: 'make',
                0x0110: 'model',
                0x0132: 'dateTime',
                0x829a: 'exposureTime',
                0x829d: 'fNumber',
                0x8827: 'iso',
                0x9003: 'dateTimeOriginal',
                0x920a: 'focalLength',
                0xa434: 'lensModel'
            };
            const readValue = (type, count, valueOffset) => {
                const typeSize = { 1: 1, 2: 1, 3: 2, 4: 4, 5: 8, 7: 1, 9: 4, 10: 8 }[type] || 1;
                const size = typeSize * count;
                const ptr = size <= 4 ? valueOffset : view.getUint32(valueOffset, little);
                if (ptr < 0 || ptr + size > view.byteLength) return null;
                if (type === 2 || type === 7) return this.decodeTextBytes(tiffBytes.slice(ptr, ptr + size));
                if (type === 3) return count === 1 ? view.getUint16(ptr, little) : Array.from({ length: count }, (_, i) => view.getUint16(ptr + i * 2, little));
                if (type === 4) return count === 1 ? view.getUint32(ptr, little) : Array.from({ length: count }, (_, i) => view.getUint32(ptr + i * 4, little));
                if (type === 5) {
                    const n = view.getUint32(ptr, little);
                    const d = view.getUint32(ptr + 4, little);
                    return d ? n / d : null;
                }
                return null;
            };
            const walkIfd = (ifdOffset, depth = 0) => {
                if (!ifdOffset || ifdOffset + 2 > view.byteLength || depth > 3) return;
                const count = view.getUint16(ifdOffset, little);
                for (let i = 0; i < count; i++) {
                    const entry = ifdOffset + 2 + i * 12;
                    if (entry + 12 > view.byteLength) break;
                    const tag = view.getUint16(entry, little);
                    const type = view.getUint16(entry + 2, little);
                    const valueCount = view.getUint32(entry + 4, little);
                    if (tag === 0x8769 || tag === 0x8825) {
                        walkIfd(view.getUint32(entry + 8, little), depth + 1);
                        continue;
                    }
                    const name = tagNames[tag];
                    if (name && tags[name] == null) tags[name] = readValue(type, valueCount, entry + 8);
                }
            };
            walkIfd(firstIfd);
            return tags;
        }

        parseXmpPacket(xmpBytes) {
            const xml = this.decodeTextBytes(xmpBytes);
            if (!xml) return {};
            const decode = (value) => value
                .replace(/&amp;/g, '&')
                .replace(/&lt;/g, '<')
                .replace(/&gt;/g, '>')
                .replace(/&quot;/g, '"')
                .replace(/&#039;|&apos;/g, "'")
                .trim();
            const pickAttr = (name) => {
                const re = new RegExp(`${name}="([^"]+)"`);
                const m = xml.match(re);
                return m ? decode(m[1]) : '';
            };
            const pickTag = (name) => {
                const re = new RegExp(`<${name}[^>]*>([\\s\\S]*?)<\\/${name}>`);
                const m = xml.match(re);
                if (!m) return '';
                const li = m[1].match(/<rdf:li[^>]*>([\s\S]*?)<\/rdf:li>/);
                return decode((li ? li[1] : m[1]).replace(/<[^>]+>/g, ' '));
            };
            return {
                make: pickAttr('tiff:Make') || pickTag('tiff:Make'),
                model: pickAttr('tiff:Model') || pickTag('tiff:Model'),
                lensModel: pickAttr('aux:Lens') || pickAttr('exifEX:LensModel') || pickTag('aux:Lens') || pickTag('exifEX:LensModel'),
                dateTimeOriginal: pickAttr('exif:DateTimeOriginal') || pickAttr('xmp:CreateDate') || pickAttr('photoshop:DateCreated'),
                description: pickTag('dc:description'),
                keywords: pickTag('dc:subject')
            };
        }

        formatPhotoMetadata(meta) {
            const isEn = (document.documentElement.lang || '').startsWith('en');
            const lines = [];
            const camera = [meta.make, meta.model].filter(Boolean).join(' ');
            if (camera) lines.push(isEn ? `Camera: ${camera}` : `相机：${camera}`);
            if (meta.lensModel) lines.push(isEn ? `Lens: ${meta.lensModel}` : `镜头：${meta.lensModel}`);
            const params = [];
            if (meta.fNumber) params.push(`f/${Number(meta.fNumber).toFixed(1).replace(/\.0$/, '')}`);
            if (meta.exposureTime) params.push(this.formatExposure(meta.exposureTime));
            if (meta.iso) params.push(`ISO ${Array.isArray(meta.iso) ? meta.iso[0] : meta.iso}`);
            if (meta.focalLength) params.push(`${Number(meta.focalLength).toFixed(0)}mm`);
            if (params.length) lines.push(isEn ? `Settings: ${params.join(' · ')}` : `参数：${params.join(' · ')}`);
            const date = meta.dateTimeOriginal || meta.dateTime;
            if (date) lines.push(isEn ? `Date: ${String(date).replace(/^(\d{4}):(\d{2}):(\d{2})/, '$1-$2-$3')}` : `时间：${String(date).replace(/^(\d{4}):(\d{2}):(\d{2})/, '$1-$2-$3')}`);
            if (meta.description) lines.push(isEn ? `Description: ${meta.description}` : `描述：${meta.description}`);
            if (meta.keywords) lines.push(isEn ? `Keywords: ${meta.keywords}` : `关键词：${meta.keywords}`);
            return lines.length ? lines.join('\n') : '-';
        }

        formatExposure(value) {
            const n = Number(value);
            if (!Number.isFinite(n) || n <= 0) return '';
            if (n < 1) return `1/${Math.round(1 / n)}s`;
            return `${n.toFixed(1).replace(/\.0$/, '')}s`;
        }

        bindGestures(container) {
            if (!container) return;
            let x0 = 0, y0 = 0;
            let t0 = 0;
            let clickTimer = null;
            let comboTimer = null;
            let inCombo = false;
            let clickCount = 0;
            let lastTap = { x: 0, y: 0 };
            let gestureActive = false;

            container.style.touchAction = 'none';
            container.style.userSelect = 'none';
            container.style.webkitUserSelect = 'none';

            const isCenterTap = (x, y) => (
                x > window.innerWidth * 0.25 &&
                x < window.innerWidth * 0.75 &&
                y > window.innerHeight * 0.18 &&
                y < window.innerHeight * 0.82
            );

            const isExcludedTarget = (target) => {
                const excluded = [
                    '.bottom-nav',
                    '.bottom-info',
                    '.right-toolbar',
                    '#favoriteBtn',
                    '#addToPlaylistBtn',
                    '#scaleBtn',
                    '#personBtn',
                    '#fullscreenBtn',
                    '#deleteBtn',
                    '#libraryModal',
                    '#addToPlaylistModal',
                    '#mediaInfoModal',
                    '#deleteConfirmModal',
                    '.profile-layer',
                ];
                return excluded.some(sel => target.closest(sel));
            };

            const startHandler = (e) => {
                if (!this.app || this.app.state.viewMode !== 'stream' || this.app.isAnyModalOpen() || isExcludedTarget(e.target)) {
                    gestureActive = false;
                    return;
                }

                gestureActive = true;
                const t = e.touches ? e.touches[0] : e;
                x0 = t.clientX;
                y0 = t.clientY;
                t0 = Date.now();
            };

            const moveHandler = (e) => {
                if (!gestureActive || !this.app || this.app.state.viewMode !== 'stream' || this.app.isAnyModalOpen()) {
                    return;
                }
                const t = e.touches ? e.touches[0] : e;
                const diffX = t.clientX - x0;
                const diffY = t.clientY - y0;

                if (Math.abs(diffX) > Math.abs(diffY) && Math.abs(diffX) > 8) {
                    if (e.cancelable) e.preventDefault();
                } else if (Math.abs(diffY) > Math.abs(diffX) && Math.abs(diffY) > 8) {
                    // 阻止移动端浏览器把纵向滑动吞成下拉刷新/回弹，确保触发 touchend
                    const appEl = document.getElementById('app');
                    if (appEl && appEl.classList.contains('interface-hidden') && e.cancelable) {
                        e.preventDefault();
                    }
                }
            };

            const endHandler = (e) => {
                if (!gestureActive || !this.app || this.app.state.viewMode !== 'stream') {
                    return;
                }
                gestureActive = false;
                const t = e.changedTouches ? e.changedTouches[0] : e;
                const diffX = t.clientX - x0;
                const diffY = t.clientY - y0;
                const time = Date.now() - t0;

                // 默认左右滑动：切换上一张 / 下一张照片 (符合画册看图直觉)
                if (Math.abs(diffX) > 50 && Math.abs(diffX) > Math.abs(diffY)) {
                    diffX < 0 ? (this.app.nextVideo && this.app.nextVideo()) : (this.app.prevVideo && this.app.prevVideo());
                    return;
                }
                // Vertical swipe in fullscreen frame: pure frame (0) <-> clock (1) <-> clock + meta (2)
                if (Math.abs(diffY) > 36 && Math.abs(diffY) > Math.abs(diffX)) {
                    const appEl = document.getElementById('app');
                    if (appEl && appEl.classList.contains('interface-hidden')) {
                        if (typeof this.app.stepFrameHud === 'function') {
                            this.app.stepFrameHud(diffY < 0 ? 1 : -1);
                            return;
                        }
                        if (typeof this.app.toggleFrameMeta === 'function') {
                            this.app.toggleFrameMeta(diffY < 0);
                            return;
                        }
                    }
                }

                if (Math.abs(diffX) < 25 && Math.abs(diffY) < 25 && time < 300) {
                    lastTap = { x: t.clientX, y: t.clientY };
                    if (inCombo && isCenterTap(t.clientX, t.clientY)) {
                        clearTimeout(comboTimer);
                        comboTimer = setTimeout(() => { inCombo = false; }, 500);
                        this.handleDoubleTap(t.clientX, t.clientY);
                        return;
                    }
                    clickCount++;
                    if (clickCount === 1) {
                        clickTimer = setTimeout(() => {
                            const app = document.getElementById('app');
                            if (isCenterTap(lastTap.x, lastTap.y)) {
                                if (typeof this.app.togglePlay === 'function') this.app.togglePlay();
                            } else if (app && app.classList.contains('interface-hidden')) {
                                app.classList.remove('interface-hidden');
                                if (typeof this.app.showInterfaceTemp === 'function') this.app.showInterfaceTemp();
                            }
                            clickCount = 0;
                        }, 250);
                    } else if (clickCount === 2) {
                        clearTimeout(clickTimer);
                        clickCount = 0;
                        if (isCenterTap(t.clientX, t.clientY)) {
                            inCombo = true;
                            clearTimeout(comboTimer);
                            comboTimer = setTimeout(() => { inCombo = false; }, 500);
                            this.handleDoubleTap(t.clientX, t.clientY);
                        } else if (typeof this.app.showInterfaceTemp === 'function') {
                            this.app.showInterfaceTemp();
                        }
                    }
                }
            };

            container.style.userSelect = 'none';
            container.style.webkitUserSelect = 'none';

            container.addEventListener('contextmenu', (e) => {
                if (e.target.closest('.photo-frame') || e.target.tagName.toLowerCase() === 'img') {
                    e.preventDefault();
                }
            });

            container.addEventListener('touchstart', startHandler, { passive: true });
            container.addEventListener('touchmove', moveHandler, { passive: false });

            let lastTouchEnd = 0;
            container.addEventListener('touchend', (e) => {
                lastTouchEnd = Date.now();
                endHandler(e);
            });
            container.addEventListener('touchcancel', () => {
                gestureActive = false;
            });

            let isMouseDown = false;
            container.addEventListener('mousedown', (e) => {
                if (e.button !== 0) return;
                if (Date.now() - lastTouchEnd < 500) return;
                isMouseDown = true;
                e.touches = [{ clientX: e.clientX, clientY: e.clientY }];
                startHandler(e);
            });
            container.addEventListener('mousemove', (e) => {
                if (!isMouseDown) return;
                e.touches = [{ clientX: e.clientX, clientY: e.clientY }];
                moveHandler(e);
            });
            const mouseEndHandler = (e) => {
                if (!isMouseDown) return;
                isMouseDown = false;
                e.changedTouches = [{ clientX: e.clientX, clientY: e.clientY }];
                endHandler(e);
            };
            container.addEventListener('mouseup', mouseEndHandler);
            container.addEventListener('mouseleave', (e) => {
                mouseEndHandler(e);
            });
        }

        async handleDoubleTap(x, y) {
            if (!this.app) return;
            if (window.InputManager?.spawnHeart) {
                window.InputManager.spawnHeart(x, y);
            }

            // 2. 自动标记收藏（如未收藏则添加）
            const currentPhoto = this.app.state.videos[this.app.state.currentIndex];
            if (currentPhoto && !currentPhoto.UserData?.IsFavorite) {
                try {
                    const { server, token, userId } = this.app.config;
                    const res = await fetch(`${server}/emby/Users/${userId}/FavoriteItems/${currentPhoto.Id}?api_key=${token}`, {
                        method: 'POST',
                        headers: this.app.getAuthHeaders(token)
                    });
                    if (res.ok) {
                        if (!currentPhoto.UserData) currentPhoto.UserData = {};
                        currentPhoto.UserData.IsFavorite = true;
                        this.app.state.favorites.add(String(currentPhoto.Id));

                        const favBtn = document.getElementById('favoriteBtn');
                        if (favBtn) {
                            favBtn.innerHTML = `<div class="w-12 h-12 flex items-center justify-center"><i data-lucide="heart" class="text-secondary fill-secondary w-6 h-6 drop-shadow-md"></i></div>`;
                            if (typeof lucide !== 'undefined' && lucide.createIcons) {
                                lucide.createIcons({ root: favBtn });
                            }
                        }
                        const isEn = (document.documentElement.lang || '').startsWith('en');
                        this.app.showToast(isEn ? '❤️ Favorited' : '❤️ 已收藏');
                    }
                } catch (e) {
                    console.error('Double tap favorite failed:', e);
                }
            }
        }
    }

    window.Gallery = Gallery;
    window.GalleryEngine = Gallery; // alias
})(window);
