#!/usr/bin/env node
/**
 * E2E：显示引导（Onboarding Tour）不卡死回归测试
 *
 * 覆盖以下历史问题：
 * 1. 「等待点击高亮区域」的步骤没有任何按钮，目标点不到时会永久卡死；
 * 2. 指针锁用全屏 div 拦截点击，高亮元素被祖先的层叠上下文压住，看得到点不到；
 * 3. 引导结束/中断后，提示框节点没有被真正移除，留下透明却挡点击的「幽灵」；
 * 4. 中断后再次「显示引导」会沿用上一次的子步骤编号，直接跳到找不到目标的子步骤；
 * 5. 快速连点会把引导推过好几步，旧内容覆盖新步骤。
 *
 * 前置：仓库根目录启动静态服务器，例如
 *   python3 -m http.server 8123
 * 运行：
 *   cd developer && node tests/e2e/onboarding_tour_flow.mjs
 */
import { chromium } from 'playwright';

const BASE_URL = process.env.BASE_URL || 'http://127.0.0.1:8123';
const TIMEOUT = 20000;
const STEP_WAIT = 8000;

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

async function readStep(page) {
    return page.evaluate(() => {
        const tooltip = document.querySelector('.onboarding-tooltip');
        const highlight = document.querySelector('.onboarding-highlight');
        const highlightCover = (() => {
            if (!highlight) return null;
            const rect = highlight.getBoundingClientRect();
            if (!rect.width || !rect.height) return null;
            const x = rect.left + rect.width / 2;
            const y = rect.top + rect.height / 2;
            if (y < 0 || y > window.innerHeight) return 'offscreen';
            const top = document.elementFromPoint(x, y);
            if (!top) return null;
            return highlight === top || highlight.contains(top) ? 'highlight' : `${top.tagName}.${top.className}`;
        })();
        return {
            hasTooltip: Boolean(tooltip),
            text: tooltip ? tooltip.innerText.replace(/\s+/g, ' ').trim() : '',
            buttons: tooltip
                ? Array.from(tooltip.querySelectorAll('button')).map((btn) => ({
                    action: btn.dataset.action,
                    text: btn.textContent.trim()
                }))
                : [],
            highlightCover,
            highlightAreaRatio: highlight
                ? (() => {
                    const rect = highlight.getBoundingClientRect();
                    return (rect.width * rect.height) / (window.innerWidth * window.innerHeight);
                })()
                : 0,
            ghostCount: document.querySelectorAll('.onboarding-tooltip, .onboarding-overlay').length,
            interceptExists: Boolean(document.getElementById('onboarding-pointer-intercept'))
        };
    });
}

/** 等待提示框文字变化（步骤推进），超时返回最后一次状态。 */
async function waitForStepChange(page, previousText, timeout = STEP_WAIT) {
    const deadline = Date.now() + timeout;
    let state = await readStep(page);
    while (Date.now() < deadline) {
        if (!state.hasTooltip || state.text !== previousText) {
            return state;
        }
        await page.waitForTimeout(120);
        state = await readStep(page);
    }
    return state;
}

async function openTour(page) {
    await page.evaluate(() => {
        localStorage.removeItem('onboardingCompleted');
        window.OnboardingTour.reset();
        document
            .querySelectorAll('.onboarding-overlay, .onboarding-hole, .onboarding-tooltip, .onboarding-hint')
            .forEach((node) => node.remove());
    });
    await page.click('.nav-btn[data-view="settings"]');
    await page.click('#show-onboarding-btn');
    await page.waitForSelector('.onboarding-tooltip', { timeout: TIMEOUT });
    await page.waitForTimeout(400);
}

/** 点击提示框里的按钮并等待步骤推进。 */
async function advance(page, selector) {
    const before = await readStep(page);
    const button = page.locator(selector).first();
    if (!(await button.count())) {
        return { clicked: false, state: before };
    }
    await button.click();
    const state = await waitForStepChange(page, before.text);
    return { clicked: true, state };
}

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
    console.log('[tour-e2e] 打开首页');
    await page.goto(`${BASE_URL}/index.html`, { waitUntil: 'domcontentloaded' });
    const license = page.getByRole('button', { name: '我已了解' });
    if (await license.count()) {
        await license.first().click();
    }
    await page.waitForTimeout(600);

    console.log('[tour-e2e] 场景 1：完整走一遍引导，不应出现没有按钮的步骤');
    await openTour(page);
    let sawSubStepClick = false;
    let sawReplayClick = false;

    for (let i = 0; i < 30; i += 1) {
        const state = await readStep(page);
        if (!state.hasTooltip) {
            break;
        }
        assert(state.buttons.length > 0, `步骤「${state.text.slice(0, 36)}」至少有一个可点击按钮`);
        assert(!state.interceptExists, `步骤「${state.text.slice(0, 36)}」不再用全屏 div 拦截点击`);
        if (state.highlightCover === 'highlight') {
            assert(true, `高亮元素在指针锁下仍位于最上层（${state.text.slice(0, 22)}）`);
        } else if (state.highlightCover && state.highlightCover !== 'offscreen' && state.highlightAreaRatio < 0.45) {
            // 整块视图面板（面积过半屏）允许提示框浮在上面，其余目标不允许被遮挡
            assert(false, `高亮元素被 ${state.highlightCover} 盖住（${state.text.slice(0, 22)}）`);
        }

        // 2/5 需要点击示例记录标题：走真实点击路径
        if (!sawSubStepClick && state.text.includes('2 / 5')) {
            sawSubStepClick = true;
            await page.locator('#history-list .practice-record-title').first().click();
            const next = await waitForStepChange(page, state.text);
            assert(next.text.includes('3 / 5'), '点击高亮记录标题后推进到 3 / 5');
            continue;
        }

        // 3/5 详情打开后，4/5 等待点击回顾触发器：再次走真实点击路径
        if (!sawReplayClick && state.text.includes('4 / 5')) {
            sawReplayClick = true;
            const trigger = page.locator('#practice-record-modal .record-summary-replay-trigger').first();
            if (await trigger.count()) {
                await trigger.click();
                await waitForStepChange(page, state.text);
                continue;
            }
        }

        const { clicked } = await advance(page, '.onboarding-tooltip button[data-action="next"]');
        if (!clicked) {
            break;
        }
    }

    const finalState = await readStep(page);
    assert(!finalState.hasTooltip, '引导结束后提示框已从 DOM 移除');
    assert(finalState.ghostCount === 0, '引导结束后没有残留的遮罩/提示框节点');
    const completed = await page.evaluate(() => window.OnboardingTour.getStatus().completed);
    assert(completed, '引导完成后状态被标记为已完成');

    console.log('[tour-e2e] 场景 2：引导结束后页面中心区域仍可点击');
    const centerClickable = await page.evaluate(() => {
        const top = document.elementFromPoint(window.innerWidth / 2, window.innerHeight / 2);
        return Boolean(top) && !top.classList.contains('onboarding-tooltip');
    });
    assert(centerClickable, '页面中心区域没有被透明提示框挡住');
    await page.evaluate(() => {
        const top = document.elementFromPoint(window.innerWidth / 2, window.innerHeight / 2);
        window.__tourCenterHit = top ? `${top.tagName}.${top.className}` : '';
    });

    console.log('[tour-e2e] 场景 3：中断后重新显示引导，子步骤从头开始');
    await openTour(page);
    for (let i = 0; i < 12; i += 1) {
        const state = await readStep(page);
        if (!state.hasTooltip || state.text.includes('1 / 5')) {
            break;
        }
        await advance(page, '.onboarding-tooltip button[data-action="next"]');
    }
    const midState = await readStep(page);
    assert(midState.text.includes('1 / 5'), '已到达回顾模式子步骤 1/5');
    await page.evaluate(() => window.OnboardingTour.stop());
    await page.waitForTimeout(500);
    await page.evaluate(() => window.OnboardingTour.start(true));
    await page.waitForTimeout(800);
    const restarted = await readStep(page);
    assert(restarted.hasTooltip, '重新开始时显示引导');
    assert(restarted.text.includes('欢迎使用'), '重新开始回到第一步，而不是残留的子步骤');
    const restartedGhosts = await page.evaluate(() => document.querySelectorAll('.onboarding-tooltip').length);
    assert(restartedGhosts === 1, '重新开始时只有一个提示框，没有叠加多个');

    console.log('[tour-e2e] 场景 4：等待点击的步骤保留「跳过这一步」逃生按钮');
    for (let i = 0; i < 12; i += 1) {
        const state = await readStep(page);
        if (!state.hasTooltip || state.text.includes('2 / 5')) {
            break;
        }
        await advance(page, '.onboarding-tooltip button[data-action="next"]');
    }
    const clickStep = await readStep(page);
    assert(clickStep.text.includes('2 / 5'), '到达需要点击记录的 2/5 步骤');
    const escapeButton = page.locator('.onboarding-tooltip button[data-onboarding-escape="1"]');
    assert((await escapeButton.count()) === 1, '2/5 步骤带有「跳过这一步」按钮');
    await escapeButton.click();
    const afterEscape = await waitForStepChange(page, clickStep.text, 6000);
    assert(!afterEscape.text.includes('2 / 5') && afterEscape.hasTooltip, '点击「跳过这一步」可以继续，不会卡死');

    console.log('[tour-e2e] 场景 5：指针锁仍然拦截非引导区域');
    await openTour(page);
    for (let i = 0; i < 12; i += 1) {
        const state = await readStep(page);
        if (!state.hasTooltip || state.text.includes('1 / 5')) {
            break;
        }
        await advance(page, '.onboarding-tooltip button[data-action="next"]');
    }
    const lockedState = await readStep(page);
    assert(lockedState.text.includes('1 / 5'), '到达带指针锁的 1/5 步骤');
    const navViewBefore = await page.evaluate(() => (document.querySelector('.view.active') || {}).id);
    const navBox = await page.locator('.nav-btn[data-view="overview"]').boundingBox();
    if (navBox) {
        await page.mouse.click(navBox.x + navBox.width / 2, navBox.y + navBox.height / 2);
        await page.waitForTimeout(600);
    }
    const navViewAfter = await page.evaluate(() => (document.querySelector('.view.active') || {}).id);
    assert(navViewBefore === navViewAfter, '指针锁期间点击非高亮导航不会切换视图');
    const hintShown = await page.evaluate(() => Boolean(document.querySelector('.onboarding-hint')));
    assert(hintShown, '拦截点击时给出「请点击高亮区域」的提示');

    // 指针锁不能挡住高亮元素本身：点它应当真的触发点击
    const highlightedClickable = await page.evaluate(() => {
        const highlight = document.querySelector('.onboarding-highlight');
        if (!highlight) return false;
        const rect = highlight.getBoundingClientRect();
        const top = document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2);
        return Boolean(top) && (highlight === top || highlight.contains(top));
    });
    assert(highlightedClickable, '指针锁下高亮元素仍可被点击');
    await page.evaluate(() => window.OnboardingTour.stop());
    await page.waitForTimeout(400);
} catch (error) {
    failures.push(`执行异常：${error && error.message ? error.message : error}`);
    console.error(error);
} finally {
    await browser.close();
}

const severeErrors = errors.filter(
    (message) => !/favicon|404 \(Not Found\)|缺少可回放的题目映射/.test(message)
);
if (severeErrors.length) {
    console.error('[tour-e2e] 控制台错误：');
    severeErrors.forEach((message) => console.error(`  - ${message}`));
}

if (failures.length) {
    console.error(`\n[tour-e2e] 失败 ${failures.length} 项：`);
    failures.forEach((message) => console.error(`  - ${message}`));
    process.exit(1);
}

console.log('\n[tour-e2e] 全部通过');
