#!/usr/bin/env node
/**
 * E2E：练习笔记 → 提交 → 错题解析 → 原卷回顾还原笔记
 *
 * 前置：仓库根目录启动静态服务器，例如
 *   python3 -m http.server 8123
 * 运行：
 *   cd developer && node tests/e2e/notes_review_flow.mjs
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import { chromium } from 'playwright';

const BASE_URL = process.env.BASE_URL || 'http://127.0.0.1:8123';
const TIMEOUT = 25000;
const SCREENSHOT_DIR = process.env.SCREENSHOT_DIR || '';

async function screenshot(page, name) {
    if (!SCREENSHOT_DIR) {
        return;
    }
    await fs.mkdir(SCREENSHOT_DIR, { recursive: true });
    await page.screenshot({ path: path.join(SCREENSHOT_DIR, name), fullPage: false });
}

function log(step) {
    console.log(`[notes-e2e] ${step}`);
}

const errors = [];
const browser = await chromium.launch();
const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
const page = await context.newPage();
page.on('console', (message) => {
    if (message.type() === 'error') {
        errors.push(message.text());
    }
});
page.on('pageerror', (error) => errors.push(error.message));

try {
    log('打开首页');
    await page.goto(`${BASE_URL}/index.html`, { waitUntil: 'domcontentloaded' });
    const license = page.getByRole('button', { name: '我已了解' });
    if (await license.count()) {
        await license.first().click();
    }

    log('预加载练习模块，再进入题库浏览并开始一篇阅读');
    await page.click('.nav-btn[data-view="practice"]');
    await page.waitForTimeout(900);
    await page.click('.nav-btn[data-view="browse"]');
    await page.waitForSelector('button:has-text("开始练习")', { timeout: TIMEOUT });
    const [practice] = await Promise.all([
        context.waitForEvent('page', { timeout: TIMEOUT }),
        page.locator('button:has-text("开始练习")').first().click()
    ]);
    practice.on('dialog', (dialog) => dialog.accept());
    await practice.waitForSelector('#question-groups .unified-group', { timeout: TIMEOUT });

    log('在练习页记两条笔记');
    await practice.click('#notes-toggle-btn');
    await practice.fill('#notes-input', 'E2E：段落标题题先抓段落功能。');
    await practice.click('#notes-save');
    await practice.click('[data-notes-tab="page"]');
    await practice.fill('#notes-page-input', 'E2E 整篇策略：先扫题目再读文章。');
    await practice.evaluate(() => {
        document.getElementById('notes-page-input').dispatchEvent(new Event('input', { bubbles: true }));
    });
    await screenshot(practice, 'practice-notes-drawer.png');
    const badge = await practice.textContent('#notes-count-badge');
    if (badge.trim() !== '1') {
        throw new Error(`笔记数量应为 1，实际为 ${badge}`);
    }

    log('提交练习');
    await practice.click('#submit-btn');
    await practice.waitForFunction(() => document.getElementById('exit-btn') && !document.getElementById('exit-btn').hidden, null, { timeout: TIMEOUT });
    await page.waitForTimeout(1800);

    log('在练习记录中打开错题解析');
    await page.click('.nav-btn[data-view="practice"]');
    await page.waitForSelector('.history-item', { timeout: TIMEOUT });
    const reviewButton = page.locator('[data-record-action="review"]').first();
    await reviewButton.click({ force: true });
    await page.waitForSelector('#practice-record-modal', { timeout: TIMEOUT });
    await page.click('[data-record-tab="review"]');
    await page.waitForSelector('.record-review-card', { timeout: TIMEOUT });
    await screenshot(page, 'practice-record-review.png');
    const reviewText = await page.locator('[data-record-pane="review"]').innerText();
    if (!/解析/.test(reviewText)) {
        throw new Error('错题解析没有加载出解析文本');
    }
    await page.click('[data-record-tab="notes"]');
    const notesText = await page.locator('[data-record-pane="notes"]').innerText();
    if (!notesText.includes('E2E：段落标题题先抓段落功能。')) {
        throw new Error('记录详情没有展示练习中写入的笔记');
    }
    log('关闭详情，清空本地笔记后测试原卷回顾还原');
    await page.click('.modal-close');
    await page.evaluate(() => window.getAnnotationStore().clearNotes());

    const [replay] = await Promise.all([
        context.waitForEvent('page', { timeout: TIMEOUT }),
        page.locator('[data-record-action="replay"]').first().click({ force: true })
    ]);
    replay.on('dialog', (dialog) => dialog.accept());
    await replay.waitForSelector('#question-groups .unified-group', { timeout: TIMEOUT });
    await replay.waitForFunction(() => {
        const badgeEl = document.getElementById('notes-count-badge');
        return badgeEl && badgeEl.textContent.trim() === '1';
    }, null, { timeout: TIMEOUT });
    const restored = await replay.evaluate(() => {
        const store = window.getAnnotationStore();
        return store.listNotes({}).map((note) => note.content);
    });
    if (!restored.some((text) => text.includes('E2E：段落标题题先抓段落功能。'))) {
        throw new Error('原卷回顾没有从记录中恢复笔记');
    }
    const pageNote = await replay.inputValue('#notes-page-input');
    if (!pageNote.includes('E2E 整篇策略')) {
        throw new Error('原卷回顾没有恢复整篇笔记');
    }

    log('原卷回顾（只读）下补记笔记');
    if (await replay.locator('#notes-input').isDisabled()) {
        throw new Error('回顾模式下笔记输入框被禁用，无法补记笔记');
    }
    await replay.click('#notes-toggle-btn');
    await replay.waitForSelector('#notes-input:not([disabled])', { timeout: TIMEOUT });
    await replay.fill('#notes-input', 'E2E：回顾模式补记一条');
    await replay.click('#notes-save');
    await replay.waitForTimeout(300);
    const replayNotes = await replay.evaluate(() => window.getAnnotationStore().listNotes({}).map((note) => note.content));
    if (!replayNotes.some((text) => text.includes('E2E：回顾模式补记一条'))) {
        throw new Error('回顾模式下保存的笔记没有写入');
    }

    log('打开笔记中心并导入 AI 建议，审核后写回');
    await replay.close();
    await page.goto(`${BASE_URL}/index.html?view=notes`, { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('.notes-center', { timeout: TIMEOUT });
    const firstNoteId = await page.evaluate(() => {
        const notes = window.getAnnotationStore().listNotes({});
        return notes[0] ? notes[0].id : null;
    });
    if (!firstNoteId) {
        throw new Error('笔记中心没有读到练习中写入的笔记');
    }

    log('笔记中心：外部存储事件不清空未保存草稿');
    const editorSelector = 'textarea[data-notes-role="editor-content"]';
    await page.locator('[data-notes-action="new"]').click();
    await page.fill(editorSelector, 'E2E：未保存草稿');
    await page.evaluate(() => {
        window.dispatchEvent(new StorageEvent('storage', { key: 'ielts_annotations_v1' }));
    });
    const draftValue = await page.inputValue(editorSelector);
    if (draftValue !== 'E2E：未保存草稿') {
        throw new Error(`storage 事件后未保存草稿被清空，实际为「${draftValue}」`);
    }
    const focusRole = await page.evaluate(() => document.activeElement && document.activeElement.dataset
        ? document.activeElement.dataset.notesRole || ''
        : '');
    if (focusRole !== 'editor-content') {
        throw new Error('storage 事件后编辑区焦点没有恢复到笔记输入框');
    }

    const aiReview = {
        schemaVersion: 'IeltsAiReviewV1',
        generatedAt: new Date().toISOString(),
        model: 'e2e-model',
        summary: 'E2E 总结：先概括段落功能。',
        suggestions: [
            { id: 'sug_e2e_1', action: 'annotate', noteId: firstNoteId, analysis: 'E2E AI 批注：先概括段落功能。' },
            { id: 'sug_e2e_2', action: 'tag', noteId: firstNoteId, tags: ['E2E标签'] }
        ]
    };
    await screenshot(page, 'notes-center.png');
    await page.setInputFiles('#notes-import-input', {
        name: 'ai-review.json',
        mimeType: 'application/json',
        buffer: Buffer.from(JSON.stringify(aiReview), 'utf8')
    });
    await page.waitForSelector('.notes-ai-suggestion', { timeout: TIMEOUT });
    const inboxText = await page.locator('[data-notes-role="ai-inbox"]').innerText();
    if (!inboxText.includes('E2E AI 批注')) {
        throw new Error('AI 建议没有进入待审核列表');
    }
    await page.locator('.notes-ai-suggestion').first().locator('[data-decision="accept"]').click();
    await page.waitForTimeout(400);
    const applied = await page.evaluate((noteId) => {
        const note = window.getAnnotationStore().getNote(noteId);
        return note && note.ai ? note.ai.analysis : '';
    }, firstNoteId);
    if (!applied.includes('E2E AI 批注')) {
        throw new Error('接受 AI 建议后没有写回笔记');
    }

    if (errors.length) {
        console.warn('[notes-e2e] 控制台错误（可能来自无关资源）:', errors.slice(0, 10));
    }
    console.log(JSON.stringify({
        status: 'pass',
        detail: 'notes saved during practice, persisted into record, shown in review, restored on replay, typed again in read-only replay, notes-center draft survives storage events, AI suggestion imported and approved',
        steps: 12
    }, null, 2));
} catch (error) {
    console.error(JSON.stringify({
        status: 'fail',
        detail: error && error.stack ? error.stack : String(error),
        consoleErrors: errors.slice(0, 10)
    }, null, 2));
    process.exitCode = 1;
} finally {
    await browser.close();
}
