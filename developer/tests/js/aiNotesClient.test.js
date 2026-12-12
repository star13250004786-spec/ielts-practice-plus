#!/usr/bin/env node
/**
 * AiNotesClient 单元测试（零依赖，node 直接运行）
 *
 * 覆盖：
 * - 四家服务商的请求构造（URL / Header / Body）；
 * - 响应文本提取与宽松 JSON 解析；
 * - analyze() 端到端（mock fetch）后写回 AnnotationStore 待审核收件箱；
 * - 模型列表解析；
 * - API Key 的 sessionStorage / localStorage 存放策略；
 * - 常见 HTTP 错误可读化。
 *
 * 运行：
 *   cd developer && node tests/js/aiNotesClient.test.js
 */
import fs from 'fs';
import path from 'path';
import vm from 'vm';
import assert from 'assert';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const repoRoot = path.resolve(__dirname, '..', '..', '..');

const results = [];

function record(name, passed, detail) {
    results.push({ name, passed, detail, timestamp: new Date().toISOString() });
    if (!passed) {
        console.error(`✗ ${name}`, detail || '');
    }
}

function createStorage() {
    const map = new Map();
    return {
        getItem(key) {
            return map.has(key) ? map.get(key) : null;
        },
        setItem(key, value) {
            map.set(key, String(value));
        },
        removeItem(key) {
            map.delete(key);
        },
        _map: map
    };
}

function loadClient() {
    const localStorage = createStorage();
    const sessionStorage = createStorage();
    const sandbox = {
        console: { log() {}, warn() {}, error() {} },
        setTimeout,
        clearTimeout,
        Date,
        JSON,
        Math,
        String,
        Number,
        Array,
        Object,
        Set,
        Map,
        Error,
        Promise,
        AbortController,
        localStorage,
        sessionStorage
    };
    sandbox.globalThis = sandbox;
    sandbox.window = sandbox;
    const context = vm.createContext(sandbox);
    const source = fs.readFileSync(path.join(repoRoot, 'js', 'services', 'aiNotesClient.js'), 'utf8');
    vm.runInContext(source, context, { filename: 'aiNotesClient.js' });
    return { client: sandbox.AiNotesClient, localStorage, sessionStorage, sandbox };
}

function loadStore() {
    const source = fs.readFileSync(path.join(repoRoot, 'js', 'core', 'annotationStore.js'), 'utf8');
    const storage = createStorage();
    let uuid = 0;
    const context = vm.createContext({
        console: { log() {}, warn() {}, error() {} },
        localStorage: storage,
        crypto: {
            randomUUID() {
                uuid += 1;
                return `00000000-0000-4000-8000-${String(uuid).padStart(12, '0')}`;
            }
        },
        Blob: class Blob {
            constructor(parts) {
                this.parts = parts;
            }
        },
        Date,
        JSON,
        Math,
        String,
        Number,
        Array,
        Object,
        Set,
        Map,
        Error
    });
    vm.runInContext(source, context, { filename: 'annotationStore.js' });
    return new context.AnnotationStore();
}

function makeStoreWithNotes() {
    const store = loadStore();
    store.upsertNote({
        examId: 'p1-high-01',
        examTitle: 'A Brief History of Tea',
        questionNumber: 5,
        content: '段落标题题先概括段落功能，再对照 headings。',
        tags: '主旨题, 同义替换'
    });
    store.upsertNote({
        examId: 'p2-medium-02',
        examTitle: 'Urban Farming',
        content: '判断题不要只看关键词，注意 no more than 这类限定。',
        tags: '判断题'
    });
    return store;
}

function mockFetch(responses) {
    const calls = [];
    const queue = responses.slice();
    const fetchImpl = async (url, init) => {
        calls.push({ url, init });
        const next = queue.shift();
        if (!next) {
            throw new Error('unexpected fetch call');
        }
        if (next.error) {
            throw next.error;
        }
        return {
            ok: next.status ? next.status >= 200 && next.status < 300 : true,
            status: next.status || 200,
            text: async () => next.body
        };
    };
    return { fetchImpl, calls };
}

/* ---------------- 请求构造 ---------------- */

function testBuildRequestForEachProvider() {
    const { client } = loadClient();
    const system = 'system prompt';
    const user = 'user prompt';

    const deepseek = client.buildRequest('deepseek', {
        apiKey: 'sk-deepseek',
        model: 'deepseek-v4-flash',
        system,
        user
    });
    const deepseekBody = JSON.parse(deepseek.init.body);
    assert.strictEqual(deepseek.url, 'https://api.deepseek.com/chat/completions');
    assert.strictEqual(deepseek.init.headers.Authorization, 'Bearer sk-deepseek');
    assert.strictEqual(deepseekBody.model, 'deepseek-v4-flash');
    assert.strictEqual(deepseekBody.messages[0].content, system);
    assert.strictEqual(deepseekBody.messages[1].content, user);
    assert.deepStrictEqual(deepseekBody.response_format, { type: 'json_object' });

    const openai = client.buildRequest('openai', { apiKey: 'sk-openai', model: 'gpt-5-mini', system, user });
    assert.strictEqual(openai.url, 'https://api.openai.com/v1/chat/completions');
    assert.strictEqual(JSON.parse(openai.init.body).model, 'gpt-5-mini');

    const gemini = client.buildRequest('gemini', { apiKey: 'AIza-key', model: 'gemini-3-flash-preview', system, user });
    const geminiBody = JSON.parse(gemini.init.body);
    assert(gemini.url.startsWith('https://generativelanguage.googleapis.com/v1beta/models/gemini-3-flash-preview:generateContent?key=AIza-key'), gemini.url);
    assert.strictEqual(geminiBody.systemInstruction.parts[0].text, system);
    assert.strictEqual(geminiBody.contents[0].parts[0].text, user);
    assert.strictEqual(geminiBody.generationConfig.responseMimeType, 'application/json');

    const claude = client.buildRequest('claude', { apiKey: 'sk-ant-key', model: 'claude-sonnet-4-5', system, user });
    const claudeBody = JSON.parse(claude.init.body);
    assert.strictEqual(claude.url, 'https://api.anthropic.com/v1/messages');
    assert.strictEqual(claude.init.headers['x-api-key'], 'sk-ant-key');
    assert.strictEqual(claude.init.headers['anthropic-version'], '2023-06-01');
    assert.strictEqual(claude.init.headers['anthropic-dangerous-direct-browser-access'], 'true');
    assert.strictEqual(claudeBody.system, system);
    assert.strictEqual(claudeBody.messages[0].content, user);

    record('四家服务商的请求构造正确', true);
}

function testCustomBaseUrlJoin() {
    const { client } = loadClient();
    const request = client.buildRequest('openai', {
        apiKey: 'k',
        model: 'm',
        baseUrl: 'https://proxy.example.com/openai/',
        system: 's',
        user: 'u'
    });
    assert.strictEqual(request.url, 'https://proxy.example.com/openai/chat/completions');
    record('自定义 Base URL 拼接正确', true);
}

function testMissingKeyRejected() {
    const { client } = loadClient();
    let caught = null;
    try {
        client.buildRequest('deepseek', { apiKey: '', model: 'm', system: 's', user: 'u' });
    } catch (error) {
        caught = error;
    }
    assert(caught && caught.code === 'MISSING_KEY', '缺少 Key 时应当拒绝');
    record('缺少 API Key 时拒绝请求', true);
}

/* ---------------- 解析 ---------------- */

function testParseJsonLoose() {
    const { client } = loadClient();
    const payload = { schemaVersion: 'IeltsAiReviewV1', suggestions: [] };
    assert.deepStrictEqual(client.parseJsonLoose(JSON.stringify(payload)), payload);
    assert.deepStrictEqual(client.parseJsonLoose('```json\n' + JSON.stringify(payload) + '\n```'), payload);
    assert.deepStrictEqual(client.parseJsonLoose(`好的，结果如下：\n${JSON.stringify(payload)}\n以上。`), payload);

    let caught = null;
    try {
        client.parseJsonLoose('抱歉，我无法完成');
    } catch (error) {
        caught = error;
    }
    assert(caught && caught.code === 'INVALID_JSON', '非 JSON 应抛出可读错误');
    record('宽松 JSON 解析兼容代码围栏与前后说明', true);
}

function testExtractTextForEachProvider() {
    const { client } = loadClient();
    assert.strictEqual(
        client.extractText(client.PROVIDERS.openai, { choices: [{ message: { content: 'hello' } }] }),
        'hello'
    );
    assert.strictEqual(
        client.extractText(client.PROVIDERS.gemini, { candidates: [{ content: { parts: [{ text: 'a' }, { text: 'b' }] } }] }),
        'ab'
    );
    assert.strictEqual(
        client.extractText(client.PROVIDERS.claude, { content: [{ type: 'text', text: 'x' }, { type: 'tool_use' }] }),
        'x'
    );
    record('各家返回体的文本提取正确', true);
}

/* ---------------- 端到端 analyze ---------------- */

async function testAnalyzeDeepSeekIngestsSuggestions() {
    const { client, sandbox } = loadClient();
    const store = makeStoreWithNotes();
    const notes = store.load().notes;
    const review = {
        schemaVersion: 'IeltsAiReviewV1',
        summary: '定位与同义替换是主要薄弱点。',
        suggestions: [
            { id: 'sug_1', action: 'annotate', noteId: notes[0].id, analysis: '先概括段落功能，再对照 headings。' },
            { id: 'sug_2', action: 'tag', noteId: notes[1].id, tags: ['判断题', '限定词'] }
        ]
    };
    const { fetchImpl, calls } = mockFetch([
        { body: JSON.stringify({ choices: [{ message: { content: '```json\n' + JSON.stringify(review) + '\n```' } }], usage: { total_tokens: 100 } }) }
    ]);
    sandbox.fetch = fetchImpl;

    const result = await client.analyze({
        store,
        provider: 'deepseek',
        apiKey: 'sk-test',
        model: 'deepseek-v4-flash',
        extraInstruction: '重点关注判断题'
    });

    assert.strictEqual(calls.length, 1);
    const body = JSON.parse(calls[0].init.body);
    assert.strictEqual(body.model, 'deepseek-v4-flash');
    assert(body.messages[1].content.includes('重点关注判断题'), '补充要求应进入提示词');
    assert(body.messages[1].content.includes(notes[0].content), '笔记内容应进入提示词');

    assert.strictEqual(result.ok, true);
    assert.strictEqual(result.added, 2);
    assert.strictEqual(result.summary, review.summary);
    assert.strictEqual(store.listAiInbox('pending').length, 2);
    record('analyze（DeepSeek）把建议写入待审核收件箱', true);
}

async function testAnalyzeClaudeAndGemini() {
    const claudeClient = loadClient();
    const store = makeStoreWithNotes();
    const noteId = store.load().notes[0].id;
    const review = {
        summary: '整体不错。',
        suggestions: [{ id: 'sug_1', action: 'annotate', noteId, analysis: '补一句排除理由。' }]
    };
    const claudeMock = mockFetch([
        { body: JSON.stringify({ content: [{ type: 'text', text: JSON.stringify(review) }], usage: { input_tokens: 10 } }) }
    ]);
    claudeClient.sandbox.fetch = claudeMock.fetchImpl;
    const claudeResult = await claudeClient.client.analyze({
        store,
        provider: 'claude',
        apiKey: 'sk-ant',
        model: 'claude-sonnet-4-5'
    });
    assert.strictEqual(claudeResult.added, 1);
    const claudeBody = JSON.parse(claudeMock.calls[0].init.body);
    assert.strictEqual(claudeBody.max_tokens, 8192);
    assert(claudeMock.calls[0].url.includes('/messages'));

    const geminiClient = loadClient();
    const geminiStore = makeStoreWithNotes();
    const geminiNote = geminiStore.load().notes[1].id;
    const geminiMock = mockFetch([
        { body: JSON.stringify({ candidates: [{ content: { parts: [{ text: JSON.stringify({ suggestions: [{ id: 'g1', action: 'tag', noteId: geminiNote, tags: ['判断题'] }] }) }] } }] }) }
    ]);
    geminiClient.sandbox.fetch = geminiMock.fetchImpl;
    const geminiResult = await geminiClient.client.analyze({
        store: geminiStore,
        provider: 'gemini',
        apiKey: 'AIza',
        model: 'gemini-3-flash-preview'
    });
    assert.strictEqual(geminiResult.added, 1);
    assert(geminiMock.calls[0].url.includes('generateContent'));
    record('analyze（Claude / Gemini）可用', true);
}

async function testAnalyzeRetriesWithoutJsonModeOn400() {
    const { client, sandbox } = loadClient();
    const store = makeStoreWithNotes();
    const noteId = store.load().notes[0].id;
    const review = { suggestions: [{ id: 's1', action: 'annotate', noteId, analysis: 'ok' }] };
    const { fetchImpl, calls } = mockFetch([
        { status: 400, body: JSON.stringify({ error: { message: 'response_format is not supported' } }) },
        { body: JSON.stringify({ choices: [{ message: { content: JSON.stringify(review) } }] }) }
    ]);
    sandbox.fetch = fetchImpl;
    const result = await client.analyze({
        store,
        provider: 'openai',
        apiKey: 'sk',
        model: 'gpt-5-mini'
    });
    assert.strictEqual(calls.length, 2, '应当自动降级重试一次');
    const retryBody = JSON.parse(calls[1].init.body);
    assert.strictEqual(retryBody.response_format, undefined);
    assert.strictEqual(retryBody.temperature, undefined, '降级重试不再发送 temperature');
    assert.strictEqual(result.added, 1);
    record('不支持的 response_format 会自动降级重试', true);
}

async function testAnalyzeValidationFailure() {
    const { client, sandbox } = loadClient();
    const store = makeStoreWithNotes();
    const { fetchImpl } = mockFetch([
        { body: JSON.stringify({ choices: [{ message: { content: JSON.stringify({ suggestions: [{ action: 'annotate' }] }) } }] }) }
    ]);
    sandbox.fetch = fetchImpl;
    let caught = null;
    try {
        await client.analyze({ store, provider: 'deepseek', apiKey: 'k', model: 'm' });
    } catch (error) {
        caught = error;
    }
    assert(caught && caught.code === 'VALIDATION_FAILED', '不合格的建议应被拦下');
    assert.strictEqual(store.listAiInbox('pending').length, 0);
    record('不合格的 AI 结果不会进入收件箱', true);
}

async function testHttpErrorMapping() {
    const { client, sandbox } = loadClient();
    const store = makeStoreWithNotes();
    const { fetchImpl } = mockFetch([
        { status: 401, body: JSON.stringify({ error: { message: 'Incorrect API key provided' } }) }
    ]);
    sandbox.fetch = fetchImpl;
    let caught = null;
    try {
        await client.analyze({ store, provider: 'openai', apiKey: 'bad', model: 'gpt-5-mini' });
    } catch (error) {
        caught = error;
    }
    assert(caught && caught.status === 401, '401 应透出状态码');
    assert(/API Key 无效/.test(caught.message), caught && caught.message);
    assert(/Incorrect API key/.test(caught.message), '应带服务商原始错误信息');
    record('HTTP 错误转换成可读提示', true);
}

async function testNetworkErrorHint() {
    const { client, sandbox } = loadClient();
    const store = makeStoreWithNotes();
    const { fetchImpl } = mockFetch([{ error: new TypeError('Failed to fetch') }]);
    sandbox.fetch = fetchImpl;
    let caught = null;
    try {
        await client.analyze({ store, provider: 'claude', apiKey: 'k', model: 'claude-sonnet-4-5' });
    } catch (error) {
        caught = error;
    }
    assert(caught && caught.code === 'NETWORK_ERROR', '网络错误应被识别');
    assert(/CORS|跨域/.test(caught.hint || ''), '网络错误应给出跨域/代理提示');
    record('浏览器跨域失败给出可操作的提示', true);
}

/* ---------------- 模型列表 ---------------- */

async function testListModels() {
    const { client, sandbox } = loadClient();
    const targets = [
        {
            provider: 'openai',
            body: { data: [{ id: 'gpt-5-mini' }, { id: 'text-embedding-3-small' }, { id: 'whisper-1' }] },
            expect: ['gpt-5-mini']
        },
        {
            provider: 'gemini',
            body: {
                models: [
                    { name: 'models/gemini-3-flash-preview', supportedGenerationMethods: ['generateContent'] },
                    { name: 'models/text-embedding-004', supportedGenerationMethods: ['embedContent'] }
                ]
            },
            expect: ['gemini-3-flash-preview']
        },
        {
            provider: 'claude',
            body: { data: [{ id: 'claude-sonnet-4-5' }, { id: 'claude-haiku-4-5' }] },
            expect: ['claude-sonnet-4-5', 'claude-haiku-4-5']
        }
    ];
    for (const target of targets) {
        const { fetchImpl } = mockFetch([{ body: JSON.stringify(target.body) }]);
        sandbox.fetch = fetchImpl;
        const list = await client.listModels({ provider: target.provider, apiKey: 'k' });
        assert.deepStrictEqual(list, target.expect, `${target.provider} 模型列表解析错误：${JSON.stringify(list)}`);
    }
    record('模型列表解析（OpenAI / Gemini / Claude）正确', true);
}

/* ---------------- Key 存储 ---------------- */

function testKeyStoragePolicy() {
    const { client, localStorage, sessionStorage } = loadClient();
    client.setApiKey('openai', 'sk-secret', false);
    assert.strictEqual(sessionStorage.getItem('ielts_ai_key_openai'), 'sk-secret');
    assert.strictEqual(localStorage.getItem('ielts_ai_key_openai'), null, '未勾选记住时不应写入 localStorage');
    const sessionOnly = client.getApiKey('openai');
    assert.strictEqual(sessionOnly.key, 'sk-secret');
    assert.strictEqual(sessionOnly.remember, false);

    client.setApiKey('openai', 'sk-secret', true);
    assert.strictEqual(localStorage.getItem('ielts_ai_key_openai'), 'sk-secret', '勾选记住后写入 localStorage');
    const remembered = client.getApiKey('openai');
    assert.strictEqual(remembered.key, 'sk-secret');
    assert.strictEqual(remembered.remember, true);

    client.clearApiKey('openai');
    assert.strictEqual(client.getApiKey('openai').key, '', '清除后不再返回 Key');

    client.setConfig({ provider: 'claude', model: 'claude-haiku-4-5', rememberKey: true });
    const config = client.getConfig();
    assert.strictEqual(config.provider, 'claude');
    assert.strictEqual(config.model, 'claude-haiku-4-5');
    assert(!JSON.stringify(config).includes('sk-'), '配置文件不应包含 Key');
    record('API Key 默认只进 sessionStorage，勾选后才持久化', true);
}

/* ---------------- 运行 ---------------- */

async function run() {
    testBuildRequestForEachProvider();
    testCustomBaseUrlJoin();
    testMissingKeyRejected();
    testParseJsonLoose();
    testExtractTextForEachProvider();
    testKeyStoragePolicy();
    await testAnalyzeDeepSeekIngestsSuggestions();
    await testAnalyzeClaudeAndGemini();
    await testAnalyzeRetriesWithoutJsonModeOn400();
    await testAnalyzeValidationFailure();
    await testHttpErrorMapping();
    await testNetworkErrorHint();
    await testListModels();

    const failed = results.filter((item) => !item.passed);
    // 进度走 stderr，stdout 只留 JSON，方便 CI 直接解析
    console.error(`[AiNotesClient] ${results.length - failed.length}/${results.length} 项通过`);
    if (failed.length) {
        console.log(JSON.stringify({
            status: 'fail',
            detail: failed.map((item) => item.name).join('；')
        }, null, 2));
        process.exit(1);
    }
    console.log(JSON.stringify({
        status: 'pass',
        detail: '四家服务商的请求构造、JSON 解析、analyze 写入审核收件箱、降级重试、错误提示、模型列表与 Key 存储策略均已覆盖'
    }, null, 2));
}

run().catch((error) => {
    console.error('[AiNotesClient] 测试执行失败:', error);
    console.log(JSON.stringify({
        status: 'fail',
        detail: error && error.stack ? error.stack : String(error)
    }, null, 2));
    process.exit(1);
});
