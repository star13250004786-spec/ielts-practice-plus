# 笔记 AI 文件桥接（零 API）

这个目录是「笔记与 AI 分析」的本地文件桥。应用不会调用任何大模型接口，也不需要 API Key：AI 只读写这里的 JSON / Markdown 文件，学生确认后才会回写笔记。

## 文件说明

| 文件 | 谁写 | 作用 |
| --- | --- | --- |
| `annotations.json` | 应用（授权文件夹后）/ CLI | 当前全部笔记的完整快照 |
| `ai-context.md` | 应用 / CLI | 给 AI 阅读的结构化上下文 + 任务说明 |
| `ai-review.json` | **AI 写** | AI 的分析结果与建议，等待学生审核 |
| `ai-review.example.json` | 仓库 | 格式示例 |

> `annotations.json`、`ai-context.md`、`ai-review.json` 默认被 `.gitignore` 忽略，避免把个人笔记提交到仓库。

## 使用流程

1. 在应用的「更多 → 笔记与 AI 分析」里点「授权笔记文件夹」，选择本目录（`notes/`）。
   - 应用会写出 `annotations.json` 和 `ai-context.md`。
   - 浏览器只会在你授权后写入，权限可以随时撤销。
2. 让 AI（例如本项目的 coding agent）读取 `notes/ai-context.md` 与 `notes/annotations.json`，按文件内的任务说明分析。
3. AI 把结果写入 `notes/ai-review.json`。
4. 回到应用点「读取 AI 结果」，逐条「接受并写回」或「忽略」。
   - 应用只接受结构化字段，所有内容按纯文本展示，不会执行 AI 返回的任何代码。
5. 需要再分析时重复 2–4 步。

没有授权文件夹时，也可以在应用里「导出 JSON / 下载 AI 上下文」，把文件交给 AI，再把 AI 结果用「导入 AI 结果」载入。

## `ai-review.json` 格式

```json
{
  "schemaVersion": "IeltsAiReviewV1",
  "generatedAt": "2026-01-01T00:00:00.000Z",
  "model": "your-model-name",
  "summary": "整体诊断，可包含换行",
  "suggestions": [
    {
      "id": "sug_1",
      "action": "annotate",
      "noteId": "note_xxx",
      "analysis": "对这条笔记的批注"
    },
    {
      "id": "sug_2",
      "action": "tag",
      "noteId": "note_xxx",
      "tags": ["同义替换", "定位"]
    },
    {
      "id": "sug_3",
      "action": "create",
      "examId": "p1-high-01",
      "questionNumber": 5,
      "content": "建议补充的一条笔记",
      "tags": ["复习"]
    }
  ]
}
```

约束：

- `action` 只支持 `annotate` / `tag` / `create` / `summary`；
- 不要修改原始笔记的 `content`；
- 每条建议最多 20,000 字符，标签最多 12 个；
- 应用会校验、去重，并在审核列表中展示；`create` 只有在你点「接受并写回」后才创建。

## CLI（可选）

```bash
# 查看统计
node scripts/notes-ai.mjs summary

# 重新生成 AI 上下文（读取 annotations.json）
node scripts/notes-ai.mjs context

# 校验 AI 结果
node scripts/notes-ai.mjs validate notes/ai-review.json

# 应用 AI 结果（显式 --yes 才会写回 annotations.json）
node scripts/notes-ai.mjs apply notes/ai-review.json --yes
```

CLI 与应用共用同一份 JSON 结构；它不做任何网络请求，也不读取 API Key。
