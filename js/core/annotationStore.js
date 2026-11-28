/**
 * 笔记与标注数据层（AnnotationStore）
 *
 * 设计目标：
 * 1. 练习页与主页面共享同一份本地笔记数据（localStorage，同源窗口共享）；
 * 2. 笔记既能挂在具体题目上，也能挂在整篇/文本摘录上；
 * 3. 为「AI 读笔记 → 分析 → 写回」提供纯文件协议，不依赖任何 API Key：
 *    - 应用导出 notes/annotations.json + notes/ai-context.md
 *    - AI 读取上述文件后写入 notes/ai-review.json
 *    - 用户在笔记中心逐条审核后，才会写回本地笔记与磁盘
 *
 * 该文件不依赖其他模块，可同时被主页面 bundle 与练习页 bundle 引用。
 */
(function initAnnotationStore(global) {
    'use strict';

    if (global.AnnotationStore) {
        return;
    }

    const SCHEMA_VERSION = 'IeltsAnnotationsV1';
    const AI_REVIEW_SCHEMA_VERSION = 'IeltsAiReviewV1';
    const STORAGE_KEY = 'ielts_annotations_v1';
    const MAX_NOTE_LENGTH = 20000;
    const MAX_QUOTE_LENGTH = 2000;
    const MAX_TAG_LENGTH = 24;
    const MAX_TAGS = 12;
    const MAX_AI_SUGGESTIONS = 200;
    const DIR_DB_NAME = 'ielts_notes_fs';
    const DIR_DB_STORE = 'handles';
    const DIR_HANDLE_KEY = 'notesDirectory';

    function nowIso() {
        return new Date().toISOString();
    }

    function safeJsonParse(raw, fallback) {
        if (!raw) {
            return fallback;
        }
        try {
            return JSON.parse(raw);
        } catch (_) {
            return fallback;
        }
    }

    function clone(value) {
        if (value == null) {
            return value;
        }
        try {
            return JSON.parse(JSON.stringify(value));
        } catch (_) {
            return Array.isArray(value) ? value.slice() : Object.assign({}, value);
        }
    }

    function asString(value, maxLength) {
        if (value == null) {
            return '';
        }
        let text = String(value).replace(/\r\n?/g, '\n').trim();
        if (maxLength && text.length > maxLength) {
            text = text.slice(0, maxLength);
        }
        return text;
    }

    function normalizeTags(value) {
        const source = Array.isArray(value) ? value : (typeof value === 'string' ? value.split(/[,，;；\s]+/) : []);
        const seen = new Set();
        const tags = [];
        source.forEach((item) => {
            const tag = asString(item, MAX_TAG_LENGTH).replace(/^#+/, '');
            if (!tag) {
                return;
            }
            const key = tag.toLowerCase();
            if (seen.has(key)) {
                return;
            }
            seen.add(key);
            if (tags.length < MAX_TAGS) {
                tags.push(tag);
            }
        });
        return tags;
    }

    function normalizeQuestionNumber(value) {
        const num = Number(value);
        if (!Number.isFinite(num)) {
            return null;
        }
        const rounded = Math.floor(num);
        return rounded > 0 ? rounded : null;
    }

    function normalizeQuestionNumbers(value) {
        const source = Array.isArray(value) ? value : (value == null ? [] : [value]);
        const seen = new Set();
        const list = [];
        source.forEach((item) => {
            const num = normalizeQuestionNumber(item);
            if (num && !seen.has(num)) {
                seen.add(num);
                list.push(num);
            }
        });
        list.sort((a, b) => a - b);
        return list;
    }

    function generateId(prefix) {
        const cryptoObj = global.crypto;
        if (cryptoObj && typeof cryptoObj.randomUUID === 'function') {
            return `${prefix}_${cryptoObj.randomUUID()}`;
        }
        return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
    }

    function createEmptyState() {
        return {
            schemaVersion: SCHEMA_VERSION,
            updatedAt: nowIso(),
            notes: [],
            aiInbox: []
        };
    }

    function normalizeNote(raw, options) {
        const source = raw && typeof raw === 'object' ? raw : {};
        const opts = options || {};
        const questionNumber = normalizeQuestionNumber(source.questionNumber);
        let questionNumbers = normalizeQuestionNumbers(source.questionNumbers);
        if (questionNumber && questionNumbers.indexOf(questionNumber) === -1) {
            questionNumbers = normalizeQuestionNumbers(questionNumbers.concat([questionNumber]));
        }
        if (!questionNumber && questionNumbers.length === 1) {
            // 仅给出区间时，第一条作为主问题号
        }
        const anchorType = ['question', 'selection', 'page', 'general'].indexOf(source.anchorType) >= 0
            ? source.anchorType
            : (questionNumber ? 'question' : (source.quote ? 'selection' : 'page'));
        const now = nowIso();
        const sourceId = asString(source.id);
        const note = {
            id: sourceId || generateId('note'),
            examId: asString(source.examId),
            examTitle: asString(source.examTitle, 300),
            examType: asString(source.examType, 32) || 'reading',
            recordId: asString(source.recordId) || null,
            sessionId: asString(source.sessionId) || null,
            anchorType,
            questionId: asString(source.questionId) || null,
            questionNumber,
            questionNumbers,
            questionLabel: asString(source.questionLabel, 40) || (questionNumber ? `Q${questionNumber}` : ''),
            groupTitle: asString(source.groupTitle, 300),
            quote: asString(source.quote, MAX_QUOTE_LENGTH),
            content: asString(source.content, MAX_NOTE_LENGTH),
            tags: normalizeTags(source.tags),
            createdAt: asString(source.createdAt) || now,
            updatedAt: asString(source.updatedAt) || now,
            ai: {
                analysis: asString(source.ai && source.ai.analysis, MAX_NOTE_LENGTH),
                tags: normalizeTags(source.ai && source.ai.tags),
                model: asString(source.ai && source.ai.model, 120),
                updatedAt: asString(source.ai && source.ai.updatedAt) || null
            }
        };
        return note;
    }

    function normalizeState(raw) {
        const source = raw && typeof raw === 'object' ? raw : {};
        const state = {
            schemaVersion: SCHEMA_VERSION,
            updatedAt: asString(source.updatedAt) || nowIso(),
            notes: [],
            aiInbox: []
        };
        const notes = Array.isArray(source.notes) ? source.notes : [];
        const seen = new Set();
        notes.forEach((item) => {
            const note = normalizeNote(item);
            if (!note.examId || !note.content) {
                return;
            }
            if (seen.has(note.id)) {
                return;
            }
            seen.add(note.id);
            state.notes.push(note);
        });
        const inbox = Array.isArray(source.aiInbox) ? source.aiInbox : [];
        inbox.slice(-MAX_AI_SUGGESTIONS).forEach((item) => {
            if (!item || typeof item !== 'object') {
                return;
            }
            state.aiInbox.push({
                id: asString(item.id) || generateId('suggestion'),
                receivedAt: asString(item.receivedAt) || nowIso(),
                model: asString(item.model, 120),
                summary: asString(item.summary, 4000),
                status: item.status === 'accepted' || item.status === 'rejected' ? item.status : 'pending',
                suggestion: item.suggestion && typeof item.suggestion === 'object' ? clone(item.suggestion) : {}
            });
        });
        return state;
    }

    function normalizeAiReview(raw) {
        const source = raw && typeof raw === 'object' ? raw : {};
        const result = {
            schemaVersion: AI_REVIEW_SCHEMA_VERSION,
            generatedAt: asString(source.generatedAt) || nowIso(),
            model: asString(source.model, 120),
            summary: asString(source.summary, 4000),
            suggestions: []
        };
        const list = Array.isArray(source.suggestions) ? source.suggestions : [];
        list.slice(0, MAX_AI_SUGGESTIONS).forEach((item) => {
            if (!item || typeof item !== 'object') {
                return;
            }
            const action = ['annotate', 'tag', 'create', 'summary'].indexOf(item.action) >= 0
                ? item.action
                : 'annotate';
            result.suggestions.push({
                id: asString(item.id) || generateId('sug'),
                action,
                noteId: asString(item.noteId) || null,
                examId: asString(item.examId) || null,
                questionNumber: normalizeQuestionNumber(item.questionNumber),
                questionNumbers: normalizeQuestionNumbers(item.questionNumbers),
                quote: asString(item.quote, MAX_QUOTE_LENGTH),
                content: asString(item.content, MAX_NOTE_LENGTH),
                analysis: asString(item.analysis, MAX_NOTE_LENGTH),
                tags: normalizeTags(item.tags)
            });
        });
        return result;
    }

    function createIndexedDbHelper() {
        if (!global.indexedDB) {
            return null;
        }
        return {
            open() {
                return new Promise((resolve, reject) => {
                    const request = global.indexedDB.open(DIR_DB_NAME, 1);
                    request.onupgradeneeded = () => {
                        const db = request.result;
                        if (!db.objectStoreNames.contains(DIR_DB_STORE)) {
                            db.createObjectStore(DIR_DB_STORE);
                        }
                    };
                    request.onsuccess = () => resolve(request.result);
                    request.onerror = () => reject(request.error);
                });
            },
            async set(key, value) {
                const db = await this.open();
                await new Promise((resolve, reject) => {
                    const tx = db.transaction([DIR_DB_STORE], 'readwrite');
                    tx.objectStore(DIR_DB_STORE).put(value, key);
                    tx.oncomplete = () => resolve();
                    tx.onerror = () => reject(tx.error);
                });
                db.close();
            },
            async get(key) {
                const db = await this.open();
                const value = await new Promise((resolve, reject) => {
                    const tx = db.transaction([DIR_DB_STORE], 'readonly');
                    const request = tx.objectStore(DIR_DB_STORE).get(key);
                    request.onsuccess = () => resolve(request.result || null);
                    request.onerror = () => reject(request.error);
                });
                db.close();
                return value;
            },
            async remove(key) {
                const db = await this.open();
                await new Promise((resolve, reject) => {
                    const tx = db.transaction([DIR_DB_STORE], 'readwrite');
                    tx.objectStore(DIR_DB_STORE).delete(key);
                    tx.oncomplete = () => resolve();
                    tx.onerror = () => reject(tx.error);
                });
                db.close();
            }
        };
    }

    class AnnotationStore {
        constructor(options) {
            const opts = options || {};
            this.storageKey = opts.storageKey || STORAGE_KEY;
            this.storage = opts.storage || null;
            this.memory = createEmptyState();
            this.listeners = new Set();
            this.dirHandle = null;
            this.idb = createIndexedDbHelper();
        }

        getLocalStorage() {
            if (this.storage) {
                return this.storage;
            }
            try {
                if (global.localStorage && typeof global.localStorage.getItem === 'function') {
                    return global.localStorage;
                }
            } catch (_) {
                // localStorage 在隐私模式/沙箱下可能抛错
            }
            return null;
        }

        load() {
            const storage = this.getLocalStorage();
            if (!storage) {
                return clone(this.memory);
            }
            const raw = storage.getItem(this.storageKey);
            const parsed = safeJsonParse(raw, null);
            if (!parsed || typeof parsed !== 'object') {
                return createEmptyState();
            }
            return normalizeState(parsed);
        }

        save(state) {
            const normalized = normalizeState(state);
            normalized.updatedAt = nowIso();
            this.memory = normalized;
            const storage = this.getLocalStorage();
            if (storage) {
                try {
                    storage.setItem(this.storageKey, JSON.stringify(normalized));
                } catch (error) {
                    console.warn('[AnnotationStore] 写入 localStorage 失败:', error);
                }
            }
            this.notify('change', { state: normalized });
            return clone(normalized);
        }

        mutate(mutator) {
            const state = this.load();
            const result = mutator(state);
            this.save(state);
            return result;
        }

        subscribe(callback) {
            if (typeof callback !== 'function') {
                return function noop() {};
            }
            this.listeners.add(callback);
            return () => this.listeners.delete(callback);
        }

        notify(type, detail) {
            const payload = Object.assign({ type: type || 'change', store: this }, detail || {});
            this.listeners.forEach((listener) => {
                try {
                    listener(payload);
                } catch (error) {
                    console.warn('[AnnotationStore] 监听器执行失败:', error);
                }
            });
            try {
                if (global.dispatchEvent && typeof global.CustomEvent === 'function') {
                    global.dispatchEvent(new global.CustomEvent('ielts-annotations-changed', { detail: payload }));
                }
            } catch (_) {
                // ignore
            }
        }

        listNotes(filter) {
            const query = filter || {};
            const keyword = asString(query.query).toLowerCase();
            const tag = asString(query.tag).toLowerCase();
            const examId = asString(query.examId);
            const state = this.load();
            return state.notes
                .filter((note) => {
                    if (examId && note.examId !== examId) {
                        return false;
                    }
                    if (tag && note.tags.map((item) => item.toLowerCase()).indexOf(tag) === -1) {
                        return false;
                    }
                    if (keyword) {
                        const haystack = [
                            note.content,
                            note.quote,
                            note.examTitle,
                            note.groupTitle,
                            note.tags.join(' '),
                            note.ai && note.ai.analysis
                        ].join(' ').toLowerCase();
                        if (haystack.indexOf(keyword) === -1) {
                            return false;
                        }
                    }
                    return true;
                })
                .sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)));
        }

        getNotesForExam(examId) {
            return this.listNotes({ examId: examId });
        }

        getNote(id) {
            const target = asString(id);
            if (!target) {
                return null;
            }
            const state = this.load();
            const found = state.notes.find((note) => note.id === target);
            return found ? clone(found) : null;
        }

        upsertNote(payload) {
            const source = payload && typeof payload === 'object' ? payload : {};
            let saved = null;
            this.mutate((state) => {
                const existingIndex = source.id
                    ? state.notes.findIndex((note) => note.id === String(source.id))
                    : -1;
                if (existingIndex >= 0) {
                    const mergedSource = Object.assign({}, state.notes[existingIndex], source, {
                        id: state.notes[existingIndex].id,
                        createdAt: state.notes[existingIndex].createdAt,
                        updatedAt: nowIso(),
                        ai: Object.assign({}, state.notes[existingIndex].ai || {}, source.ai || {})
                    });
                    if (source.tags === undefined) {
                        mergedSource.tags = state.notes[existingIndex].tags;
                    }
                    const merged = normalizeNote(mergedSource);
                    if (!merged.content) {
                        throw new Error('笔记内容不能为空');
                    }
                    state.notes[existingIndex] = merged;
                    saved = merged;
                    return;
                }
                const note = normalizeNote(Object.assign({}, source, {
                    id: source.id ? asString(source.id) : '',
                    createdAt: nowIso(),
                    updatedAt: nowIso()
                }));
                if (!note.examId) {
                    throw new Error('缺少题目 ID，无法保存笔记');
                }
                if (!note.content) {
                    throw new Error('笔记内容不能为空');
                }
                state.notes.push(note);
                saved = note;
            });
            return saved ? clone(saved) : null;
        }

        deleteNote(id) {
            const target = asString(id);
            if (!target) {
                return false;
            }
            let deleted = false;
            this.mutate((state) => {
                const before = state.notes.length;
                state.notes = state.notes.filter((note) => note.id !== target);
                state.aiInbox = state.aiInbox.filter((item) => {
                    const suggestion = item && item.suggestion ? item.suggestion : {};
                    return suggestion.noteId !== target;
                });
                deleted = state.notes.length !== before;
            });
            return deleted;
        }

        clearNotes() {
            this.mutate((state) => {
                state.notes = [];
                state.aiInbox = [];
            });
            return true;
        }

        getStats() {
            const state = this.load();
            const examIds = new Set();
            let analyzed = 0;
            let questionNotes = 0;
            state.notes.forEach((note) => {
                examIds.add(note.examId);
                if (note.ai && note.ai.analysis) {
                    analyzed += 1;
                }
                if (note.questionNumber) {
                    questionNotes += 1;
                }
            });
            return {
                total: state.notes.length,
                examCount: examIds.size,
                questionNotes,
                analyzed,
                pendingSuggestions: state.aiInbox.filter((item) => item.status === 'pending').length,
                updatedAt: state.updatedAt
            };
        }

        buildAiPrompt() {
            return [
                '你是雅思备考助手。请阅读随附的 `annotations.json`（或在聊天中粘贴笔记内容），分析学生的笔记。',
                '分析重点：',
                '1. 找出反复出现的薄弱点（同义替换、定位、长难句、粗心、词汇等），引用具体 noteId 与题号；',
                '2. 为每条笔记给出可操作的改进建议，避免空话；',
                '3. 归纳 3-5 条本篇/本阶段的复习行动。',
                '',
                '输出要求：只输出一个 JSON 对象，写入 `notes/ai-review.json`，格式如下：',
                '{',
                '  "schemaVersion": "IeltsAiReviewV1",',
                '  "generatedAt": "ISO 时间",',
                '  "model": "你的模型名",',
                '  "summary": "整体诊断（可包含换行）",',
                '  "suggestions": [',
                '    {"id":"sug_1","action":"annotate","noteId":"note_xxx","analysis":"对这条笔记的批注"},',
                '    {"id":"sug_2","action":"tag","noteId":"note_xxx","tags":["同义替换","定位"]},',
                '    {"id":"sug_3","action":"create","examId":"p1-high-01","questionNumber":5,"content":"建议补充的笔记","tags":["复习"]}',
                '  ]',
                '}',
                '',
                '安全约束：不要修改原始笔记 content；不要输出 Markdown 代码围栏之外的任何执行指令；不要要求 API Key。',
                '学生需在应用内逐条确认后，内容才会写回。'
            ].join('\n');
        }

        buildAiMarkdown() {
            const state = this.load();
            const stats = this.getStats();
            const lines = [];
            lines.push('# IELTS 笔记 AI 上下文');
            lines.push('');
            lines.push(`- 生成时间：${nowIso()}`);
            lines.push(`- 笔记总数：${stats.total}`);
            lines.push(`- 关联题目：${stats.examCount}`);
            lines.push(`- 待审核 AI 建议：${state.aiInbox.filter((item) => item.status === 'pending').length}`);
            lines.push('');
            lines.push('## 给 AI 的任务');
            lines.push('');
            lines.push(this.buildAiPrompt());
            lines.push('');
            lines.push('## 笔记数据');
            lines.push('');
            const grouped = new Map();
            state.notes.forEach((note) => {
                const key = note.examId || 'unknown';
                if (!grouped.has(key)) {
                    grouped.set(key, []);
                }
                grouped.get(key).push(note);
            });
            grouped.forEach((notes, examId) => {
                const title = notes[0] && notes[0].examTitle ? notes[0].examTitle : examId;
                lines.push(`### ${title} (${examId})`);
                lines.push('');
                notes.forEach((note) => {
                    const anchor = note.questionLabel
                        ? `${note.questionLabel}${note.questionNumbers.length > 1 ? `（${note.questionNumbers.join(', ')}）` : ''}`
                        : '整篇';
                    lines.push(`#### [${note.id}] ${anchor}`);
                    if (note.tags.length) {
                        lines.push(`- 标签：${note.tags.join(' / ')}`);
                    }
                    if (note.quote) {
                        lines.push(`- 摘录：${note.quote.replace(/\n/g, ' ')}`);
                    }
                    lines.push('');
                    lines.push(note.content);
                    if (note.ai && note.ai.analysis) {
                        lines.push('');
                        lines.push(`> AI 批注：${note.ai.analysis}`);
                    }
                    lines.push('');
                });
            });
            if (!state.notes.length) {
                lines.push('（暂无笔记）');
            }
            lines.push('');
            lines.push('## 写回方式');
            lines.push('');
            lines.push('把分析结果写入同目录的 `ai-review.json`，回到应用的「笔记与 AI 分析」页面点击「读取 AI 结果」，逐条确认后写回。');
            lines.push('');
            return lines.join('\n');
        }

        exportPayload() {
            const state = this.load();
            const stats = this.getStats();
            return {
                schemaVersion: SCHEMA_VERSION,
                exportedAt: nowIso(),
                app: 'IELTS Atlas',
                stats,
                notes: clone(state.notes),
                aiInbox: clone(state.aiInbox)
            };
        }

        importPayload(payload, options) {
            const source = payload && typeof payload === 'object' ? payload : {};
            const notes = Array.isArray(source.notes)
                ? source.notes
                : (Array.isArray(payload) ? payload : []);
            const opts = options || {};
            const result = { added: 0, updated: 0, skipped: 0 };
            this.mutate((state) => {
                const index = new Map(state.notes.map((note, i) => [note.id, i]));
                notes.forEach((rawNote) => {
                    const note = normalizeNote(rawNote);
                    if (!note.examId || !note.content) {
                        result.skipped += 1;
                        return;
                    }
                    if (index.has(note.id)) {
                        const existing = state.notes[index.get(note.id)];
                        const shouldOverwrite = opts.prefer === 'imported'
                            || String(note.updatedAt) > String(existing.updatedAt);
                        if (!shouldOverwrite) {
                            result.skipped += 1;
                            return;
                        }
                        state.notes[index.get(note.id)] = note;
                        result.updated += 1;
                    } else {
                        index.set(note.id, state.notes.length);
                        state.notes.push(note);
                        result.added += 1;
                    }
                });
            });
            return result;
        }

        validateAiReview(payload) {
            const errors = [];
            const source = payload && typeof payload === 'object' ? payload : null;
            if (!source) {
                errors.push('AI 结果不是合法 JSON 对象');
                return { ok: false, errors, review: null };
            }
            if (source.schemaVersion && source.schemaVersion !== AI_REVIEW_SCHEMA_VERSION) {
                errors.push(`schemaVersion 不是 ${AI_REVIEW_SCHEMA_VERSION}`);
            }
            if (!Array.isArray(source.suggestions)) {
                errors.push('缺少 suggestions 数组');
                return { ok: false, errors, review: null };
            }
            const review = normalizeAiReview(source);
            if (review.suggestions.length === 0 && !review.summary) {
                errors.push('AI 结果既没有 summary 也没有 suggestions');
            }
            review.suggestions.forEach((suggestion, index) => {
                if (suggestion.action === 'annotate' && !suggestion.noteId) {
                    errors.push(`第 ${index + 1} 条 annotate 缺少 noteId`);
                }
                if (suggestion.action === 'tag' && !suggestion.noteId) {
                    errors.push(`第 ${index + 1} 条 tag 缺少 noteId`);
                }
                if (suggestion.action === 'create' && (!suggestion.examId || !suggestion.content)) {
                    errors.push(`第 ${index + 1} 条 create 缺少 examId 或 content`);
                }
                if (suggestion.action === 'annotate' && !suggestion.analysis) {
                    errors.push(`第 ${index + 1} 条 annotate 缺少 analysis`);
                }
            });
            return { ok: errors.length === 0, errors, review };
        }

        ingestAiReview(payload, options) {
            const validation = this.validateAiReview(payload);
            if (!validation.ok || !validation.review) {
                return { ok: false, errors: validation.errors, added: 0 };
            }
            const review = validation.review;
            const opts = options || {};
            let added = 0;
            this.mutate((state) => {
                const existingKeys = new Set(state.aiInbox.map((item) => {
                    const suggestion = item.suggestion || {};
                    return [suggestion.action, suggestion.noteId, suggestion.id, suggestion.content].join('|');
                }));
                review.suggestions.forEach((suggestion) => {
                    const key = [suggestion.action, suggestion.noteId, suggestion.id, suggestion.content].join('|');
                    if (existingKeys.has(key)) {
                        return;
                    }
                    existingKeys.add(key);
                    state.aiInbox.push({
                        id: generateId('inbox'),
                        receivedAt: nowIso(),
                        model: opts.model || review.model || '',
                        summary: review.summary,
                        status: 'pending',
                        suggestion: suggestion
                    });
                    added += 1;
                });
            });
            return { ok: true, errors: [], added, summary: review.summary, review };
        }

        listAiInbox(status) {
            const state = this.load();
            const wanted = status || 'pending';
            return state.aiInbox
                .filter((item) => wanted === 'all' || item.status === wanted)
                .map((item) => clone(item));
        }

        acceptSuggestion(inboxId) {
            const target = asString(inboxId);
            let applied = false;
            this.mutate((state) => {
                const item = state.aiInbox.find((entry) => entry.id === target && entry.status === 'pending');
                if (!item) {
                    return;
                }
                const suggestion = item.suggestion || {};
                if (suggestion.action === 'annotate' && suggestion.noteId) {
                    const note = state.notes.find((entry) => entry.id === suggestion.noteId);
                    if (note && suggestion.analysis) {
                        note.ai = Object.assign({}, note.ai || {}, {
                            analysis: suggestion.analysis,
                            model: item.model || (note.ai && note.ai.model) || '',
                            updatedAt: nowIso()
                        });
                        note.updatedAt = nowIso();
                        applied = true;
                    }
                } else if (suggestion.action === 'tag' && suggestion.noteId) {
                    const note = state.notes.find((entry) => entry.id === suggestion.noteId);
                    if (note && Array.isArray(suggestion.tags)) {
                        note.tags = normalizeTags(note.tags.concat(suggestion.tags));
                        note.ai = Object.assign({}, note.ai || {}, {
                            tags: normalizeTags(((note.ai && note.ai.tags) || []).concat(suggestion.tags)),
                            updatedAt: nowIso()
                        });
                        note.updatedAt = nowIso();
                        applied = true;
                    }
                } else if (suggestion.action === 'create' && suggestion.examId && suggestion.content) {
                    const note = normalizeNote({
                        examId: suggestion.examId,
                        examTitle: suggestion.examTitle || '',
                        examType: suggestion.examType || 'reading',
                        anchorType: 'question',
                        questionNumber: suggestion.questionNumber,
                        questionNumbers: suggestion.questionNumbers,
                        questionLabel: suggestion.questionNumber ? `Q${suggestion.questionNumber}` : '',
                        quote: suggestion.quote,
                        content: suggestion.content,
                        tags: suggestion.tags
                    });
                    note.ai = Object.assign({}, note.ai, {
                        model: item.model || '',
                        analysis: suggestion.analysis || '由 AI 建议创建',
                        updatedAt: nowIso()
                    });
                    state.notes.push(note);
                    applied = true;
                }
                if (applied) {
                    item.status = 'accepted';
                }
            });
            return applied;
        }

        rejectSuggestion(inboxId) {
            const target = asString(inboxId);
            let rejected = false;
            this.mutate((state) => {
                const item = state.aiInbox.find((entry) => entry.id === target && entry.status === 'pending');
                if (item) {
                    item.status = 'rejected';
                    rejected = true;
                }
            });
            return rejected;
        }

        acceptAllSuggestions() {
            const pending = this.listAiInbox('pending');
            let count = 0;
            pending.forEach((item) => {
                if (this.acceptSuggestion(item.id)) {
                    count += 1;
                }
            });
            return count;
        }

        getStorageInfo() {
            const storage = this.getLocalStorage();
            return {
                key: this.storageKey,
                available: Boolean(storage),
                size: storage ? String(storage.getItem(this.storageKey) || '').length : 0
            };
        }

        isFileSystemSupported() {
            return Boolean(global.showDirectoryPicker);
        }

        async connectDirectory() {
            if (!this.isFileSystemSupported()) {
                throw new Error('当前浏览器不支持文件夹授权（请使用桌面版 Chrome/Edge，并通过 http/https 访问）');
            }
            const handle = await global.showDirectoryPicker({ id: 'ielts-notes', mode: 'readwrite' });
            const permission = await this.ensureHandlePermission(handle, true);
            if (!permission) {
                throw new Error('未获得文件夹读写权限');
            }
            this.dirHandle = handle;
            if (this.idb) {
                try {
                    await this.idb.set(DIR_HANDLE_KEY, handle);
                } catch (error) {
                    console.warn('[AnnotationStore] 保存文件夹句柄失败:', error);
                }
            }
            return handle;
        }

        async restoreDirectory() {
            if (this.dirHandle || !this.idb) {
                return this.dirHandle;
            }
            try {
                const handle = await this.idb.get(DIR_HANDLE_KEY);
                if (!handle) {
                    return null;
                }
                const permission = await this.ensureHandlePermission(handle, false);
                if (permission) {
                    this.dirHandle = handle;
                }
                return handle;
            } catch (error) {
                console.warn('[AnnotationStore] 恢复文件夹句柄失败:', error);
                return null;
            }
        }

        async disconnectDirectory() {
            this.dirHandle = null;
            if (this.idb) {
                try {
                    await this.idb.remove(DIR_HANDLE_KEY);
                } catch (error) {
                    console.warn('[AnnotationStore] 移除文件夹句柄失败:', error);
                }
            }
            return true;
        }

        async ensureHandlePermission(handle, request) {
            if (!handle) {
                return false;
            }
            const opts = { mode: 'readwrite' };
            if (typeof handle.queryPermission === 'function') {
                const state = await handle.queryPermission(opts);
                if (state === 'granted') {
                    return true;
                }
                if (state === 'denied') {
                    return false;
                }
            }
            if (!request || typeof handle.requestPermission !== 'function') {
                return false;
            }
            const requested = await handle.requestPermission(opts);
            return requested === 'granted';
        }

        async ensureDirectoryReady(requestPermission) {
            const handle = this.dirHandle || await this.restoreDirectory();
            if (!handle) {
                throw new Error('尚未授权笔记文件夹');
            }
            const granted = await this.ensureHandlePermission(handle, Boolean(requestPermission));
            if (!granted) {
                throw new Error('笔记文件夹权限已失效，请重新授权');
            }
            this.dirHandle = handle;
            return handle;
        }

        async writeFileToDirectory(name, content, mimeType) {
            const handle = await this.ensureDirectoryReady(true);
            const fileHandle = await handle.getFileHandle(name, { create: true });
            const writable = await fileHandle.createWritable();
            try {
                await writable.write(new Blob([content], { type: mimeType || 'application/json' }));
            } finally {
                await writable.close();
            }
            return true;
        }

        async readFileFromDirectory(name, requestPermission) {
            const handle = await this.ensureDirectoryReady(requestPermission === true);
            try {
                const fileHandle = await handle.getFileHandle(name);
                const file = await fileHandle.getFile();
                return await file.text();
            } catch (error) {
                if (error && (error.name === 'NotFoundError' || /not found/i.test(String(error.message || '')))) {
                    return null;
                }
                throw error;
            }
        }

        async syncToDirectory() {
            const payload = this.exportPayload();
            const markdown = this.buildAiMarkdown();
            await this.writeFileToDirectory('annotations.json', JSON.stringify(payload, null, 2), 'application/json');
            await this.writeFileToDirectory('ai-context.md', markdown, 'text/markdown');
            return {
                files: ['annotations.json', 'ai-context.md'],
                exportedAt: payload.exportedAt
            };
        }

        async readAiReviewFromDirectory() {
            const raw = await this.readFileFromDirectory('ai-review.json', true);
            if (!raw) {
                throw new Error('文件夹中没有 ai-review.json，请先让 AI 生成分析结果');
            }
            const parsed = safeJsonParse(raw, null);
            if (!parsed) {
                throw new Error('ai-review.json 不是合法 JSON');
            }
            return parsed;
        }

        async readAiContextFromDirectory() {
            return this.readFileFromDirectory('ai-context.md', true);
        }
    }

    AnnotationStore.STORAGE_KEY = STORAGE_KEY;
    AnnotationStore.SCHEMA_VERSION = SCHEMA_VERSION;
    AnnotationStore.AI_REVIEW_SCHEMA_VERSION = AI_REVIEW_SCHEMA_VERSION;
    AnnotationStore.normalizeAiReview = normalizeAiReview;

    global.AnnotationStore = AnnotationStore;
    if (typeof global.getAnnotationStore !== 'function') {
        global.getAnnotationStore = function getAnnotationStore() {
            if (!global.__annotationStoreInstance) {
                global.__annotationStoreInstance = new AnnotationStore();
            }
            return global.__annotationStoreInstance;
        };
    }
})(typeof window !== 'undefined' ? window : globalThis);
