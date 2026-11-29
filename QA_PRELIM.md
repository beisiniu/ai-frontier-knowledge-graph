# QA 初步检查报告（前端功能 / 不改业务代码）

- 结论：**FAIL**
- 检查对象：`src/template.html`、`src/styles.css`、`src/app.js`、`src/build.py`、根 `index.html`
- 被测产物 A：根 `index.html`（793801 字节，md5 `9d8ff9964d87…`，330 节点 / 398 边 / `paths: []` / 8 个讲座）
- 被测产物 B（数据快照复测）：用 `python src/build.py --out <temp>` 现构建的 428 节点 / 935 边 / **4 条真实学习路径**版本 —— P0 缺陷同样复现，路径功能在真实数据下全部正常（详见文末"真数据复测"）
- 检查方式：静态检查 + 真实无头浏览器（Chrome `--headless=new`）行为断言 + 截图 + A/B 对照实验
- 未评价：第 3—4 讲等尚未合并的内容缺失

---

## P0 阻断问题（1 个）

### P0-1 `#graph-empty` 覆盖画布并吞掉全部指针事件 → 缩放/平移/点击节点/拖拽/悬停全部失效

- **根因**：`src/styles.css` 中给浮层写了 `display`，但没有为 `[hidden]` 兜底，导致 HTML 的 `hidden` 属性被作者样式覆盖（UA 的 `[hidden]{display:none}` 优先级低于任何作者 `display` 规则）。全文没有任何 `[hidden]` 规则：
  - `src/styles.css:533` `.graph-empty { display: grid; inset: 0; z-index: 15; }`
  - `src/styles.css:483` `.mode-hint { display: inline-flex; }`
  - `src/styles.css:504` `.focus-bar { display: inline-flex; }`
  - `src/styles.css:568` `.path-panel { display: flex; }`
- **触发链**：`src/template.html:119` 的 `<div id="graph-empty" ... hidden>` 从首帧起就是 `display:grid` 的 1150×684、`z-index:15`、无背景的透明层，正好盖在 `#graph-canvas` 之上；`src/app.js:2048` 的 `showEmptyState()` 只有在节点数为 0 时才 `hidden=false`，正常数据下永远不会被“关掉”，也永远不会被“打开内容”。
- **实测证据（headless Chrome，1440×900）**：
  - `document.elementFromPoint()` 在画布中心 / 25% 位置 / 85% 高度 / 顶部中央四个点全部返回 `div#graph-empty`。
  - 在 `#graph-canvas` 上挂 `pointerdown` / `wheel` 捕获监听后，向 `elementFromPoint` 命中的元素派发真实事件：**canvas 收到的次数为 0 / 0**。
  - 注入一行 `[hidden]{display:none !important;}` 后复测：命中变为 `canvas#graph-canvas`，事件到达 `pointerdown:1 / wheel:1`，`#mode-hint`/`#focus-bar`/`#path-panel` 的 `display` 均为 `none`。
- **附带后果**：`.canvas-overlay-top` 的 `z-index:12 < 15`，所以**聚焦条里的「回到全景」按钮也点不到**（顶部中央命中同样是 `graph-empty`）。
- **建议修复（最小改动，已 A/B 验证有效）**：在 `src/styles.css` 顶部加一条
  `[hidden] { display: none !important; }`
  （或对 `.graph-empty`/`.mode-hint`/`.focus-bar`/`.path-panel` 逐个补 `.xxx[hidden]{display:none}`）。
  若希望空态卡片仍可交互，请注意 `graph-empty` 遮罩本身应 `pointer-events:none`，只让 `.empty-card` 恢复 `auto`。

---

## P1 非阻断问题（建议本轮一起修）

| 编号 | 问题 | 位置 | 实测证据 |
|---|---|---|---|
| P1-1 | 聚焦条 `#focus-bar` 常显且**内容残留**：`hidden=true` 不生效，且 `updateFocusBar(null)` 不清空文本 | `app.js:1449-1456`；CSS `:504` | 首屏无选中就显示一个只有「回到全景」的空胶囊；按 Esc 关掉抽屉后 `focus-bar.hidden=true`，但画面仍显示「已聚焦 特征工程 · 直连 1 个节点 / 回到全景」 |
| P1-2 | 顶部模式提示 `#mode-hint` 在全景视图常显为一个 26×14 的空边框胶囊 | `app.js:2012-2019`（`hidden=true` + `innerHTML=''`）；CSS `:483` | 截图中画布左上角有一个空白圆角小框 |
| P1-3 | 路径面板 `#path-panel` 在非 path 视图常显：切回全景后底部仍显示上次的路径面板 / 空态文案 | `app.js:1520`、`app.js:2005`（`panel.hidden=true`）；CSS `:568` | 退出路径视图后 `hidden=true` 但 `display:flex`，文本仍是「当前数据中没有学习路径（paths 为空）…」（483 字符）；首屏未渲染时是一条 660×2 的细线 |
| P1-4 | **学习路径视图里除当前步之外的路径节点被压暗且丢失标签**，与「仅高亮路径」的文案不符 | `app.js:760-766`（`isDimmed` 先判 `focusSet`）、`app.js:776-788`、`app.js:1507-1509`（`gotoPathStep` 里设 `state.selectedId = node.id`） | 真实 10 步路径截图：路径曲线高亮、当前步有名字「预训练目标」，其余 9 步节点 alpha≈0.14、**全部没有标签**，用户看不出这条路径其余步骤是什么概念。修法：`state.view==='path' && pathSet` 时以 `pathSet` 优先判定淡化，或路径视图不把选中态转成 `focusSet` |
| P1-5 | 首屏没有任何节点标签（LOD 阈值偏严） | `app.js:338`（`labelScale = clamp(0.9-0.042·deg, 0.3, 0.95)`）、`app.js:1115`（`if (s < n.labelScale) continue`） | 初始 `fitCamera` 的 scale 远小于多数节点的 0.6~0.9 阈值：首屏只有一个无标签点云，滚轮放大到约 2 倍才出现标签（两张截图对比） |
| P1-6 | 筛选把所有节点关掉时（「显示 0/330」）画布全空，没有任何提示 | `app.js:2369`（`showEmptyState` 只在 `nodes.length===0` 时调用） | 取消全部「节点类型」后 stats 为 `显示 0/330`，`#graph-empty` 仍 `hidden`，用户只看到黑屏 |
| P1-7 | 画布有焦点时按 `←/→` 同时平移相机并切换路径步骤（两个监听叠加，`onKeyDownCanvas` 未 `stopPropagation`） | `app.js:1360-1368`、`app.js:2261-2264` | 代码可确认；路径视图下两个行为会同时发生 |

---

## 已实测通过的部分（无需改动）

1. **DOM id 契约一致**：`template.html` 共 34 个 id，`app.js:2296 cacheElements()` 引用的 33 个 id（含 `$('#…')`、`getElementById`）**全部命中，无缺失**；构建产物中 34 个 id **无重复**。
2. **内联 JSON 安全**：`build.py:192` 把 `<` 转 `\u003c`；产物数据块（376 KB）内**无裸 `<`、无 `</script` 字面量**，`JSON.parse` 正常；`build.py:208` 还会拒绝含 `</script` 的 JS。
3. **完全离线**：`styles.css` / `template.html` 内**无 `@import`、无 `url(...)`、无 http(s) 引用**，产物零外部请求。
4. **脏数据防御**：合成脏数据（自环边、端点缺失边、`null` 边、重复边、未知 type、重复节点 id、缺 id 节点、字符串型 `lecture`/`difficulty`、未知 type/status）→ 保留 4 节点 3 边，stats 显示 `⚠ 5 条无效关系`，**无任何 JS 异常**。
5. **XSS**：节点名 `<img src=x onerror=alert(1)>` 在搜索结果与抽屉内均被 `esc()` 转义（显示为 `&lt;img…`），**未注入 img/script**；`javascript:alert(1)` 形式的 source url **不会**被渲染成 `<a>`（`app.js:1701` 仅放行 `http(s)`）。
6. **缺失前置知识**：`prerequisites: ['missing-prereq']` → 渲染「（缺失）」样式 `.chip-link.is-missing`，不报错。
7. **`paths=[]` 安全**：切到「学习路径」不抛错，`body[data-view=path]`，面板显示「当前数据中没有学习路径（paths 为空）…」，**不渲染** 上一步/下一步按钮；`aria-selected` 切换正确。
8. **`paths` 有步骤时导航可用**（用合成 3 步路径验证）：进度 `1/3 → 2/3 → 3/3`、进度条 `33% → 66%`、首步「上一步」`disabled`、末步「下一步」`disabled`、键盘 `←/→` 同步、点击步骤 chip 跳转、「查看节点详情」打开抽屉、切换路径并显示「缺 1 步」提示 —— 全部通过。
9. **搜索**：输入防抖、最多 12 条、结果点击 → 抽屉 + 聚焦、清空按钮、`aria-expanded` 同步；无结果时给出引导文案。
10. **历史筛选**：取消「显示历史节点」→ `显示 314/330` + toast「历史节点已淡化隐藏（数据未删除）」；恢复 → `330/330`。
11. **邻域开关**：无选中时 toast 提示「先在图中点选一个节点」；开启后不改变「显示」计数（只淡化），与设计一致。
12. **视图切换 / Esc**：三个视图按钮 `aria-selected` 与 `body[data-view]` 同步；Esc 从路径视图回全景、Esc 关抽屉。
13. **重置视图**：筛选、聚焦、视图复位，stats 回到 `330/330`（但聚焦条文案残留见 P1-1）。
14. **抽屉内容**：标题/别名/id、徽章、详细解释、为什么需要它、例子、关键点、前置知识、常见误解、局限、来源、关系区块渲染正常，`[data-node]` 跳转可用。
15. **响应式布局**：1440px 与真实 420px 视口（iframe 实测）均**无横向溢出**；≤980px 侧栏抽屉化、`☰ #panel-toggle` 在 420px 视口内可见（378–408px），顶栏不裁切。
16. **构建脚本**：`python src/build.py --out <临时路径>` 退出码 0，产出正常；合并 `data/lectures/*.json` + `data/frontier.json`；占位符缺失/JSON 非法/非 UTF-8 均有明确报错路径。

---

## 数据与构建层面的提醒（非前端 bug）

1. **`index.html` 已落后于数据**：本次实测产物是 330 节点 / 398 边 / `paths=[]`；而同一时间运行 `python src/build.py` 合并 `data/lectures/`（新增 `L03-lead.json`、`L03.json`）+ `data/frontier.json` 已得到 **405 节点 / 498 边 / 10 个讲座**。最终合并完成后需要重新构建再验收一次（前端缺陷与数据无关，修复后仍需复测）。
2. `build.py:85-91` 的合并顺序是 `sorted(lectures/*.json)` 后追加 `frontier.json`、`paths.json`，字符串排序导致 `L03-lead.json` 排在 `L03.json` 之前；当前数据无重复 id（`validate()` 未告警），但**重复 id 谁先胜出取决于文件名**，后续补数据时容易踩坑，建议显式定义去重/优先级策略。

---

## 复测建议（修复后 2 分钟内可回归）

1. 打开 `index.html`：画布中心 `elementFromPoint` 应为 `#graph-canvas`；滚轮能缩放、空白处能平移、点节点能出抽屉、拖节点不报错。
2. 全景视图不应出现任何空白胶囊 / 单独的「回到全景」按钮 / 底部路径面板残留。
3. 切「学习路径」→ 应只高亮路径节点（含第 2、3 步），其余淡化；上一步/下一步/键盘/步骤 chip 均可点。
4. 取消全部「节点类型」筛选 → 应有「当前筛选无匹配节点」提示而非纯黑画布。

---

## 真数据复测（17:41，`python src/build.py` 现构建，428 节点 / 935 边 / 4 条路径）

用现构建产物复测，结论：**路径功能在真实数据下全部正常，P0 缺陷同样复现**（`elementFromPoint(画布中心/顶部)` 仍为 `div#graph-empty`）。

- 4 条路径均正确解析：`小白主线：从大模型到生成式 AI（10 步）`、`应用路线：RAG 与 Agent（10 步）`、`原理路线：训练、对齐与推理（10 步）`、`多模态路线：看见、生成与模拟（8 步）`。
- 进度 `1 / 10 步 → 2 / 10 步`、首步「上一步」`disabled`、「下一步」可用、点击步骤 chip 跳转、`#path-select` 切换 4 条路径均正常，**零 JS 异常**。
- 讲座筛选出现 10 个讲次 + 「前沿补充（15）」。
- 数据仍在变动（17:39 快照 405 节点 / 498 边 / 0 路径 → 17:41 快照 428 节点 / 935 边 / 4 路径），**最终合并完成后必须重新构建并再跑一次本清单**。

