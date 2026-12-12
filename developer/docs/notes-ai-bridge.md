# 笔记与 AI 文件桥接（实现说明）

本文记录「练习回顾 / 错题解析」与「笔记与 AI 分析」两个功能的实现，便于后续维护。

## 1. 功能概览

### 1.1 练习回顾与错题解析

- 练习记录弹窗（`js/components/practiceRecordModal.js`）新增三个页签：
  - 答题详情：保留原有答案对比表；
  - 错题解析：按「错题与未作答 / 未作答 / 全部题目」筛选，展示题号、我的答案、正确答案、解析、题目翻译；
  - 我的笔记：展示本次记录关联的题目笔记、整篇笔记与 AI 批注。
- 记录列表中的每条记录可直接打开弹窗，并从弹窗「打开原卷回顾」进入统一阅读页回放模式。
- 回放模式会还原答题、高亮、笔记与整页笔记。

数据来源：

| 数据 | 来源 |
| --- | --- |
| 用户答案 / 正确答案 / 对错 | 练习记录 `answers`、`correctAnswers`、`answerComparison`、`scoreInfo.details` |
| 解析文本 | `assets/generated/reading-explanations/<dataKey>.js` |
| 解析索引 | `assets/generated/reading-explanations/manifest.js` |
| 笔记 | 记录内 `notes` / `noteText` + 本地 `AnnotationStore` |

解析加载器：`js/services/reviewInsights.js`

- `ensureManifest()` 按需注入 manifest 脚本；
- `loadExplanation(examId)` 按需注入单篇解析脚本，并使用 `window.__READING_EXPLANATION_DATA__` 注册表；
- `parseExplanationText()` 把「题目翻译 / 答案 / 解析」拆成结构化字段；
- `build(record)` 合并练习记录与解析，支持套题分篇；
- `buildMarkdown(record, data)` 用于导出错题解析。

### 1.2 笔记与 AI 分析

- 统一阅读页新增笔记抽屉（`assets/generated/reading-exams/reading-practice-unified.html` + `js/runtime/unifiedReadingPage.js`）：
  - 顶部「✎ 笔记」按钮、`Alt+N` 快捷键；
  - 每组题目右上角 ✎ 按钮；
  - 选中原文后点 `Note`，自动带出摘录；
  - 题号、标签、摘录、内容、搜索、编辑、删除；
  - 已记笔记的题号在底部导航显示小圆点；
  - 提交练习时把 `notes` / `noteText` 写入记录。
- 旧版 / 听力练习页通过 `js/practice-page-enhancer.js` 注入一个轻量笔记入口（右下角「✎ 笔记」），共用同一份 `AnnotationStore`。
- 笔记中心（`js/views/notesView.js`，入口在「更多 → 笔记与 AI 分析」）：
  - 统计、搜索、按题目/标签筛选、编辑、删除、导出 JSON、导入；
  - AI 文件桥：授权文件夹、同步文件、读取 `ai-review.json`、审核建议、写回。

## 2. AnnotationStore 数据层

文件：`js/core/annotationStore.js`

- 全局：`window.AnnotationStore`（类）、`window.getAnnotationStore()`（单例）。
- 存储：`localStorage` 键 `ielts_annotations_v1`，同源窗口共享；练习页与主页面都能直接读写。
- 事件：保存后派发 `ielts-annotations-changed` 自定义事件；跨窗口依赖浏览器原生 `storage` 事件。
- 目录句柄：IndexedDB `ielts_notes_fs` / `handles` 保存 File System Access API 的目录句柄。

### 笔记结构

```json
{
  "id": "note_xxx",
  "examId": "p1-high-01",
  "examTitle": "A Brief History of Tea 茶叶简史",
  "examType": "reading",
  "recordId": null,
  "sessionId": null,
  "anchorType": "question | selection | page | general",
  "questionId": "q5",
  "questionNumber": 5,
  "questionNumbers": [5],
  "questionLabel": "Q5",
  "groupTitle": "Questions 1–8",
  "quote": "原文摘录",
  "content": "笔记正文",
  "tags": ["同义替换"],
  "createdAt": "ISO",
  "updatedAt": "ISO",
  "ai": {
    "analysis": "AI 批注",
    "tags": [],
    "model": "",
    "updatedAt": "ISO"
  }
}
```

### AI 审核缓冲

`aiInbox` 保存 AI 建议，状态为 `pending / accepted / rejected`。只有 `acceptSuggestion()` 会真正修改笔记；`rejectSuggestion()` 只改状态。这一层是「AI 不直接写库」的保证。

## 3. 零 API 文件协议

不注入任何 API Key，不发起任何模型网络请求。文件是唯一桥：

1. 用户授权 `notes/` 文件夹；
2. 应用写出：
   - `notes/annotations.json`：完整笔记快照；
   - `notes/ai-context.md`：AI 任务说明 + 结构化笔记；
3. AI 读取上述文件，写入 `notes/ai-review.json`；
4. 应用校验后进入 `aiInbox`，用户在笔记中心逐条确认；
5. 接受后写回本地笔记，并可再次同步到 `annotations.json`。

协议说明：`notes/README.md`。

### 校验与安全

- `validateAiReview()` 校验 schema、action、必填字段；
- 单条内容最长 20,000 字符，最多 200 条建议，标签最多 12 个；
- 所有笔记与 AI 内容在 UI 中通过 `escapeHtml` / `textContent` 渲染，不执行 HTML/脚本；
- 文件写入必须由用户通过 `showDirectoryPicker()` 授权；权限失效时需重新授权；
- 不支持 File System Access API 的浏览器降级为「导出 / 导入 JSON」，核心功能仍可用。

## 4. 直连 API 分析（可选）

文件：`js/services/aiNotesClient.js`（打包进 `js/bundles/more.bundle.js`）

浏览器直接请求服务商接口，不经过任何中转：

| provider id | 协议 | 默认地址 | 默认模型 |
| --- | --- | --- | --- |
| `deepseek` | OpenAI Chat Completions 兼容 | `https://api.deepseek.com` | `deepseek-v4-flash` |
| `openai` | Chat Completions | `https://api.openai.com/v1` | `gpt-5-mini` |
| `gemini` | `models/{model}:generateContent` | `https://generativelanguage.googleapis.com/v1beta` | `gemini-3-flash-preview` |
| `claude` | Messages API | `https://api.anthropic.com/v1` | `claude-sonnet-4-5` |

要点：

- `buildRequest()` 负责按服务商拼 URL / Header / Body：OpenAI 兼容用 `Bearer`，Gemini 用 `?key=`，Claude 用 `x-api-key` + `anthropic-version` + `anthropic-dangerous-direct-browser-access`；
- `analyze()` 用 `store.buildAiPrompt()` 作为系统提示词、`store.buildAiMarkdown()`（去掉重复任务与写回说明）作为用户内容，调用后把返回文本交给 `parseJsonLoose()`（兼容 ```json 围栏与前后说明），再走 `store.ingestAiReview()` 进入 `aiInbox`，因此与文件桥接共享 `validateAiReview()` 的全部约束；
- OpenAI 兼容接口遇到 `response_format` 不支持的 400 时会自动降级重试一次；
- `listModels()` 拉取各家 `/models`（Gemini 过滤 `generateContent`），用于模型下拉建议，避免默认模型随服务商迭代失效；
- 网络/跨域失败会附带「用 http(s) 打开、检查代理、填自建 Base URL、改用文件桥接」的提示；
- Key 默认存 `sessionStorage`，勾选「记住 Key」后存 `localStorage`，不进 `annotations.json` / 导出文件 / 日志；`clearApiKey()` 可一次清空。

UI（`js/views/notesView.js`）新增「🧠 AI 直连分析」面板：服务商 / 模型 / Key / 记住 Key / 补充要求 / 高级 Base URL，以及「开始分析」「获取模型列表」「清除 Key」。分析成功后复用现有 `aiInbox` 审核列表。零 API 的「🗂️ AI 文件桥接」面板保持原样。

## 5. 练习记录的笔记持久化

- 统一阅读页：
  - `buildSubmissionSnapshot()` 增加 `notes: collectNotesForExam(state.examId)`；
  - `buildInlineSuiteSubmissionSnapshot()` 为每个分篇写入 `notes`；
  - `PRACTICE_COMPLETE` 消息携带 `notes` / `noteText`。
- `js/core/practiceRecorder.js`：
  - `normalizePracticeCompletePayload()` 保留 `notes` / `noteText`；
  - 构建 `practiceRecord` 时写入 `record.notes` / `record.noteText`，并同步 `realData`。
- `js/app/examSessionMixin.js`：
  - `_buildReviewReplayEntriesFromRecord()` 把 `notes` / `noteText` 带入回放条目。
- `js/app/suitePracticeMixin.js`：
  - `_resolveSuiteEntryNotes()` 合并套题分篇笔记；
  - 套题回放条目携带笔记。

## 6. 测试

- `developer/tests/js/annotationStore.test.js`：CRUD、筛选、AI 审核、接受/拒绝、导出/导入。
- `developer/tests/js/aiNotesClient.test.js`：四家服务商请求构造、JSON 解析、`analyze()` 写入收件箱、降级重试、错误提示、模型列表、Key 存储策略。
- `developer/tests/e2e/notes_ai_api_flow.mjs`：面板渲染、服务商切换、mock 接口跑通「分析 → 审核 → 写回」，并确认文件桥接入口仍在。
- `developer/tests/e2e/onboarding_tour_flow.mjs`：引导全流程不卡死（指针锁、逃生按钮、幽灵节点、中断重开）。
- `developer/tests/ci/run_static_suite.py`：已接入「笔记与 AI 桥接单元测试」。

手动验证：

1. 打开任意阅读练习，点右上角「✎ 笔记」，或点题目组右上角 ✎；
2. 保存笔记，检查底部题号出现蓝点；
3. 提交后打开练习记录 →「错题解析」「我的笔记」；
4. 进入「更多 → 笔记与 AI 分析」，查看统计与 AI 文件桥接；
5. Chrome/Edge 下授权 `notes/`，确认生成 `annotations.json` 与 `ai-context.md`；
6. 用 `node scripts/notes-ai.mjs` 生成上下文 / 校验 / 应用 AI 结果。

## 7. 后续可扩展

- 听力解析资产补齐后，`ReviewInsights` 可直接复用；
- 可把 `notes/` 纳入数据备份导出；
- 可为笔记增加浏览器端全文索引 / 间隔复习提醒；
- 可增加流式输出与多轮追问（当前一次请求出结果）；
- 可按题目范围/时间范围挑选笔记后再分析，控制 token 成本。
