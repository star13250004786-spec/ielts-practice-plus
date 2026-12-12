#!/usr/bin/env node
/**
 * E2E：笔记中心 · AI 直连分析
 *
 * 覆盖：
 * 1. 面板渲染与四家服务商切换（模型/地址默认值联动）；
 * 2. 填 Key 后点「开始分析」，浏览器直接请求服务商并解析结果（用 route mock 代替真实接口）；
 * 3. 分析结果进入待审核收件箱，接受后写回笔记；
 * 4. 「清除 Key」会移除本机保存的 Key；
 * 5. 零 API 的「文件桥接」入口仍然存在（不能因为加了 API 就删掉原能力）。
 *
 * 前置：仓库根目录启动静态服务器，例如
 *   python3 -m http.server 8123
 * 运行：
 *   cd developer && node tests/e2e/notes_ai_api_flow.mjs
 */
import { chromium } from 'playwright';

const BASE_URL = process.env.BASE_URL || 'http://127.0.0.1:8123';
const TIMEOUT = 20000;

const failures = [];
const errors = [];

function assert(condition, message) {
    if (condition) {
        console.log(`  ✓ ${message}`);
        return;
    }
    failures.push(message);
    console.error(`  ✗ ${message}`);
}

const browser = await chromium.launch();
const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
const page = await context.newPage();
page.on('console', (message) => {
    if (message.type() === 'error') {
        errors.push(message.text());
    }
});
page.on('pageerror', (error) => errors.push(error.message));

let capturedRequest = null;

try {
    console.log('[notes-ai-e2e] 打开首页并准备笔记数据');
    await page.goto(`${BASE_URL}/index.html`, { waitUntil: 'domcontentloaded' });
    const license = page.getByRole('button', { name: '我已了解' });
    if (await license.count()) {
        await license.first().click();
    }
    await page.evaluate(() => {
        localStorage.removeItem('ielts_annotations_v1');
        localStorage.removeItem('ielts_ai_config_v1');
        localStorage.removeItem('ielts_ai_key_openai');
        localStorage.removeItem('ielts_ai_key_deepseek');
        sessionStorage.clear();
    });
    await page.waitForFunction(() => typeof window.getAnnotationStore === 'function', { timeout: TIMEOUT });
    const noteIds = await page.evaluate(() => {
        const store = window.getAnnotationStore();
        const first = store.upsertNote({
            examId: 'p1-high-01',
            examTitle: 'A Brief History of Tea',
            questionNumber: 5,
            content: '段落标题题先概括段落功能，再对照 headings。',
            tags: '主旨题, 同义替换'
        });
        const second = store.upsertNote({
            examId: 'p2-medium-02',
            examTitle: 'Urban Farming',
            content: '判断题注意 no more than 这类限定词。',
            tags: '判断题'
        });
        return [first.id, second.id];
    });

    console.log('[notes-ai-e2e] 进入笔记中心');
    await page.click('.nav-btn[data-view="more"]');
    await page.click('[data-action="open-notes"]');
    await page.waitForSelector('.notes-ai-api-panel', { timeout: TIMEOUT });
    await page.waitForTimeout(500);
    assert(await page.locator('.notes-ai-api-panel').isVisible(), 'AI 直连面板已渲染');

    const providerOptions = await page.locator('[data-notes-role="ai-provider"] option').allTextContents();
    assert(
        providerOptions.join('|').includes('DeepSeek')
        && providerOptions.join('|').includes('ChatGPT')
        && providerOptions.join('|').includes('Gemini')
        && providerOptions.join('|').includes('Claude'),
        '服务商下拉包含 DeepSeek / ChatGPT / Gemini / Claude'
    );

    console.log('[notes-ai-e2e] 服务商切换联动默认模型');
    await page.selectOption('[data-notes-role="ai-provider"]', 'claude');
    await page.waitForTimeout(200);
    const claudeModel = await page.inputValue('[data-notes-role="ai-model"]');
    const claudeBase = await page.inputValue('[data-notes-role="ai-base"]');
    assert(claudeModel.startsWith('claude-'), `切到 Claude 后默认模型为 ${claudeModel}`);
    assert(claudeBase.includes('api.anthropic.com'), '切到 Claude 后默认 Base URL 正确');

    await page.selectOption('[data-notes-role="ai-provider"]', 'deepseek');
    await page.waitForTimeout(200);
    const deepseekModel = await page.inputValue('[data-notes-role="ai-model"]');
    assert(deepseekModel.startsWith('deepseek'), `切回 DeepSeek 默认模型为 ${deepseekModel}`);

    console.log('[notes-ai-e2e] 模拟服务商返回，走完整分析流程');
    const review = {
        schemaVersion: 'IeltsAiReviewV1',
        generatedAt: new Date().toISOString(),
        model: 'deepseek-v4-flash',
        summary: '定位与同义替换是主要薄弱点，建议先练段落功能概括。',
        suggestions: [
            { id: 'sug_1', action: 'annotate', noteId: noteIds[0], analysis: '这条抓到了段落功能，下次补一句排除理由。' },
            { id: 'sug_2', action: 'tag', noteId: noteIds[1], tags: ['判断题', '限定词'] }
        ]
    };
    await page.route('**/chat/completions', async (route) => {
        capturedRequest = {
            url: route.request().url(),
            headers: route.request().headers(),
            body: route.request().postDataJSON()
        };
        await route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify({
                choices: [{ message: { content: '```json\n' + JSON.stringify(review) + '\n```' } }],
                usage: { total_tokens: 1234 }
            })
        });
    });

    await page.fill('[data-notes-role="ai-key"]', 'sk-test-deepseek');
    await page.fill('[data-notes-role="ai-extra"]', '重点看判断题');
    await page.click('[data-notes-action="run-ai-api"]');
    await page.waitForFunction(
        () => {
            const el = document.querySelector('[data-notes-role="ai-api-status"]');
            return el && /已生成|失败|错误/.test(el.innerText);
        },
        { timeout: TIMEOUT }
    );
    const statusText = await page.locator('[data-notes-role="ai-api-status"]').innerText();
    assert(/已生成 2 条建议/.test(statusText), `分析成功提示正确：${statusText.split('\n')[0]}`);

    assert(Boolean(capturedRequest), '浏览器确实发出了服务商请求');
    assert(capturedRequest.url.includes('api.deepseek.com'), '请求打到 DeepSeek 官方地址');
    assert(capturedRequest.headers.authorization === 'Bearer sk-test-deepseek', '请求带上 Authorization: Bearer');
    const promptText = JSON.stringify(capturedRequest.body);
    assert(promptText.includes('段落标题题先概括段落功能'), '提示词包含笔记内容');
    assert(promptText.includes('重点看判断题'), '提示词包含补充要求');
    assert(capturedRequest.body.response_format && capturedRequest.body.response_format.type === 'json_object',
        '默认要求服务商返回 JSON');

    const inboxCount = await page.locator('.notes-ai-suggestion').count();
    assert(inboxCount === 2, `待审核收件箱有 2 条建议（实际 ${inboxCount}）`);

    console.log('[notes-ai-e2e] 接受一条建议并写回笔记');
    await page.locator('.notes-ai-suggestion', { hasText: '排除理由' }).locator('button[data-decision="accept"]').click();
    await page.waitForTimeout(600);
    const analysis = await page.evaluate((noteId) => {
        const note = window.getAnnotationStore().getNote(noteId);
        return note && note.ai && note.ai.analysis;
    }, noteIds[0]);
    assert(Boolean(analysis && analysis.includes('排除理由')), '接受后 AI 批注写回了笔记');

    console.log('[notes-ai-e2e] 清除 Key');
    await page.click('[data-notes-action="clear-ai-key"]');
    await page.waitForTimeout(300);
    const keyState = await page.evaluate(() => ({
        session: sessionStorage.getItem('ielts_ai_key_deepseek'),
        local: localStorage.getItem('ielts_ai_key_deepseek'),
        input: document.querySelector('[data-notes-role="ai-key"]').value
    }));
    assert(!keyState.session && !keyState.local, '清除后本地不再保存 Key');
    assert(keyState.input === '', '清除后输入框为空');

    console.log('[notes-ai-e2e] 零 API 文件桥接仍然可用');
    const bridgeButtons = await page.locator('[data-notes-action="connect-dir"], [data-notes-action="read-ai"], [data-notes-action="import-ai"], [data-notes-action="copy-prompt"]').count();
    assert(bridgeButtons >= 4, '文件桥接的授权/读取/导入/复制提示词入口仍然存在');
    const bridgeHeader = await page.locator('.notes-ai-panel').nth(1).innerText();
    assert(bridgeHeader.includes('零 API'), '文件桥接面板明确标注「零 API」');
} catch (error) {
    failures.push(`执行异常：${error && error.message ? error.message : error}`);
    console.error(error);
} finally {
    await browser.close();
}

const severeErrors = errors.filter((message) => !/favicon|404 \(File not found\)|Failed to load resource/i.test(message));
if (severeErrors.length) {
    console.error('[notes-ai-e2e] 控制台错误：');
    severeErrors.forEach((message) => console.error(`  - ${message}`));
}

if (failures.length) {
    console.error(`\n[notes-ai-e2e] 失败 ${failures.length} 项：`);
    failures.forEach((message) => console.error(`  - ${message}`));
    process.exit(1);
}

console.log('\n[notes-ai-e2e] 全部通过');
