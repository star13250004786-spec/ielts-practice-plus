#!/usr/bin/env node
/**
 * 笔记文件桥 CLI（零 API、零网络）
 *
 * 用法：
 *   node scripts/notes-ai.mjs summary
 *   node scripts/notes-ai.mjs context [--out notes/ai-context.md]
 *   node scripts/notes-ai.mjs validate notes/ai-review.json
 *   node scripts/notes-ai.mjs apply notes/ai-review.json --yes
 *
 * apply 会修改 notes/annotations.json，只有显式传入 --yes 才会真正写入；
 * 这是「授权写入」在命令行侧的表达。
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const root = path.resolve(__dirname, '..');
const annotationsPath = path.join(root, 'notes', 'annotations.json');
const defaultContextPath = path.join(root, 'notes', 'ai-context.md');
const AI_REVIEW_SCHEMA = 'IeltsAiReviewV1';
const MAX_CONTENT = 20000;
const MAX_TAGS = 12;

function nowIso() {
    return new Date().toISOString();
}

function asString(value, max) {
    let text = value == null ? '' : String(value).replace(/\r\n?/g, '\n').trim();
    if (max && text.length > max) {
        text = text.slice(0, max);
    }
    return text;
}

function normalizeTags(value) {
    const list = Array.isArray(value) ? value : (typeof value === 'string' ? value.split(/[,，;；\s]+/) : []);
    const seen = new Set();
    const tags = [];
    list.forEach((item) => {
        const tag = asString(item, 24).replace(/^#+/, '');
        if (!tag || seen.has(tag.toLowerCase()) || tags.length >= MAX_TAGS) {
            return;
        }
        seen.add(tag.toLowerCase());
        tags.push(tag);
    });
    return tags;
}

async function readJson(filePath) {
    const text = await fs.readFile(filePath, 'utf8');
    return JSON.parse(text);
}

async function loadAnnotations() {
    try {
        return await readJson(annotationsPath);
    } catch (error) {
        if (error && error.code === 'ENOENT') {
            throw new Error(`未找到 ${path.relative(root, annotationsPath)}，请先在应用的笔记中心授权文件夹或导出笔记。`);
        }
        throw error;
    }
}

function normalizeNotes(payload) {
    const notes = Array.isArray(payload) ? payload : (payload && Array.isArray(payload.notes) ? payload.notes : []);
    return notes
        .filter((note) => note && typeof note === 'object')
        .map((note) => ({
            id: asString(note.id),
            examId: asString(note.examId),
            examTitle: asString(note.examTitle, 300),
            questionNumber: Number(note.questionNumber) || null,
            questionLabel: asString(note.questionLabel, 40),
            quote: asString(note.quote, 2000),
            content: asString(note.content, MAX_CONTENT),
            tags: normalizeTags(note.tags),
            updatedAt: asString(note.updatedAt) || nowIso(),
            ai: {
                analysis: asString(note.ai && note.ai.analysis, MAX_CONTENT),
                model: asString(note.ai && note.ai.model, 120),
                updatedAt: asString(note.ai && note.ai.updatedAt) || null
            }
        }));
}

function validateReview(payload) {
    const errors = [];
    if (!payload || typeof payload !== 'object') {
        return { ok: false, errors: ['不是合法 JSON 对象'] };
    }
    if (payload.schemaVersion && payload.schemaVersion !== AI_REVIEW_SCHEMA) {
        errors.push(`schemaVersion 应为 ${AI_REVIEW_SCHEMA}`);
    }
    if (!Array.isArray(payload.suggestions)) {
        errors.push('缺少 suggestions 数组');
        return { ok: false, errors };
    }
    if (!payload.summary && payload.suggestions.length === 0) {
        errors.push('既没有 summary 也没有 suggestions');
    }
    payload.suggestions.slice(0, 200).forEach((suggestion, index) => {
        if (!suggestion || typeof suggestion !== 'object') {
            errors.push(`第 ${index + 1} 条不是对象`);
            return;
        }
        const action = suggestion.action;
        if (['annotate', 'tag', 'create', 'summary'].indexOf(action) === -1) {
            errors.push(`第 ${index + 1} 条 action 非法：${action}`);
        }
        if ((action === 'annotate' || action === 'tag') && !suggestion.noteId) {
            errors.push(`第 ${index + 1} 条缺少 noteId`);
        }
        if (action === 'annotate' && !suggestion.analysis) {
            errors.push(`第 ${index + 1} 条缺少 analysis`);
        }
        if (action === 'create' && (!suggestion.examId || !suggestion.content)) {
            errors.push(`第 ${index + 1} 条 create 缺少 examId 或 content`);
        }
    });
    return { ok: errors.length === 0, errors };
}

async function commandSummary() {
    const payload = await loadAnnotations();
    const notes = normalizeNotes(payload);
    const exams = new Set(notes.map((note) => note.examId));
    const analyzed = notes.filter((note) => note.ai && note.ai.analysis).length;
    const questionNotes = notes.filter((note) => note.questionNumber).length;
    console.log(JSON.stringify({
        status: 'ok',
        total: notes.length,
        examCount: exams.size,
        questionNotes,
        analyzed,
        updatedAt: payload.updatedAt || null,
        file: path.relative(root, annotationsPath)
    }, null, 2));
}

function buildContextMarkdown(payload) {
    const notes = normalizeNotes(payload);
    const lines = [];
    lines.push('# IELTS 笔记 AI 上下文');
    lines.push('');
    lines.push(`- 生成时间：${nowIso()}`);
    lines.push(`- 笔记总数：${notes.length}`);
    lines.push(`- 关联题目：${new Set(notes.map((note) => note.examId)).size}`);
    lines.push('');
    lines.push('## 给 AI 的任务');
    lines.push('');
    lines.push('你是雅思备考助手。请分析下面的笔记，找出反复出现的薄弱点，并为每条笔记给出可操作的改进建议。');
    lines.push('输出一个 JSON 对象到 `notes/ai-review.json`，格式见 `notes/README.md`：');
    lines.push('`{"schemaVersion":"IeltsAiReviewV1","generatedAt":"...","model":"...","summary":"...","suggestions":[...]}`');
    lines.push('建议动作只使用 annotate / tag / create。不要修改原始 content，不要索取 API Key。所有建议需学生确认后才会写回。');
    lines.push('');
    lines.push('## 笔记数据');
    lines.push('');
    const grouped = new Map();
    notes.forEach((note) => {
        const key = note.examId || 'unknown';
        if (!grouped.has(key)) {
            grouped.set(key, []);
        }
        grouped.get(key).push(note);
    });
    if (!grouped.size) {
        lines.push('（暂无笔记）');
    }
    grouped.forEach((groupNotes, examId) => {
        lines.push(`### ${groupNotes[0].examTitle || examId} (${examId})`);
        lines.push('');
        groupNotes.forEach((note) => {
            lines.push(`#### [${note.id}] ${note.questionLabel || (note.questionNumber ? `Q${note.questionNumber}` : '整篇')}`);
            if (note.tags.length) {
                lines.push(`- 标签：${note.tags.join(' / ')}`);
            }
            if (note.quote) {
                lines.push(`- 摘录：${note.quote.replace(/\n/g, ' ')}`);
            }
            lines.push('');
            lines.push(note.content);
            if (note.ai.analysis) {
                lines.push('');
                lines.push(`> AI 批注：${note.ai.analysis}`);
            }
            lines.push('');
        });
    });
    lines.push('## 写回方式');
    lines.push('');
    lines.push('把分析结果写入 `notes/ai-review.json`，在应用里点「读取 AI 结果」，逐条确认后写回；或运行 `node scripts/notes-ai.mjs apply notes/ai-review.json --yes`。');
    lines.push('');
    return lines.join('\n');
}

async function commandContext(argv) {
    const outIndex = argv.indexOf('--out');
    const outPath = outIndex >= 0 && argv[outIndex + 1]
        ? path.resolve(root, argv[outIndex + 1])
        : defaultContextPath;
    const payload = await loadAnnotations();
    const markdown = buildContextMarkdown(payload);
    await fs.mkdir(path.dirname(outPath), { recursive: true });
    await fs.writeFile(outPath, markdown, 'utf8');
    console.log(JSON.stringify({ status: 'ok', file: path.relative(root, outPath), bytes: Buffer.byteLength(markdown) }, null, 2));
}

async function commandValidate(argv) {
    const file = argv[0] || path.join('notes', 'ai-review.json');
    const target = path.resolve(root, file);
    const payload = await readJson(target);
    const result = validateReview(payload);
    console.log(JSON.stringify({ status: result.ok ? 'pass' : 'fail', file: path.relative(root, target), errors: result.errors }, null, 2));
    if (!result.ok) {
        process.exitCode = 1;
    }
}

async function commandApply(argv) {
    const file = argv.find((arg) => !arg.startsWith('--')) || path.join('notes', 'ai-review.json');
    const confirmed = argv.indexOf('--yes') >= 0;
    const target = path.resolve(root, file);
    const review = await readJson(target);
    const validation = validateReview(review);
    if (!validation.ok) {
        console.error(JSON.stringify({ status: 'fail', errors: validation.errors }, null, 2));
        process.exitCode = 1;
        return;
    }
    const payload = await loadAnnotations();
    const notes = normalizeNotes(payload);
    const byId = new Map(notes.map((note) => [note.id, note]));
    let annotated = 0;
    let tagged = 0;
    let created = 0;
    const skipped = [];
    (review.suggestions || []).forEach((suggestion) => {
        if (suggestion.action === 'annotate') {
            const note = byId.get(asString(suggestion.noteId));
            if (!note) {
                skipped.push({ id: suggestion.id, reason: 'note_not_found' });
                return;
            }
            note.ai = Object.assign({}, note.ai, {
                analysis: asString(suggestion.analysis, MAX_CONTENT),
                model: asString(review.model, 120),
                updatedAt: nowIso()
            });
            note.updatedAt = nowIso();
            annotated += 1;
        } else if (suggestion.action === 'tag') {
            const note = byId.get(asString(suggestion.noteId));
            if (!note) {
                skipped.push({ id: suggestion.id, reason: 'note_not_found' });
                return;
            }
            note.tags = normalizeTags(note.tags.concat(suggestion.tags || []));
            note.updatedAt = nowIso();
            tagged += 1;
        } else if (suggestion.action === 'create') {
            const desiredId = suggestion.id
                ? `note_cli_${asString(suggestion.id)}`
                : `note_cli_${Date.now().toString(36)}`;
            if (notes.some((item) => item.id === desiredId)) {
                skipped.push({ id: suggestion.id, reason: 'already_exists' });
                return;
            }
            const note = {
                id: desiredId,
                examId: asString(suggestion.examId),
                examTitle: asString(suggestion.examTitle, 300),
                examType: asString(suggestion.examType) || 'reading',
                anchorType: 'question',
                questionNumber: Number(suggestion.questionNumber) || null,
                questionNumbers: suggestion.questionNumber ? [Number(suggestion.questionNumber)] : [],
                questionLabel: suggestion.questionNumber ? `Q${Number(suggestion.questionNumber)}` : '',
                quote: asString(suggestion.quote, 2000),
                content: asString(suggestion.content, MAX_CONTENT),
                tags: normalizeTags(suggestion.tags),
                createdAt: nowIso(),
                updatedAt: nowIso(),
                ai: {
                    analysis: asString(suggestion.analysis, MAX_CONTENT) || '由 AI 建议创建',
                    model: asString(review.model, 120),
                    updatedAt: nowIso()
                }
            };
            notes.push(note);
            created += 1;
        }
    });
    const summary = { status: confirmed ? 'ok' : 'dry-run', annotated, tagged, created, skipped, file: path.relative(root, annotationsPath) };
    if (!confirmed) {
        summary.hint = '未写入。确认无误后追加 --yes。';
        console.log(JSON.stringify(summary, null, 2));
        return;
    }
    const nextPayload = Object.assign({}, payload, {
        schemaVersion: 'IeltsAnnotationsV1',
        updatedAt: nowIso(),
        notes
    });
    await fs.writeFile(annotationsPath, JSON.stringify(nextPayload, null, 2), 'utf8');
    console.log(JSON.stringify(summary, null, 2));
}

async function main() {
    const argv = process.argv.slice(2);
    const command = argv[0];
    try {
        if (!command || command === 'help' || command === '--help') {
            console.log(`用法：
  node scripts/notes-ai.mjs summary
  node scripts/notes-ai.mjs context [--out notes/ai-context.md]
  node scripts/notes-ai.mjs validate notes/ai-review.json
  node scripts/notes-ai.mjs apply notes/ai-review.json --yes`);
            return;
        }
        if (command === 'summary') {
            await commandSummary();
        } else if (command === 'context') {
            await commandContext(argv.slice(1));
        } else if (command === 'validate') {
            await commandValidate(argv.slice(1));
        } else if (command === 'apply') {
            await commandApply(argv.slice(1));
        } else {
            console.error(`未知命令：${command}`);
            process.exitCode = 1;
        }
    } catch (error) {
        console.error(JSON.stringify({ status: 'error', message: error.message }, null, 2));
        process.exitCode = 1;
    }
}

main();
