#!/usr/bin/env python3
"""Drag-and-drop option consumption regression.

Official IELTS on computer removes a dragged option from the option bank for
questions where each option may be used once.  This regression checks that the
unified reading page mirrors that behaviour and keeps reusable options (NB /
data-clone) in the bank so they can be dragged more than once.

Covers:
- Matching headings: option disappears after drop, returns when cleared.
- Replacing an answer: previous option returns to the bank.
- NB / reusable options: option stays in the bank after every drop.
- Summary word bank (`draggable-word`): option disappears and returns.
- Non-reusable card bank (`cardpool`): option disappears and returns.
- Reusable card bank (`option-pool` with `data-clone`): option stays.
- All option kinds render with a visible option box (border).
"""

from __future__ import annotations

import asyncio
import json
import os
import sys
from pathlib import Path
from typing import Any, Dict, List, Optional

from playwright.async_api import async_playwright  # type: ignore[import-untyped]

REPO_ROOT = Path(__file__).resolve().parents[3]
UNIFIED_READING_PATH = REPO_ROOT / "assets" / "generated" / "reading-exams" / "reading-practice-unified.html"


def _chromium_executable() -> Optional[str]:
    configured = os.environ.get("PLAYWRIGHT_CHROMIUM_EXECUTABLE", "").strip()
    if configured and Path(configured).exists():
        return configured
    candidates = [
        "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
        "/Applications/Chromium.app/Contents/MacOS/Chromium",
        "/usr/bin/google-chrome",
        "/usr/bin/chromium",
        "/usr/bin/chromium-browser",
    ]
    for candidate in candidates:
        if Path(candidate).exists():
            return candidate
    return None


async def open_exam(page, exam_id: str) -> None:
    url = (
        f"{UNIFIED_READING_PATH.as_uri()}?examId={exam_id}&dataKey={exam_id}"
        "&suiteSessionId=drag-option-consumption&test_env=1"
    )
    await page.goto(url, wait_until="load")
    await page.wait_for_selector("#question-groups .unified-group", timeout=30000)


async def option_state(page, selector: str) -> Dict[str, Any]:
    return await page.evaluate(
        """(selector) => {
            const items = Array.from(document.querySelectorAll(selector));
            return {
                total: items.length,
                visible: items.filter((item) => !item.hidden && getComputedStyle(item).display !== 'none').length,
                hidden: items.filter((item) => item.hidden || getComputedStyle(item).display === 'none').length,
            };
        }""",
        selector,
    )


async def check_result(name: str, condition: bool, detail: Dict[str, Any], results: List[Dict[str, Any]]) -> None:
    results.append({"name": name, "status": "pass" if condition else "fail", "detail": detail})


async def main() -> int:
    if not UNIFIED_READING_PATH.exists():
        print(json.dumps({"status": "fail", "detail": "unified_reading_page_missing"}, ensure_ascii=False))
        return 1

    results: List[Dict[str, Any]] = []
    executable = _chromium_executable()
    launch_kwargs: Dict[str, Any] = {
        "headless": True,
        "args": ["--allow-file-access-from-files"],
    }
    if executable:
        launch_kwargs["executable_path"] = executable

    async with async_playwright() as playwright:
        browser = await playwright.chromium.launch(**launch_kwargs)
        context = await browser.new_context(viewport={"width": 1600, "height": 2600})
        page = await context.new_page()
        try:
            # 1. Matching headings, unique-use options.
            await open_exam(page, "p1-high-01")
            group = page.locator('.unified-group[data-group-id="group-1"]')
            source_selector = '.unified-group[data-group-id="group-1"] .pool-items .drag-item'
            target = page.locator('.paragraph-dropzone[data-question="q1"]')
            await group.locator(".pool-items .drag-item").first.scroll_into_view_if_needed()
            await target.scroll_into_view_if_needed()
            await group.locator(".pool-items .drag-item").first.drag_to(target)
            await page.wait_for_timeout(200)
            after_drop = await option_state(page, source_selector)
            answer = await target.get_attribute("data-answer-value")
            await check_result("heading_option_disappears", after_drop["hidden"] == 1 and answer == "i",
                               {"state": after_drop, "answer": answer}, results)

            # Replacing the answer restores the previous option.
            second = group.locator(".pool-items .drag-item:not([hidden])").first
            await second.drag_to(target)
            await page.wait_for_timeout(200)
            after_replace = await option_state(page, source_selector)
            answer2 = await target.get_attribute("data-answer-value")
            await check_result("replaced_option_returns", after_replace["hidden"] == 1 and answer2 == "ii",
                               {"state": after_replace, "answer": answer2}, results)

            # Clearing the answer restores the consumed option.
            await target.locator(".drag-item--assigned").click()
            await page.wait_for_timeout(200)
            after_clear = await option_state(page, source_selector)
            await check_result("cleared_answer_restores_option", after_clear["hidden"] == 0,
                               {"state": after_clear}, results)

            # 2. NB / reusable matching options stay in the bank.
            reuse_group = page.locator('.unified-group[data-group-id="group-2"]')
            reuse_selector = '.unified-group[data-group-id="group-2"] .pool-items .drag-item'
            first_reuse = reuse_group.locator(".pool-items .drag-item").first
            q9 = reuse_group.locator('.match-dropzone[data-question="q9"]')
            q10 = reuse_group.locator('.match-dropzone[data-question="q10"]')
            await first_reuse.scroll_into_view_if_needed()
            await q9.scroll_into_view_if_needed()
            await first_reuse.drag_to(q9)
            await page.wait_for_timeout(200)
            reuse_after_first = await option_state(page, reuse_selector)
            await first_reuse.drag_to(q10)
            await page.wait_for_timeout(200)
            reuse_after_second = await option_state(page, reuse_selector)
            same_option_reused = (
                await q9.get_attribute("data-answer-value") == "A"
                and await q10.get_attribute("data-answer-value") == "A"
            )
            await check_result(
                "reusable_option_stays_visible",
                reuse_after_first["hidden"] == 0
                and reuse_after_second["hidden"] == 0
                and reuse_after_first["visible"] == 7
                and same_option_reused,
                {
                    "first": reuse_after_first,
                    "second": reuse_after_second,
                    "sameOptionReused": same_option_reused,
                },
                results,
            )

            # 3. Summary word bank (`draggable-word`).
            await open_exam(page, "p3-low-98")
            word_source = page.locator("#word-options .draggable-word").first
            word_border = await word_source.evaluate(
                "el => getComputedStyle(el).borderTopStyle"
            )
            word_target = page.locator("#q5-target")
            await word_source.scroll_into_view_if_needed()
            await word_target.scroll_into_view_if_needed()
            await word_source.drag_to(word_target)
            await page.wait_for_timeout(200)
            word_after = await option_state(page, "#word-options .draggable-word")
            word_answer = await word_target.get_attribute("data-answer-value")
            await check_result(
                "summary_word_option_disappears_and_has_box",
                word_after["hidden"] == 1 and word_answer == "A" and word_border != "none",
                {"state": word_after, "answer": word_answer, "border": word_border},
                results,
            )
            await word_target.locator(".drag-item--assigned").click()
            await page.wait_for_timeout(200)
            word_cleared = await option_state(page, "#word-options .draggable-word")
            await check_result("summary_word_option_returns", word_cleared["hidden"] == 0,
                               {"state": word_cleared}, results)

            # 4. Non-reusable card bank (`cardpool`).
            await open_exam(page, "p3-high-212")
            card_group = page.locator(".unified-group").filter(has=page.locator(".cardpool"))
            card_source = card_group.locator(".cardpool .card").first
            card_border = await card_source.evaluate("el => getComputedStyle(el).borderTopStyle")
            card_target = card_group.locator(".dropzone").first
            await card_source.scroll_into_view_if_needed()
            await card_target.scroll_into_view_if_needed()
            await card_source.drag_to(card_target)
            await page.wait_for_timeout(200)
            card_after = await option_state(page, ".unified-group .cardpool .card")
            card_answer = await card_target.get_attribute("data-answer-value")
            await check_result(
                "card_option_disappears_and_has_box",
                card_after["hidden"] == 1 and card_answer == "A" and card_border != "none",
                {"state": card_after, "answer": card_answer, "border": card_border},
                results,
            )
            await card_target.locator(".drag-item--assigned").click()
            await page.wait_for_timeout(200)
            card_cleared = await option_state(page, ".unified-group .cardpool .card")
            await check_result("card_option_returns", card_cleared["hidden"] == 0,
                               {"state": card_cleared}, results)

            # 5. Reusable card bank (`option-pool` with data-clone).
            await open_exam(page, "p2-high-192")
            reuse_cards = page.locator(".unified-group").filter(has=page.locator(".option-pool"))
            reuse_card_source = reuse_cards.locator(".option-pool .card").first
            reuse_card_target = reuse_cards.locator(".match-dropzone").first
            await reuse_card_source.scroll_into_view_if_needed()
            await reuse_card_target.scroll_into_view_if_needed()
            await reuse_card_source.drag_to(reuse_card_target)
            await page.wait_for_timeout(200)
            reuse_card_after = await option_state(page, ".unified-group .option-pool .card")
            reuse_card_answer = await reuse_card_target.get_attribute("data-answer-value")
            await check_result(
                "reusable_card_option_stays_visible",
                reuse_card_after["hidden"] == 0 and reuse_card_after["visible"] == 5 and reuse_card_answer == "A",
                {"state": reuse_card_after, "answer": reuse_card_answer},
                results,
            )
        finally:
            await browser.close()

    failures = [item for item in results if item.get("status") != "pass"]
    output = {
        "status": "fail" if failures else "pass",
        "detail": "reading drag option consumption regression",
        "total": len(results),
        "passed": len(results) - len(failures),
        "failures": failures,
        "results": results,
    }
    print(json.dumps(output, ensure_ascii=False, indent=2))
    return 1 if failures else 0


if __name__ == "__main__":
    raise SystemExit(asyncio.run(main()))
