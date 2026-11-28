#!/usr/bin/env node
/**
 * AnnotationStore 单元测试（零依赖，node 直接运行）
 */
import fs from 'fs';
import path from 'path';
import vm from 'vm';
import assert from 'assert';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const repoRoot = path.resolve(__dirname, '..', '..', '..');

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
        }
    };
}

function loadStore() {
    const source = fs.readFileSync(path.join(repoRoot, 'js', 'core', 'annotationStore.js'), 'utf8');
    const storage = createStorage();
    let uuid = 0;
    const context = vm.createContext({
        console,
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
    const Store = context.AnnotationStore;
    const store = new Store();
    return { store, storage, context };
}

function testCrud() {
    const { store } = loadStore();
    const note = store.upsertNote({
        examId: 'p1-high-01',
        examTitle: 'A Brief History of Tea',
        questionNumber: 5,
        questionNumbers: [5, 6],
        content: '先抓段落功能，再对照 headings。',
        tags: '同义替换, 定位'
    });
    assert(note && note.id, 'note should have id');
    assert.deepStrictEqual(note.tags, ['同义替换', '定位']);
    assert.strictEqual(store.listNotes({ examId: 'p1-high-01' }).length, 1);
    assert.strictEqual(store.listNotes({ query: 'headings' }).length, 1);
    assert.strictEqual(store.listNotes({ examId: 'nope' }).length, 0);
    assert.strictEqual(store.listNotes({ tag: '定位' }).length, 1);

    const updated = store.upsertNote({
        id: note.id,
        examId: 'p1-high-01',
        content: '更新后的内容',
        tags: ['主旨题']
    });
    assert.strictEqual(updated.id, note.id);
    assert.strictEqual(updated.content, '更新后的内容');
    assert.deepStrictEqual(updated.tags, ['主旨题']);
    assert.strictEqual(updated.createdAt, note.createdAt);

    const partiallyUpdated = store.upsertNote({ id: note.id, examId: 'p1-high-01', content: '只改正文' });
    assert.deepStrictEqual(partiallyUpdated.tags, ['主旨题']);

    assert.strictEqual(store.deleteNote(note.id), true);
    assert.strictEqual(store.getNote(note.id), null);
}

function testValidationAndAiInbox() {
    const { store } = loadStore();
    const note = store.upsertNote({
        examId: 'p1-high-01',
        content: '笔记内容',
        questionNumber: 2
    });

    const bad = store.validateAiReview({ schemaVersion: 'Wrong', suggestions: 'nope' });
    assert.strictEqual(bad.ok, false);
    assert(bad.errors.length >= 1);

    const review = {
        schemaVersion: 'IeltsAiReviewV1',
        generatedAt: new Date().toISOString(),
        model: 'test-model',
        summary: '整体诊断',
        suggestions: [
            { id: 's1', action: 'annotate', noteId: note.id, analysis: '补一句排除理由' },
            { id: 's2', action: 'tag', noteId: note.id, tags: ['主旨题'] },
            { id: 's3', action: 'create', examId: 'p1-high-01', questionNumber: 9, content: '新增笔记', tags: ['复习'] },
            { id: 's4', action: 'annotate', noteId: 'missing-note', analysis: '目标不存在' }
        ]
    };
    const ingested = store.ingestAiReview(review);
    assert.strictEqual(ingested.ok, true);
    assert.strictEqual(store.listAiInbox('pending').length, 4);

    const pending = store.listAiInbox('pending');
    assert.strictEqual(store.acceptSuggestion(pending[0].id), true);
    assert.strictEqual(store.getNote(note.id).ai.analysis, '补一句排除理由');
    assert.strictEqual(store.acceptSuggestion(pending[1].id), true);
    assert.deepStrictEqual(store.getNote(note.id).tags, ['主旨题']);
    assert.strictEqual(store.acceptSuggestion(pending[2].id), true);
    assert.strictEqual(store.listNotes({ examId: 'p1-high-01' }).length, 2);
    assert.strictEqual(store.acceptSuggestion(pending[3].id), false);
    assert.strictEqual(store.rejectSuggestion(pending[3].id), true);
    assert.strictEqual(store.listAiInbox('pending').length, 0);

    // 去重：同一份 result 再导入不应产生重复
    const again = store.ingestAiReview(review);
    assert.strictEqual(again.added, 0);
}

function testExportImportAndMarkdown() {
    const { store } = loadStore();
    store.upsertNote({
        examId: 'p1-high-01',
        examTitle: 'Tea',
        questionNumber: 1,
        content: '导出测试',
        tags: ['词汇'],
        ai: { analysis: '已有批注' }
    });
    const payload = store.exportPayload();
    assert.strictEqual(payload.schemaVersion, 'IeltsAnnotationsV1');
    assert.strictEqual(payload.notes.length, 1);
    const markdown = store.buildAiMarkdown();
    assert(markdown.includes('IELTS 笔记 AI 上下文'));
    assert(markdown.includes('导出测试'));
    assert(markdown.includes('ai-review.json'));

    const { store: fresh } = loadStore();
    const result = fresh.importPayload(payload, { prefer: 'imported' });
    assert.strictEqual(result.added, 1);
    assert.strictEqual(fresh.getStats().total, 1);
    const duplicate = fresh.importPayload(payload, { prefer: 'imported' });
    assert.strictEqual(duplicate.added, 0);
    assert.strictEqual(duplicate.updated, 1);
}

async function testFileBridge() {
    const { store } = loadStore();
    store.upsertNote({ examId: 'p1-high-01', content: '文件桥测试', questionNumber: 1 });
    const files = new Map();
    const dirHandle = {
        async queryPermission() { return 'granted'; },
        async requestPermission() { return 'granted'; },
        async getFileHandle(name) {
            return {
                async createWritable() {
                    return {
                        async write(blob) {
                            let text = '';
                            if (typeof blob === 'string') {
                                text = blob;
                            } else if (blob && typeof blob.text === 'function') {
                                text = await blob.text();
                            } else if (blob && Array.isArray(blob.parts)) {
                                text = blob.parts.join('');
                            }
                            files.set(name, text);
                        },
                        async close() { }
                    };
                },
                async getFile() {
                    if (!files.has(name)) {
                        const error = new Error('not found');
                        error.name = 'NotFoundError';
                        throw error;
                    }
                    return { async text() { return files.get(name); } };
                }
            };
        },
        async getFile(name) {
            if (!files.has(name)) {
                const error = new Error('not found');
                error.name = 'NotFoundError';
                throw error;
            }
            return { async text() { return files.get(name); } };
        }
    };
    store.dirHandle = dirHandle;
    store.idb = null;
    const result = await store.syncToDirectory();
    assert(result.files.includes('annotations.json'));
    assert(result.files.includes('ai-context.md'));
    assert(files.has('annotations.json'));
    assert(files.has('ai-context.md'));
    const exported = JSON.parse(files.get('annotations.json'));
    assert.strictEqual(exported.notes.length, 1);
    assert(files.get('ai-context.md').includes('文件桥测试'));

    files.set('ai-review.json', JSON.stringify({
        schemaVersion: 'IeltsAiReviewV1',
        summary: '读取测试',
        suggestions: [{ id: 's1', action: 'annotate', noteId: exported.notes[0].id, analysis: '文件桥批注' }]
    }));
    const review = await store.readAiReviewFromDirectory();
    assert.strictEqual(review.schemaVersion, 'IeltsAiReviewV1');
    assert.strictEqual(store.ingestAiReview(review).added, 1);
    assert.strictEqual(store.acceptAllSuggestions(), 1);
    assert.strictEqual(store.getNote(exported.notes[0].id).ai.analysis, '文件桥批注');
}

function testRejectsEmptyAndMissingExam() {
    const { store } = loadStore();
    assert.throws(() => store.upsertNote({ content: '没有 examId' }), /缺少题目 ID/);
    assert.throws(() => store.upsertNote({ examId: 'x', content: '   ' }), /内容不能为空/);
}

try {
    testCrud();
    testValidationAndAiInbox();
    testExportImportAndMarkdown();
    testRejectsEmptyAndMissingExam();
    await testFileBridge();
    console.log(JSON.stringify({
        status: 'pass',
        detail: 'annotation store CRUD, AI review ingestion/approval, export/import and file bridge sync are covered'
    }, null, 2));
} catch (error) {
    console.log(JSON.stringify({
        status: 'fail',
        detail: error && error.stack ? error.stack : String(error)
    }, null, 2));
    process.exit(1);
}
