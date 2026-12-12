/**
 * 笔记中心（含 AI 文件桥接）
 *
 * 功能：
 * - 浏览 / 搜索 / 编辑 / 删除所有练习笔记；
 * - 导出笔记为 JSON / Markdown；
 * - 授权本地 notes 文件夹后，自动写出 annotations.json 与 ai-context.md；
 * - 读取 AI 写回的 ai-review.json，逐条审核后才写回笔记（零 API Key）。
 */
(function initNotesView(global) {
    'use strict';

    if (global.NotesView) {
        return;
    }

    const VIEW_ID = 'notes-view';
    const FILE_INPUT_ID = 'notes-import-input';

    function escapeHtml(value) {
        return String(value == null ? '' : value)
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;')
            .replace(/'/g, '&#39;');
    }

    function formatTime(value) {
        if (!value) {
            return '';
        }
        const date = new Date(value);
        if (Number.isNaN(date.getTime())) {
            return '';
        }
        const pad = (num) => String(num).padStart(2, '0');
        return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
    }

    function notify(message, type) {
        if (typeof global.showMessage === 'function') {
            global.showMessage(message, type || 'info');
        } else {
            console.log(`[NotesView] ${message}`);
        }
    }

    function downloadText(filename, content, mime) {
        const blob = new Blob([content], { type: mime || 'text/plain;charset=utf-8' });
        const url = URL.createObjectURL(blob);
        const anchor = document.createElement('a');
        anchor.href = url;
        anchor.download = filename;
        document.body.appendChild(anchor);
        anchor.click();
        document.body.removeChild(anchor);
        URL.revokeObjectURL(url);
    }

    function getExamIndex() {
        try {
            if (typeof global.getReadingExamIndex === 'function') {
                const list = global.getReadingExamIndex();
                if (Array.isArray(list) && list.length) {
                    return list;
                }
            }
            if (Array.isArray(global.examIndex) && global.examIndex.length) {
                return global.examIndex;
            }
            if (Array.isArray(global.readingExamIndex) && global.readingExamIndex.length) {
                return global.readingExamIndex;
            }
        } catch (error) {
            console.warn('[NotesView] 读取题库索引失败:', error);
        }
        return [];
    }

    class NotesView {
        constructor() {
            this.root = null;
            this.store = null;
            this.mounted = false;
            this.filter = {
                query: '',
                examId: 'all',
                tag: 'all'
            };
            this.selectedNoteId = null;
            this.editor = {
                id: null,
                examId: '',
                questionNumber: '',
                quote: '',
                content: '',
                tags: ''
            };
            this.aiStatus = {
                supported: false,
                connected: false,
                permission: 'unknown',
                message: '',
                messageType: '',
                busy: false,
                lastSync: ''
            };
            // AI 直连（各家官方 API）状态
            this.aiApi = {
                busy: false,
                controller: null,
                modelCache: {}
            };
            this.bound = false;
        }

        getStore() {
            if (this.store) {
                return this.store;
            }
            try {
                if (typeof global.getAnnotationStore === 'function') {
                    this.store = global.getAnnotationStore();
                } else if (typeof global.AnnotationStore === 'function') {
                    this.store = new global.AnnotationStore();
                }
            } catch (error) {
                console.warn('[NotesView] 笔记存储初始化失败:', error);
            }
            return this.store;
        }

        mount() {
            const host = document.getElementById(VIEW_ID);
            if (!host) {
                console.warn('[NotesView] 未找到 #notes-view');
                return this;
            }
            this.root = host;
            host.removeAttribute('hidden');
            const moreNav = document.querySelector('.nav-btn[data-view="more"]');
            if (moreNav) {
                document.querySelectorAll('.nav-btn').forEach((btn) => btn.classList.remove('active'));
                moreNav.classList.add('active');
            }
            if (!this.mounted) {
                host.innerHTML = this.renderShell();
                this.mounted = true;
                this.bindEvents();
                this.syncAiApiForm();
            }
            this.render();
            this.refreshDirectoryStatus();
            return this;
        }

        open() {
            const ensure = global.AppEntry && typeof global.AppEntry.ensureMoreToolsGroup === 'function'
                ? global.AppEntry.ensureMoreToolsGroup()
                : Promise.resolve();
            return Promise.resolve(ensure)
                .catch((error) => {
                    console.warn('[NotesView] 加载笔记中心模块失败:', error);
                })
                .then(() => {
                    const host = document.getElementById(VIEW_ID);
                    if (host) {
                        host.removeAttribute('hidden');
                    }
                    if (global.app && typeof global.app.navigateToView === 'function') {
                        global.app.navigateToView('notes');
                    } else if (host) {
                        document.querySelectorAll('.view').forEach((view) => view.classList.remove('active'));
                        host.classList.add('active');
                    }
                    const moreBtn = document.querySelector('.nav-btn[data-view="more"]');
                    if (moreBtn) {
                        document.querySelectorAll('.nav-btn').forEach((btn) => btn.classList.remove('active'));
                        moreBtn.classList.add('active');
                    }
                    this.mount();
                });
        }

        renderShell() {
            return `
                <div class="notes-center" data-notes-root>
                    <header class="notes-center-header">
                        <div class="notes-center-heading">
                            <h2>📓 笔记与 AI 分析</h2>
                            <p>做题时随手记，复习时集中看。AI 通过本地文件读取笔记，分析结果需要你逐条确认才会写回。</p>
                        </div>
                        <div class="notes-center-header-actions">
                            <button type="button" class="notes-center-btn primary" data-notes-action="new">
                                + 新建笔记
                            </button>
                            <button type="button" class="notes-center-btn" data-notes-action="export-all">
                                导出 JSON
                            </button>
                            <button type="button" class="notes-center-btn" data-notes-action="import-file">
                                导入
                            </button>
                        </div>
                    </header>
                    <div class="notes-center-stats" data-notes-role="stats"></div>
                    <div class="notes-center-layout">
                        <aside class="notes-list-panel">
                            <div class="notes-list-toolbar">
                                <input type="search" data-notes-role="search" placeholder="搜索笔记内容、题号或标签" aria-label="搜索笔记" />
                                <div class="notes-list-filters">
                                    <select data-notes-role="exam-filter" aria-label="按题目筛选">
                                        <option value="all">全部题目</option>
                                    </select>
                                    <select data-notes-role="tag-filter" aria-label="按标签筛选">
                                        <option value="all">全部标签</option>
                                    </select>
                                </div>
                            </div>
                            <div class="notes-list" data-notes-role="list"></div>
                        </aside>
                        <section class="notes-editor-panel" data-notes-role="editor"></section>
                    </div>
                    <section class="notes-ai-panel notes-ai-api-panel">
                        <header class="notes-ai-header">
                            <div>
                                <h3>🧠 AI 直连分析</h3>
                                <p>填一次 API Key，就能在应用内直接分析全部笔记，支持 DeepSeek / ChatGPT / Gemini / Claude 官方接口。Key 只保存在本机浏览器，请求由浏览器直接发往你选择的服务商，不经过任何中转。分析结果同样先进入待审核列表。</p>
                            </div>
                            <span class="notes-ai-badge" data-notes-role="ai-api-badge">未配置</span>
                        </header>
                        <div class="notes-ai-form">
                            <label class="notes-ai-field">
                                <span>服务商</span>
                                <select data-notes-role="ai-provider">
                                    <option value="deepseek">DeepSeek</option>
                                    <option value="openai">ChatGPT（OpenAI）</option>
                                    <option value="gemini">Gemini（Google）</option>
                                    <option value="claude">Claude（Anthropic）</option>
                                </select>
                            </label>
                            <label class="notes-ai-field">
                                <span>模型</span>
                                <input type="text" list="notes-ai-model-options" data-notes-role="ai-model" spellcheck="false" autocomplete="off" placeholder="模型名" />
                                <datalist id="notes-ai-model-options" data-notes-role="ai-model-options"></datalist>
                            </label>
                            <label class="notes-ai-field">
                                <span>API Key</span>
                                <input type="password" data-notes-role="ai-key" autocomplete="off" spellcheck="false" placeholder="只保存在本机浏览器" />
                            </label>
                            <label class="notes-ai-field notes-ai-field--check">
                                <input type="checkbox" data-notes-role="ai-remember" />
                                <span>记住 Key</span>
                            </label>
                        </div>
                        <label class="notes-ai-field notes-ai-field--wide">
                            <span>补充要求（可选）</span>
                            <input type="text" data-notes-role="ai-extra" maxlength="500" placeholder="例如：重点分析段落标题题、同义替换和定位" />
                        </label>
                        <details class="notes-ai-advanced">
                            <summary>高级设置（接口地址 / 自建代理）</summary>
                            <label class="notes-ai-field notes-ai-field--wide">
                                <span>Base URL</span>
                                <input type="url" data-notes-role="ai-base" spellcheck="false" autocomplete="off" />
                            </label>
                            <p class="notes-ai-field-hint">默认使用官方地址。如果浏览器直连被跨域拦截，可以填自建代理地址；不想处理 Key 时可用下方的文件桥接。</p>
                        </details>
                        <div class="notes-ai-actions">
                            <button type="button" class="notes-center-btn primary" data-notes-action="run-ai-api">
                                开始分析
                            </button>
                            <button type="button" class="notes-center-btn" data-notes-action="fetch-ai-models">
                                获取模型列表
                            </button>
                            <button type="button" class="notes-center-btn" data-notes-action="clear-ai-key">
                                清除 Key
                            </button>
                        </div>
                        <div class="notes-ai-status" data-notes-role="ai-api-status"></div>
                    </section>
                    <section class="notes-ai-panel">
                        <header class="notes-ai-header">
                            <div>
                                <h3>🗂️ AI 文件桥接（零 API）</h3>
                                <p>不填 Key、应用不联网：AI 读取 <code>annotations.json</code> / <code>ai-context.md</code>，把分析写入 <code>ai-review.json</code>，你确认后才会写回。想用本地 coding agent 或任何不提供 API 的模型时走这条路。</p>
                            </div>
                            <span class="notes-ai-badge" data-notes-role="ai-badge">未连接</span>
                        </header>
                        <div class="notes-ai-status" data-notes-role="ai-status"></div>
                        <div class="notes-ai-actions">
                            <button type="button" class="notes-center-btn primary" data-notes-action="connect-dir">
                                授权笔记文件夹
                            </button>
                            <button type="button" class="notes-center-btn" data-notes-action="sync-dir">
                                同步到文件夹
                            </button>
                            <button type="button" class="notes-center-btn" data-notes-action="read-ai">
                                读取 AI 结果
                            </button>
                            <button type="button" class="notes-center-btn" data-notes-action="import-ai">
                                导入 AI 结果
                            </button>
                            <button type="button" class="notes-center-btn" data-notes-action="copy-prompt">
                                复制 AI 提示词
                            </button>
                            <button type="button" class="notes-center-btn" data-notes-action="download-context">
                                下载 AI 上下文
                            </button>
                            <button type="button" class="notes-center-btn danger" data-notes-action="clear-all">
                                清空笔记
                            </button>
                        </div>
                        <div class="notes-ai-inbox" data-notes-role="ai-inbox"></div>
                    </section>
                    <input type="file" id="${FILE_INPUT_ID}" accept="application/json,.json" hidden />
                </div>
            `;
        }

        bindEvents() {
            if (this.bound || !this.root) {
                return;
            }
            this.bound = true;
            this.root.addEventListener('click', (event) => {
                const actionButton = event.target.closest('[data-notes-action]');
                if (actionButton) {
                    event.preventDefault();
                    this.handleAction(actionButton.dataset.notesAction, actionButton);
                    return;
                }
                const noteItem = event.target.closest('[data-note-row]');
                if (noteItem) {
                    event.preventDefault();
                    this.selectNote(noteItem.dataset.noteRow);
                }
            });
            this.root.addEventListener('input', (event) => {
                const role = event.target.dataset.notesRole;
                if (role === 'search') {
                    this.filter.query = event.target.value;
                    this.renderList();
                    return;
                }
                // 编辑区输入实时同步到内存，避免外部事件（另一个标签页保存笔记、
                // 题库索引加载等）触发重渲染时把未保存的草稿清空。
                if (typeof role === 'string' && role.indexOf('editor-') === 0) {
                    this.captureEditorFromDom();
                }
                if (role === 'ai-key' || role === 'ai-model' || role === 'ai-base') {
                    this.renderAiApiStatus();
                }
            });
            this.root.addEventListener('change', (event) => {
                const role = event.target.dataset.notesRole;
                if (role === 'exam-filter') {
                    this.filter.examId = event.target.value;
                    this.renderList();
                } else if (role === 'tag-filter') {
                    this.filter.tag = event.target.value;
                    this.renderList();
                } else if (role === 'ai-provider') {
                    this.applyAiProvider(event.target.value);
                } else if (role === 'ai-remember') {
                    // 勾选「记住」时立刻按新策略落盘/清理 Key
                    this.persistAiForm(true);
                    this.renderAiApiStatus();
                } else if (role === 'ai-model' || role === 'ai-base' || role === 'ai-extra') {
                    this.persistAiForm();
                }
            });
            this.root.addEventListener('submit', (event) => {
                if (event.target.matches('[data-notes-form="editor"]')) {
                    event.preventDefault();
                    this.saveEditor();
                }
            });
            this.root.addEventListener('keydown', (event) => {
                if (event.target.matches('[data-notes-role="editor-content"]')
                    && event.key === 'Enter'
                    && (event.metaKey || event.ctrlKey)) {
                    event.preventDefault();
                    this.saveEditor();
                }
            });
            const fileInput = document.getElementById(FILE_INPUT_ID);
            if (fileInput) {
                fileInput.addEventListener('change', () => {
                    const file = fileInput.files && fileInput.files[0];
                    fileInput.value = '';
                    if (!file) {
                        return;
                    }
                    this.handleImportFile(file);
                });
            }
            const refresh = () => {
                if (this.mounted) {
                    this.render();
                }
            };
            global.addEventListener('ielts-annotations-changed', () => {
                refresh();
                if (this.aiStatus.connected && this.aiStatus.permission === 'granted') {
                    if (this.autoSyncTimer) {
                        global.clearTimeout(this.autoSyncTimer);
                    }
                    this.autoSyncTimer = global.setTimeout(() => {
                        this.getStore().syncToDirectory().then(() => {
                            this.aiStatus.lastSync = new Date().toISOString();
                            this.renderAiStatus('笔记已自动同步到文件夹。', 'success');
                        }).catch((error) => {
                            this.renderAiStatus(`自动同步失败：${error.message || '未知错误'}`, 'error');
                        });
                    }, 900);
                }
            });
            global.addEventListener('storage', (event) => {
                if (!event || event.key === null || event.key === 'ielts_annotations_v1') {
                    refresh();
                }
            });
            global.addEventListener('examIndexLoaded', () => {
                if (this.mounted) {
                    this.render();
                }
            });
        }

        handleAction(action) {
            switch (action) {
                case 'new':
                    this.startNewNote();
                    break;
                case 'export-all':
                    this.exportAll();
                    break;
                case 'import-file':
                    document.getElementById(FILE_INPUT_ID)?.click();
                    break;
                case 'connect-dir':
                    this.connectDirectory();
                    break;
                case 'sync-dir':
                    this.syncDirectory();
                    break;
                case 'read-ai':
                    this.readAiReview();
                    break;
                case 'import-ai':
                    this.promptImportAi();
                    break;
                case 'copy-prompt':
                    this.copyPrompt();
                    break;
                case 'download-context':
                    this.downloadContext();
                    break;
                case 'clear-all':
                    this.clearAll();
                    break;
                case 'save-note':
                    this.saveEditor();
                    break;
                case 'delete-note':
                    this.deleteSelected();
                    break;
                case 'download-current':
                    this.downloadCurrent();
                    break;
                case 'accept-all':
                    this.acceptAllAi();
                    break;
                case 'run-ai-api':
                    this.runAiAnalysis();
                    break;
                case 'fetch-ai-models':
                    this.fetchAiModels();
                    break;
                case 'clear-ai-key':
                    this.clearAiKey();
                    break;
                default:
                    break;
            }
        }

        render() {
            if (!this.root) {
                return;
            }
            const store = this.getStore();
            if (!store) {
                this.root.innerHTML = '<div class="notes-center-empty">笔记存储不可用，请检查浏览器本地存储权限。</div>';
                return;
            }
            const focusState = this.captureEditorFocus();
            this.renderStats();
            this.renderList();
            this.renderEditor();
            this.renderAiInbox();
            this.renderAiStatus();
            this.restoreEditorFocus(focusState);
        }

        /**
         * 重渲染前记录编辑区焦点与光标位置，并在重渲染后恢复，
         * 否则输入过程中一旦触发 render()（如 storage 事件）就会丢焦点、丢草稿。
         */
        captureEditorFocus() {
            if (!this.root) {
                return null;
            }
            const active = document.activeElement;
            if (!active || !active.dataset || !this.root.contains(active)) {
                return null;
            }
            if (typeof active.closest !== 'function' || !active.closest('.notes-editor')) {
                return null;
            }
            const role = active.dataset.notesRole || '';
            if (role.indexOf('editor-') !== 0) {
                return null;
            }
            this.captureEditorFromDom();
            return {
                role,
                start: typeof active.selectionStart === 'number' ? active.selectionStart : null,
                end: typeof active.selectionEnd === 'number' ? active.selectionEnd : null
            };
        }

        restoreEditorFocus(focusState) {
            if (!focusState || !this.root) {
                return;
            }
            const el = this.root.querySelector(`[data-notes-role="${focusState.role}"]`);
            if (!el) {
                return;
            }
            try {
                el.focus();
                if (focusState.start != null && typeof el.setSelectionRange === 'function') {
                    el.setSelectionRange(focusState.start, focusState.end != null ? focusState.end : focusState.start);
                }
            } catch (error) {
                // 忽略焦点恢复失败
            }
        }

        renderStats() {
            const el = this.root.querySelector('[data-notes-role="stats"]');
            if (!el) {
                return;
            }
            const stats = this.getStore().getStats();
            const cards = [
                { label: '笔记总数', value: stats.total, hint: '做题时随手记录' },
                { label: '关联题目', value: stats.examCount, hint: '按篇统计' },
                { label: '题目笔记', value: stats.questionNotes, hint: '带题号的笔记' },
                { label: '已获 AI 批注', value: stats.analyzed, hint: '需你确认写回' },
                { label: '待审核建议', value: stats.pendingSuggestions, hint: 'AI 写回前的缓冲' }
            ];
            el.innerHTML = cards.map((card) => `
                <div class="notes-stat-card">
                    <span class="notes-stat-label">${escapeHtml(card.label)}</span>
                    <strong class="notes-stat-value">${escapeHtml(String(card.value))}</strong>
                    <span class="notes-stat-hint">${escapeHtml(card.hint)}</span>
                </div>
            `).join('');
        }

        getExamOptions() {
            const store = this.getStore();
            const state = store.load();
            const map = new Map();
            state.notes.forEach((note) => {
                if (note.examId) {
                    map.set(note.examId, note.examTitle || note.examId);
                }
            });
            getExamIndex().forEach((exam) => {
                const id = exam && (exam.id || exam.examId);
                if (id && !map.has(String(id))) {
                    map.set(String(id), exam.title || String(id));
                }
            });
            return Array.from(map.entries());
        }

        renderList() {
            const listEl = this.root.querySelector('[data-notes-role="list"]');
            const examFilter = this.root.querySelector('[data-notes-role="exam-filter"]');
            const tagFilter = this.root.querySelector('[data-notes-role="tag-filter"]');
            if (!listEl) {
                return;
            }
            const store = this.getStore();
            const state = store.load();
            const exams = this.getExamOptions();
            const tags = new Set();
            state.notes.forEach((note) => (note.tags || []).forEach((tag) => tags.add(tag)));

            if (examFilter) {
                const current = this.filter.examId;
                examFilter.innerHTML = '<option value="all">全部题目</option>'
                    + exams.map(([id, title]) => `<option value="${escapeHtml(id)}">${escapeHtml(title)}</option>`).join('');
                examFilter.value = current;
            }
            if (tagFilter) {
                const current = this.filter.tag;
                tagFilter.innerHTML = '<option value="all">全部标签</option>'
                    + Array.from(tags).sort().map((tag) => `<option value="${escapeHtml(tag)}">${escapeHtml(tag)}</option>`).join('');
                tagFilter.value = current;
            }

            const notes = store.listNotes({
                query: this.filter.query,
                examId: this.filter.examId === 'all' ? '' : this.filter.examId,
                tag: this.filter.tag === 'all' ? '' : this.filter.tag
            });
            if (!notes.length) {
                listEl.innerHTML = '<div class="notes-center-empty">还没有笔记。练习页右上角的「笔记」按钮，或上面的「+ 新建笔记」都可以开始。</div>';
                return;
            }
            listEl.innerHTML = notes.map((note) => {
                const label = note.questionLabel || (note.questionNumber ? `Q${note.questionNumber}` : '整篇');
                const active = this.selectedNoteId === note.id ? ' active' : '';
                const tagsHtml = (note.tags || []).slice(0, 4).map((tag) => `<span class="notes-list-tag">${escapeHtml(tag)}</span>`).join('');
                const aiDot = note.ai && note.ai.analysis ? '<span class="notes-list-ai-dot" title="有 AI 批注"></span>' : '';
                return `
                    <article class="notes-list-item${active}" data-note-row="${escapeHtml(note.id)}" role="button" tabindex="0">
                        <div class="notes-list-item-head">
                            <span class="notes-list-q">${escapeHtml(label)}</span>
                            ${aiDot}
                            <span class="notes-list-time">${escapeHtml(formatTime(note.updatedAt))}</span>
                        </div>
                        <div class="notes-list-exam">${escapeHtml(note.examTitle || note.examId)}</div>
                        <div class="notes-list-preview">${escapeHtml(String(note.content || '').slice(0, 120))}</div>
                        ${tagsHtml ? `<div class="notes-list-tags">${tagsHtml}</div>` : ''}
                    </article>
                `;
            }).join('');
        }

        renderEditor() {
            const editorEl = this.root.querySelector('[data-notes-role="editor"]');
            if (!editorEl) {
                return;
            }
            const store = this.getStore();
            const note = this.editor.id ? store.getNote(this.editor.id) : null;
            if (this.editor.id && !note) {
                this.editor = { id: null, examId: '', questionNumber: '', quote: '', content: '', tags: '' };
            }
            const exams = this.getExamOptions();
            const selectedExam = this.editor.examId || (exams[0] ? exams[0][0] : '');
            const examOptions = exams.map(([id, title]) => (
                `<option value="${escapeHtml(id)}"${id === selectedExam ? ' selected' : ''}>${escapeHtml(title)}</option>`
            )).join('');
            const isEditing = Boolean(this.editor.id && note);
            const aiAnalysis = note && note.ai && note.ai.analysis ? note.ai.analysis : '';
            editorEl.innerHTML = `
                <form class="notes-editor" data-notes-form="editor">
                    <div class="notes-editor-head">
                        <h3>${isEditing ? '编辑笔记' : '新建笔记'}</h3>
                        <span class="notes-editor-tip">⌘/Ctrl + Enter 保存</span>
                    </div>
                    <label class="notes-field">
                        <span>题目</span>
                        <select data-notes-role="editor-exam" required>
                            ${examOptions || '<option value="">暂无可用题目</option>'}
                        </select>
                    </label>
                    <div class="notes-field-row">
                        <label class="notes-field">
                            <span>题号（可选）</span>
                            <input type="number" min="1" step="1" data-notes-role="editor-question" value="${escapeHtml(this.editor.questionNumber)}" placeholder="例如 5" />
                        </label>
                        <label class="notes-field">
                            <span>标签（逗号分隔）</span>
                            <input type="text" data-notes-role="editor-tags" value="${escapeHtml(this.editor.tags)}" placeholder="同义替换, 定位" />
                        </label>
                    </div>
                    <label class="notes-field">
                        <span>摘录（可选）</span>
                        <input type="text" data-notes-role="editor-quote" value="${escapeHtml(this.editor.quote)}" placeholder="原文或题干摘录" />
                    </label>
                    <label class="notes-field">
                        <span>笔记内容</span>
                        <textarea data-notes-role="editor-content" rows="10" placeholder="记录你的解题思路、同义替换、定位句、易错点…">${escapeHtml(this.editor.content)}</textarea>
                    </label>
                    ${aiAnalysis ? `
                        <div class="notes-editor-ai">
                            <strong>AI 批注</strong>
                            <div>${escapeHtml(aiAnalysis)}</div>
                        </div>
                    ` : ''}
                    <div class="notes-editor-actions">
                        ${isEditing ? '<button type="button" class="notes-center-btn danger" data-notes-action="delete-note">删除</button>' : ''}
                        ${isEditing ? '<button type="button" class="notes-center-btn" data-notes-action="download-current">下载本条</button>' : ''}
                        <span class="notes-editor-spacer"></span>
                        <button type="submit" class="notes-center-btn primary">保存笔记</button>
                    </div>
                </form>
            `;
        }

        captureEditorFromDom() {
            const examEl = this.root.querySelector('[data-notes-role="editor-exam"]');
            const questionEl = this.root.querySelector('[data-notes-role="editor-question"]');
            const quoteEl = this.root.querySelector('[data-notes-role="editor-quote"]');
            const contentEl = this.root.querySelector('[data-notes-role="editor-content"]');
            const tagsEl = this.root.querySelector('[data-notes-role="editor-tags"]');
            this.editor.examId = examEl ? examEl.value : this.editor.examId;
            this.editor.questionNumber = questionEl ? questionEl.value : this.editor.questionNumber;
            this.editor.quote = quoteEl ? quoteEl.value : this.editor.quote;
            this.editor.content = contentEl ? contentEl.value : this.editor.content;
            this.editor.tags = tagsEl ? tagsEl.value : this.editor.tags;
        }

        startNewNote(preset) {
            const exams = this.getExamOptions();
            const selectedExam = preset && preset.examId
                ? preset.examId
                : (exams[0] ? exams[0][0] : '');
            const examTitle = (exams.find(([id]) => id === selectedExam) || [])[1] || selectedExam;
            this.selectedNoteId = null;
            this.editor = {
                id: null,
                examId: selectedExam,
                examTitle: examTitle,
                questionNumber: preset && preset.questionNumber ? String(preset.questionNumber) : '',
                quote: preset && preset.quote ? preset.quote : '',
                content: '',
                tags: ''
            };
            this.renderList();
            this.renderEditor();
            const contentEl = this.root.querySelector('[data-notes-role="editor-content"]');
            if (contentEl) {
                contentEl.focus();
            }
        }

        selectNote(noteId) {
            const store = this.getStore();
            const note = store.getNote(noteId);
            if (!note) {
                return;
            }
            this.selectedNoteId = note.id;
            this.editor = {
                id: note.id,
                examId: note.examId,
                examTitle: note.examTitle,
                questionNumber: note.questionNumber ? String(note.questionNumber) : '',
                quote: note.quote || '',
                content: note.content || '',
                tags: (note.tags || []).join(', ')
            };
            this.renderList();
            this.renderEditor();
        }

        saveEditor() {
            this.captureEditorFromDom();
            const content = String(this.editor.content || '').trim();
            if (!content) {
                notify('笔记内容不能为空', 'warning');
                return;
            }
            if (!this.editor.examId) {
                notify('请先选择题目', 'warning');
                return;
            }
            const examTitle = (this.getExamOptions().find(([id]) => id === this.editor.examId) || [])[1] || this.editor.examId;
            const questionNumber = Number(this.editor.questionNumber) || null;
            try {
                const saved = this.getStore().upsertNote({
                    id: this.editor.id || undefined,
                    examId: this.editor.examId,
                    examTitle,
                    examType: 'reading',
                    anchorType: questionNumber ? 'question' : 'page',
                    questionNumber,
                    questionNumbers: questionNumber ? [questionNumber] : [],
                    questionLabel: questionNumber ? `Q${questionNumber}` : '',
                    quote: this.editor.quote,
                    content,
                    tags: this.editor.tags
                });
                this.editor.id = saved ? saved.id : this.editor.id;
                this.selectedNoteId = this.editor.id;
                this.render();
                notify('笔记已保存', 'success');
            } catch (error) {
                console.error('[NotesView] 保存失败:', error);
                notify(`保存失败：${error.message || '未知错误'}`, 'error');
            }
        }

        deleteSelected() {
            const noteId = this.editor.id;
            if (!noteId) {
                return;
            }
            const confirmed = typeof global.confirm === 'function'
                ? global.confirm('确定删除这条笔记？此操作不可撤销。')
                : true;
            if (!confirmed) {
                return;
            }
            this.getStore().deleteNote(noteId);
            this.selectedNoteId = null;
            this.editor = { id: null, examId: this.editor.examId, questionNumber: '', quote: '', content: '', tags: '' };
            this.render();
            notify('笔记已删除', 'success');
        }

        exportAll() {
            const payload = this.getStore().exportPayload();
            downloadText(
                `ielts-notes-${new Date().toISOString().split('T')[0]}.json`,
                JSON.stringify(payload, null, 2),
                'application/json'
            );
            notify('笔记已导出（JSON）', 'success');
        }

        downloadCurrent() {
            const store = this.getStore();
            const note = this.editor.id ? store.getNote(this.editor.id) : null;
            if (!note) {
                return;
            }
            downloadText(
                `note-${note.id}.md`,
                [
                    `# ${note.examTitle || note.examId} ${note.questionLabel || ''}`,
                    '',
                    note.quote ? `> ${note.quote}` : '',
                    '',
                    note.content,
                    '',
                    note.ai && note.ai.analysis ? `## AI 批注\n\n${note.ai.analysis}` : ''
                ].join('\n'),
                'text/markdown;charset=utf-8'
            );
        }

        clearAll() {
            const stats = this.getStore().getStats();
            if (!stats.total) {
                notify('当前没有笔记', 'info');
                return;
            }
            const confirmed = typeof global.confirm === 'function'
                ? global.confirm(`确定清空全部 ${stats.total} 条笔记？建议先导出备份。`)
                : true;
            if (!confirmed) {
                return;
            }
            this.getStore().clearNotes();
            this.selectedNoteId = null;
            this.editor = { id: null, examId: '', questionNumber: '', quote: '', content: '', tags: '' };
            this.render();
            notify('笔记已清空', 'success');
        }

        /* ---------------- AI 直连（各家官方 API） ---------------- */

        getAiClient() {
            return global.AiNotesClient || null;
        }

        aiField(role) {
            return this.root ? this.root.querySelector(`[data-notes-role="${role}"]`) : null;
        }

        /** 把本地配置回填到表单（只在首次挂载时执行，避免打断输入）。 */
        syncAiApiForm() {
            const client = this.getAiClient();
            if (!client || !this.root) {
                return;
            }
            const config = client.getConfig();
            const defaultProvider = client.PROVIDERS[config.provider] ? config.provider : 'deepseek';
            const providerEl = this.aiField('ai-provider');
            const modelEl = this.aiField('ai-model');
            const baseEl = this.aiField('ai-base');
            const extraEl = this.aiField('ai-extra');
            const rememberEl = this.aiField('ai-remember');
            const keyEl = this.aiField('ai-key');
            if (providerEl) {
                providerEl.value = defaultProvider;
            }
            if (modelEl) {
                modelEl.value = config.model || client.PROVIDERS[defaultProvider].model;
            }
            if (baseEl) {
                baseEl.value = config.baseUrl || client.PROVIDERS[defaultProvider].baseUrl;
            }
            if (extraEl) {
                extraEl.value = config.extraInstruction || '';
            }
            if (rememberEl) {
                rememberEl.checked = config.rememberKey === true;
            }
            if (keyEl) {
                keyEl.value = client.getApiKey(defaultProvider).key;
                keyEl.placeholder = client.PROVIDERS[defaultProvider].keyHint || '只保存在本机浏览器';
            }
            this.updateAiModelOptions(defaultProvider);
            this.renderAiApiStatus();
        }

        updateAiModelOptions(providerId) {
            const client = this.getAiClient();
            const datalist = this.aiField('ai-model-options');
            if (!client || !datalist) {
                return;
            }
            const provider = client.PROVIDERS[providerId] || client.PROVIDERS.deepseek;
            const cached = (this.aiApi && this.aiApi.modelCache && this.aiApi.modelCache[providerId]) || [];
            const models = Array.from(new Set(cached.concat(provider.models || [])));
            datalist.innerHTML = models.map((model) => `<option value="${escapeHtml(model)}"></option>`).join('');
        }

        applyAiProvider(providerId) {
            const client = this.getAiClient();
            if (!client) {
                return;
            }
            const provider = client.PROVIDERS[providerId] || client.PROVIDERS.deepseek;
            const modelEl = this.aiField('ai-model');
            const baseEl = this.aiField('ai-base');
            const keyEl = this.aiField('ai-key');
            const rememberEl = this.aiField('ai-remember');
            if (modelEl) {
                modelEl.value = provider.model;
            }
            if (baseEl) {
                baseEl.value = provider.baseUrl;
            }
            if (keyEl) {
                keyEl.value = client.getApiKey(provider.id).key;
                keyEl.placeholder = provider.keyHint || '只保存在本机浏览器';
            }
            if (rememberEl) {
                rememberEl.checked = client.getConfig().rememberKey === true;
            }
            client.setConfig({ provider: provider.id, model: provider.model, baseUrl: provider.baseUrl });
            this.updateAiModelOptions(provider.id);
            this.renderAiApiStatus();
        }

        readAiForm() {
            const value = (role) => {
                const el = this.aiField(role);
                return el ? String(el.value || '') : '';
            };
            const rememberEl = this.aiField('ai-remember');
            return {
                provider: value('ai-provider') || 'deepseek',
                model: value('ai-model').trim(),
                apiKey: value('ai-key').trim(),
                baseUrl: value('ai-base').trim(),
                extraInstruction: value('ai-extra').trim(),
                rememberKey: Boolean(rememberEl && rememberEl.checked)
            };
        }

        persistAiForm(includeKey) {
            const client = this.getAiClient();
            if (!client) {
                return null;
            }
            const form = this.readAiForm();
            client.setConfig({
                provider: form.provider,
                model: form.model,
                baseUrl: form.baseUrl,
                extraInstruction: form.extraInstruction,
                rememberKey: form.rememberKey
            });
            if (includeKey) {
                // Key 只写进本机浏览器存储；勾选「记住」才落到 localStorage
                client.setApiKey(form.provider, form.apiKey, form.rememberKey);
            }
            return form;
        }

        renderAiApiStatus(message, type) {
            const statusEl = this.aiField('ai-api-status');
            const badgeEl = this.aiField('ai-api-badge');
            if (!statusEl || !badgeEl) {
                return;
            }
            this.aiApi.message = message !== undefined ? message : this.aiApi.message;
            this.aiApi.messageType = type !== undefined ? type : this.aiApi.messageType;
            const client = this.getAiClient();
            if (!client) {
                badgeEl.textContent = '模块未加载';
                badgeEl.className = 'notes-ai-badge';
                statusEl.innerHTML = '<div class="notes-ai-status-row">AI 模块未加载，请刷新页面后重试。</div>';
                return;
            }
            const form = this.readAiForm();
            const provider = client.PROVIDERS[form.provider] || client.PROVIDERS.deepseek;
            const hasKey = Boolean(form.apiKey);
            badgeEl.textContent = hasKey ? '已配置' : '未配置';
            badgeEl.className = `notes-ai-badge ${hasKey ? 'connected' : ''}`;
            const messageText = this.aiApi.message || '';
            const messageType = this.aiApi.messageType || '';
            const storageHint = form.rememberKey
                ? 'Key 已勾选「记住」，保存在本机浏览器 localStorage。'
                : 'Key 只保存在本标签页的 sessionStorage，关闭标签页即失效。';
            statusEl.innerHTML = `
                <div class="notes-ai-status-row">
                    <span class="notes-ai-dot ${hasKey ? 'on' : ''}"></span>
                    <span>${escapeHtml(provider.label)}${form.model ? ` · ${escapeHtml(form.model)}` : ''}</span>
                </div>
                <div class="notes-ai-status-row muted">
                    <span>${escapeHtml(storageHint)} 请求由浏览器直接发往服务商。</span>
                </div>
                ${messageText ? `<div class="notes-ai-status-message ${escapeHtml(messageType)}">${escapeHtml(messageText)}</div>` : ''}
            `;
        }

        setAiApiBusy(busy) {
            this.aiApi.busy = Boolean(busy);
            const runButton = this.root ? this.root.querySelector('[data-notes-action="run-ai-api"]') : null;
            if (runButton) {
                runButton.disabled = this.aiApi.busy;
                runButton.textContent = this.aiApi.busy ? '分析中…' : '开始分析';
            }
            const fetchButton = this.root ? this.root.querySelector('[data-notes-action="fetch-ai-models"]') : null;
            if (fetchButton) {
                fetchButton.disabled = this.aiApi.busy;
            }
        }

        async runAiAnalysis() {
            const client = this.getAiClient();
            if (!client) {
                notify('AI 模块未加载，请刷新页面后重试', 'error');
                return;
            }
            if (this.aiApi.busy) {
                return;
            }
            const store = this.getStore();
            if (!store) {
                notify('笔记存储不可用', 'error');
                return;
            }
            const stats = store.getStats();
            if (!stats.total) {
                this.renderAiApiStatus('还没有笔记，先在练习页记几条再来分析。', 'warning');
                return;
            }
            const form = this.readAiForm();
            if (!form.apiKey) {
                this.renderAiApiStatus('请先填写 API Key；不想填 Key 时可以用下面的「AI 文件桥接」。', 'warning');
                return;
            }
            if (!form.model) {
                this.renderAiApiStatus('请填写模型名，或点「获取模型列表」选一个。', 'warning');
                return;
            }
            this.persistAiForm(true);

            const controller = typeof global.AbortController === 'function' ? new global.AbortController() : null;
            this.aiApi.controller = controller;
            this.setAiApiBusy(true);
            const providerLabel = client.PROVIDERS[form.provider].label;
            this.renderAiApiStatus(`正在请求 ${providerLabel} · ${form.model}，笔记较多时可能需要几十秒…`);

            try {
                const result = await client.analyze({
                    store,
                    provider: form.provider,
                    apiKey: form.apiKey,
                    model: form.model,
                    baseUrl: form.baseUrl,
                    extraInstruction: form.extraInstruction,
                    signal: controller ? controller.signal : undefined,
                    onProgress: (progress) => {
                        if (progress && progress.stage === 'requesting') {
                            this.renderAiApiStatus(`已发送请求，等待 ${providerLabel} 返回…`);
                        }
                    }
                });
                this.aiApi.message = '';
                this.render();
                this.renderAiApiStatus(
                    `已生成 ${result.added} 条建议，请逐条确认后写回。${result.summary ? `\n\nAI 总结：${result.summary}` : ''}`,
                    'success'
                );
                notify(`AI 分析完成：${result.added} 条建议`, 'success');
            } catch (error) {
                console.error('[NotesView] AI 直连分析失败:', error);
                const detail = [error.message || '分析失败', error.hint].filter(Boolean).join('\n\n');
                this.aiApi.message = '';
                this.renderAiApiStatus(detail, 'error');
                notify(`AI 分析失败：${error.message || '未知错误'}`, 'error');
            } finally {
                this.aiApi.controller = null;
                this.setAiApiBusy(false);
            }
        }

        async fetchAiModels() {
            const client = this.getAiClient();
            if (!client || this.aiApi.busy) {
                return;
            }
            const form = this.readAiForm();
            if (!form.apiKey) {
                this.renderAiApiStatus('请先填写 API Key 才能获取模型列表。', 'warning');
                return;
            }
            this.setAiApiBusy(true);
            this.renderAiApiStatus('正在获取模型列表…');
            try {
                const list = await client.listModels({
                    provider: form.provider,
                    apiKey: form.apiKey,
                    baseUrl: form.baseUrl
                });
                this.aiApi.modelCache[form.provider] = list;
                this.updateAiModelOptions(form.provider);
                this.renderAiApiStatus(`已获取 ${list.length} 个可用模型，点模型输入框即可选择。`, 'success');
            } catch (error) {
                console.error('[NotesView] 获取模型列表失败:', error);
                const detail = [error.message || '获取模型列表失败', error.hint].filter(Boolean).join('\n\n');
                this.renderAiApiStatus(detail, 'error');
            } finally {
                this.setAiApiBusy(false);
            }
        }

        clearAiKey() {
            const client = this.getAiClient();
            if (!client) {
                return;
            }
            const form = this.readAiForm();
            client.clearApiKey(form.provider);
            const keyEl = this.aiField('ai-key');
            if (keyEl) {
                keyEl.value = '';
            }
            this.aiApi.message = '';
            this.renderAiApiStatus('已清除本机保存的 Key。', 'success');
            notify('已清除本机保存的 API Key', 'success');
        }

        /* ---------------- AI bridge ---------------- */

        refreshDirectoryStatus() {
            const store = this.getStore();
            if (!store) {
                return;
            }
            this.aiStatus.supported = store.isFileSystemSupported();
            if (store.dirHandle) {
                this.aiStatus.connected = true;
            }
            store.restoreDirectory().then((handle) => {
                this.aiStatus.connected = Boolean(handle);
                if (handle) {
                    this.updatePermission(handle);
                } else {
                    this.renderAiStatus();
                }
            }).catch(() => this.renderAiStatus());
            this.renderAiStatus();
        }

        updatePermission(handle) {
            if (!handle || typeof handle.queryPermission !== 'function') {
                this.aiStatus.permission = 'unknown';
                this.renderAiStatus();
                return;
            }
            handle.queryPermission({ mode: 'readwrite' })
                .then((state) => {
                    this.aiStatus.permission = state || 'unknown';
                    this.renderAiStatus();
                })
                .catch(() => this.renderAiStatus());
        }

        renderAiStatus(message, type) {
            const statusEl = this.root.querySelector('[data-notes-role="ai-status"]');
            const badgeEl = this.root.querySelector('[data-notes-role="ai-badge"]');
            if (!statusEl || !badgeEl) {
                return;
            }
            if (message !== undefined) {
                this.aiStatus.message = message || '';
                this.aiStatus.messageType = type || '';
            }
            const supported = this.aiStatus.supported;
            const connected = this.aiStatus.connected;
            const permission = this.aiStatus.permission;
            const messageText = this.aiStatus.message || '';
            const messageType = this.aiStatus.messageType || '';
            badgeEl.textContent = !supported ? '浏览器不支持' : (connected ? (permission === 'granted' ? '已授权' : '待重新授权') : '未连接');
            badgeEl.className = `notes-ai-badge ${connected && permission === 'granted' ? 'connected' : ''}`;
            const info = this.getStore().getStorageInfo();
            const protocolHint = global.location && global.location.protocol === 'file:'
                ? '（当前以 file:// 运行，部分浏览器不允许文件夹授权；可改用「导出 JSON / 导入 AI 结果」）'
                : '';
            statusEl.innerHTML = `
                <div class="notes-ai-status-row">
                    <span class="notes-ai-dot ${connected ? 'on' : ''}"></span>
                    <span>${connected
                        ? `已连接文件夹${permission === 'granted' ? '（读写权限已授予）' : '（需要再次确认权限）'}`
                        : (supported ? `尚未连接本地文件夹${protocolHint}` : '当前浏览器不支持文件夹授权，请使用 Chrome/Edge')}</span>
                </div>
                <div class="notes-ai-status-row muted">
                    <span>本地笔记：${escapeHtml(String(info.size))} 字符 · 键名 ${escapeHtml(info.key)}</span>
                </div>
                ${messageText ? `<div class="notes-ai-status-message ${messageType}">${escapeHtml(messageText)}</div>` : ''}
            `;
        }

        async connectDirectory() {
            const store = this.getStore();
            if (!store) {
                return;
            }
            try {
                this.renderAiStatus('正在请求文件夹授权…');
                await store.connectDirectory();
                this.aiStatus.supported = true;
                this.aiStatus.connected = true;
                this.aiStatus.permission = 'granted';
                this.aiStatus.lastSync = new Date().toISOString();
                await store.syncToDirectory();
                this.renderAiStatus('授权成功，已写出 annotations.json 与 ai-context.md。现在可以让 AI 读取该文件夹并生成 ai-review.json。', 'success');
                notify('笔记文件夹已连接', 'success');
            } catch (error) {
                console.error('[NotesView] 授权文件夹失败:', error);
                this.renderAiStatus(`授权失败：${error.message || '未知错误'}`, 'error');
                notify(`授权失败：${error.message || '未知错误'}`, 'error');
            }
        }

        async syncDirectory() {
            const store = this.getStore();
            if (!store) {
                return;
            }
            try {
                this.renderAiStatus('正在写入笔记文件…');
                await store.syncToDirectory();
                this.aiStatus.connected = true;
                this.aiStatus.permission = 'granted';
                this.aiStatus.lastSync = new Date().toISOString();
                this.renderAiStatus('已同步。AI 可读取 annotations.json / ai-context.md，分析结果写入 ai-review.json。', 'success');
            } catch (error) {
                console.error('[NotesView] 同步失败:', error);
                this.renderAiStatus(`同步失败：${error.message || '未知错误'}`, 'error');
            }
        }

        async readAiReview() {
            const store = this.getStore();
            if (!store) {
                return;
            }
            try {
                this.renderAiStatus('正在读取 ai-review.json…');
                const payload = await store.readAiReviewFromDirectory();
                const result = store.ingestAiReview(payload);
                if (!result.ok) {
                    this.renderAiStatus(`AI 结果校验失败：${(result.errors || []).join('；')}`, 'error');
                    return;
                }
                this.render();
                this.renderAiStatus(`已读取 ${result.added} 条建议，请逐条确认后写回。${result.summary ? `\n\nAI 总结：${result.summary}` : ''}`, 'success');
                notify(`收到 ${result.added} 条 AI 建议`, 'success');
            } catch (error) {
                console.error('[NotesView] 读取 AI 结果失败:', error);
                this.renderAiStatus(`读取失败：${error.message || '未知错误'}`, 'error');
            }
        }

        promptImportAi() {
            const input = document.createElement('input');
            input.type = 'file';
            input.accept = 'application/json,.json';
            input.addEventListener('change', () => {
                const file = input.files && input.files[0];
                if (file) {
                    this.handleImportFile(file);
                }
            });
            input.click();
        }

        async handleImportFile(file) {
            try {
                const text = await file.text();
                const payload = JSON.parse(text);
                const store = this.getStore();
                if (payload && Array.isArray(payload.suggestions)) {
                    const result = store.ingestAiReview(payload);
                    if (!result.ok) {
                        notify(`AI 结果校验失败：${(result.errors || []).join('；')}`, 'error');
                        return;
                    }
                    this.render();
                    notify(`已导入 ${result.added} 条 AI 建议，等待确认`, 'success');
                    return;
                }
                if (payload && Array.isArray(payload.notes)) {
                    const result = store.importPayload(payload, { prefer: 'newest' });
                    this.render();
                    notify(`导入完成：新增 ${result.added}，更新 ${result.updated}，跳过 ${result.skipped}`, 'success');
                    return;
                }
                throw new Error('无法识别的 JSON 格式（需要 notes 或 suggestions 字段）');
            } catch (error) {
                console.error('[NotesView] 导入失败:', error);
                notify(`导入失败：${error.message || '未知错误'}`, 'error');
            }
        }

        async copyPrompt() {
            try {
                const store = this.getStore();
                const prompt = `${store.buildAiPrompt()}\n\n请读取同目录的 ai-context.md 获取完整笔记数据。`;
                if (global.navigator && navigator.clipboard && navigator.clipboard.writeText) {
                    await navigator.clipboard.writeText(prompt);
                    notify('AI 提示词已复制', 'success');
                } else {
                    downloadText('ai-prompt.md', prompt, 'text/markdown;charset=utf-8');
                    notify('剪贴板不可用，已下载提示词文件', 'info');
                }
            } catch (error) {
                notify(`复制失败：${error.message || '未知错误'}`, 'error');
            }
        }

        downloadContext() {
            const store = this.getStore();
            downloadText('ai-context.md', store.buildAiMarkdown(), 'text/markdown;charset=utf-8');
            notify('AI 上下文已下载', 'success');
        }

        renderAiInbox() {
            const el = this.root.querySelector('[data-notes-role="ai-inbox"]');
            if (!el) {
                return;
            }
            const store = this.getStore();
            const pending = store.listAiInbox('pending');
            const state = store.load();
            const summary = state.aiInbox.find((item) => item.status === 'pending' && item.summary);
            if (!pending.length) {
                el.innerHTML = '<div class="notes-ai-empty">暂无待审核的 AI 建议。连接文件夹并让 AI 生成 <code>ai-review.json</code> 后，点「读取 AI 结果」。</div>';
                return;
            }
            el.innerHTML = `
                <div class="notes-ai-inbox-head">
                    <h4>待审核 AI 建议（${pending.length}）</h4>
                    ${pending.length > 1 ? '<button type="button" class="notes-center-btn" data-notes-action="accept-all">全部接受</button>' : ''}
                </div>
                ${summary && summary.summary ? `<div class="notes-ai-summary"><strong>AI 总结</strong>${escapeHtml(summary.summary)}</div>` : ''}
                <div class="notes-ai-suggestion-list">
                    ${pending.map((item) => this.renderSuggestion(item)).join('')}
                </div>
            `;
            el.querySelectorAll('[data-note-suggestion]').forEach((button) => {
                button.addEventListener('click', (event) => {
                    event.preventDefault();
                    const suggestionId = button.dataset.noteSuggestion;
                    const decision = button.dataset.decision;
                    if (decision === 'accept') {
                        const ok = store.acceptSuggestion(suggestionId);
                        notify(ok ? '建议已写回笔记' : '该建议无法应用（可能目标笔记已删除）', ok ? 'success' : 'warning');
                    } else {
                        store.rejectSuggestion(suggestionId);
                        notify('建议已忽略', 'info');
                    }
                    this.render();
                });
            });
        }

        renderSuggestion(item) {
            const suggestion = item.suggestion || {};
            const note = suggestion.noteId ? this.getStore().getNote(suggestion.noteId) : null;
            const actionLabels = {
                annotate: '添加 AI 批注',
                tag: '添加标签',
                create: '新建笔记',
                summary: '总结'
            };
            const target = note
                ? `${note.examTitle || note.examId} · ${note.questionLabel || '整篇'}`
                : (suggestion.examId ? `${suggestion.examId}${suggestion.questionNumber ? ` · Q${suggestion.questionNumber}` : ''}` : '未知目标');
            const body = suggestion.analysis || suggestion.content || '';
            const tags = Array.isArray(suggestion.tags) && suggestion.tags.length
                ? `<div class="notes-ai-suggestion-tags">${suggestion.tags.map((tag) => `<span>${escapeHtml(tag)}</span>`).join('')}</div>`
                : '';
            return `
                <article class="notes-ai-suggestion">
                    <header>
                        <span class="notes-ai-action">${escapeHtml(actionLabels[suggestion.action] || suggestion.action)}</span>
                        <span class="notes-ai-target">${escapeHtml(target)}</span>
                    </header>
                    <div class="notes-ai-suggestion-body">${escapeHtml(body)}</div>
                    ${tags}
                    <footer>
                        <button type="button" class="notes-center-btn" data-note-suggestion="${escapeHtml(item.id)}" data-decision="reject">忽略</button>
                        <button type="button" class="notes-center-btn primary" data-note-suggestion="${escapeHtml(item.id)}" data-decision="accept">接受并写回</button>
                    </footer>
                </article>
            `;
        }

        acceptAllAi() {
            const store = this.getStore();
            const count = store.acceptAllSuggestions();
            this.render();
            notify(`已写回 ${count} 条 AI 建议`, 'success');
        }

    }

    const instance = new NotesView();
    global.NotesView = instance;
    global.NotesViewClass = NotesView;

    if (typeof module !== 'undefined' && module.exports) {
        module.exports = NotesView;
    }
})(typeof window !== 'undefined' ? window : globalThis);
