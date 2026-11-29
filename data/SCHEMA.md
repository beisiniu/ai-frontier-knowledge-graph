# 知识数据统一规范

所有内容代理必须输出严格 JSON（UTF-8，无注释、无尾逗号），文件结构如下：

```json
{
  "lectures": [
    {
      "id": "L01",
      "number": 1,
      "title": "大模型范式的崛起",
      "subtitle": "从专用模型到基础模型",
      "summary": "本讲主线，2—3 句。",
      "sourcePdf": "人工智能前沿-第01讲-课件.pdf",
      "pageCount": 207
    }
  ],
  "nodes": [],
  "edges": []
}
```

## 节点字段

```json
{
  "id": "L01-representation-learning",
  "name": "表示学习",
  "aliases": ["Representation Learning"],
  "type": "concept",
  "lecture": 1,
  "chapters": ["0.2 表示学习的第一次转折"],
  "summary": "一句话通俗定义，不超过 60 字。",
  "explanation": "面向初学者的解释，2—5 句，说明它是什么、为何出现、解决什么问题。",
  "why": "为什么课程中需要它，一句话。",
  "example": "一个具体例子或类比；若无必要可为空字符串。",
  "keyPoints": ["课件中的关键结论或机制，2—5 条。"],
  "prerequisites": ["L01-..."],
  "misconceptions": ["一个常见误解。"],
  "limitations": ["一个边界或代价。"],
  "difficulty": 1,
  "status": "core",
  "sourceType": "course",
  "sources": [
    {"pdfPage": 12, "section": "0.2", "note": "课件依据；note 可省略"}
  ],
  "tags": ["基础概念", "表示"]
}
```

### 字段约束

- `id`：全局唯一，使用 `L01-英文短横线标识`。同一概念在不同讲重复出现时，优先在首次出现讲建主节点；后续文件可建同义节点并在 `aliases` 中注明，主程序会做跨讲连接。
- `type` 必须是：`lecture`、`chapter`、`concept`、`method`、`model`、`dataset`、`evidence`、`risk`、`application`、`frontier` 之一。
- `lecture`：1—10 整数；前沿补充节点可为 0。
- `chapters`：课件章节名数组，不要只写“第X章”。
- `summary`：必须能让没学过的人看懂，不使用同义反复。
- `explanation`：不要复制整页课件，要重组并解释。复杂概念应交代前置、机制、代价和边界。
- `difficulty`：1=入门，2=进阶，3=深入。
- `status`：`core`（入门必学）、`current`（当前常用）、`history`（历史背景）、`frontier`（前沿探索）、`optional`（可选拓展）之一。
- `sourceType`：`course`（课件明确）、`inferred`（多页归纳）、`supplement`（课件外补充）之一。
- `sources`：至少一项。课件节点必须给出真实 PDF 页码；补充节点使用 `url` 和 `title`，不得伪造课件页码。
- 不要为了数量堆无意义节点。每讲 28—45 个节点，覆盖主要章节、核心概念、方法、证据、风险；合并重复概念。
- 每讲至少 2 个 `evidence` 节点，保留关键实验的条件、基线、数字或结论；不得把单一实验写成普适规律。
- 课件提到但解释不足的基础概念，可以补充通俗解释，但 `sourceType` 应为 `inferred` 或 `supplement`，不能伪装成课件原话。

## 边字段

```json
{
  "source": "L01-representation-learning",
  "target": "L01-feature-engineering",
  "type": "evolution",
  "description": "表示学习把人工设计特征转为由数据和目标共同学习表示。",
  "origin": "course"
}
```

- `type` 必须是：`belongs`、`prereq`、`component`、`evolution`、`contrast`、`complement`、`optimize`、`tradeoff`、`causes`、`mitigates`、`evaluates`、`applies` 之一。
- `origin`：`course`、`inferred`、`supplement`。
- 每个内容文件只建立本文件节点之间的边；不要引用其他文件的节点 ID。
- 每个节点至少有一条边（除非它是孤立的前沿补充概念，此时在 `tags` 中标 `待连接`）。
- 重要边应有 `description`，不要只给连线。

## 文件命名

- 第1—2讲：`data/lectures/L01-L02.json`
- 第3—4讲：`data/lectures/L03-L04.json`
- 第5—6讲：`data/lectures/L05-L06.json`
- 第7—8讲：`data/lectures/L07-L08.json`
- 第9—10讲：`data/lectures/L09-L10.json`
- 前沿补充：`data/frontier.json`

写完必须用 Python `json.load` 验证，并检查所有 edges 的 source/target 都存在于本文件 nodes 中。
