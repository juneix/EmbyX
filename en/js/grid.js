/**
 * EmbyX Grid View & Poster Gallery Controller (Zero-dependency, Vanilla JS)
 * Handles:
 * - 3:4 aspect-ratio card rendering for videos and short drama folders
 * - SafeHeader with pagination (❮ 1/N ❯), shuffle, search toggle, and one-level folder back (❮)
 * - Search bar with composition debounce & tag/actor filtering
 * - Hitokoto footer quote loading & cache
 */
(function (window) {
    'use strict';

    const SOCIAL_BRANDS = {"x": {"label": "Twitter", "color": "#FFFFFF", "d": "M14.234 10.162 22.977 0h-2.072l-7.591 8.824L7.251 0H.258l9.168 13.343L.258 24H2.33l8.016-9.318L16.749 24h6.993zm-2.837 3.299-.929-1.329L3.076 1.56h3.182l5.965 8.532.929 1.329 7.754 11.09h-3.182z"}, "instagram": {"label": "Instagram", "color": "url(#ig-grad)", "d": "M7.0301.084c-1.2768.0602-2.1487.264-2.911.5634-.7888.3075-1.4575.72-2.1228 1.3877-.6652.6677-1.075 1.3368-1.3802 2.127-.2954.7638-.4956 1.6365-.552 2.914-.0564 1.2775-.0689 1.6882-.0626 4.947.0062 3.2586.0206 3.6671.0825 4.9473.061 1.2765.264 2.1482.5635 2.9107.308.7889.72 1.4573 1.388 2.1228.6679.6655 1.3365 1.0743 2.1285 1.38.7632.295 1.6361.4961 2.9134.552 1.2773.056 1.6884.069 4.9462.0627 3.2578-.0062 3.668-.0207 4.9478-.0814 1.28-.0607 2.147-.2652 2.9098-.5633.7889-.3086 1.4578-.72 2.1228-1.3881.665-.6682 1.0745-1.3378 1.3795-2.1284.2957-.7632.4966-1.636.552-2.9124.056-1.2809.0692-1.6898.063-4.948-.0063-3.2583-.021-3.6668-.0817-4.9465-.0607-1.2797-.264-2.1487-.5633-2.9117-.3084-.7889-.72-1.4568-1.3876-2.1228C21.2982 1.33 20.628.9208 19.8378.6165 19.074.321 18.2017.1197 16.9244.0645 15.6471.0093 15.236-.005 11.977.0014 8.718.0076 8.31.0215 7.0301.0839m.1402 21.6932c-1.17-.0509-1.8053-.2453-2.2287-.408-.5606-.216-.96-.4771-1.3819-.895-.422-.4178-.6811-.8186-.9-1.378-.1644-.4234-.3624-1.058-.4171-2.228-.0595-1.2645-.072-1.6442-.079-4.848-.007-3.2037.0053-3.583.0607-4.848.05-1.169.2456-1.805.408-2.2282.216-.5613.4762-.96.895-1.3816.4188-.4217.8184-.6814 1.3783-.9003.423-.1651 1.0575-.3614 2.227-.4171 1.2655-.06 1.6447-.072 4.848-.079 3.2033-.007 3.5835.005 4.8495.0608 1.169.0508 1.8053.2445 2.228.408.5608.216.96.4754 1.3816.895.4217.4194.6816.8176.9005 1.3787.1653.4217.3617 1.056.4169 2.2263.0602 1.2655.0739 1.645.0796 4.848.0058 3.203-.0055 3.5834-.061 4.848-.051 1.17-.245 1.8055-.408 2.2294-.216.5604-.4763.96-.8954 1.3814-.419.4215-.8181.6811-1.3783.9-.4224.1649-1.0577.3617-2.2262.4174-1.2656.0595-1.6448.072-4.8493.079-3.2045.007-3.5825-.006-4.848-.0608M16.953 5.5864A1.44 1.44 0 1 0 18.39 4.144a1.44 1.44 0 0 0-1.437 1.4424M5.8385 12.012c.0067 3.4032 2.7706 6.1557 6.173 6.1493 3.4026-.0065 6.157-2.7701 6.1506-6.1733-.0065-3.4032-2.771-6.1565-6.174-6.1498-3.403.0067-6.156 2.771-6.1496 6.1738M8 12.0077a4 4 0 1 1 4.008 3.9921A3.9996 3.9996 0 0 1 8 12.0077"}, "tiktok": {"label": "TikTok", "color": "#FE2C55", "d": "M12.525.02c1.31-.02 2.61-.01 3.91-.02.08 1.53.63 3.09 1.75 4.17 1.12 1.11 2.7 1.62 4.24 1.79v4.03c-1.44-.05-2.89-.35-4.2-.97-.57-.26-1.1-.59-1.62-.93-.01 2.92.01 5.84-.02 8.75-.08 1.4-.54 2.79-1.35 3.94-1.31 1.92-3.58 3.17-5.91 3.21-1.43.08-2.86-.31-4.08-1.03-2.02-1.19-3.44-3.37-3.65-5.71-.02-.5-.03-1-.01-1.49.18-1.9 1.12-3.72 2.58-4.96 1.66-1.44 3.98-2.13 6.15-1.72.02 1.48-.04 2.96-.04 4.44-.99-.32-2.15-.23-3.02.37-.63.41-1.11 1.04-1.36 1.75-.21.51-.15 1.07-.14 1.61.24 1.64 1.82 3.02 3.5 2.87 1.12-.01 2.19-.66 2.77-1.61.19-.33.4-.67.41-1.06.1-1.79.06-3.57.07-5.36.01-4.03-.01-8.05.02-12.07z", "tiktok": true}, "douyin": {"label": "Douyin", "color": "#FE2C55", "d": "M12.525.02c1.31-.02 2.61-.01 3.91-.02.08 1.53.63 3.09 1.75 4.17 1.12 1.11 2.7 1.62 4.24 1.79v4.03c-1.44-.05-2.89-.35-4.2-.97-.57-.26-1.1-.59-1.62-.93-.01 2.92.01 5.84-.02 8.75-.08 1.4-.54 2.79-1.35 3.94-1.31 1.92-3.58 3.17-5.91 3.21-1.43.08-2.86-.31-4.08-1.03-2.02-1.19-3.44-3.37-3.65-5.71-.02-.5-.03-1-.01-1.49.18-1.9 1.12-3.72 2.58-4.96 1.66-1.44 3.98-2.13 6.15-1.72.02 1.48-.04 2.96-.04 4.44-.99-.32-2.15-.23-3.02.37-.63.41-1.11 1.04-1.36 1.75-.21.51-.15 1.07-.14 1.61.24 1.64 1.82 3.02 3.5 2.87 1.12-.01 2.19-.66 2.77-1.61.19-.33.4-.67.41-1.06.1-1.79.06-3.57.07-5.36.01-4.03-.01-8.05.02-12.07z", "tiktok": true}, "youtube": {"label": "YouTube", "color": "#FF0000", "d": "M23.498 6.186a3.016 3.016 0 0 0-2.122-2.136C19.505 3.545 12 3.545 12 3.545s-7.505 0-9.377.505A3.017 3.017 0 0 0 .502 6.186C0 8.07 0 12 0 12s0 3.93.502 5.814a3.016 3.016 0 0 0 2.122 2.136c1.871.505 9.376.505 9.376.505s7.505 0 9.377-.505a3.015 3.015 0 0 0 2.122-2.136C24 15.93 24 12 24 12s0-3.93-.502-5.814zM9.545 15.568V8.432L15.818 12l-6.273 3.568z"}, "bilibili": {"label": "Bilibili", "color": "#00A1D6", "d": "M17.813 4.653h.854c1.51.054 2.769.578 3.773 1.574 1.004.995 1.524 2.249 1.56 3.76v7.36c-.036 1.51-.556 2.769-1.56 3.773s-2.262 1.524-3.773 1.56H5.333c-1.51-.036-2.769-.556-3.773-1.56S.036 18.858 0 17.347v-7.36c.036-1.511.556-2.765 1.56-3.76 1.004-.996 2.262-1.52 3.773-1.574h.774l-1.174-1.12a1.234 1.234 0 0 1-.373-.906c0-.356.124-.658.373-.907l.027-.027c.267-.249.573-.373.92-.373.347 0 .653.124.92.373L9.653 4.44c.071.071.134.142.187.213h4.267a.836.836 0 0 1 .16-.213l2.853-2.747c.267-.249.573-.373.92-.373.347 0 .662.151.929.4.267.249.391.551.391.907 0 .355-.124.657-.373.906zM5.333 7.24c-.746.018-1.373.276-1.88.773-.506.498-.769 1.13-.786 1.894v7.52c.017.764.28 1.395.786 1.893.507.498 1.134.756 1.88.773h13.334c.746-.017 1.373-.275 1.88-.773.506-.498.769-1.129.786-1.893v-7.52c-.017-.765-.28-1.396-.786-1.894-.507-.497-1.134-.755-1.88-.773zM8 11.107c.373 0 .684.124.933.373.25.249.383.569.4.96v1.173c-.017.391-.15.711-.4.96-.249.25-.56.374-.933.374s-.684-.125-.933-.374c-.25-.249-.383-.569-.4-.96V12.44c0-.373.129-.689.386-.947.258-.257.574-.386.947-.386zm8 0c.373 0 .684.124.933.373.25.249.383.569.4.96v1.173c-.017.391-.15.711-.4.96-.249.25-.56.374-.933.374s-.684-.125-.933-.374c-.25-.249-.383-.569-.4-.96V12.44c.017-.391.15-.711.4-.96.249-.249.56-.373.933-.373Z"}, "weibo": {"label": "Weibo", "color": "#E6162D", "d": "M10.098 20.323c-3.977.391-7.414-1.406-7.672-4.02-.259-2.609 2.759-5.047 6.74-5.441 3.979-.394 7.413 1.404 7.671 4.018.259 2.6-2.759 5.049-6.737 5.439l-.002.004zM9.05 17.219c-.384.616-1.208.884-1.829.602-.612-.279-.793-.991-.406-1.593.379-.595 1.176-.861 1.793-.601.622.263.82.972.442 1.592zm1.27-1.627c-.141.237-.449.353-.689.253-.236-.09-.313-.361-.177-.586.138-.227.436-.346.672-.24.239.09.315.36.18.601l.014-.028zm.176-2.719c-1.893-.493-4.033.45-4.857 2.118-.836 1.704-.026 3.591 1.886 4.21 1.983.64 4.318-.341 5.132-2.179.8-1.793-.201-3.642-2.161-4.149zm7.563-1.224c-.346-.105-.57-.18-.405-.615.375-.977.42-1.804 0-2.404-.781-1.112-2.915-1.053-5.364-.03 0 0-.766.331-.571-.271.376-1.217.315-2.224-.27-2.809-1.338-1.337-4.869.045-7.888 3.08C1.309 10.87 0 13.273 0 15.348c0 3.981 5.099 6.395 10.086 6.395 6.536 0 10.888-3.801 10.888-6.82 0-1.822-1.547-2.854-2.915-3.284v.01zm1.908-5.092c-.766-.856-1.908-1.187-2.96-.962-.436.09-.706.511-.616.932.09.42.511.691.932.602.511-.105 1.067.044 1.442.465.376.421.466.977.316 1.473-.136.406.089.856.51.992.405.119.857-.105.992-.512.33-1.021.12-2.178-.646-3.035l.03.045zm2.418-2.195c-1.576-1.757-3.905-2.419-6.054-1.968-.496.104-.812.587-.706 1.081.104.496.586.813 1.082.707 1.532-.331 3.185.15 4.296 1.383 1.112 1.246 1.429 2.943.947 4.416-.165.48.106 1.007.586 1.157.479.165.991-.104 1.157-.586.675-2.088.241-4.478-1.338-6.235l.03.045z"}, "xiaohongshu": {"label": "RedNote", "color": "#FF2442", "d": "M22.405 9.879c.002.016.01.02.07.019h.725a.797.797 0 0 0 .78-.972.794.794 0 0 0-.884-.618.795.795 0 0 0-.692.794c0 .101-.002.666.001.777zm-11.509 4.808c-.203.001-1.353.004-1.685.003a2.528 2.528 0 0 1-.766-.126.025.025 0 0 0-.03.014L7.7 16.127a.025.025 0 0 0 .01.032c.111.06.336.124.495.124.66.01 1.32.002 1.981 0 .01 0 .02-.006.023-.015l.712-1.545a.025.025 0 0 0-.024-.036zM.477 9.91c-.071 0-.076.002-.076.01a.834.834 0 0 0-.01.08c-.027.397-.038.495-.234 3.06-.012.24-.034.389-.135.607-.026.057-.033.042.003.112.046.092.681 1.523.787 1.74.008.015.011.02.017.02.008 0 .033-.026.047-.044.147-.187.268-.391.371-.606.306-.635.44-1.325.486-1.706.014-.11.021-.22.03-.33l.204-2.616.022-.293c.003-.029 0-.033-.03-.034zm7.203 3.757a1.427 1.427 0 0 1-.135-.607c-.004-.084-.031-.39-.235-3.06a.443.443 0 0 0-.01-.082c-.004-.011-.052-.008-.076-.008h-1.48c-.03.001-.034.005-.03.034l.021.293c.076.982.153 1.964.233 2.946.05.4.186 1.085.487 1.706.103.215.223.419.37.606.015.018.037.051.048.049.02-.003.742-1.642.804-1.765.036-.07.03-.055.003-.112zm3.861-.913h-.872a.126.126 0 0 1-.116-.178l1.178-2.625a.025.025 0 0 0-.023-.035l-1.318-.003a.148.148 0 0 1-.135-.21l.876-1.954a.025.025 0 0 0-.023-.035h-1.56c-.01 0-.02.006-.024.015l-.926 2.068c-.085.169-.314.634-.399.938a.534.534 0 0 0-.02.191.46.46 0 0 0 .23.378.981.981 0 0 0 .46.119h.59c.041 0-.688 1.482-.834 1.972a.53.53 0 0 0-.023.172.465.465 0 0 0 .23.398c.15.092.342.12.475.12l1.66-.001c.01 0 .02-.006.023-.015l.575-1.28a.025.025 0 0 0-.024-.035zm-6.93-4.937H3.1a.032.032 0 0 0-.034.033c0 1.048-.01 2.795-.01 6.829 0 .288-.269.262-.28.262h-.74c-.04.001-.044.004-.04.047.001.037.465 1.064.555 1.263.01.02.03.033.051.033.157.003.767.009.938-.014.153-.02.3-.06.438-.132.3-.156.49-.419.595-.765.052-.172.075-.353.075-.533.002-2.33 0-4.66-.007-6.991a.032.032 0 0 0-.032-.032zm11.784 6.896c0-.014-.01-.021-.024-.022h-1.465c-.048-.001-.049-.002-.05-.049v-4.66c0-.072-.005-.07.07-.07h.863c.08 0 .075.004.075-.074V8.393c0-.082.006-.076-.08-.076h-3.5c-.064 0-.075-.006-.075.073v1.445c0 .083-.006.077.08.077h.854c.075 0 .07-.004.07.07v4.624c0 .095.008.084-.085.084-.37 0-1.11-.002-1.304 0-.048.001-.06.03-.06.03l-.697 1.519s-.014.025-.008.036c.006.01.013.008.058.008 1.748.003 3.495.002 5.243.002.03-.001.034-.006.035-.033v-1.539zm4.177-3.43c0 .013-.007.023-.02.024-.346.006-.692.004-1.037.004-.014-.002-.022-.01-.022-.024-.005-.434-.007-.869-.01-1.303 0-.072-.006-.071.07-.07l.733-.003c.041 0 .081.002.12.015.093.025.16.107.165.204.006.431.002 1.153.001 1.153zm2.67.244a1.953 1.953 0 0 0-.883-.222h-.18c-.04-.001-.04-.003-.042-.04V10.21c0-.132-.007-.263-.025-.394a1.823 1.823 0 0 0-.153-.53 1.533 1.533 0 0 0-.677-.71 2.167 2.167 0 0 0-1-.258c-.153-.003-.567 0-.72 0-.07 0-.068.004-.068-.065V7.76c0-.031-.01-.041-.046-.039H17.93s-.016 0-.023.007c-.006.006-.008.012-.008.023v.546c-.008.036-.057.015-.082.022h-.95c-.022.002-.028.008-.03.032v1.481c0 .09-.004.082.082.082h.913c.082 0 .072.128.072.128V11.19s.003.117-.06.117h-1.482c-.068 0-.06.082-.06.082v1.445s-.01.068.064.068h1.457c.082 0 .076-.006.076.079v3.225c0 .088-.007.081.082.081h1.43c.09 0 .082.007.082-.08v-3.27c0-.029.006-.035.033-.035l2.323-.003c.098 0 .191.02.28.061a.46.46 0 0 1 .274.407c.008.395.003.79.003 1.185 0 .259-.107.367-.33.367h-1.218c-.023.002-.029.008-.028.033.184.437.374.871.57 1.303a.045.045 0 0 0 .04.026c.17.005.34.002.51.003.15-.002.517.004.666-.01a2.03 2.03 0 0 0 .408-.075c.59-.18.975-.698.976-1.313v-1.981c0-.128-.01-.254-.034-.38 0 .078-.029-.641-.724-.998z"}, "telegram": {"label": "Telegram", "color": "#26A5E4", "d": "M11.944 0A12 12 0 0 0 0 12a12 12 0 0 0 12 12 12 12 0 0 0 12-12A12 12 0 0 0 12 0a12 12 0 0 0-.056 0zm4.962 7.224c.1-.002.321.023.465.14a.506.506 0 0 1 .171.325c.016.093.036.306.02.472-.18 1.898-.962 6.502-1.36 8.627-.168.9-.499 1.201-.82 1.23-.696.065-1.225-.46-1.9-.902-1.056-.693-1.653-1.124-2.678-1.8-1.185-.78-.417-1.21.258-1.91.177-.184 3.247-2.977 3.307-3.23.007-.032.014-.15-.056-.212s-.174-.041-.249-.024c-.106.024-1.793 1.14-5.061 3.345-.48.33-.913.49-1.302.48-.428-.008-1.252-.241-1.865-.44-.752-.245-1.349-.374-1.297-.789.027-.216.325-.437.893-.663 3.498-1.524 5.83-2.529 6.998-3.014 3.332-1.386 4.025-1.627 4.476-1.635z"}};

    class GridViewManager {
        constructor(app) {
            this.app = app || null;
        }

        render() {
            if (!this.app) return;
            const app = this.app;

            app.dom.slides = null;
            const container = app.dom.videoContainer;
            if (!container) return;

            document.documentElement.scrollTop = 0;
            container.style.transition = 'none';
            void container.offsetHeight;
            container.style.transform = 'none';

            let bgLayer = container.querySelector('.bg-poster-layer');
            let safeHeader = document.getElementById('gridSafeHeader');
            let searchBar = document.getElementById('gridSearchBar');
            let scrollArea = document.getElementById('gridScrollArea');

            if (!safeHeader || !searchBar || !scrollArea) {
                container.innerHTML = '';
                container.className = 'absolute inset-0 z-10 bg-black/40 overflow-hidden';

                bgLayer = document.createElement('div');
                bgLayer.className = 'bg-poster-layer absolute inset-0 bg-cover bg-center opacity-70 scale-[1.15] blur-xl z-[-1] pointer-events-none';
                container.appendChild(bgLayer);

                scrollArea = document.createElement('div');
                scrollArea.id = 'gridScrollArea';
                scrollArea.className = 'absolute inset-0 overflow-y-auto overflow-x-hidden w-full overscroll-contain z-0';
                scrollArea.style.WebkitOverflowScrolling = 'touch';
                container.appendChild(scrollArea);

                safeHeader = document.createElement('div');
                safeHeader.id = 'gridSafeHeader';
                container.appendChild(safeHeader);

                searchBar = document.createElement('div');
                searchBar.id = 'gridSearchBar';
                safeHeader.appendChild(searchBar);

                let isDown = false, startY, scrollTop;
                scrollArea.addEventListener('mousedown', (e) => {
                    isDown = true;
                    scrollArea.style.cursor = 'grabbing';
                    startY = e.pageY - scrollArea.offsetTop;
                    scrollTop = scrollArea.scrollTop;
                });
                scrollArea.addEventListener('mouseleave', () => { isDown = false; scrollArea.style.cursor = ''; });
                scrollArea.addEventListener('mouseup', () => { isDown = false; scrollArea.style.cursor = ''; });
                scrollArea.addEventListener('mousemove', (e) => {
                    if (!isDown) return;
                    e.preventDefault();
                    const y = e.pageY - scrollArea.offsetTop;
                    const walk = (y - startY) * 2;
                    scrollArea.scrollTop = scrollTop - walk;
                });
            }

            // 背景海报模糊层更新
            const currentVideo = app.state.videos[app.state.currentIndex];
            const bgPosterStr = currentVideo ? app.getImageSrc(currentVideo) : app.getImageSrc(null);
            if (bgPosterStr) {
                bgLayer.style.backgroundImage = `url('${bgPosterStr}')`;
            }

            let libraryName = '全部视频';
            if (app.state.searchTerm) {
                libraryName = `搜索：${app.state.searchTerm}`;
            } else if (app.state.isFilteredByTag && app.state.currentTag) {
                libraryName = `标签：${app.state.currentTag}`;
            } else if (app.state.currentFolderFilter) {
                libraryName = app.state.currentFolderFilter.name || 'Folder';
            } else if (app.state.currentPerson) {
                libraryName = `演员：${app.state.currentPerson}`;
            } else if (app.drama?.currentFolderName) {
                libraryName = app.drama.currentFolderName;
            } else if (app.state.currentLibraryId === 'favorites') {
                libraryName = '收藏夹';
            } else if (app.state.currentLibraryId === 'history') {
                libraryName = 'History';
            } else if (app.state.currentLibraryId) {
                const libIdStr = String(app.state.currentLibraryId);
                const cachedViewsStr = localStorage.getItem('emby_views_cache');
                if (cachedViewsStr) {
                    try {
                        const cached = JSON.parse(cachedViewsStr);
                        let found = null;
                        if (cached.views && cached.views.Items) {
                            found = cached.views.Items.find(i => String(i.Id) === libIdStr);
                        }
                        if (!found && cached.playlists && cached.playlists.Items) {
                            found = cached.playlists.Items.find(i => String(i.Id) === libIdStr);
                        }
                        if (found) libraryName = found.Name;
                    } catch (e) { }
                }
            }

            const PAGE_SIZE = 150;
            let totalCount = 0;
            if (app.state.searchTerm) {
                totalCount = typeof app.state.searchTotalCount === 'number' ? app.state.searchTotalCount : (app.state.totalCount || app.state.videos.length);
            } else if (app.state.currentPerson || app.state.isFilteredByTag || app.state.currentFolderFilter) {
                totalCount = typeof app.state.personTotalCount === 'number' ? app.state.personTotalCount : app.state.personVideos.length;
            } else {
                totalCount = app.state.totalCount || app.state.videos.length;
            }
            const startIndex = app.state.startIndex || 0;
            const currentPage = Math.floor(startIndex / PAGE_SIZE) + 1;
            const totalPages = Math.max(1, Math.ceil(totalCount / PAGE_SIZE));
            const countStr = totalCount > 999 ? '999+' : String(totalCount);
            const isRandomMode = app.state.playMode === 'random';
            const canShuffle = isRandomMode && !app.drama?.isDramaMode() && !app.state.currentPerson && !app.state.searchTerm && !app.state.isFilteredByTag && !app.state.currentFolderFilter;
            // Favorites can shuffle too (scope limited to favorites); search/person/tag/folder keep their own result set
            const shuffleLibArg = (!app.state.currentLibraryId || app.state.currentPerson || app.state.searchTerm || app.state.currentFolderFilter) ? null : app.state.currentLibraryId;

            safeHeader.className = 'absolute top-0 left-0 right-0 z-20 bg-black/25 backdrop-blur-xl border-b border-white/10 flex flex-col transition-all';
            safeHeader.style.paddingTop = 'var(--safe-top)';

            const isSearchActive = !!app.state.searchTerm;
            const hasFolderBack = !!(app.drama && app.drama.folderStack.length > 0);
            const hasFilterBack = !!(app.state.currentFolderFilter || app.state.currentPerson || app.state.isFilteredByTag);
            const showHeaderBack = hasFolderBack || hasFilterBack;

            const isHistoryView = app.state.currentLibraryId === 'history' && !app.state.searchTerm && !hasFilterBack;
            const headerNav = document.createElement('div');
            headerNav.id = 'gridHeaderNav';
            headerNav.className = 'flex items-center gap-2 px-3 h-[60px] w-full';
            headerNav.innerHTML = `
                ${showHeaderBack ? `
                    <button id="gridFolderBackBtn" title="${hasFilterBack ? 'Exit Filter' : 'Back'}" class="p-1 -ml-1 text-gray-300 hover:text-white active:scale-90 transition-transform flex items-center justify-center">
                        <i data-lucide="chevron-left" class="w-5 h-5"></i>
                    </button>
                ` : ''}
                <span class="text-sm font-bold text-gray-200 truncate max-w-[40%] flex items-center">${libraryName}</span>
                <span class="text-xs font-bold text-primary/70 tabular-nums flex items-center">
                    ${countStr}
                    ${canShuffle ? `
                    <span class="w-1.5"></span>
                    <button id="gridShuffleBtn" title="Shuffle" class="active:scale-90 transition-transform p-[2px] bg-white/10 rounded-full hover:bg-white/20 flex items-center justify-center">
                        <i data-lucide="sparkles" class="w-3.5 h-3.5 text-white"></i>
                    </button>
                    ` : ''}
                </span>
                <span class="flex-1"></span>
                ${isHistoryView && totalCount > 0 ? `
                <button id="gridClearHistoryBtn" title="Clear History"
                    class="w-7 h-7 flex items-center justify-center rounded-full active:scale-90 transition-all text-gray-300 hover:text-red-400">
                    <i data-lucide="trash-2" class="w-4 h-4"></i>
                </button>
                ` : ''}
                <button id="gridFolderSearchBtn" title="搜索"
                    class="w-7 h-7 flex items-center justify-center rounded-full active:scale-90 transition-all ${isSearchActive ? 'text-primary bg-primary/20' : 'text-white hover:text-white/80'}">
                    <i data-lucide="folder-search" class="w-4 h-4"></i>
                </button>
                ${isRandomMode ? '' : `
                <button id="gridPrevBtn" class="px-1.5 py-0.5 rounded text-xs flex items-center justify-center ${currentPage <= 1 ? 'text-gray-600 pointer-events-none' : 'text-gray-300 active:scale-90 hover:text-white transition-colors'}">❮</button>
                <span class="text-xs font-bold text-white tabular-nums flex items-center">${currentPage}<span class="px-0.5">/</span>${totalPages}</span>
                <button id="gridNextBtn" class="px-1.5 py-0.5 rounded text-xs flex items-center justify-center ${currentPage >= totalPages ? 'text-gray-600 pointer-events-none' : 'text-gray-300 active:scale-90 hover:text-white transition-colors'}">❯</button>
                `}
            `;

            safeHeader.innerHTML = '';
            safeHeader.appendChild(headerNav);
            safeHeader.appendChild(searchBar);

            if (showHeaderBack) {
                const backBtn = document.getElementById('gridFolderBackBtn');
                if (backBtn) {
                    backBtn.onclick = (e) => {
                        e.stopPropagation();
                        if (hasFilterBack) {
                            if (app.input && app.input.hasHistoryLayer('filter') && !app.input._isHandlingPop) {
                                window.history.back();
                            } else {
                                app.resetFilters();
                            }
                        } else {
                            app.drama.popFolder();
                        }
                    };
                }
            }

            searchBar.className = `w-full px-3 pb-2.5 pt-0.5 ${app.state.searchTerm ? '' : 'hidden'}`;
            if (!searchBar.innerHTML) {
                searchBar.innerHTML = `
                    <div class="flex items-center gap-2 bg-white/10 rounded-lg px-3 py-2">
                        <i data-lucide="search" class="w-4 h-4 text-white flex-shrink-0"></i>
                        <input id="gridSearchInput" type="search"
                               value="${app.state.searchTerm}"
                               placeholder="视频名、演员、描述…"
                               class="flex-1 bg-transparent text-white text-sm outline-none placeholder-white/80 min-w-0">
                    </div>
                `;
            }

            scrollArea.style.paddingTop = isSearchActive ?
                'calc(7.25rem + var(--safe-top))' :
                'calc(3.75rem + var(--safe-top))';
            scrollArea.style.paddingBottom = 'calc(4.5rem + env(safe-area-inset-bottom, 0px))';

            const shuffleBtn = document.getElementById('gridShuffleBtn');
            if (shuffleBtn) {
                shuffleBtn.onclick = (e) => {
                    e.stopPropagation();
                    app.state.startIndex = 0;
                    app.fetchVideos(shuffleLibArg, null, false, true, false, '', true);
                };
            }

            const clearHistBtn = document.getElementById('gridClearHistoryBtn');
            if (clearHistBtn) {
                clearHistBtn.onclick = (e) => {
                    e.stopPropagation();
                    if (typeof app.clearWatchHistory === 'function') app.clearWatchHistory();
                };
            }

            const curLibId = app.state.currentLibraryId;
            const libArg = (!curLibId || curLibId === 'favorites' || curLibId === 'history' || app.state.currentPerson) ? null : curLibId;

            const prevBtn = document.getElementById('gridPrevBtn');
            if (prevBtn && currentPage > 1) {
                prevBtn.onclick = (e) => {
                    e.stopPropagation();
                    const nextStart = Math.max(0, startIndex - PAGE_SIZE);
                    if (app.state.currentFolderFilter) {
                        const f = app.state.currentFolderFilter;
                        this.filterByFolder(f.id, f.name, f.isOpenList, nextStart);
                        return;
                    }
                    app.state.startIndex = nextStart;
                    app.fetchVideos(libArg, null, true, false, false, app.state.searchTerm);
                };
            }
            const nextBtn = document.getElementById('gridNextBtn');
            if (nextBtn && currentPage < totalPages) {
                nextBtn.onclick = (e) => {
                    e.stopPropagation();
                    const nextStart = startIndex + PAGE_SIZE;
                    if (app.state.currentFolderFilter) {
                        const f = app.state.currentFolderFilter;
                        this.filterByFolder(f.id, f.name, f.isOpenList, nextStart);
                        return;
                    }
                    app.state.startIndex = nextStart;
                    app.fetchVideos(libArg, null, true, false, false, app.state.searchTerm);
                };
            }

            // 清空并重新构建卡片容器
            scrollArea.innerHTML = '';
            if (!app.state.searchTerm && (app.state.currentFolderFilter || app.state.currentPerson) && app.state.authorProfile) {
                this._renderAuthorProfileHeader(scrollArea, app.state.authorProfile);
            }
            const gridWrapper = document.createElement('div');
            gridWrapper.className = 'grid grid-cols-3 sm:grid-cols-4 md:grid-cols-5 lg:grid-cols-6 gap-1 content-start w-full relative z-10 px-1 pt-2';
            scrollArea.appendChild(gridWrapper);

            const rawList = (app.state.currentPerson || app.state.isFilteredByTag || app.state.currentFolderFilter) ? app.state.personVideos : app.state.videos;
            const listToRender = (rawList || []).filter(item => item && item.Type !== 'Photo' && item.MediaType !== 'Photo');
            listToRender.forEach((item, index) => {
                const isSeries = item.Type === 'Series';
                const isSeason = item.Type === 'Season';
                const isSingleMovie = !!(app.drama?.isSingleVideoFolder(item));
                const isFolder = (item.IsFolder || item.Type === 'Folder' || isSeries || isSeason) && !isSingleMovie;
                const el = document.createElement('div');
                const isActive = !app.state.currentPerson && !app.state.currentFolderFilter && !isFolder && (index === app.state.currentIndex);
                const isLastWatchedTarget = !isFolder && app.drama?.lastFocusedEpisodeId && String(item.Id) === String(app.drama.lastFocusedEpisodeId);

                el.setAttribute('tabindex', '0');
                el.setAttribute('data-index', index);
                el.className = `focusable-item aspect-[3/4] relative cursor-pointer overflow-hidden rounded-sm active:scale-95 transition-transform ${
                    isLastWatchedTarget ? 'ring-2 ring-primary ring-offset-2 ring-offset-black border-2 border-primary box-border' :
                    isActive ? 'border-2 border-primary box-border' : 'bg-gray-800'
                }`;

                // 封面图（OpenList 直链未必放行 CORS，强制 anonymous 会直接加载失败）
                const img = document.createElement('img');
                if (!item._isOpenList) img.crossOrigin = 'anonymous';
                img.referrerPolicy = 'no-referrer';
                img.src = app.getImageSrc(item);
                img.className = 'w-full h-full object-cover';
                img.loading = 'lazy';
                img.onerror = () => {
                    img.onerror = null;
                    img.src = 'data:image/svg+xml,%3Csvg xmlns="http://www.w3.org/2000/svg" width="1" height="1"%3E%3Crect width="1" height="1" fill="%23333"%2F%3E%3C%2Fsvg%3E';
                };
                el.appendChild(img);

                // ═══ Branch 1: Folder / Series / Season Card ═══
                if (isFolder) {
                    el.onclick = () => {
                        if (app.drama) {
                            app.drama.enterItem(item);
                        }
                    };

                    // Header overlay
                    const topLayer = document.createElement('div');
                    topLayer.className = 'absolute inset-0 z-10 bg-gradient-to-t from-black/90 via-black/30 to-black/60 p-2 flex flex-col justify-between';

                    // Icon (Series / Season / Folder)
                    const iconDiv = document.createElement('div');
                    iconDiv.className = 'self-end text-primary/90';
                    const iconName = item.Type === 'Series' ? 'tv' : item.Type === 'Season' ? 'layers' : 'folder';
                    iconDiv.innerHTML = `<i data-lucide="${iconName}" class="w-5 h-5 drop-shadow"></i>`;
                    topLayer.appendChild(iconDiv);

                    // Title
                    const titleDiv = document.createElement('div');
                    titleDiv.className = 'text-white text-sm font-bold text-center line-clamp-3 drop-shadow-md px-1';
                    titleDiv.textContent = item.Name;
                    topLayer.appendChild(titleDiv);

                    // Footer: count and progress (unified baseline: shares 8px bottom padding and items-center)
                    const botDiv = document.createElement('div');
                    botDiv.className = 'w-full flex items-center justify-between text-[11px] text-gray-300 font-mono leading-none';
                    let countBadge = 'Folder';
                    if (item.Type === 'Series') {
                        const epCount = app.drama?.getSeriesEpisodeCount(item) || item.RecursiveItemCount || 0;
                        countBadge = epCount ? `${epCount} Episodes` : 'Drama';
                    } else if (item.Type === 'Season') {
                        countBadge = item.IndexNumber != null ? `Season ${item.IndexNumber}` : 'Season';
                    } else {
                        const childCount = item.ChildCount || item.RecursiveItemCount;
                        if (childCount) countBadge = `${childCount} Items`;
                    }

                    let progressStr = '';
                    const progress = app.drama?.getDramaProgress(item.Id);
                    if (progress && progress.lastEp) {
                        progressStr = `Ep ${progress.lastEp}`;
                    }

                    botDiv.innerHTML = `
                        <span ${item.Type === 'Series' ? `data-series-badge="${item.Id}"` : ''}>${countBadge}</span>
                        ${progressStr ? `<span class="text-primary font-bold">${progressStr}</span>` : ''}
                    `;
                    topLayer.appendChild(botDiv);
                    el.appendChild(topLayer);
                }
                // ═══ Branch 2: Video / Movie Card ═══
                else {
                    el.onclick = () => {
                        // If single-video movie folder, penetrate directly to play
                        if (isSingleMovie) {
                            if (app.drama) {
                                app.drama.enterItem(item);
                            }
                            return;
                        }

                        if (app.state.currentPerson) {
                            app.state.videos = [...app.state.personVideos];
                            app.state.isFilteredByPerson = true;
                        } else if (app.state.currentFolderFilter) {
                            app.state.videos = [...app.state.personVideos];
                            app.state.isFilteredByFolder = true;
                        } else if (app.state.isFilteredByTag) {
                            app.state.videos = [...app.state.personVideos];
                        }
                        // Record progress and bind activePlayingFolderId
                        if (app.drama?.isDramaMode()) {
                            const dramaId = app.drama.currentFolderId || item.SeriesId;
                            app.drama.activePlayingFolderId = dramaId || null;
                            if (dramaId) {
                                app.drama.saveDramaProgress(dramaId, item.Id, item.IndexNumber || (index + 1));
                            }
                        }
                        app.state.currentIndex = index;
                        app.toggleViewMode();
                    };

                    const isShortDrama = !!app.drama?.isDramaMode();
                    const pad = n => String(n).padStart(2, '0');
                    const hasSeason = item.ParentIndexNumber != null;
                    const hasEp = item.IndexNumber != null;
                    const isMovieType = item.Type === 'Movie' || isSingleMovie;
                    const isEpisodeType = item.Type === 'Episode' || hasSeason || hasEp;

                    // Duration formatting: Movie/Series shows 1h45m or 34m; regular short video shows 05:30
                    let durationStr = '';
                    if (item.RunTimeTicks) {
                        const totalSec = Math.floor(item.RunTimeTicks / 10000000);
                        const mins = Math.floor(totalSec / 60);
                        const secs = totalSec % 60;
                        const hours = Math.floor(mins / 60);
                        const remMins = mins % 60;

                        if (isMovieType || isEpisodeType) {
                            durationStr = hours > 0 ? `${hours}h${remMins}m` : `${mins}m`;
                        } else {
                            durationStr = `${mins.toString().padStart(2, '0')}:${secs.toString().padStart(2, '0')}`;
                        }
                    }

                    // Unified bottom info structure: shares px-2 pb-2 and items-center with folder cards
                    const bottomLayer = document.createElement('div');
                    bottomLayer.className = 'absolute bottom-0 left-0 right-0 z-10 bg-gradient-to-t from-black/90 via-black/50 to-transparent px-2 pt-6 pb-2 flex items-center justify-between gap-1.5';

                    if (isMovieType) {
                        // Movie: clean title (strip bracketed year), duration (1h45m or 34m) on bottom right
                        const cleanName = (item.Name || '').replace(/\s*[\(\[（【]\s*\d{4}\s*[\)\]）】]\s*$/, '').trim();
                        bottomLayer.innerHTML = `
                            <span class="text-white text-[11px] font-medium truncate flex-1 leading-none drop-shadow">${cleanName}</span>
                            ${durationStr ? `<span class="text-white/80 text-[11px] font-mono whitespace-nowrap leading-none drop-shadow flex-shrink-0">${durationStr}</span>` : ''}
                        `;
                    } else if (isShortDrama && (hasSeason || hasEp)) {
                        // Series episode: S01E01 on bottom left, duration on bottom right
                        const epLabel = (hasSeason ? `S${pad(item.ParentIndexNumber)}` : '') + (hasEp ? `E${pad(item.IndexNumber)}` : '');
                        bottomLayer.innerHTML = `
                            <span class="text-white/90 text-[11px] font-mono leading-none drop-shadow flex-shrink-0">${epLabel}</span>
                            ${durationStr ? `<span class="text-white/80 text-[11px] font-mono whitespace-nowrap leading-none drop-shadow flex-shrink-0">${durationStr}</span>` : ''}
                        `;
                    } else {
                        // Regular short video: title on bottom left, standard timecode (05:30) on bottom right
                        bottomLayer.innerHTML = `
                            <span class="text-white text-[11px] font-medium truncate flex-1 leading-none drop-shadow">${item.Name || ''}</span>
                            ${durationStr ? `<span class="text-white/80 text-[11px] font-mono whitespace-nowrap leading-none drop-shadow flex-shrink-0">${durationStr}</span>` : ''}
                        `;
                    }
                    el.appendChild(bottomLayer);
                }

                gridWrapper.appendChild(el);
            });

            // 一言彩蛋
            const eggFooter = document.createElement('div');
            eggFooter.id = 'gridHitokoto';
            eggFooter.className = 'col-span-full pt-8 pb-24 px-4 text-center text-white/60 text-[11px] leading-relaxed select-none';
            eggFooter.innerHTML = '<span class="opacity-40">——</span>';
            gridWrapper.appendChild(eggFooter);

            if (app.state._hitokotoCache) {
                const data = app.state._hitokotoCache;
                const source = [data.from_who, data.from].filter(Boolean).join(' · ');
                eggFooter.innerHTML = `
                    <p class="text-white/85">“${data.hitokoto || ''}”</p>
                    ${source ? `<p class="mt-1 text-white/60 italic">- ${source} -</p>` : ''}
                `;
            } else {
                fetch('https://v1.hitokoto.cn/?encode=json&charset=utf-8')
                    .then(r => r.json())
                    .then(data => {
                        app.state._hitokotoCache = data;
                        const text = data.hitokoto || '';
                        const source = [data.from_who, data.from].filter(Boolean).join(' · ');
                        eggFooter.innerHTML = `
                            <p class="text-white/85">“${text}”</p>
                            ${source ? `<p class="mt-1 text-white/60 italic">- ${source} -</p>` : ''}
                        `;
                    })
                    .catch(() => {
                        eggFooter.innerHTML = '';
                    });
            }

            app.updateUI();

            requestAnimationFrame(() => {
                const targetEl = gridWrapper.querySelector('.ring-primary') || gridWrapper.children[app.state.currentIndex];
                if (targetEl && scrollArea) {
                    const elTop = targetEl.offsetTop;
                    const elHeight = targetEl.offsetHeight;
                    const areaHeight = scrollArea.clientHeight;
                    scrollArea.scrollTop = elTop - (areaHeight / 2) + (elHeight / 2);
                }
            });

            const fsBtn = document.getElementById('gridFolderSearchBtn');
            if (fsBtn) {
                fsBtn.onclick = (e) => {
                    e.stopPropagation();
                    if (app.state.searchTerm) {
                        this.searchVideos('');
                    } else {
                        const bar = document.getElementById('gridSearchBar');
                        if (bar) {
                            bar.classList.toggle('hidden');
                            if (scrollArea) {
                                scrollArea.style.paddingTop = bar.classList.contains('hidden') ?
                                    'calc(3.75rem + var(--safe-top))' :
                                    'calc(7.25rem + var(--safe-top))';
                            }
                            if (!bar.classList.contains('hidden')) {
                                document.getElementById('gridSearchInput')?.focus();
                            }
                        }
                    }
                };
            }

            const searchInput = document.getElementById('gridSearchInput');
            if (searchInput && !searchInput.dataset.bound) {
                searchInput.dataset.bound = 'true';
                let isComposing = false;
                let debounce = null;

                searchInput.addEventListener('compositionstart', () => {
                    isComposing = true;
                });
                searchInput.addEventListener('compositionend', (e) => {
                    isComposing = false;
                    const val = e.target.value.trim();
                    this.searchVideos(val);
                });
                searchInput.addEventListener('input', (e) => {
                    if (isComposing) return;
                    clearTimeout(debounce);
                    const val = e.target.value.trim();
                    debounce = setTimeout(() => this.searchVideos(val), 500);
                });
                searchInput.addEventListener('keydown', (e) => {
                    if (e.key === 'Escape') this.searchVideos('');
                });
            }

            if (window.lucide) lucide.createIcons();
        }

        async searchVideos(term) {
            if (!this.app) return;
            const app = this.app;
            if (!term) {
                this.restorePreSearch();
                return;
            }
            if (!app.state.preSearchState) {
                app.state.preSearchState = {
                    currentLibraryId: app.state.currentLibraryId,
                    currentLibraryType: app.state.currentLibraryType,
                    videos: [...app.state.videos],
                    totalCount: app.state.totalCount,
                    startIndex: app.state.startIndex,
                    currentIndex: app.state.currentIndex
                };
                app.input?.pushLayer('search');
            }
            app.state.searchTerm = term;
            app.state.startIndex = 0;
            await app.fetchVideos(null, null, false, false, false, term);
        }

        restorePreSearch() {
            if (!this.app) return;
            const app = this.app;
            if (app.input && app.input.hasHistoryLayer('search') && !app.input._isHandlingPop) {
                window.history.back();
                return;
            }
            if (app.state.preSearchState) {
                Object.assign(app.state, app.state.preSearchState);
                app.state.preSearchState = null;
            }
            app.state.searchTerm = '';
            this.render();
        }

        async filterByTag(tagName) {
            if (!this.app || !tagName) return;
            const app = this.app;
            app.toggleLoading(true);
            try {
                const { server, token, userId } = app.config;
                const sortStr = app.config.shortDrama ? 'SortBy=SeriesName,ParentIndexNumber,IndexNumber&SortOrder=Ascending' : 'SortBy=DateCreated&SortOrder=Descending';
                const url = `${server}/emby/Users/${userId}/Items?api_key=${token}&Recursive=true&IncludeItemTypes=Movie,Episode,Video,MusicVideo&Limit=150&Fields=Overview,Path,RunTimeTicks,MediaSources,Tags,TagItems,SeriesName,ParentIndexNumber,IndexNumber&Tags=${encodeURIComponent(tagName)}&${sortStr}`;
                const res = await fetch(url, { headers: app.getAuthHeaders(token) });
                if (res.ok) {
                    const data = await res.json();
                    if (typeof app.savePreFilterState === 'function') app.savePreFilterState();
                    if (typeof app.stopCurrentPlayback === 'function') app.stopCurrentPlayback();
                    app.state.personVideos = data.Items || [];
                    app.state.personTotalCount = data.TotalRecordCount || app.state.personVideos.length;
                    app.state.currentTag = tagName;
                    app.state.isFilteredByTag = true;
                    app.state.currentPerson = null;
                    app.state.currentFolderFilter = null;
                    app.state.isFilteredByFolder = false;
                    app.state.viewMode = 'grid';
                    if (app.mediaSession) app.mediaSession.sync(true);
                    app.input?.pushLayer('filter', { type: 'tag', name: tagName });

                    const vBtn = app.dom.viewModeBtn;
                    if (vBtn) {
                        vBtn.innerHTML = `<i data-lucide="layout-grid" class="stroke-current w-5 h-5"></i>`;
                        if (window.lucide) lucide.createIcons();
                    }

                    const appEl = document.getElementById('app');
                    if (appEl) {
                        appEl.classList.remove('interface-hidden');
                        appEl.classList.add('grid-active');
                    }
                    if (app.dom.videoContainer) app.dom.videoContainer.style.touchAction = 'auto';
                    this.render();
                }
            } catch (e) {
                app.showToast('筛选标签失败');
            } finally {
                app.toggleLoading(false);
            }
        }

        async filterByFolder(folderId, folderName, isOpenList = false, startIndex = 0) {
            if (!this.app || !folderId) return;
            const app = this.app;
            const isPaging = startIndex > 0 || !!(app.state.currentFolderFilter && String(app.state.currentFolderFilter.id) === String(folderId));
            app.toggleLoading(true);
            try {
                let items = [];
                let total = 0;
                let folderThumb = '';
                let folderNfoPath = '';
                let folderNfoUrl = '';
                if (isOpenList && window.OpenListManager) {
                    const data = await window.OpenListManager.fetchItems({
                        path: folderId,
                        startIndex,
                        limit: 150,
                        isFolderMode: !!app.config.shortDrama
                    });
                    items = data.Items || [];
                    total = data.TotalRecordCount || items.length;
                    folderThumb = data.folderThumb || '';
                    folderNfoPath = data.folderNfoPath || '';
                    folderNfoUrl = data.folderNfoUrl || '';
                } else {
                    const { server, token, userId } = app.config;
                    const sortStr = app.config.shortDrama
                        ? 'SortBy=SeriesName,ParentIndexNumber,IndexNumber&SortOrder=Ascending'
                        : 'SortBy=DateCreated&SortOrder=Descending';
                    const url = `${server}/emby/Users/${userId}/Items?api_key=${token}&ParentId=${encodeURIComponent(folderId)}&Recursive=false&IncludeItemTypes=Movie,Episode,Video,MusicVideo&Limit=150&StartIndex=${startIndex}&Fields=Overview,Path,RunTimeTicks,MediaSources,Tags,TagItems,SeriesName,ParentIndexNumber,IndexNumber,ParentId&${sortStr}`;
                    const res = await fetch(url, { headers: app.getAuthHeaders(token) });
                    if (!res.ok) throw new Error(`HTTP ${res.status}`);
                    const data = await res.json();
                    items = data.Items || [];
                    total = data.TotalRecordCount || items.length;
                    const isKnownMissing = !!(app._missingFolderThumbs && app._missingFolderThumbs.has(String(folderId)));
                    folderThumb = isKnownMissing ? '' : EmbyXCommon.getFolderImageUrl(server, folderId, token, 240);
                }

                if (!isPaging) {
                    if (typeof app.savePreFilterState === 'function') app.savePreFilterState();
                    if (typeof app.stopCurrentPlayback === 'function') app.stopCurrentPlayback();
                }
                app.state.startIndex = startIndex;
                app.state.personVideos = items;
                app.state.personTotalCount = total;
                app.state.currentFolderFilter = { id: folderId, name: folderName || 'Folder', isOpenList: !!isOpenList };
                app.state.isFilteredByFolder = true;
                app.state.currentPerson = null;
                app.state.isFilteredByPerson = false;
                app.state.currentTag = null;
                app.state.isFilteredByTag = false;

                const samplePath = isOpenList
                    ? `${String(folderId).replace(/\/+$/, '')}/_`
                    : (items[0]?.Path || '');
                const dirInfo = (app.mediaInfo && typeof app.mediaInfo._formatDirPath === 'function')
                    ? app.mediaInfo._formatDirPath(samplePath, 44)
                    : { display: isOpenList ? String(folderId) : '', full: isOpenList ? String(folderId) : '' };
                const profile = {
                    type: 'folder',
                    id: String(folderId),
                    name: folderName || 'Folder',
                    avatarUrl: folderThumb,
                    fallbackInitial: typeof app._getAvatarInitial === 'function' ? app._getAvatarInitial(folderName) : '#',
                    dirPath: dirInfo.display && dirInfo.display !== '-' ? dirInfo.display : '',
                    fullDirPath: dirInfo.full || '',
                    bio: '',
                    links: []
                };
                app.state.authorProfile = profile;
                app.state.viewMode = 'grid';
                if (app.mediaSession) app.mediaSession.sync(true);
                app.input?.pushLayer('filter', { type: 'folder', id: folderId, name: folderName });

                const vBtn = app.dom.viewModeBtn;
                if (vBtn) {
                    vBtn.innerHTML = `<i data-lucide="layout-grid" class="stroke-current w-5 h-5"></i>`;
                    if (window.lucide) lucide.createIcons();
                }

                const appEl = document.getElementById('app');
                if (appEl) {
                    appEl.classList.remove('interface-hidden');
                    appEl.classList.add('grid-active');
                }
                if (app.dom.videoContainer) app.dom.videoContainer.style.touchAction = 'auto';
                this.render();
                this._loadAuthorProfileEnhancement(profile, { isOpenList, folderId, nfoPath: folderNfoPath, nfoUrl: folderNfoUrl });
            } catch (e) {
                console.error('Failed to fetch folder videos:', e);
                app.showToast('Failed to fetch folder videos');
            } finally {
                app.toggleLoading(false);
            }
        }

        _parseProfileBioAndLinks(rawText = '', extraUrls = []) {
            const urlRe = /https?:\/\/[^\s<>"'\]）)]+/gi;
            const found = [];
            const seen = new Set();
            const addUrl = (u) => {
                const clean = String(u || '').replace(/[.,;!?，。；！？]+$/, '');
                if (!clean || seen.has(clean)) return;
                seen.add(clean);
                found.push(clean);
            };
            if (rawText) {
                const matches = rawText.match(urlRe) || [];
                matches.forEach(addUrl);
            }
            (extraUrls || []).forEach(addUrl);

            const bio = rawText
                ? rawText.replace(urlRe, '').replace(/[ \t]+/g, ' ').replace(/\n{2,}/g, '\n').trim()
                : '';

            const resolveBrand = (u) => {
                try {
                    const host = new URL(u).hostname.toLowerCase().replace(/^www\./, '');
                    if (host === 'x.com' || host === 'twitter.com' || host.endsWith('.twitter.com')) return SOCIAL_BRANDS.x;
                    if (host.includes('instagram.com')) return SOCIAL_BRANDS.instagram;
                    if (host.includes('tiktok.com')) return SOCIAL_BRANDS.tiktok;
                    if (host.includes('douyin.com')) return SOCIAL_BRANDS.douyin;
                    if (host.includes('youtube.com') || host === 'youtu.be') return SOCIAL_BRANDS.youtube;
                    if (host.includes('bilibili.com') || host === 'b23.tv') return SOCIAL_BRANDS.bilibili;
                    if (host.includes('weibo.com')) return SOCIAL_BRANDS.weibo;
                    if (host.includes('xiaohongshu.com') || host.includes('xhslink.com')) return SOCIAL_BRANDS.xiaohongshu;
                    if (host === 't.me' || host.includes('telegram.me')) return SOCIAL_BRANDS.telegram;
                    return { label: host.split('.')[0] || 'Link', color: '#FFFFFF', d: '' };
                } catch (e) {
                    return { label: 'Link', color: '#FFFFFF', d: '' };
                }
            };

            return {
                bio,
                links: found.slice(0, 6).map(url => ({ url, ...resolveBrand(url) }))
            };
        }

        _renderAuthorProfileHeader(scrollArea, profile) {
            if (!scrollArea || !profile) return;
            const app = this.app;
            const esc = (s) => (app && app.escapeHtml ? app.escapeHtml(s) : String(s || ''));

            const header = document.createElement('div');
            header.id = 'gridAuthorProfile';
            header.className = 'w-full px-5 pt-5 pb-4 flex flex-col items-center text-center border-b border-white/10 mb-2';

            const avatarWrap = document.createElement('div');
            avatarWrap.id = 'gridAuthorAvatar';
            avatarWrap.className = 'w-[72px] h-[72px] rounded-full overflow-hidden border-2 border-white/75 bg-black/25 backdrop-blur-xl flex items-center justify-center shadow-[inset_0_1px_1px_rgba(255,255,255,0.25),0_8px_24px_rgba(0,0,0,0.35)] mb-2.5 flex-shrink-0';

            const showInitial = () => {
                avatarWrap.innerHTML = `<span class="text-white text-2xl font-bold select-none">${esc(profile.fallbackInitial || '#')}</span>`;
            };

            const attachAvatarImg = (url, isFallback = false) => {
                avatarWrap.innerHTML = '';
                const img = document.createElement('img');
                img.src = url;
                img.className = 'w-full h-full object-cover';
                img.referrerPolicy = 'no-referrer';
                img.onerror = () => {
                    img.onerror = null;
                    if (!isFallback && profile.fallbackAvatarUrl) {
                        const fb = profile.fallbackAvatarUrl;
                        profile.fallbackAvatarUrl = '';
                        attachAvatarImg(fb, true);
                        return;
                    }
                    if (!isFallback && profile.type === 'folder' && profile.id) {
                        if (!app._missingFolderThumbs) app._missingFolderThumbs = new Set();
                        app._missingFolderThumbs.add(String(profile.id));
                    }
                    showInitial();
                };
                avatarWrap.appendChild(img);
            };

            if (profile.avatarUrl) {
                attachAvatarImg(profile.avatarUrl, false);
            } else {
                showInitial();
            }
            header.appendChild(avatarWrap);

            const nameEl = document.createElement('div');
            nameEl.id = 'gridAuthorName';
            nameEl.className = 'text-base font-bold text-white tracking-tight max-w-[85%] truncate drop-shadow-sm';
            nameEl.textContent = profile.name || '';
            header.appendChild(nameEl);

            if (profile.dirPath) {
                const pathEl = document.createElement('div');
                pathEl.id = 'gridAuthorPath';
                pathEl.className = 'mt-1 text-xs font-mono text-white/70 max-w-[90%] truncate';
                pathEl.title = profile.fullDirPath || profile.dirPath;
                pathEl.textContent = profile.dirPath;
                header.appendChild(pathEl);
            }

            const bioBox = document.createElement('div');
            bioBox.id = 'gridAuthorBioBox';
            bioBox.className = 'w-full flex flex-col items-center';
            this._fillAuthorBioBox(bioBox, profile);
            header.appendChild(bioBox);

            scrollArea.appendChild(header);
        }

        _fillAuthorBioBox(bioBox, profile) {
            if (!bioBox || !profile) return;
            const app = this.app;
            const esc = (s) => (app && app.escapeHtml ? app.escapeHtml(s) : String(s || ''));
            const hasBio = !!(profile.bio && profile.bio.trim());
            const hasLinks = !!(profile.links && profile.links.length > 0);
            if (!hasBio && !hasLinks) {
                bioBox.innerHTML = '';
                bioBox.classList.add('hidden');
                return;
            }
            bioBox.classList.remove('hidden');
            let html = '';
            if (hasBio) {
                html += `<p class="mt-2 text-xs text-white/85 leading-relaxed max-w-[88%] line-clamp-3 whitespace-pre-line">${esc(profile.bio)}</p>`;
            }
            if (hasLinks) {
                html += `<div class="mt-2.5 flex flex-wrap items-center justify-center gap-1.5 max-w-[92%]">` +
                    profile.links.map(l => {
                        let iconSvg = '';
                        if (l.d) {
                            if (l.color === 'url(#ig-grad)') {
                                iconSvg = `<svg viewBox="0 0 24 24" class="w-3.5 h-3.5 flex-shrink-0" aria-hidden="true"><defs><linearGradient id="ig-grad" x1="0%" y1="100%" x2="100%" y2="0%"><stop offset="0%" stop-color="#FFDC80"/><stop offset="45%" stop-color="#F56040"/><stop offset="75%" stop-color="#E1306C"/><stop offset="100%" stop-color="#833AB4"/></linearGradient></defs><path fill="url(#ig-grad)" d="${l.d}"/></svg>`;
                            } else if (l.tiktok) {
                                iconSvg = `<svg viewBox="0 0 24 24" class="w-3.5 h-3.5 flex-shrink-0" aria-hidden="true"><path fill="#25F4EE" transform="translate(-0.8,-0.6)" d="${l.d}"/><path fill="#FE2C55" transform="translate(0.8,0.6)" d="${l.d}"/><path fill="#FFFFFF" d="${l.d}"/></svg>`;
                            } else {
                                iconSvg = `<svg viewBox="0 0 24 24" class="w-3.5 h-3.5 flex-shrink-0" aria-hidden="true"><path fill="${l.color || '#FFFFFF'}" d="${l.d}"/></svg>`;
                            }
                        }
                        return `<a href="${esc(l.url)}" target="_blank" rel="noopener noreferrer" onclick="event.stopPropagation()" class="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-white/10 hover:bg-white/20 border border-white/15 text-[11px] font-medium text-white/95 active:scale-95 transition-all backdrop-blur-md">${iconSvg}<span>${esc(l.label)}</span></a>`;
                    }).join('') +
                    `</div>`;
            }
            bioBox.innerHTML = html;
            if (window.lucide) lucide.createIcons({ nodes: [bioBox] });
        }

        async _loadAuthorProfileEnhancement(profile, { isOpenList = false, folderId = '', nfoPath = '', nfoUrl = '' } = {}) {
            if (!this.app || !profile) return;
            const app = this.app;
            try {
                let rawText = '';
                let extraUrls = [];
                let nfoTitle = '';

                if (isOpenList) {
                    if ((!nfoPath && !nfoUrl) || !window.OpenListManager?.loadFolderNfo) return;
                    const nfo = await window.OpenListManager.loadFolderNfo(nfoPath, nfoUrl);
                    if (!nfo) return;
                    nfoTitle = nfo.sortTitle || nfo.title || '';
                    rawText = nfo.plot || '';
                    extraUrls = nfo.extraUrls || [];
                } else {
                    const { server, token, userId } = app.config;
                    if (!server || !token || !userId) return;
                    const metaUrl = profile.type === 'folder'
                        ? `${server}/emby/Users/${userId}/Items/${encodeURIComponent(folderId)}?api_key=${token}&Fields=Overview`
                        : `${server}/emby/Persons/${encodeURIComponent(profile.name)}?api_key=${token}&Fields=Overview`;
                    const res = await fetch(metaUrl, { headers: app.getAuthHeaders(token) });
                    let hasFolderCover = true;
                    if (res.ok) {
                        const data = await res.json();
                        rawText = data?.Overview || '';
                        if (profile.type === 'folder') {
                            if (data?.Name) nfoTitle = data.Name;
                            hasFolderCover = !!(data?.ImageTags && data.ImageTags.Primary);
                        }
                    }

                    // Borrow Overview and Primary cover from a same-named BoxSet when folder lacks metadata or cover
                    if (profile.type === 'folder' && (!rawText || !hasFolderCover)) {
                        const targetName = (nfoTitle || profile.name || '').trim();
                        if (targetName) {
                            const bsUrl = `${server}/emby/Users/${userId}/Items?api_key=${token}&IncludeItemTypes=BoxSet&Recursive=true&SearchTerm=${encodeURIComponent(targetName)}&Fields=Overview,ForcedSortName,SortName&Limit=10`;
                            const bsRes = await fetch(bsUrl, { headers: app.getAuthHeaders(token) });
                            if (bsRes.ok) {
                                const bsData = await bsRes.json();
                                const boxSet = (bsData.Items || []).find(it => it.Name && it.Name.trim().toLowerCase() === targetName.toLowerCase());
                                if (boxSet) {
                                    if (!rawText && boxSet.Overview) rawText = boxSet.Overview;
                                    const customTitle = (boxSet.ForcedSortName || '').trim()
                                        || (boxSet.SortName && boxSet.SortName.trim().toLowerCase() !== targetName.toLowerCase() ? boxSet.SortName.trim() : '');
                                    if (customTitle) nfoTitle = customTitle;
                                    if (!hasFolderCover && boxSet.ImageTags && boxSet.ImageTags.Primary && typeof EmbyXCommon !== 'undefined') {
                                        const bsAvatarUrl = EmbyXCommon.getFolderImageUrl(server, boxSet.Id, token, 240);
                                        if (bsAvatarUrl && app.state.authorProfile === profile) {
                                            profile.fallbackAvatarUrl = bsAvatarUrl;
                                            const avatarWrap = document.getElementById('gridAuthorAvatar');
                                            if (avatarWrap && !avatarWrap.querySelector('img')) {
                                                avatarWrap.innerHTML = '';
                                                const img = document.createElement('img');
                                                img.src = bsAvatarUrl;
                                                img.className = 'w-full h-full object-cover';
                                                img.referrerPolicy = 'no-referrer';
                                                img.onerror = () => {
                                                    img.onerror = null;
                                                    avatarWrap.innerHTML = `<span class="text-white text-2xl font-bold select-none">${app.escapeHtml ? app.escapeHtml(profile.fallbackInitial || '#') : (profile.fallbackInitial || '#')}</span>`;
                                                };
                                                avatarWrap.appendChild(img);
                                            }
                                        }
                                    }
                                }
                            }
                        }
                    }
                }

                if (app.state.authorProfile !== profile) return;
                const parsed = this._parseProfileBioAndLinks(rawText, extraUrls);
                profile.bio = parsed.bio;
                profile.links = parsed.links;
                if (nfoTitle) {
                    profile.name = nfoTitle;
                    const nameEl = document.getElementById('gridAuthorName');
                    if (nameEl) nameEl.textContent = nfoTitle;
                }
                const bioBox = document.getElementById('gridAuthorBioBox');
                if (bioBox) this._fillAuthorBioBox(bioBox, profile);
            } catch (e) {}
        }
    }

    window.GridViewManager = GridViewManager;
})(window);
