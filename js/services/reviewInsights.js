/**
 * 练习回顾与错题解析数据服务
 *
 * 练习记录本身只保存答案、正确答案与比较结果；阅读解析文本存放在
 * `assets/generated/reading-explanations/` 的生成资产中。本服务负责：
 * 1. 按需加载解析 manifest 与单篇解析脚本；
 * 2. 把练习记录的标准答案条目与逐题解析合并；
 * 3. 生成「错题解析」视图与 Markdown 文本所需的数据结构。
 *
 * 不发起任何网络请求：解析脚本通过 <script> 标签按需注入。
 */
(function initReviewInsights(global) {
    'use strict';

    if (global.ReviewInsights) {
        return;
    }

    const MANIFEST_URL = 'assets/generated/reading-explanations/manifest.js';
    const DATA_BASE_URL = 'assets/generated/reading-explanations/';
    const registryStore = new Map();
    const explanationCache = new Map();
    let manifestPromise = null;

    function ensureRegistry() {
        if (global.__READING_EXPLANATION_DATA__
            && typeof global.__READING_EXPLANATION_DATA__.register === 'function') {
            return global.__READING_EXPLANATION_DATA__;
        }
        const api = {
            register(id, payload) {
                if (!id || !payload || typeof payload !== 'object') {
                    throw new Error('reading_explanation_payload_invalid');
                }
                registryStore.set(String(id), payload);
            },
            get(id) {
                if (!id) {
                    return null;
                }
                const found = registryStore.get(String(id));
                return found ? JSON.parse(JSON.stringify(found)) : null;
            },
            has(id) {
                return Boolean(id) && registryStore.has(String(id));
            },
            keys() {
                return Array.from(registryStore.keys());
            },
            clear() {
                registryStore.clear();
            }
        };
        global.__READING_EXPLANATION_DATA__ = api;
        return api;
    }

    function loadScript(url) {
        return new Promise((resolve, reject) => {
            if (typeof document === 'undefined') {
                reject(new Error('当前环境不支持脚本加载'));
                return;
            }
            const existing = Array.from(document.querySelectorAll('script[src]'))
                .find((node) => {
                    try {
                        return new URL(node.src, document.baseURI).href === new URL(url, document.baseURI).href;
                    } catch (_) {
                        return node.getAttribute('src') === url;
                    }
                });
            if (existing) {
                resolve();
                return;
            }
            const script = document.createElement('script');
            script.src = url;
            script.async = true;
            script.onload = () => resolve();
            script.onerror = () => {
                try {
                    script.remove();
                } catch (_) {
                    // ignore
                }
                reject(new Error(`解析资源加载失败: ${url}`));
            };
            document.head.appendChild(script);
        });
    }

    function ensureManifest() {
        if (global.__READING_EXPLANATION_MANIFEST__) {
            return Promise.resolve(global.__READING_EXPLANATION_MANIFEST__);
        }
        if (!manifestPromise) {
            manifestPromise = loadScript(MANIFEST_URL)
                .then(() => global.__READING_EXPLANATION_MANIFEST__ || {})
                .catch((error) => {
                    console.warn('[ReviewInsights] 解析 manifest 加载失败:', error);
                    return {};
                });
        }
        return manifestPromise;
    }

    async function loadExplanation(examId) {
        const key = String(examId || '').trim();
        if (!key) {
            return null;
        }
        if (explanationCache.has(key)) {
            return explanationCache.get(key);
        }
        const manifest = await ensureManifest();
        const entry = manifest[key];
        if (!entry || !entry.dataKey) {
            explanationCache.set(key, null);
            return null;
        }
        const registry = ensureRegistry();
        if (!registry.has(entry.dataKey)) {
            try {
                await loadScript(`${DATA_BASE_URL}${entry.dataKey}.js`);
            } catch (error) {
                console.warn('[ReviewInsights] 解析脚本加载失败:', key, error);
                explanationCache.set(key, null);
                return null;
            }
        }
        const payload = registry.get(entry.dataKey) || null;
        explanationCache.set(key, payload);
        return payload;
    }

    function normalizeQuestionNumber(value) {
        const num = Number(value);
        if (!Number.isFinite(num)) {
            return null;
        }
        const rounded = Math.floor(num);
        return rounded > 0 ? rounded : null;
    }

    function parseExplanationText(text) {
        const raw = String(text || '').replace(/\r\n?/g, '\n').trim();
        const result = {
            raw,
            translation: '',
            answer: '',
            analysis: ''
        };
        if (!raw) {
            return result;
        }
        const lines = raw.split('\n');
        let current = 'raw';
        const buffers = { translation: [], answer: [], analysis: [] };
        const pushBuffer = (key) => {
            const value = buffers[key].join('\n').trim();
            if (value) {
                result[key] = value;
            }
        };
        lines.forEach((line) => {
            const trimmed = line.trim();
            const matched = trimmed.match(/^(题目翻译|翻译|答案|解析|定位|考点)\s*[：:]\s*(.*)$/);
            if (matched) {
                const label = matched[1];
                if (label === '题目翻译' || label === '翻译') {
                    if (current === 'translation') {
                        buffers.translation.push(matched[2]);
                    } else {
                        pushBuffer('translation');
                        current = 'translation';
                        buffers.translation = [matched[2]];
                    }
                } else if (label === '答案') {
                    if (current === 'answer') {
                        buffers.answer.push(matched[2]);
                    } else {
                        pushBuffer('answer');
                        current = 'answer';
                        buffers.answer = [matched[2]];
                    }
                } else {
                    if (current === 'analysis') {
                        buffers.analysis.push(`${label}：${matched[2]}`);
                    } else {
                        pushBuffer('analysis');
                        current = 'analysis';
                        buffers.analysis = [`${label}：${matched[2]}`];
                    }
                }
                return;
            }
            if (current === 'translation') {
                buffers.translation.push(line);
            } else if (current === 'answer') {
                buffers.answer.push(line);
            } else if (current === 'analysis') {
                buffers.analysis.push(line);
            }
        });
        pushBuffer('translation');
        pushBuffer('answer');
        pushBuffer('analysis');
        return result;
    }

    function buildExplanationMap(payload) {
        const map = new Map();
        if (!payload || !Array.isArray(payload.questionExplanations)) {
            return map;
        }
        payload.questionExplanations.forEach((section) => {
            const items = Array.isArray(section && section.items) ? section.items : [];
            items.forEach((item) => {
                if (!item) {
                    return;
                }
                const number = normalizeQuestionNumber(item.questionNumber);
                const questionId = item.questionId ? String(item.questionId) : '';
                const parsed = parseExplanationText(item.text || '');
                const entry = {
                    sectionTitle: section.sectionTitle || '',
                    questionNumber: number,
                    questionId,
                    text: String(item.text || '').trim(),
                    translation: parsed.translation,
                    answer: parsed.answer,
                    analysis: parsed.analysis
                };
                if (number) {
                    map.set(`n:${number}`, entry);
                }
                if (questionId) {
                    map.set(`id:${questionId.toLowerCase()}`, entry);
                }
            });
        });
        return map;
    }

    function resolveExplanationForEntry(map, entry) {
        if (!map || !entry) {
            return null;
        }
        const byNumber = normalizeQuestionNumber(entry.questionNumber);
        if (byNumber && map.has(`n:${byNumber}`)) {
            return map.get(`n:${byNumber}`);
        }
        const display = String(entry.displayNumber || '').replace(/[^\d]/g, '');
        const displayNumber = normalizeQuestionNumber(display);
        if (displayNumber && map.has(`n:${displayNumber}`)) {
            return map.get(`n:${displayNumber}`);
        }
        const candidates = [
            entry.canonicalKey,
            entry.questionId,
            entry.key,
            ...(Array.isArray(entry.originalKeys) ? entry.originalKeys : [])
        ].filter(Boolean);
        for (const candidate of candidates) {
            const normalized = String(candidate).toLowerCase();
            if (map.has(`id:${normalized}`)) {
                return map.get(`id:${normalized}`);
            }
            const numeric = normalizeQuestionNumber(String(candidate).replace(/[^\d]/g, ''));
            if (numeric && map.has(`n:${numeric}`)) {
                return map.get(`n:${numeric}`);
            }
        }
        return null;
    }

    function getNormalizedEntries(record) {
        const utils = global.AnswerComparisonUtils;
        if (utils && typeof utils.getNormalizedEntries === 'function') {
            return utils.getNormalizedEntries(record) || [];
        }
        if (record && record.answerComparison && typeof record.answerComparison === 'object') {
            return Object.keys(record.answerComparison).map((key) => {
                const item = record.answerComparison[key] || {};
                const number = normalizeQuestionNumber(String(key).replace(/[^\d]/g, ''));
                return {
                    canonicalKey: key,
                    questionNumber: number,
                    displayNumber: number ? String(number) : key,
                    userAnswer: item.userAnswer,
                    correctAnswer: item.correctAnswer,
                    isCorrect: item.isCorrect,
                    hasUserAnswer: item.userAnswer != null && String(item.userAnswer).trim() !== '',
                    hasCorrectAnswer: item.correctAnswer != null && String(item.correctAnswer).trim() !== ''
                };
            });
        }
        return [];
    }

    function summarizeEntries(entries) {
        const utils = global.AnswerComparisonUtils;
        if (utils && typeof utils.summariseEntries === 'function') {
            return utils.summariseEntries(entries);
        }
        const total = entries.length;
        const unanswered = entries.filter((entry) => !entry.hasUserAnswer).length;
        const correct = entries.filter((entry) => entry.isCorrect === true).length;
        return {
            total,
            correct,
            incorrect: total - correct - unanswered,
            unanswered
        };
    }

    function normalizeRecordNotes(record) {
        const collected = [];
        const sources = [record && record.notes, record && record.realData && record.realData.notes];
        sources.forEach((list) => {
            if (!Array.isArray(list)) {
                return;
            }
            list.forEach((note) => {
                if (!note || typeof note !== 'object') {
                    return;
                }
                collected.push(note);
            });
        });
        const seen = new Set();
        return collected.filter((note) => {
            const key = String(note.id || `${note.questionNumber}_${note.content}`);
            if (seen.has(key)) {
                return false;
            }
            seen.add(key);
            return true;
        });
    }

    async function build(record) {
        if (!record || typeof record !== 'object') {
            throw new Error('练习记录为空');
        }
        const groups = [];
        const suiteEntries = Array.isArray(record.suiteEntries)
            ? record.suiteEntries.filter(Boolean)
            : [];
        if (suiteEntries.length > 0) {
            for (const entry of suiteEntries) {
                const examId = String(entry.examId || '').trim();
                const explanationPayload = await loadExplanation(examId);
                const explanationMap = buildExplanationMap(explanationPayload);
                const entries = getNormalizedEntries(entry).map((item) => Object.assign({}, item, {
                    explanation: resolveExplanationForEntry(explanationMap, item)
                }));
                groups.push({
                    examId,
                    title: entry.title
                        || (entry.metadata && entry.metadata.examTitle)
                        || examId
                        || '套题分篇',
                    entries,
                    summary: summarizeEntries(entries),
                    hasExplanation: Boolean(explanationPayload)
                });
            }
        } else {
            const examId = String(record.examId || (record.metadata && record.metadata.examId) || '').trim();
            const explanationPayload = await loadExplanation(examId);
            const explanationMap = buildExplanationMap(explanationPayload);
            const entries = getNormalizedEntries(record).map((item) => Object.assign({}, item, {
                explanation: resolveExplanationForEntry(explanationMap, item)
            }));
            groups.push({
                examId,
                title: record.title
                    || (record.metadata && record.metadata.examTitle)
                    || examId
                    || '本次练习',
                entries,
                summary: summarizeEntries(entries),
                hasExplanation: Boolean(explanationPayload)
            });
        }
        const allEntries = groups.reduce((acc, group) => acc.concat(group.entries), []);
        const wrongEntries = allEntries.filter((entry) => entry.isCorrect === false || !entry.hasUserAnswer);
        const stats = summarizeEntries(allEntries);
        const recordNotes = normalizeRecordNotes(record);
        const storedNotes = typeof global.getAnnotationStore === 'function'
            ? groups.reduce((acc, group) => {
                if (!group.examId) {
                    return acc;
                }
                return acc.concat(global.getAnnotationStore().listNotes({ examId: group.examId }));
            }, [])
            : [];
        const notes = recordNotes.concat(storedNotes.filter((note) => {
            return !recordNotes.some((item) => item.id && item.id === note.id);
        }));
        return {
            record,
            groups,
            entries: allEntries,
            wrongEntries,
            stats,
            notes,
            noteText: typeof record.noteText === 'string'
                ? record.noteText
                : (typeof record.realData?.noteText === 'string' ? record.realData.noteText : ''),
            hasAnyExplanation: groups.some((group) => group.hasExplanation)
        };
    }

    function buildMarkdown(record, reviewData) {
        const data = reviewData || {};
        const groups = Array.isArray(data.groups) ? data.groups : [];
        const lines = [];
        lines.push(`# 练习回顾：${record.title || record.examId || '未命名'}`);
        lines.push('');
        lines.push(`- 练习时间：${record.date || record.startTime || '未知'}`);
        lines.push(`- 得分：${(data.stats && data.stats.correct) || 0}/${(data.stats && data.stats.total) || 0}`);
        lines.push('');
        groups.forEach((group) => {
            if (!group.entries.length) {
                return;
            }
            lines.push(`## ${group.title} (${group.examId})`);
            lines.push('');
            group.entries.forEach((entry) => {
                if (entry.isCorrect === true) {
                    return;
                }
                const number = entry.displayNumber || entry.questionNumber || '';
                lines.push(`### Q${number}`);
                lines.push(`- 我的答案：${entry.userAnswer || '未作答'}`);
                lines.push(`- 正确答案：${entry.correctAnswer || '无'}`);
                if (entry.explanation && entry.explanation.analysis) {
                    lines.push('');
                    lines.push(entry.explanation.analysis);
                }
                lines.push('');
            });
        });
        return lines.join('\n');
    }

    const api = {
        ensureManifest,
        loadExplanation,
        parseExplanationText,
        buildExplanationMap,
        resolveExplanationForEntry,
        build,
        buildMarkdown
    };

    global.ReviewInsights = api;
})(typeof window !== 'undefined' ? window : globalThis);
