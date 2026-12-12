/**
 * AI 直连分析客户端
 *
 * 直接用浏览器请求各家官方接口，把「笔记 → 分析结果」这条链路缩短到一次点击：
 * - DeepSeek / OpenAI（ChatGPT）：OpenAI Chat Completions 兼容协议；
 * - Google Gemini：generativelanguage v1beta generateContent；
 * - Anthropic Claude：Messages API（浏览器直连需要 anthropic-dangerous-direct-browser-access）。
 *
 * 设计约束：
 * 1. 零依赖、纯浏览器；不经过任何中转服务器；
 * 2. API Key 只落在本机浏览器（sessionStorage 或显式勾选后的 localStorage），
 *    不写入笔记数据、不进导出文件、不参与日志输出；
 * 3. 输出仍然走 AnnotationStore 的 IeltsAiReviewV1 协议，先进入待审核收件箱，
 *    用户逐条确认后才会写回笔记 —— 与「零 API 文件桥接」共用同一套审核流程。
 */
(function initAiNotesClient(global) {
    'use strict';

    if (global.AiNotesClient) {
        return;
    }

    const CONFIG_KEY = 'ielts_ai_config_v1';
    const KEY_PREFIX = 'ielts_ai_key_';
    const DEFAULT_TIMEOUT = 120000;
    const MAX_PROMPT_CHARS = 160000;
    const MAX_EXTRA_INSTRUCTION = 500;

    /**
     * 各服务商默认值。
     * 模型名会随服务商迭代，这里只作为「开箱即用」的默认值；
     * UI 里可以手改，也可以点「获取模型列表」从官方接口拉取最新列表。
     */
    const PROVIDERS = {
        deepseek: {
            id: 'deepseek',
            label: 'DeepSeek',
            kind: 'openai',
            baseUrl: 'https://api.deepseek.com',
            model: 'deepseek-v4-flash',
            models: ['deepseek-v4-flash', 'deepseek-v4-pro', 'deepseek-chat', 'deepseek-reasoner'],
            keyHint: 'sk-...（DeepSeek 开放平台创建）',
            supportsJsonMode: true
        },
        openai: {
            id: 'openai',
            label: 'ChatGPT（OpenAI）',
            kind: 'openai',
            baseUrl: 'https://api.openai.com/v1',
            model: 'gpt-5-mini',
            models: ['gpt-5-mini', 'gpt-5', 'gpt-4.1', 'gpt-4o-mini'],
            keyHint: 'sk-...（OpenAI Platform 创建）',
            supportsJsonMode: true
        },
        gemini: {
            id: 'gemini',
            label: 'Gemini（Google）',
            kind: 'gemini',
            baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
            model: 'gemini-3-flash-preview',
            models: ['gemini-3-flash-preview', 'gemini-2.5-flash', 'gemini-2.5-pro', 'gemini-3.1-pro-preview'],
            keyHint: 'AIza...（Google AI Studio 创建）',
            supportsJsonMode: true
        },
        claude: {
            id: 'claude',
            label: 'Claude（Anthropic）',
            kind: 'claude',
            baseUrl: 'https://api.anthropic.com/v1',
            model: 'claude-sonnet-4-5',
            models: ['claude-sonnet-4-5', 'claude-haiku-4-5', 'claude-opus-4-1'],
            keyHint: 'sk-ant-...（Anthropic Console 创建）',
            supportsJsonMode: false
        }
    };

    function trimSlash(value) {
        return String(value || '').replace(/\/+$/, '');
    }

    function joinUrl(baseUrl, path) {
        const base = trimSlash(baseUrl);
        if (!base) {
            return path;
        }
        if (path.charAt(0) === '/' && base.charAt(base.length - 1) === '/') {
            return base + path.slice(1);
        }
        return base + (path.charAt(0) === '/' ? path : `/${path}`);
    }

    function getStorage(kind) {
        try {
            const store = kind === 'session' ? global.sessionStorage : global.localStorage;
            if (store && typeof store.getItem === 'function') {
                return store;
            }
        } catch (_) {
            // 隐私模式下 localStorage 可能直接抛错
        }
        return null;
    }

    function safeReadJson(storage, key) {
        if (!storage) {
            return null;
        }
        try {
            const raw = storage.getItem(key);
            return raw ? JSON.parse(raw) : null;
        } catch (_) {
            return null;
        }
    }

    function getProviderConfig(providerId) {
        return PROVIDERS[providerId] || PROVIDERS.deepseek;
    }

    function getConfig() {
        const saved = safeReadJson(getStorage('local'), CONFIG_KEY) || {};
        const provider = PROVIDERS[saved.provider] ? saved.provider : 'deepseek';
        const defaults = getProviderConfig(provider);
        return {
            provider,
            model: typeof saved.model === 'string' && saved.model ? saved.model : defaults.model,
            baseUrl: typeof saved.baseUrl === 'string' && saved.baseUrl ? saved.baseUrl : defaults.baseUrl,
            extraInstruction: typeof saved.extraInstruction === 'string' ? saved.extraInstruction : '',
            rememberKey: saved.rememberKey === true
        };
    }

    function setConfig(patch) {
        const current = getConfig();
        const next = Object.assign({}, current, patch && typeof patch === 'object' ? patch : {});
        next.provider = PROVIDERS[next.provider] ? next.provider : 'deepseek';
        const storage = getStorage('local');
        if (storage) {
            try {
                storage.setItem(CONFIG_KEY, JSON.stringify({
                    provider: next.provider,
                    model: next.model,
                    baseUrl: next.baseUrl,
                    extraInstruction: next.extraInstruction,
                    rememberKey: next.rememberKey === true
                }));
            } catch (_) {
                // 忽略写入失败（隐私模式 / 配额满）
            }
        }
        return next;
    }

    function getApiKey(providerId) {
        const provider = PROVIDERS[providerId] ? providerId : 'deepseek';
        const key = `${KEY_PREFIX}${provider}`;
        const session = getStorage('session');
        const local = getStorage('local');
        try {
            const fromSession = session && session.getItem(key);
            if (fromSession) {
                return {
                    key: fromSession,
                    remember: Boolean(local && local.getItem(key))
                };
            }
            return { key: (local && local.getItem(key)) || '', remember: Boolean(local && local.getItem(key)) };
        } catch (_) {
            return { key: '', remember: false };
        }
    }

    function setApiKey(providerId, apiKey, remember) {
        const provider = PROVIDERS[providerId] ? providerId : 'deepseek';
        const key = `${KEY_PREFIX}${provider}`;
        const value = String(apiKey || '');
        const session = getStorage('session');
        const local = getStorage('local');
        try {
            if (session) {
                if (value) {
                    session.setItem(key, value);
                } else {
                    session.removeItem(key);
                }
            }
            if (local) {
                if (value && remember) {
                    local.setItem(key, value);
                } else {
                    local.removeItem(key);
                }
            }
        } catch (_) {
            // 忽略
        }
        return Boolean(value);
    }

    function clearApiKey(providerId) {
        const providerIds = providerId ? [providerId] : Object.keys(PROVIDERS);
        providerIds.forEach((provider) => setApiKey(provider, '', false));
        return true;
    }

    function buildAiError(message, extra) {
        const error = new Error(message);
        error.name = 'AiNotesError';
        if (extra && typeof extra === 'object') {
            Object.assign(error, extra);
        }
        return error;
    }

    /** 从模型返回的文本里抠出 JSON（兼容 ```json 围栏、前后解释性文字）。 */
    function parseJsonLoose(text) {
        let raw = String(text == null ? '' : text).replace(/^\uFEFF/, '').trim();
        if (!raw) {
            throw buildAiError('AI 返回了空内容', { code: 'EMPTY_RESPONSE' });
        }
        const fenced = raw.match(/```(?:json)?\s*([\s\S]*?)```/i);
        if (fenced && fenced[1]) {
            raw = fenced[1].trim();
        }
        try {
            return JSON.parse(raw);
        } catch (_) {
            const start = raw.indexOf('{');
            const end = raw.lastIndexOf('}');
            if (start >= 0 && end > start) {
                const sliced = raw.slice(start, end + 1);
                try {
                    return JSON.parse(sliced);
                } catch (error) {
                    throw buildAiError('AI 返回的内容不是合法 JSON，无法解析', {
                        code: 'INVALID_JSON',
                        snippet: raw.slice(0, 300)
                    });
                }
            }
            throw buildAiError('AI 返回的内容里没有找到 JSON 对象', {
                code: 'INVALID_JSON',
                snippet: raw.slice(0, 300)
            });
        }
    }

    function extractText(provider, data) {
        const kind = provider.kind;
        if (kind === 'openai') {
            const message = data && data.choices && data.choices[0] && data.choices[0].message;
            const content = message && message.content;
            if (Array.isArray(content)) {
                return content.map((part) => (typeof part === 'string' ? part : (part && part.text) || '')).join('');
            }
            return typeof content === 'string' ? content : '';
        }
        if (kind === 'gemini') {
            const candidate = data && data.candidates && data.candidates[0];
            const parts = (candidate && candidate.content && candidate.content.parts) || [];
            return parts.map((part) => (part && part.text) || '').join('');
        }
        if (kind === 'claude') {
            const blocks = (data && Array.isArray(data.content)) ? data.content : [];
            return blocks
                .filter((block) => block && (block.type === 'text' || typeof block.text === 'string'))
                .map((block) => block.text || '')
                .join('');
        }
        return '';
    }

    function extractUsage(provider, data) {
        if (!data) {
            return null;
        }
        if (provider.kind === 'openai') {
            return data.usage || null;
        }
        if (provider.kind === 'gemini') {
            return data.usageMetadata || null;
        }
        return data.usage || null;
    }

    function buildRequest(providerId, options) {
        const provider = getProviderConfig(providerId);
        const opts = options || {};
        const apiKey = String(opts.apiKey || '').trim();
        const model = String(opts.model || provider.model).trim();
        const baseUrl = trimSlash(opts.baseUrl || provider.baseUrl);
        const system = String(opts.system || '');
        const user = String(opts.user || '');
        const jsonMode = opts.jsonMode !== false && provider.supportsJsonMode;
        // 传 null 表示不发送 temperature：新版 OpenAI 推理模型只接受默认温度
        const temperature = opts.temperature === null ? null : (typeof opts.temperature === 'number' ? opts.temperature : 0.2);

        if (!apiKey) {
            throw buildAiError('请先填写 API Key', { code: 'MISSING_KEY' });
        }
        if (!model) {
            throw buildAiError('请先填写模型名', { code: 'MISSING_MODEL' });
        }

        if (provider.kind === 'openai') {
            const body = {
                model,
                messages: [
                    { role: 'system', content: system },
                    { role: 'user', content: user }
                ],
                stream: false
            };
            if (temperature !== null) {
                body.temperature = temperature;
            }
            if (jsonMode) {
                body.response_format = { type: 'json_object' };
            }
            return {
                provider,
                url: joinUrl(baseUrl, '/chat/completions'),
                init: {
                    method: 'POST',
                    headers: {
                        'Content-Type': 'application/json',
                        Authorization: `Bearer ${apiKey}`
                    },
                    body: JSON.stringify(body)
                }
            };
        }

        if (provider.kind === 'gemini') {
            const body = {
                systemInstruction: { parts: [{ text: system }] },
                contents: [{ role: 'user', parts: [{ text: user }] }],
                generationConfig: Object.assign(
                    { responseMimeType: jsonMode ? 'application/json' : 'text/plain' },
                    temperature !== null ? { temperature } : {}
                )
            };
            return {
                provider,
                url: `${joinUrl(baseUrl, `/models/${encodeURIComponent(model)}:generateContent`)}?key=${encodeURIComponent(apiKey)}`,
                init: {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify(body)
                }
            };
        }

        // Anthropic Claude
        const body = {
            model,
            max_tokens: 8192,
            system,
            messages: [{ role: 'user', content: user }]
        };
        if (temperature !== null) {
            body.temperature = temperature;
        }
        return {
            provider,
            url: joinUrl(baseUrl, '/messages'),
            init: {
                method: 'POST',
                headers: {
                    'content-type': 'application/json',
                    'x-api-key': apiKey,
                    'anthropic-version': '2023-06-01',
                    // 官方允许浏览器直连时必须显式声明，否则会被 CORS 预检拦下
                    'anthropic-dangerous-direct-browser-access': 'true'
                },
                body: JSON.stringify(body)
            }
        };
    }

    function describeHttpError(status) {
        switch (status) {
            case 400:
                return '请求被拒绝（400）：模型名或参数可能不被支持';
            case 401:
                return 'API Key 无效或已过期（401）';
            case 403:
                return '没有权限访问该模型（403）';
            case 404:
                return '接口或模型不存在（404），请检查模型名和 Base URL';
            case 413:
                return '笔记内容太长（413），可以先删减笔记再试';
            case 429:
                return '请求过于频繁或额度不足（429），请稍后再试';
            default:
                return status >= 500
                    ? `服务商暂时不可用（${status}），请稍后重试`
                    : `请求失败（${status}）`;
        }
    }

    function buildNetworkHint(error) {
        if (error && error.name === 'AbortError') {
            return '请求超时或已取消';
        }
        const message = String((error && error.message) || '');
        const isNetwork = error instanceof TypeError || /Failed to fetch|NetworkError|Load failed/i.test(message);
        if (!isNetwork) {
            return '';
        }
        return [
            '浏览器直连被拦截（网络或 CORS）：',
            '1) 确认当前通过 http/https 打开应用（file:// 下多数服务商会拒绝跨域请求）；',
            '2) 检查网络与代理；',
            '3) 若服务商不允许浏览器直连，可在「高级」里填自建代理的 Base URL；',
            '4) 仍然不行时，改用下面的「AI 文件桥接」（零 API）把笔记交给 AI 分析。'
        ].join('\n');
    }

    async function readErrorBody(response) {
        try {
            const text = await response.text();
            if (!text) {
                return '';
            }
            try {
                const parsed = JSON.parse(text);
                const detail = (parsed && parsed.error && (parsed.error.message || parsed.error.type))
                    || (parsed && parsed.message)
                    || (parsed && parsed.error)
                    || '';
                return typeof detail === 'string' ? detail : JSON.stringify(detail);
            } catch (_) {
                return text.slice(0, 400);
            }
        } catch (_) {
            return '';
        }
    }

    async function fetchJson(url, init, options) {
        const opts = options || {};
        const timeoutMs = Number(opts.timeoutMs) > 0 ? Number(opts.timeoutMs) : DEFAULT_TIMEOUT;
        const controller = typeof global.AbortController === 'function' ? new global.AbortController() : null;
        let timedOut = false;
        const timer = controller ? global.setTimeout(() => {
            timedOut = true;
            controller.abort();
        }, timeoutMs) : null;

        const externalSignal = opts.signal;
        const onExternalAbort = () => {
            try {
                controller && controller.abort();
            } catch (_) {
                // ignore
            }
        };
        if (externalSignal && typeof externalSignal.addEventListener === 'function') {
            externalSignal.addEventListener('abort', onExternalAbort);
        }

        const fetchImpl = typeof global.fetch === 'function'
            ? global.fetch
            : (typeof fetch === 'function' ? fetch : null);
        if (!fetchImpl) {
            throw buildAiError('当前环境不支持 fetch，无法直连 API', { code: 'NO_FETCH' });
        }

        try {
            const response = await fetchImpl(url, Object.assign({}, init, controller ? { signal: controller.signal } : {}));
            if (!response.ok) {
                const detail = await readErrorBody(response);
                const error = buildAiError(describeHttpError(response.status) + (detail ? `：${detail}` : ''), {
                    code: 'HTTP_ERROR',
                    status: response.status,
                    detail
                });
                throw error;
            }
            const text = await response.text();
            try {
                return JSON.parse(text);
            } catch (_) {
                throw buildAiError('服务商返回的不是合法 JSON', { code: 'INVALID_RESPONSE', snippet: text.slice(0, 300) });
            }
        } catch (error) {
            if (error && error.name === 'AiNotesError') {
                throw error;
            }
            const aborted = timedOut || (error && error.name === 'AbortError');
            const message = aborted
                ? (timedOut ? `请求超时（${Math.round(timeoutMs / 1000)} 秒）` : '请求已取消')
                : `网络请求失败：${(error && error.message) || '未知错误'}`;
            throw buildAiError(message, {
                code: aborted ? 'ABORTED' : 'NETWORK_ERROR',
                hint: buildNetworkHint(error)
            });
        } finally {
            if (timer) {
                global.clearTimeout(timer);
            }
            if (externalSignal && typeof externalSignal.removeEventListener === 'function') {
                externalSignal.removeEventListener('abort', onExternalAbort);
            }
        }
    }

    function buildPrompts(store, extraInstruction) {
        if (!store || typeof store.buildAiPrompt !== 'function' || typeof store.buildAiMarkdown !== 'function') {
            throw buildAiError('笔记存储不可用，无法生成分析上下文', { code: 'STORE_UNAVAILABLE' });
        }
        const schema = store.buildAiPrompt();
        const instruction = String(extraInstruction || '').trim().slice(0, MAX_EXTRA_INSTRUCTION);
        const system = [
            '你是雅思备考助手，负责分析学生的做题笔记。',
            '你只输出一个 JSON 对象，不要输出解释文字，不要使用 Markdown 代码围栏。',
            '',
            schema
        ].join('\n');

        let context = String(store.buildAiMarkdown() || '');
        // 去掉 Markdown 里重复的任务说明和文件桥接专用的「写回方式」，省 token
        context = context
            .replace(/## 给 AI 的任务[\s\S]*?(?=## 笔记数据)/, '')
            .replace(/## 写回方式[\s\S]*$/m, '')
            .trim();
        const userParts = [context];
        if (instruction) {
            userParts.push(`补充要求：${instruction}`);
        }
        userParts.push('请直接输出符合 IeltsAiReviewV1 的 JSON（只输出 JSON 对象本身）。');
        let user = userParts.join('\n\n');
        if (user.length > MAX_PROMPT_CHARS) {
            user = `${user.slice(0, MAX_PROMPT_CHARS)}\n\n（笔记过长已截断，请基于已有内容分析）`;
        }
        return { system, user };
    }

    /**
     * 直接调用服务商接口分析全部笔记。
     * @returns {Promise<{ok:boolean, added:number, summary:string, model:string, provider:string, review:object, usage:object|null}>}
     */
    async function analyze(options) {
        const opts = options || {};
        const providerId = PROVIDERS[opts.provider] ? opts.provider : 'deepseek';
        const provider = getProviderConfig(providerId);
        const store = opts.store;
        const config = getConfig();
        const apiKey = String(opts.apiKey || '').trim();
        const model = String(opts.model || config.model || provider.model).trim();
        const baseUrl = String(opts.baseUrl || config.baseUrl || provider.baseUrl).trim();
        const extraInstruction = opts.extraInstruction != null ? opts.extraInstruction : config.extraInstruction;

        const { system, user } = buildPrompts(store, extraInstruction);
        const request = buildRequest(providerId, {
            apiKey,
            model,
            baseUrl,
            system,
            user,
            jsonMode: true
        });

        if (typeof opts.onProgress === 'function') {
            opts.onProgress({ stage: 'requesting', provider: providerId, model });
        }

        let data;
        try {
            data = await fetchJson(request.url, request.init, {
                timeoutMs: opts.timeoutMs,
                signal: opts.signal
            });
        } catch (error) {
            // 部分兼容接口不支持 response_format，自动降级重试一次
            if (error && error.status === 400 && provider.kind === 'openai' && provider.supportsJsonMode) {
                // 部分模型不支持 response_format / 自定义 temperature，用最小参数再试一次
                const fallback = buildRequest(providerId, {
                    apiKey, model, baseUrl, system, user, jsonMode: false, temperature: null
                });
                data = await fetchJson(fallback.url, fallback.init, {
                    timeoutMs: opts.timeoutMs,
                    signal: opts.signal
                });
            } else {
                throw error;
            }
        }

        const text = extractText(provider, data);
        const payload = parseJsonLoose(text);

        if (!store || typeof store.ingestAiReview !== 'function') {
            throw buildAiError('笔记存储不可用，无法写回分析结果', { code: 'STORE_UNAVAILABLE' });
        }

        // 补上模型名与时间，方便审核列表里溯源
        if (!payload.schemaVersion) {
            payload.schemaVersion = 'IeltsAiReviewV1';
        }
        if (!payload.generatedAt) {
            payload.generatedAt = new Date().toISOString();
        }
        if (!payload.model) {
            payload.model = `${provider.label} · ${model}`;
        }

        const result = store.ingestAiReview(payload, { model: payload.model });
        if (!result.ok) {
            throw buildAiError(
                `AI 结果校验失败：${(result.errors || []).join('；') || '格式不符'}`,
                { code: 'VALIDATION_FAILED', errors: result.errors || [] }
            );
        }

        if (typeof opts.onProgress === 'function') {
            opts.onProgress({ stage: 'done', added: result.added });
        }

        return {
            ok: true,
            added: result.added,
            summary: result.summary || '',
            model: payload.model,
            provider: providerId,
            review: result.review,
            usage: extractUsage(provider, data)
        };
    }

    /**
     * 拉取模型列表（用于模型下拉建议）。
     * 失败不抛给调用方前会尽量给出可读原因，由 UI 决定如何展示。
     */
    async function listModels(options) {
        const opts = options || {};
        const providerId = PROVIDERS[opts.provider] ? opts.provider : 'deepseek';
        const provider = getProviderConfig(providerId);
        const apiKey = String(opts.apiKey || '').trim();
        const baseUrl = trimSlash(opts.baseUrl || getConfig().baseUrl || provider.baseUrl);

        if (!apiKey) {
            throw buildAiError('请先填写 API Key', { code: 'MISSING_KEY' });
        }

        let url;
        let init;
        if (provider.kind === 'openai') {
            url = joinUrl(baseUrl, '/models');
            init = { method: 'GET', headers: { Authorization: `Bearer ${apiKey}` } };
        } else if (provider.kind === 'gemini') {
            url = `${joinUrl(baseUrl, '/models')}?key=${encodeURIComponent(apiKey)}&pageSize=200`;
            init = { method: 'GET' };
        } else {
            url = joinUrl(baseUrl, '/models?limit=100');
            init = {
                method: 'GET',
                headers: {
                    'x-api-key': apiKey,
                    'anthropic-version': '2023-06-01',
                    'anthropic-dangerous-direct-browser-access': 'true'
                }
            };
        }

        const data = await fetchJson(url, init, { timeoutMs: 30000, signal: opts.signal });
        let list = [];
        if (provider.kind === 'gemini') {
            list = (data.models || [])
                .filter((item) => !item.supportedGenerationMethods
                    || item.supportedGenerationMethods.indexOf('generateContent') >= 0)
                .map((item) => String(item.name || '').replace(/^models\//, ''))
                .filter(Boolean);
        } else if (provider.kind === 'claude') {
            list = (data.data || []).map((item) => item.id).filter(Boolean);
        } else {
            list = (data.data || []).map((item) => item.id).filter(Boolean);
        }

        // 只保留看起来能聊天的模型，避免下拉里全是 embedding / tts
        const chatLike = list.filter((id) => !/(embed|tts|whisper|dall-e|moderation|image|audio|rerank|transcribe)/i.test(id));
        return chatLike.length ? chatLike : list;
    }

    const api = {
        PROVIDERS,
        CONFIG_KEY,
        MAX_PROMPT_CHARS,
        getConfig,
        setConfig,
        getApiKey,
        setApiKey,
        clearApiKey,
        analyze,
        listModels,
        buildRequest,
        buildPrompts,
        parseJsonLoose,
        extractText,
        __internal: { buildNetworkHint, describeHttpError, joinUrl }
    };

    global.AiNotesClient = api;
    if (typeof module !== 'undefined' && module.exports) {
        module.exports = api;
    }
})(typeof window !== 'undefined' ? window : globalThis);
