# QA 最终回归报告（Round 2 + Round 3 复验）

- 最终交付版本：**`index.html` 1,089,880 字节，md5 `3f866279b947…`（17:59 构建）** —— 428 节点 / 935 边 / 4 条学习路径（10/11/11/10 步）/ 10 个讲座
- 结论：**PASS，可交付**（Round 1 的 1 个阻断 + Round 2 的 7 项全部关闭且无回归；Round 3 的两处新修复生效；已知项 3 条非阻断）
- 历史快照（均已回归验证，用于证明无回归）：`55cf6a3243…`（17:43）→ `af07ba3326bf…`（17:47）→ `b82fead81b68…`（17:51，交付版）
- 跨版本视觉基线：概览 / 缩放 / 平移 / 筛选空态 4 张截图在两个版本间**字节级一致**（`fd13531e…` / `10a52783…` / `1e8dbbcb…` / `4355225d…`）
- 交叉验证：`tests/qa_harness.html` 在交付版复跑 **11/11 全绿**（必须加 `--allow-file-access-from-files`，否则跨帧取 `contentDocument` 为 null，harness 会自己抛 TypeError，容易被误读成"11 项全挂"）
- 源码状态：`src/styles.css:33` `[hidden]{display:none!important}`；`src/app.js:782-784` 路径优先淡化；`src/app.js:1403` 路径视图方向键让位；`src/app.js:1474 updateFilterEmptyHint()`；`src/app.js:1592 pathPanelInset()`；`build.py:139 dedupe_payload()`
- 方法：真实 headless Chrome（`--headless=new`，1440×900 与 iframe 420px），页面内派发真实 Pointer/Wheel/Keyboard 事件 + `elementFromPoint` 命中检测 + Canvas 绘制探针（包裹 `clearRect/arc/fillText`）+ 截图 md5 A/B + 像素级遮挡统计
- 未修改任何业务代码（仅新增本报告与上一轮的 `QA_PRELIM.md`）

---

## 验收项逐条结论

| # | 验收项 | 结果 | 实测证据 |
|---|---|---|---|
| 1 | `elementFromPoint` 必须为 canvas | **PASS** | 5 个采样点（画布中心 / 25%,30% / 底部 90% / 顶部 +14px / 左上角）全部返回 `canvas#graph-canvas`；修复前为 `div#graph-empty` |
| 2 | 缩放可达 | **PASS** | 在 `elementFromPoint` 命中的元素上派发真实 `wheel`（deltaY −600）→ 截图与基线不同（`10a52783…` ≠ `fd13531e…`），Canvas 绘制探针的节点屏幕坐标整体变化 |
| 3 | 平移可达 | **PASS** | 角上空白处真实 `pointerdown→move→up` 拖动 200×120 → 截图与基线不同（`1e8dbbcb…` ≠ `fd13531e…`） |
| 4 | 点击可达 | **PASS** | 真实 pointerdown/up 命中画布节点 → 抽屉打开，标题「四个未决问题」，正文 2159 字符 |
| 5 | 悬停可达 | **PASS** | 真实 `pointermove` 命中节点 → tooltip 显示「四个未决问题 / 前沿探索 · 第1讲 · 难度 3」，canvas 加类 `is-hover-node` |
| 6 | 全景无空白胶囊 | **PASS** | `#mode-hint` / `#focus-bar` / `#path-panel` / `#graph-empty` 全部 `display:none`、尺寸 0×0；截图无任何残留药丸或孤立按钮 |
| 7 | 聚焦条按钮可点（P0 附带问题） | **PASS** | `elementFromPoint` 命中 `BUTTON#focus-clear`（修复前被 `#graph-empty` 遮挡）；真实 click 后 `#focus-bar` 变 `display:none` |
| 8 | 学习路径 4 条 | **PASS** | 下拉 4 条：`小白主线：从大模型到生成式 AI（10 步）`、`应用路线：RAG 与 Agent（11 步）`、`原理路线：训练、对齐与推理（11 步）`、`多模态路线：看见、生成与模拟（10 步）`；切换后进度 `1 / 11 步` 正常 |
| 9 | 除当前步外路径节点仍有标签 | **PASS** | 截图可读出 **10/10** 个路径节点名：基础模型（当前步，高亮+序号）、预训练目标、自注意力、幂律与可外推性、思维链提示、RLHF 三阶段流程、索引端/检索端/生成端、智能体的四个部件、感知进入语言的四个部件、扩散在图像上取胜的三条机制；第 2 条路径同样有标签 |
| 10 | 筛选全类型 = 0 时出现空态 | **PASS** | 取消全部「节点类型」→ stats `显示 0/428`，`#graph-empty` 取消 hidden、`display:grid`，卡片文案「当前筛选下没有节点 / 所有节点都被筛选条件隐藏了（数据本身没有被删除）。放宽筛选条件，或点击左下角「重置视图」恢复。」 |
| 11 | 键盘左右在路径模式不叠加平移 | **PASS（用户可见层面）** | 末步（`10/10`）在 canvas 上派发 `ArrowRight` 与不派发的两次截图 **md5 完全一致**（`587adcee…`）→ 无可见位移；步进在末步被 clamp，符合预期。代码层面双监听仍存在，见 R2 |
| 12 | 回归：重置视图 | **PASS** | stats 恢复 `428/428`，`#focus-bar` / `#path-panel` / `#mode-hint` 均 `display:none`，空态 `hidden` |
| 13 | 回归：无 JS 异常 | **PASS** | 全流程 `window.onerror` + 包装后的 `console.error/warn` 捕获：0 条 |
| 14 | 回归：420px 窄屏 | **PASS** | 真实 420px 视口（iframe 实测）无横向溢出（scrollWidth 420 = innerWidth 420）；`#panel-toggle` 可见（380–410px）；点击后侧栏 `left: -286 → 0`（禁用过渡后测），侧栏内 chip 命中 `SPAN`；画布中心命中 `canvas#graph-canvas`；四个浮层 `display:none` |
| 15 | 工程师自带 harness 交叉验证 | **PASS** | `tests/qa_harness.html` 独立复跑 11/11 全绿（需 `--allow-file-access-from-files`） |

### Esc 交互口径（工程师提出待确认项）→ 建议保持现状

现状：抽屉打开时按 Esc **只关抽屉、不清选中**；再按一次 Esc 才清除选中并隐藏聚焦条。

判定：**保持现状**。理由：
1. 与全局「Esc 逐层退出最上层临时层」的直觉一致（顺序为：路径视图 → 抽屉 → 搜索下拉 → 清选中），一次性清选中会让用户丢失上下文；
2. 抽屉关闭后聚焦条仍显示「已聚焦 X · 直连 N 个节点」，用户能明确看到「选中还在、可继续探索」；
3. 点击画布空白处同样可以一次性清选中（`app.js` `onPointerUp` 的 pan + moved<6 分支），已提供快捷出口。

> 说明：首轮截图曾显示 420px 下顶栏被裁切，那是 Chrome 无头窗口最小宽度 504px 造成的缩放假象；用 iframe 真实 420px 复测后无此问题，不构成缺陷。

---

## 剩余非阻断问题（建议后续迭代，不影响本轮通过）

首轮提的 R1（首屏无标签）、R2（键盘双监听）、R5（focus-bar 残留）、R3→筛选空态 均已在 17:47 版本修复并复测通过（`app.js:1403` 路径视图 return、`app.js:1474 updateFilterEmptyHint()`、`drawLabels` 强制路径/选中标签、首屏兜底补足标签）。仍剩余 3 条：

| 编号 | 问题 | 位置 | 说明与建议 |
|---|---|---|---|
| R1 | 路径面板遮挡画布底部（Round 3 已修复"进入时"的取景，仅在"跳到靠后步骤"后残留，见下方 Round 3 · R1） | 路径视图 `fitPathCamera` / `gotoPathStep` | 进入/切换路径时已用面板实际高度取景；跳步后 pan 只保证当前步可见，整条轨迹可能重回面板后方 |
| R2 | 边界情况：仅 1 条路径且 `steps` 为空时，`renderPathPanel` 早退不渲染 head → 没有路径下拉也没有「回到全景」按钮，只能靠 Esc / 顶部视图按钮退出 | `renderPathPanel()` 的 `!path.steps.length` 分支 | 当前 4 条真实路径都有步骤，不触发；建议把 head 渲染提到早退之前 |
| R3 | `build.py` 合并顺序 = `sorted(lectures/*.json)` + 追加 `frontier.json`/`paths.json`，`L03-lead.json` 排在 `L03.json` 之前 | `build.py:85-91` | 重复 id 时"谁胜出"隐含依赖文件名。本轮构建无重复 id 告警，但建议显式定义去重优先级 |

观察项（非缺陷，供产品判断）：首屏现渲染 13 个标签（10 个讲座标题 + `人工智能前沿`、`自注意力`、`Scaling Laws`、`RLVR…`），概念/方法类节点仍需放大到约 2× 才出名字。属 LOD 取舍，可作为后续可读性优化点。

---


---

# Round 3 回归（工程师再修 3 条非阻断后，产物 `b82fead81b68`）

- 结论：**仍为 PASS（无回归）**；但新发现 1 个历史遗留缺陷（`build.py` 对项目外绝对路径崩溃）+ 1 个缺陷收窄后的残留项。
- 被测产物：`index.html` 1,089,806 字节，md5 `b82fead81b68`（17:51）。与上一轮 PASS 版差异仅在 `app.js`。
- **方法论修正（重要）**：无头 + `--virtual-time-budget` 下 `setCamera(..., animate=true)` 的补间**可能不完成**，相机会停在起点，导致"取景类"结论被误判。本轮所有取景相关测量都先注入
  `window.matchMedia` → `prefers-reduced-motion: reduce`（让 `setCamera` 直接落位，不依赖 rAF）。
  更正一处旧结论：Round 2 报告里"`python src/build.py --out <temp>` 退出码 0"不准确 —— 当时读的是管道里 `tail` 的退出码；真实情况见下方 N1。

## 无回归验证（同上一轮口径，全部再次通过）
| 项 | 结果 |
|---|---|
| `elementFromPoint` 5 点（中心/25%/底部 90%/顶部 +14/左上角） | 5/5 = `canvas#graph-canvas` |
| 全景四浮层 | `#mode-hint`/`#focus-bar`/`#path-panel`/`#graph-empty` 全 `display:none`、0×0 |
| 缩放 / 平移 | 真实 wheel 与拖拽截图分别与基线 md5 不同；本版还直接观测到绘制探针里节点坐标整体位移（`pan.changed=true`） |
| 点击 / 悬停 | 抽屉「四个未决问题」（2159 字符）；tooltip + `is-hover-node` |
| 筛选全 0 | 空态卡片 + `显示 0/428`；重置后 428/428 且浮层隐藏 |
| 键盘 ←/→ | 末步按 → 与不按的截图 md5 完全一致（`89b611f3…`），`app.js:1403` 视图判断生效 |
| 路径标签 | 默认 10 步路径截图可读出 10/10 个节点名，当前步高亮带序号 |
| 未捕获异常 | 0 |
| 概览/缩放/平移/筛选空态 截图 | 与 Round 2 基线 **字节级一致**（`fd13531e…` / `10a52783…` / `1e8dbbcb…` / `4355225d…`） |

## 工程师本轮 3 项修复的验收
| 修复 | 结果 | 证据 |
|---|---|---|
| ① 路径面板遮挡（`pathPanelInset()` 实时读面板高度） | **进入时已修复，跳步后仍有残留** | 强制 reduced-motion 后按"面板区域内的青色像素"量化：默认 10 步路径 **0 px**；切到 11 步路径 **364 px（下半区 0，仅贴面板上沿）**；跳到 11 步路径**末步** **2556 px（下半区 996）** → 轨迹重返面板后方。原因：`gotoPathStep` 的 pan 只保证「当前步」在可视区（`worldToScreen` 出界判定），不保证整条轨迹；11 步路径跨度大，居中靠后步骤时前段节点被推到面板后 |
| ② 空 steps 路径渲染 head | **通过** | 构造 `paths:[{id:'empty-path',steps:[]}]`：面板未隐藏、`#path-select` 存在（1 option）、`[data-action="exit-path"]` 存在、文案「路径「空路径测试」没有有效步骤…」，点击「回到全景」→ `body[data-view=overview]` 且面板 `display:none` |
| ③ `build.py` 合并去重 | **通过（paths 例外）** | 直接调用 `dedupe_payload()`：lectures 2→1、nodes 3→2、edges 3→2（`(source,target,type)` 重复被丢），首现者胜出；stderr 输出「丢弃 1 个重复 id 的节点 / 1 条重复关系」。**但 `paths` 2→2 未去重**（同 id 两条都保留；前端 `normalizePaths` 会自行去重，故不致命） |

## 新发现（非本轮引入，历史遗留）
### N1 `build.py` 对项目外的绝对路径崩溃（`ValueError`）
- 复现：`python src/build.py --data C:/tmp/x.json --out C:/tmp/o.html` → `[build] 未预期错误：ValueError: '...' is not in the subpath of 'D://开源项目//...'`，退出码 **1**，**连构建都没开始**。
- `--out` 在项目外时更隐蔽：产物**已经写出来了**，随后在打印 `out_path.relative_to(ROOT)` 时抛错 → 退出码 1 + 未预期错误（对 CI 是"假失败"，对人是"以为没生成"）。
- 位置：`build.py` 中所有 `*_path.relative_to(ROOT)`（`load_knowledge` 的 `info("读取 %s"…)`、`build()` 结尾的 `已生成 %s`）。
- 建议：抽一个 `_rel(p)`：`try: return p.relative_to(ROOT).as_posix() except ValueError: return str(p)`，替换所有日志里的 `relative_to` 调用。

### R1（收窄）路径后段步骤被面板遮挡
见上表①。建议：`gotoPathStep` 的 pan 之后（或 `panToNode` 内）再用 `fitPathCamera` 的同一套 inset 校正一次轨迹 bbox；或面板支持折叠/半透明。


## Round 3 补充：11 步路径（path-agent）逐节点坐标复核

测量条件：`b82fead81b68`，1440×900，`matchMedia` 打桩为 `prefers-reduced-motion: reduce`（让 `setCamera` 直接落位，不受无头环境下补间不完成的影响），节点坐标取自 canvas 绘制探针的 `fillText` 实际调用坐标（画布局部坐标）。
面板实测矩形：`top=418, left=245, right=905, height=250`，画布 `1150×684`。

### ① 进入路径视图 / 第 1 步（`1 / 11 步`）→ 11 个节点全部在面板上方 ✅

| 节点（路径步骤） | 标签坐标 x,y | 是否在面板上方（y<418） |
|---|---|---|
| 自注意力（当前步） | 851, 46 | ✅ |
| 吞吐与延迟的权衡 | 312, 39 | ✅ |
| 智能体互操作协议 | 531, 50 | ✅ |
| 三种组织形态 | 435, 190 | ✅ |
| 长上下文基准：四种构造，四种量程 | 584, 291 | ✅ |
| ReAct 循环 | 327, 307 | ✅ |
| 参数记忆与非参数记忆 | 455, 309 | ✅ |
| 工具契约的五要素 | 394, 329 | ✅ |
| 验证器的位置与三级判据 | 299, 355 | ✅ |
| Self-RAG 与 CRAG | 454, 367 | ✅ |
| CaMeL：控制流与数据流分离 | 311, 384 | ✅ |

最低节点 y=384 < 面板顶 418，**留白 34px**。像素交叉验证（隐藏面板 + 洋红框标出面板区域后统计路径色像素）：框内 364 px、**下半区 0 px**，仅为轨迹线贴上沿，无节点被遮挡。

### ② 跳到末步（`11 / 11 步`）→ 仍有 7 个节点落在面板区域内 ❌

同一路径点「末步」后重测：**框内路径色像素 2556 px，其中下半区 996 px**；洋红框截图可见 `三种组织形态 / ReAct 循环 / 参数记忆与非参数记忆 / 工具契约的五要素 / 长上下文基准 / 验证器的位置与三级判据 / Self-RAG 与 CRAG` 落在面板矩形内，`CaMeL：控制流与数据流分离` 压在左边缘。

原因：`gotoPathStep()` 的 `panToNode()` 只把**当前步**移到可视区中线，不再重算整条轨迹 bbox，跨度的 11 步路径因此把前段推到面板后方。
影响：分步学习时（用户按「下一步」走到后半段），前面的节点会被面板挡住，需要手动缩放/平移。
建议（3 行内可改）：`panToNode` 之后再调用一次 `fitPathCamera` 的 inset 校正，或对 `path.steps` 的 bbox 做一次 clamp。

### 交叉验证
- `tests/qa_harness.html`（带 `--allow-file-access-from-files`）在 `b82fead81b68` 上复跑：**11/11 全绿，0 失败**。
- 空 steps 路径：面板未隐藏、`#path-select`（1 option）与 `[data-action="exit-path"]` 均存在、可正常返回全景 ✅。

### 结论
`b82fead81b68` **可作为最终交付版本**：Round 1 的 P0 与 Round 2 的 7 项全部关闭且无回归；`b82f` 的两处修复（面板动态留白、空 steps head、构建去重）均生效。
已知项（非阻断，建议下一迭代处理）：末步后的轨迹遮挡（R1 收窄版）、`paths` 同 id 未在 build 层去重、`build.py` 对项目外绝对路径崩溃（N1）。


---

# Round 4 复验（`3f866279b947`，N1 / paths 去重 / 跳步遮挡三项修复）

- 结论：**PASS，`3f866279b947` 确认为最终交付版本**。三项修复全部生效，无新增缺陷，无回归。
- 产物：`index.html` 1,089,880 字节，md5 `3f866279b947`（17:59）；`src/app.js` 88,044 B、`src/build.py` 12,090 B（均 17:58–17:59）。

## ① N1（`relative_to` 崩溃）→ 已修复 ✅
| 场景 | 实测 |
|---|---|
| `--out` 指向项目外 | 退出码 **0**，日志 `已生成 C://Users//…//n1-a.html（1064.3 KB，完全内联、可离线打开）`，无 ValueError |
| `--data` + `--out` 均在项目外 | 退出码 **0**，正常构建（我的脏数据 → 3 节点 / 2 边，去重生效） |
| `--data` 指向不存在的项目外路径 | 退出码 **1**，`构建失败：指定的数据文件不存在：C://…//nope.json`，**干净报错、无堆栈** |

## ② `paths` 去重 → 已修复 ✅
直接调用 `dedupe_payload()`：lectures 2→1、nodes 3→2、edges 3→2、**paths 3→2（保留 `['p1','p2']`）**；stderr 三条告警齐全，含新增的「合并时丢弃 1 条重复 id 的学习路径（先出现者胜出）」。正式数据 4 条路径无重复，计数不变（428/935/4）。

## ③ 面板遮挡（跳步后残留）→ 已修复（节点级）✅
条件同前：1440×900，`matchMedia` 打桩 `prefers-reduced-motion: reduce`，坐标取自 `fillText` 实际调用点；面板矩形 `top=418 / h=250`，画布 1150×684。

| 场景 | 11 个路径节点全部在面板上方 | 标签 y 范围 | 面板框内路径色像素 | 其中下半区 |
|---|---|---|---|---|
| 11 步路径 · 第 1 步 | ✅ | 39 … 384 | 364 | **0** |
| 11 步路径 · **第 11 步（末步）** | ✅ | 39 … 384 | 364 | **0** |
| 默认 10 步路径 | ✅ | — | **0** | 0 |

- 修复前末步为 `2556 / 996`，现与第 1 步完全一致 → 跳步后整条轨迹重新取景，节点不再被面板吞掉。
- 唯一残留：轨迹**曲线**在最低节点附近有约 **39px** 落到面板顶边之后（框内 364 px 全部位于面板上 1/3，节点本身均在面板上方，最低节点留白 34px）→ 纯视觉细节，非缺陷。

## 无回归验证（同产物完整重跑）
| 项 | 结果 |
|---|---|
| `elementFromPoint` 5 点 | 5/5 = `canvas#graph-canvas` |
| 全景四浮层 | 全 `display:none`、0×0 |
| 悬停 / 点击 | tooltip「四个未决问题 · 前沿探索 · 第1讲 · 难度 3」+ `is-hover-node`；抽屉正文 2159 字符 |
| 缩放 / 平移 | 截图与基线 md5 不同（`10a52783…` / `1e8dbbcb…`） |
| 筛选全 0 | 空态卡片 + `显示 0/428`；chip 实际勾选数 `before 9 → after 0` |
| 重置视图 | 428/428，focus/path/hint 均 `display:none` |
| 末步按键 ←/→ | 按与不按截图 **md5 完全一致**（`767cb8b4…`） |
| 概览 / 缩放 / 平移 / 路径视图 截图 | 与上版基线**字节级一致**（`fd13531e…` / `10a52783…` / `1e8dbbcb…` / `0ea9f3e2…`） |
| `tests/qa_harness.html` | **11/11 全绿**（0 失败） |
| 未捕获异常 | 0 |

唯一变化的截图是「筛选全 0」：md5 从 `4355225d…` → `b73fc99b…`，像素差异 bbox 仅限左侧「节点类型」chip 区（x12,y270,237×93），画布与空态卡片部分一致；把该区域裁切放大 3 倍后**观察到**旧版 chip 呈"已选中"描边/底色、新版为"未选中"外观。此时统计为 `显示 0/428`、`input:checked` 数量为 0，**新版与数据一致、判定为标准形态**，故不构成回归（成因未深究）。

## 交付结论
**`3f866279b947` 可作为最终交付版本。** 已知项仅剩：轨迹曲线约 39px 的面板边缘裁切（视觉细节）；无功能性遗留。

## 复现方式（供后续回归复用）

1. 生成巡检页：在 `index.html` 的 `<meta charset>` 后注入绘制探针（包裹 `ctx.clearRect/arc/fillText`），在 `</body>` 前注入断言脚本。
2. 运行：`chrome --headless=new --disable-gpu --hide-scrollbars --window-size=1440,900 --virtual-time-budget=40000 --dump-dom file:///…`，从 `#qa-out` 读取 JSON 结果。
3. 视觉项用 `--screenshot` 输出 PNG 后做 md5 A/B 比对（同窗口尺寸下渲染确定性良好）。
4. 窄屏用 `<iframe width="420">` 承载页面并用 `--allow-file-access-from-files` 跨帧测量。
5. 注意：无头 + 虚拟时间下 CSS `transition` 不会推进（侧栏开合、相机补间会停在起始值），测这类交互要先注入 `*{transition:none!important}` 再测量。

---

# 交付收尾确认（QA 与 Engineer 一致）

- **交付版本锁定：`index.html` 1,089,880 字节，md5 `3f866279b947`（17:59）**。QA 侧最后一次核对：磁盘上的产物 hash 与该版本一致，未再变动。
- **已知项处理决定（Engineer 提出、QA 认可）**：轨迹曲线在最低节点附近约 39px 落在路径面板顶边之后 —— **本轮不改**，理由：
  1. 该区域被 `.path-panel`（`rgba(9,15,27,.95)` + `backdrop-filter: blur`）整块覆盖，用户看到的是轨迹在面板上沿附近淡出，而不是"被切断的线"；节点留白 34px、标签全部在面板上方，信息完整性无损失。
  2. 修它需调整 `fitPathCamera` 底部留白（+24 → ~+64），会再次变更产物 hash 并触发一整轮全套回归 + 截图基线；在"已锁定、无功能缺陷"的节点上性价比不成立。
  3. 已记档为已知视觉项，后续若要打磨单独开一轮。
- **「筛选全 0」截图 md5 差异（非缺陷，成因未深究）**：md5 `4355225d…` → `b73fc99b…`；像素 diff 定位差异仅落在左侧「节点类型」chip 区（bbox x12,y270，237×93），画布与空态卡片完全一致。两版的 chip **选中态渲染**不同：新版外观为"未选中"，且此时 `input:checked` 数量为 0、统计为 `显示 0/428`，与数据一致 → **判定新版正确**。差异的具体成因（样式重算时机等）**未复现、未定位**，此处仅记录现象，不作为已验证的根因结论。
- **交付结论**：无功能性遗留。Round 1 的 1 个阻断 + Round 2 的 7 项 + Round 3/4 的 4 项均已关闭；零 JS 异常；`tests/qa_harness.html` 11/11。

## QA 交付物
- `QA_PRELIM.md`：首轮质量检查（1 个 P0 阻断 + 7 个非阻断，含 `elementFromPoint` / 事件计数 / A/B 实验证据）。
- `QA_FINAL.md`（本文件）：Round 2–4 逐项验收证据、11 步路径逐节点坐标表、跨版本截图 md5 基线、已知项与处理决定、复现方法。
