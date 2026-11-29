# AI 前沿知识图谱

一个完全离线、可双击打开的单文件交互式知识图谱，把《人工智能前沿》十讲课件整理成可查询、可探索的“蜘蛛网”全景，并补充了课件之外的产业前沿知识。

## 功能

- **全量知识图谱**：457 个节点、994 条关系，Canvas 渲染，支持缩放、平移、拖拽与点击查看详情
- **三种视图**：全景 / 学习路径 / 技术演进
- **6 条学习路径**：小白主线、RAG 与 Agent、训练对齐与推理、多模态、AI Infra 与推理引擎、AGI 与 RSI
- **8 条技术演进路线**：序列架构、对齐、推理、检索与记忆、Agent、多模态、推理系统、生成视觉
- **多维筛选与搜索**：按十讲、节点类型、学习属性、难度筛选，中英文别名搜索
- **节点详情**：通俗解释、例子、前置知识、常见误解、课件页码与一手来源链接

## 数据说明

- 课程知识来自 `data/lectures/*.json`（按十讲组织）
- 产业前沿补充见 `data/frontier.json`（A2A、世界模型、VLA、AI for Science、机制可解释性等）与 `data/frontier-industry.json`（AGI、RSI、AI Infra、vLLM/SGLang/TensorRT-LLM、服务指标等）
- 合并产物为 `data/knowledge.json`，由 `merge_data.py` 生成

## 快速开始

- **直接使用**：双击根目录 `index.html` 即可离线打开
- **重新构建**：`python src/build.py`（读取 `data/knowledge.json`，生成 `index.html`）
- **重新合并数据**：`python merge_data.py`，再用 `python validate.py` 校验

## 目录结构

```
index.html          最终离线单文件成品
merge_data.py       合并讲座与前沿数据
validate.py         结构校验
data/               知识数据（SCHEMA、十讲、前沿补充、合并产物）
src/                前端源码（template / styles / app）与构建脚本
```

## 免责声明

课件源文（`reference/`）因版权原因未包含在仓库中；知识图谱为课程内容的二次整理与结构化为学习用途。
