/**
 * EmbyX AI Sidecar 基础模块（纯原生 Node.js，零外部依赖）
 * - 调用兼容 OpenAI Chat Completions 视觉接口生成照片描述与标签
 * - 安全写回 Emby / Jellyfin 元数据（先拉取完整 Item，默认仅处理空描述）
 */

const DEFAULT_PROMPT =
    '请用一句简洁自然的中文描述这张照片的画面内容，并给出 3 到 5 个简短中文关键词。严格返回 JSON：{"overview":"...","tags":["..."]}';

function normalizeBaseUrl(url) {
    return String(url || '').trim().replace(/\/+$/, '');
}

function buildApiUrl(server, path, token, isJellyfin) {
    const base = normalizeBaseUrl(server);
    const prefix = isJellyfin ? '' : '/emby';
    const keyParam = isJellyfin ? 'ApiKey' : 'api_key';
    const sep = path.includes('?') ? '&' : '?';
    return `${base}${prefix}${path}${sep}${keyParam}=${encodeURIComponent(token)}`;
}

function buildHeaders(token, extra = {}) {
    const tokenPart = token ? `, Token="${token}"` : '';
    const auth = `MediaBrowser Client="EmbyX-Studio", Device="Studio", DeviceId="EmbyX-Studio", Version="2.0.0"${tokenPart}`;
    return {
        Authorization: auth,
        'X-Emby-Authorization': auth,
        'Content-Type': 'application/json',
        ...extra
    };
}

export async function loginAndFetchLibraries({ server, username, password = '' }) {
    const base = normalizeBaseUrl(server);
    if (!base) throw new Error('请填写服务器地址');
    if (!username) throw new Error('请填写用户名');

    // Emby / Jellyfin / OpenList 登录与目录读取始终直连，不走代理
    let isJellyfin = false;
    let publicInfo = {};
    let matchedMediaServer = false;
    for (const path of ['/emby/System/Info/Public', '/System/Info/Public']) {
        try {
            const infoRes = await fetch(`${base}${path}`, { headers: buildHeaders('') });
            if (infoRes.ok) {
                publicInfo = await infoRes.json();
                isJellyfin = String(publicInfo.ProductName || '').toLowerCase().includes('jellyfin');
                matchedMediaServer = true;
                break;
            }
        } catch {}
    }

    if (matchedMediaServer) {
        const prefix = isJellyfin ? '' : '/emby';
        const authRes = await fetch(`${base}${prefix}/Users/AuthenticateByName`, {
            method: 'POST',
            headers: buildHeaders(''),
            body: JSON.stringify({ Username: username, Pw: password })
        });
        if (!authRes.ok) {
            throw new Error(`登录失败 (HTTP ${authRes.status})`);
        }
        const authData = await authRes.json();
        const token = authData.AccessToken || '';
        const userId = authData.User?.Id || '';
        if (!token || !userId) throw new Error('未返回有效 Token 或 UserId');

        const viewsRes = await fetch(buildApiUrl(base, `/Users/${encodeURIComponent(userId)}/Views`, token, isJellyfin), {
            headers: buildHeaders(token)
        });
        const viewsData = viewsRes.ok ? await viewsRes.json() : { Items: [] };
        const libraries = (viewsData.Items || []).map(item => ({
            id: String(item.Id),
            name: String(item.Name || item.Id),
            collectionType: String(item.CollectionType || '')
        }));

        return {
            server: base,
            serverId: String(authData.ServerId || publicInfo.Id || ''),
            serverName: String(publicInfo.ServerName || ''),
            serverType: isJellyfin ? 'jellyfin' : 'emby',
            isJellyfin,
            userId: String(userId),
            username: String(authData.User?.Name || username),
            token: String(token),
            libraries
        };
    }

    // OpenList (AList API) 探测与登录
    const olSettingsRes = await fetch(`${base}/api/public/settings`);
    if (!olSettingsRes.ok) {
        throw new Error('未识别为 Emby / Jellyfin / OpenList 服务器');
    }
    const olSettings = await olSettingsRes.json().catch(() => null);
    if (olSettings?.code !== 200) {
        throw new Error('未识别为 Emby / Jellyfin / OpenList 服务器');
    }

    const olLoginRes = await fetch(`${base}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username, password })
    });
    const olLogin = await olLoginRes.json().catch(() => null);
    if (!olLoginRes.ok || olLogin?.code !== 200 || !olLogin?.data?.token) {
        throw new Error(olLogin?.message || `OpenList 登录失败 (HTTP ${olLoginRes.status})`);
    }
    const token = String(olLogin.data.token);

    const listRes = await fetch(`${base}/api/fs/list`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: token },
        body: JSON.stringify({ path: '/', page: 1, per_page: 0 })
    });
    const listJson = listRes.ok ? await listRes.json().catch(() => null) : null;
    const dirs = (listJson?.data?.content || []).filter(f => f && f.is_dir);
    const libraries = [
        { id: '/', name: '/ (根目录)', collectionType: 'folder' },
        ...dirs.map(d => ({
            id: `/${d.name}`,
            name: String(d.name),
            collectionType: 'folder'
        }))
    ];

    return {
        server: base,
        serverId: String(olSettings.data?.site_title || 'OpenList'),
        serverName: String(olSettings.data?.site_title || 'OpenList'),
        serverType: 'openlist',
        isJellyfin: false,
        userId: '',
        username,
        token,
        libraries
    };
}

function joinOpenListPath(dirPath, fileName) {
    const cleanDir = String(dirPath || '/').trim().replace(/\/+$/, '') || '/';
    return cleanDir === '/' ? `/${fileName}` : `${cleanDir}/${fileName}`;
}

export async function readOpenListMetaJson({ server, token, dirPath }) {
    const base = normalizeBaseUrl(server);
    const filePath = joinOpenListPath(dirPath, 'embyx-meta.json');
    const getRes = await fetch(`${base}/api/fs/get`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: token } : {}) },
        body: JSON.stringify({ path: filePath })
    });
    if (!getRes.ok) return { version: 1, items: {} };
    const getJson = await getRes.json().catch(() => null);
    if (getJson?.code !== 200 || !getJson?.data?.raw_url) return { version: 1, items: {} };

    const rawRes = await fetch(getJson.data.raw_url);
    if (!rawRes.ok) return { version: 1, items: {} };
    const parsed = await rawRes.json().catch(() => null);
    if (!parsed || typeof parsed !== 'object') return { version: 1, items: {} };
    return {
        version: Number(parsed.version) || 1,
        updatedAt: parsed.updatedAt || '',
        items: parsed.items && typeof parsed.items === 'object' ? parsed.items : {}
    };
}

export async function writeOpenListMetaJson({ server, token, dirPath, items = {}, onlyIfEmpty = true }) {
    const base = normalizeBaseUrl(server);
    const filePath = joinOpenListPath(dirPath, 'embyx-meta.json');
    const existing = await readOpenListMetaJson({ server: base, token, dirPath });
    const merged = { ...(existing.items || {}) };
    let updatedCount = 0;
    let skippedCount = 0;

    for (const [fileName, meta] of Object.entries(items)) {
        if (!fileName || !meta) continue;
        const prev = merged[fileName] || {};
        if (onlyIfEmpty && String(prev.overview || '').trim()) {
            skippedCount++;
            continue;
        }
        const nextTags = Array.from(new Set([...(Array.isArray(prev.tags) ? prev.tags : []), ...(Array.isArray(meta.tags) ? meta.tags : [])].filter(Boolean)));
        merged[fileName] = {
            overview: String(meta.overview || prev.overview || '').trim(),
            tags: nextTags
        };
        updatedCount++;
    }

    const payload = JSON.stringify({
        version: 1,
        updatedAt: new Date().toISOString(),
        items: merged
    }, null, 2);

    const putRes = await fetch(`${base}/api/fs/put`, {
        method: 'PUT',
        headers: {
            ...(token ? { Authorization: token } : {}),
            'File-Path': encodeURIComponent(filePath),
            'Content-Type': 'application/json; charset=utf-8'
        },
        body: payload
    });
    const putJson = await putRes.json().catch(() => null);
    if (!putRes.ok || (putJson && putJson.code !== 200)) {
        throw new Error(putJson?.message || `写入 embyx-meta.json 失败 (HTTP ${putRes.status})`);
    }
    return { ok: true, filePath, updatedCount, skippedCount, totalCount: Object.keys(merged).length };
}

export async function listModelsWithAI({ baseUrl, apiKey, fetchFn = fetch, useProxy = false }) {
    const base = normalizeBaseUrl(baseUrl);
    if (!base) throw new Error('请填写 Base URL');
    const headers = {};
    if (apiKey) headers.Authorization = `Bearer ${apiKey}`;
    const reqInit = { method: 'GET', headers };
    if (useProxy) reqInit.useProxy = true;
    const res = await fetchFn(`${base}/models`, reqInit);
    if (!res.ok) {
        const text = await res.text().catch(() => '');
        throw new Error(`读取模型失败 (HTTP ${res.status}) ${text.slice(0, 120)}`);
    }
    const data = await res.json();
    const list = Array.isArray(data?.data) ? data.data : (Array.isArray(data?.models) ? data.models : []);
    return Array.from(new Set(list.map(m => String(m?.id || m?.name || m || '').trim()).filter(Boolean))).sort();
}

export async function describeImageWithAI({ baseUrl, apiKey, model, imageBase64, mimeType = 'image/jpeg', prompt = DEFAULT_PROMPT, fetchFn = fetch, useProxy = false }) {
    const endpoint = `${normalizeBaseUrl(baseUrl)}/chat/completions`;
    const headers = { 'Content-Type': 'application/json' };
    if (apiKey) headers.Authorization = `Bearer ${apiKey}`;

    const reqInit = {
        method: 'POST',
        headers,
        body: JSON.stringify({
            model,
            temperature: 0.3,
            messages: [
                {
                    role: 'user',
                    content: [
                        { type: 'text', text: prompt },
                        { type: 'image_url', image_url: { url: `data:${mimeType};base64,${imageBase64}` } }
                    ]
                }
            ]
        })
    };
    if (useProxy) reqInit.useProxy = true;
    const res = await fetchFn(endpoint, reqInit);

    if (!res.ok) {
        const text = await res.text().catch(() => '');
        throw new Error(`AI request failed: HTTP ${res.status} ${text.slice(0, 200)}`);
    }

    const data = await res.json();
    const content = data?.choices?.[0]?.message?.content || '';
    const jsonMatch = String(content).match(/\{[\s\S]*\}/);
    if (jsonMatch) {
        try {
            const parsed = JSON.parse(jsonMatch[0]);
            return {
                overview: String(parsed.overview || '').trim(),
                tags: Array.isArray(parsed.tags) ? parsed.tags.map(t => String(t).trim()).filter(Boolean).slice(0, 8) : []
            };
        } catch {}
    }
    return { overview: String(content).trim(), tags: [] };
}

export async function updateEmbyItemMetadata({ server, token, userId, itemId, overview, tags = [], onlyIfEmpty = true, isJellyfin = false }) {
    const getPath = userId ? `/Users/${encodeURIComponent(userId)}/Items/${encodeURIComponent(itemId)}` : `/Items/${encodeURIComponent(itemId)}`;
    const getRes = await fetch(buildApiUrl(server, getPath, token, isJellyfin), {
        headers: buildHeaders(token)
    });
    if (!getRes.ok) {
        throw new Error(`Fetch item failed: HTTP ${getRes.status}`);
    }
    const item = await getRes.json();

    if (onlyIfEmpty && String(item.Overview || '').trim()) {
        return { skipped: true, reason: 'overview_exists' };
    }

    const mergedTags = Array.from(new Set([...(Array.isArray(item.Tags) ? item.Tags : []), ...tags].filter(Boolean)));
    const payload = {
        ...item,
        Overview: overview || item.Overview || '',
        Tags: mergedTags
    };

    const postRes = await fetch(buildApiUrl(server, `/Items/${encodeURIComponent(itemId)}`, token, isJellyfin), {
        method: 'POST',
        headers: buildHeaders(token),
        body: JSON.stringify(payload)
    });
    if (!postRes.ok) {
        const text = await postRes.text().catch(() => '');
        throw new Error(`Update item failed: HTTP ${postRes.status} ${text.slice(0, 200)}`);
    }
    return { skipped: false, updated: true, overview: payload.Overview, tags: payload.Tags };
}
