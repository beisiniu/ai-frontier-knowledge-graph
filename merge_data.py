#!/usr/bin/env python3
"""Merge lecture knowledge files, add course anchors, cross-lecture links and learning paths."""
from __future__ import annotations

import json
import re
from pathlib import Path

ROOT = Path(__file__).resolve().parent
DATA = ROOT / "data"
OUT = DATA / "knowledge.json"

TYPE_ORDER = {
    "lecture": 0,
    "chapter": 1,
    "concept": 2,
    "method": 3,
    "model": 4,
    "dataset": 5,
    "evidence": 6,
    "risk": 7,
    "application": 8,
    "frontier": 9,
}


def load_payload(path: Path) -> dict:
    with path.open("r", encoding="utf-8") as fh:
        payload = json.load(fh)
    if not isinstance(payload, dict):
        raise ValueError(f"{path}: root must be an object")
    for key in ("nodes", "edges"):
        if key not in payload or not isinstance(payload[key], list):
            raise ValueError(f"{path}: missing list {key}")
    return payload


def normalize(text: str) -> str:
    return re.sub(r"[^0-9a-z\u4e00-\u9fff]+", "", (text or "").lower())


def main() -> None:
    lecture_files = sorted(DATA.glob("lectures/L*.json"))
    if len(lecture_files) < 5:
        raise SystemExit(f"Expected 5 lecture data files, found {len(lecture_files)}. Refusing to build incomplete graph.")
    frontier_files = sorted(DATA.glob("frontier*.json"))
    files = lecture_files + frontier_files

    lectures: dict[str, dict] = {}
    nodes: dict[str, dict] = {}
    edges: list[dict] = []
    warnings: list[str] = []

    for path in files:
        payload = load_payload(path)
        for lecture in payload.get("lectures", []):
            lid = str(lecture.get("id", ""))
            if lid:
                lectures[lid] = lecture
        for node in payload["nodes"]:
            nid = str(node.get("id", "")).strip()
            if not nid:
                warnings.append(f"{path.name}: node without id skipped")
                continue
            if nid in nodes:
                raise ValueError(f"Duplicate node id: {nid} in {path.name}")
            node.setdefault("aliases", [])
            node.setdefault("chapters", [])
            node.setdefault("summary", "")
            node.setdefault("explanation", node.get("summary", ""))
            node.setdefault("why", "")
            node.setdefault("example", "")
            node.setdefault("keyPoints", [])
            node.setdefault("prerequisites", [])
            node.setdefault("misconceptions", [])
            node.setdefault("limitations", [])
            node.setdefault("difficulty", 2)
            node.setdefault("status", "core")
            node.setdefault("sourceType", "course")
            node.setdefault("sources", [])
            node.setdefault("tags", [])
            node["lecture"] = int(node.get("lecture") or 0)
            nodes[nid] = node
        for edge in payload["edges"]:
            src, tgt = edge.get("source"), edge.get("target")
            if src not in nodes or tgt not in nodes:
                # Cross-file content agents were asked not to do this. Keep only resolvable edges.
                if src in nodes or tgt in nodes:
                    warnings.append(f"{path.name}: unresolved edge {src} -> {tgt}")
                continue
            edge.setdefault("type", "belongs")
            edge.setdefault("origin", "inferred")
            edge.setdefault("description", "")
            edges.append(edge)

    # Course anchor and missing lecture anchors.
    for number in range(1, 11):
        lid = f"L{number:02d}"
        if lid not in nodes:
            title = next((str(v.get("title", "")) for k, v in lectures.items() if int(v.get("number", 0)) == number), f"第 {number} 讲")
            subtitle = next((str(v.get("subtitle", "")) for k, v in lectures.items() if int(v.get("number", 0)) == number), "")
            nodes[lid] = {
                "id": lid,
                "name": f"第 {number} 讲 · {title}",
                "aliases": [title, subtitle],
                "type": "lecture",
                "lecture": number,
                "chapters": [],
                "summary": next((str(v.get("summary", "")) for k, v in lectures.items() if int(v.get("number", 0)) == number), ""),
                "explanation": subtitle,
                "why": "课程的十讲之一。",
                "example": "",
                "keyPoints": [],
                "prerequisites": [],
                "misconceptions": [],
                "limitations": [],
                "difficulty": 1,
                "status": "core",
                "sourceType": "course",
                "sources": [{"pdfPage": 1, "section": "封面"}],
                "tags": ["课程结构"],
            }

    if "COURSE" not in nodes:
        nodes["COURSE"] = {
            "id": "COURSE",
            "name": "人工智能前沿",
            "aliases": ["AI 前沿课程", "课程总览"],
            "type": "lecture",
            "lecture": 0,
            "chapters": [],
            "summary": "从大模型范式、序列架构、预训练与对齐，到 RAG、智能体、多模态、效率优化和生成式视觉的完整课程地图。",
            "explanation": "本图谱以十讲课件为知识主干，补充跨讲关系、基础解释和 2026 年前沿方向。",
            "why": "从全景进入，也可以沿四条学习路径循序学习。",
            "example": "",
            "keyPoints": ["全景用于查询与探索", "学习路径用于循序渐进"],
            "prerequisites": [],
            "misconceptions": [],
            "limitations": [],
            "difficulty": 1,
            "status": "core",
            "sourceType": "inferred",
            "sources": [],
            "tags": ["课程结构"],
        }
    for number in range(1, 11):
        lid = f"L{number:02d}"
        edges.append({"source": lid, "target": "COURSE", "type": "belongs", "description": f"第 {number} 讲属于课程总览。", "origin": "inferred"})
        # Connect only nodes that otherwise lack a parent/group edge, avoiding an unreadable hub.
        for nid, node in nodes.items():
            if node.get("lecture") != number or nid == lid:
                continue
            if not any(e["source"] == nid and e["type"] in {"belongs", "component"} for e in edges):
                edges.append({"source": nid, "target": lid, "type": "belongs", "description": "归入本讲。", "origin": "inferred"})

    def candidates(lecture: int, *needles: str) -> list[dict]:
        terms = [normalize(t) for t in needles if t]
        result = []
        for node in nodes.values():
            if node.get("lecture") != lecture or node.get("type") in {"lecture", "chapter"}:
                continue
            name_text = normalize(" ".join([node.get("name", ""), *node.get("aliases", [])]))
            summary_text = normalize(node.get("summary", ""))
            score = 0
            for term in terms:
                if not term:
                    continue
                if name_text == term:
                    score += 8
                elif term in name_text:
                    score += 4
                elif term in summary_text:
                    score += 1
            if score:
                result.append((score, -int(node.get("difficulty", 2)), node))
        result.sort(key=lambda item: (item[0], item[1]), reverse=True)
        return [item[2] for item in result]

    def pick(lecture: int, *needles: str) -> dict | None:
        found = candidates(lecture, *needles)
        return found[0] if found else None

    def add_cross(src: dict | None, tgt: dict | None, etype: str, description: str) -> None:
        if not src or not tgt or src["id"] == tgt["id"]:
            return
        edges.append({"source": src["id"], "target": tgt["id"], "type": etype, "description": description, "origin": "inferred"})

    cross_specs = [
        (1, ("预训练", "pretraining"), 3, ("缩放律", "scaling"), "prereq", "预训练范式提供了 Scaling Laws 所刻画的能力基础。"),
        (1, ("基础模型", "foundation"), 4, ("对齐", "alignment"), "prereq", "基础模型提供通用能力，对齐决定这些能力如何被安全调用。"),
        (1, ("微调", "fine-tuning"), 4, ("RLHF", "偏好"), "evolution", "从监督微调发展到基于人类偏好的对齐。"),
        (2, ("注意力", "attention"), 9, ("KV cache", "缓存"), "prereq", "注意力机制决定推理时需要缓存哪些中间结果。"),
        (2, ("Mamba", "状态空间"), 9, ("推理", "效率", "量化"), "tradeoff", "线性状态空间架构以状态压缩换取更低的推理成本。"),
        (3, ("蒸馏", "distillation"), 9, ("蒸馏", "压缩"), "applies", "蒸馏既是数据生产方法，也是模型压缩手段。"),
        (4, ("奖励模型", "reward"), 5, ("验证器", "RLVR", "可验证"), "evolution", "对齐中的奖励模型演进为推理训练中的可验证奖励。"),
        (5, ("测试时计算", "test-time"), 9, ("解码", "服务", "推理"), "tradeoff", "测试时计算把更多算力放到推理阶段，与服务成本直接冲突。"),
        (6, ("检索", "RAG"), 7, ("工具", "tool"), "complement", "RAG 提供可寻址知识，工具调用进一步把行动移出模型。"),
        (7, ("智能体", "agent"), 8, ("GUI", "多模态", "视觉"), "applies", "智能体可借助多模态感知操作图形界面与真实环境。"),
        (9, ("量化", "quantization"), 10, ("采样", "sampling", "步数"), "contrast", "语言模型压缩的是单次前向的字节与带宽，扩散模型还可压缩串行采样步数。"),
        (10, ("潜空间", "latent"), 8, ("视觉", "生成"), "complement", "潜空间扩散把高维视觉生成压缩到更小的表示空间。"),
        (2, ("KV cache", "缓存"), 6, ("长上下文", "long context"), "tradeoff", "长上下文扩大可容纳材料，也放大 KV Cache 的显存与成本压力。"),
        (6, ("外部记忆", "记忆"), 7, ("工作集", "轨迹"), "complement", "外部记忆保存长期知识，智能体工作集管理当前任务状态。"),
        (4, ("奖励投机", "reward hacking", "Goodhart"), 5, ("过思考", "失败", "失效"), "causes", "优化可测奖励会诱发投机，推理训练中的验证器也会遭遇同类问题。"),
    ]
    for sl, skw, tl, tkw, etype, desc in cross_specs:
        add_cross(pick(sl, *skw), pick(tl, *tkw), etype, desc)

    # Frontier links by names if available.
    for node in list(nodes.values()):
        if node.get("lecture") != 0:
            continue
        text = normalize(" ".join([node.get("name", ""), *node.get("aliases", []), node.get("summary", "")]))
        if any(k in text for k in ("a2a", "agent2agent", "互操作", "协议")):
            add_cross(pick(7, "多智能体", "智能体"), node, "evolution", "单智能体循环进一步发展为跨框架的智能体互操作协议。")
        if any(k in text for k in ("世界模型", "worldmodel", "空间智能")):
            add_cross(pick(10, "视频", "生成"), node, "evolution", "视频生成向可交互、动作条件化的世界模型延伸。")
        if any(k in text for k in ("具身", "vla", "机器人")):
            add_cross(pick(7, "智能体", "动作"), node, "applies", "智能体从数字工具走向具身环境。")
        if any(k in text for k in ("可解释", "归因图", "机制")):
            add_cross(pick(5, "忠实", "思维链"), node, "complement", "机制可解释性为思维链忠实性提供内部机制证据。")
        if any(k in text for k in ("科学", "science", "alphafold")):
            add_cross(pick(1, "基础模型", "范式"), node, "applies", "基础模型能力在科学研究流程中的专门应用。")

    # Explicit frontier bridges keep the supplementary layer connected to the course.
    frontier_bridges = {
        "F-agent-interop": (7, ("多智能体", "智能体"), "evolution", "智能体协作从单体循环扩展到跨框架、跨组织的互操作。"),
        "F-a2a": (7, ("多智能体", "智能体"), "evolution", "A2A 把不同框架的智能体连接成可协作系统，与 MCP 的工具连接层互补。"),
        "F-world-model": (10, ("视频", "三维", "生成"), "evolution", "生成式视觉从生成像素扩展到预测动作条件下的世界状态。"),
        "F-genie3": (10, ("视频", "三维", "生成"), "evolution", "Genie 3 是实时交互世界模型的代表案例。"),
        "F-spatial-intelligence": (10, ("三维", "空间", "生成"), "evolution", "空间智能把三维结构与可交互场景纳入生成和理解。"),
        "F-vla": (7, ("智能体", "动作"), "applies", "具身智能把智能体的动作接口从数字工具延伸到物理执行器。"),
        "F-ai4science": (1, ("基础模型", "范式"), "applies", "基础模型能力在科学发现流程中的专门应用。"),
        "F-alphafold3": (8, ("多模态", "结构", "视觉"), "applies", "生物分子结构预测展示了结构化多模态建模的科学价值。"),
        "F-mech-interp": (5, ("忠实", "思维链", "推理"), "complement", "机制可解释性补充行为层面的忠实性评估。"),
        "F-attribution-graph": (5, ("忠实", "思维链", "推理"), "complement", "归因图试图把模型内部计算转成可检查的因果图。"),
        "F-diffusion-lm": (10, ("扩散",), "evolution", "扩散思想从视觉生成迁移到离散语言 token 的生成。"),
        "F-ttt": (5, ("测试时计算", "推理"), "complement", "测试时训练在推理阶段更新参数或记忆，区别于只增加采样步数。"),
        "F-omni-realtime": (8, ("模态", "视觉", "语音"), "evolution", "多模态从静态图文扩展到实时语音、视觉与动作的统一交互。"),
        "F-ai-energy": (9, ("效率", "服务", "推理"), "tradeoff", "推理与训练效率最终受电力、散热和部署成本约束。"),
    }
    for fid, (lecture, needles, etype, desc) in frontier_bridges.items():
        if fid in nodes:
            add_cross(pick(lecture, *needles), nodes[fid], etype, desc)

    # 2026 industry/infrastructure layer: keep AGI/RSI and serving engines attached to the course.
    fi_bridges = {
        "FI-agi-definition": (1, ("基础模型", "范式"), "applies", "基础模型是讨论 AGI 能力与边界的当前技术底座。"),
        "FI-agi-levels": (5, ("基准", "评测"), "evaluates", "AGI 等级需要可复现的能力评测支撑。"),
        "FI-agi-eval-gap": (5, ("基准读数", "评测"), "complement", "轨迹、可靠性与部署条件补足了单一基准看不到的能力边界。"),
        "FI-agi-safety-governance": (4, ("对齐", "价值"), "complement", "AGI 治理把对齐问题扩展到部署、权限与研发流程。"),
        "FI-rsi-definition": (5, ("测试时计算", "推理"), "complement", "推理增强让模型更多地参与研究与验证流程。"),
        "FI-automated-ai-rd": (7, ("智能体", "工具"), "applies", "研发自动化是智能体工具使用的高价值应用场景。"),
        "FI-rsi-oversight": (4, ("对齐", "价值"), "complement", "RSI 监督需要对齐、评估与权限控制共同支撑。"),
        "FI-ai-infra-stack": (9, ("服务", "推理", "效率"), "complement", "第9讲讨论单次前向优化，AI Infra 进一步覆盖集群和服务全栈。"),
        "FI-train-vs-infer-infra": (9, ("prefill", "解码", "服务"), "complement", "训练与推理的目标差异决定了不同的基础设施选择。"),
        "FI-gpu-cluster": (9, ("显存", "带宽", "通信"), "prereq", "集群互联与显存带宽决定大模型服务的可行边界。"),
        "FI-parallelism": (2, ("Transformer", "注意力"), "applies", "分布式并行把单模型扩展到多卡、多节点。"),
        "FI-inference-engine": (9, ("服务", "推理", "引擎"), "applies", "推理引擎把第9讲的单点优化组织成生产服务。"),
        "FI-vllm": (9, ("vLLM", "2–4×", "吞吐"), "applies", "vLLM 是课件 vLLM 吞吐实验所对应的开源推理引擎。"),
        "FI-paged-attention": (9, ("分页", "PagedAttention", "KV"), "applies", "PagedAttention 是课件分页 KV 管理概念的代表实现。"),
        "FI-continuous-batching": (9, ("批处理", "吞吐"), "applies", "连续批处理把请求调度从静态批次扩展到迭代级。"),
        "FI-prefix-caching": (6, ("缓存", "上下文", "记忆"), "complement", "前缀缓存复用跨请求的上下文计算。"),
        "FI-sglang": (9, ("服务", "推理", "引擎"), "applies", "SGLang 是另一条面向生成程序的高性能服务路线。"),
        "FI-radix-attention": (6, ("缓存", "长上下文", "检索"), "complement", "RadixAttention 用树结构复用共享前缀。"),
        "FI-tensorrt-llm": (9, ("量化", "服务", "推理"), "complement", "TensorRT-LLM 展示硬件深度优化与量化的组合。"),
        "FI-pd-disaggregation": (2, ("prefill", "解码"), "optimize", "把 prefill 与 decode 拆开，是第2讲阶段差异的系统级延伸。"),
        "FI-kv-transfer": (9, ("KV", "缓存", "带宽"), "tradeoff", "跨实例复用 KV 会引入网络传输与尾延迟代价。"),
        "FI-serving-metrics": (9, ("服务", "吞吐", "延迟"), "evaluates", "服务指标把单次前向效率换算成用户体验。"),
        "FI-goodput-slo": (9, ("吞吐", "服务"), "evaluates", "只有满足 SLO 的吞吐才构成有效服务能力。"),
        "FI-serving-orchestration": (9, ("服务", "部署", "调度"), "applies", "编排层负责把推理实例扩展为生产集群。"),
        "FI-model-routing": (1, ("小模型", "专用模型"), "applies", "模型路由按任务难度在大小模型之间分配请求。"),
        "FI-observability-cost": (9, ("成本", "服务", "效率"), "evaluates", "可观测性把延迟、GPU 与成本归因到具体请求。"),
    }
    for fid, (lecture, needles, etype, desc) in fi_bridges.items():
        if fid in nodes:
            add_cross(pick(lecture, *needles), nodes[fid], etype, desc)

    # Deduplicate edges while keeping the richest description.
    dedup: dict[tuple[str, str, str], dict] = {}
    for edge in edges:
        key = (edge["source"], edge["target"], edge["type"])
        if key not in dedup or len(edge.get("description", "")) > len(dedup[key].get("description", "")):
            dedup[key] = edge
    edges = list(dedup.values())

    # Learning paths. Each step picks the closest real node so paths survive content variations.
    path_specs = [
        {
            "id": "path-beginner",
            "name": "小白主线：从大模型到生成式 AI",
            "description": "只保留理解当代大模型所需的主干，历史分支默认收起。",
            "color": "#7c9cff",
            "steps": [
                (1, ("基础模型", "范式"), "先分清专用模型与基础模型，建立全课坐标系。"),
                (1, ("预训练",), "理解模型能力主要从哪里来。"),
                (2, ("Transformer", "注意力"), "掌握当代模型最核心的结构直觉。"),
                (3, ("缩放律", "scaling"), "理解为什么模型、数据与算力要一起放大。"),
                (4, ("RLHF 三阶段", "RLHF", "对齐"), "理解预训练之后为何还需要人类偏好。"),
                (5, ("思维链", "推理"), "看模型如何把一次作答变成多步思考。"),
                (6, ("索引端", "检索端", "生成端", "RAG"), "让模型接入可更新、可溯源的外部知识。"),
                (7, ("ReAct", "工具"), "让模型从会说走向会做。"),
                (8, ("四个部件", "感知进入语言", "多模态"), "理解图像怎样进入语言模型。"),
                (10, ("扩散",), "理解另一条与自回归不同的生成路线。"),
            ],
        },
        {
            "id": "path-agent",
            "name": "应用路线：RAG 与 Agent",
            "description": "面向想把大模型做成真实应用的人，聚焦上下文、工具、循环与验证。",
            "color": "#4fd1c5",
            "steps": [
                (2, ("Transformer", "注意力"), "先理解上下文窗口为何有限。"),
                (6, ("检索", "RAG"), "从外部资料构建可寻址知识。"),
                (6, ("长上下文",), "理解窗口变大后为什么仍需要检索。"),
                (6, ("记忆",), "把一次性上下文变成可复用状态。"),
                (7, ("工具契约", "工具调用", "接口"), "把自然语言动作接到外部系统。"),
                (7, ("ReAct",), "用循环把思考与行动交替起来。"),
                (7, ("验证器", "终态", "验证"), "区分真正完成与看起来完成。"),
                (7, ("多智能体",), "理解分工收益与交接损失。"),
                (7, ("权限", "攻击", "CaMeL", "安全"), "补上动作面的权限与注入风险。"),
                (9, ("服务", "连续批处理", "吞吐", "解码", "调度"), "理解上线后的延迟、吞吐与成本约束。"),
                (0, ("互操作", "A2A", "协议"), "把单体智能体延伸到跨框架协作。"),
            ],
        },
        {
            "id": "path-training",
            "name": "原理路线：训练、对齐与推理",
            "description": "解释能力如何被训练出来，以及后训练和推理时计算如何继续提升表现。",
            "color": "#f2a65a",
            "steps": [
                (1, ("预训练",), "从预训练目标理解模型学到了什么。"),
                (3, ("质量工程", "数据质量", "数据墙"), "理解数据质量、数量与重复训练。"),
                (3, ("缩放律", "scaling"), "掌握能力随规模变化的经验规律。"),
                (4, ("RLHF", "偏好"), "把人类偏好变成可优化信号。"),
                (4, ("DPO",), "理解如何绕开显式奖励模型。"),
                (5, ("RLVR", "可验证"), "用自动检查器训练推理。"),
                (5, ("测试时计算",), "理解多想一会儿买到了什么。"),
                (9, ("MoE", "混合专家"), "理解参数容量与计算量的分离。"),
                (9, ("量化",), "理解精度、显存与速度的交换。"),
                (9, ("吞吐与延迟", "服务", "调度"), "把模型能力折算成真实服务成本。"),
                (0, ("测试时训练", "测试时计算"), "了解推理阶段更新参数与单纯增加采样的区别。"),
            ],
        },
        {
            "id": "path-multimodal",
            "name": "多模态路线：看见、生成与模拟",
            "description": "从视觉编码到扩散生成，再到视频、三维与世界模型。",
            "color": "#d68cff",
            "steps": [
                (2, ("Transformer", "注意力"), "先掌握所有模态共享的序列建模基础。"),
                (8, ("编码器", "视觉编码", "四个部件", "投影接口", "ViT", "patch"), "理解图像如何变成模型可处理的表示。"),
                (8, ("对齐", "投影", "connector", "连接器"), "理解视觉空间怎样接入语言空间。"),
                (8, ("分辨率", "token", "token预算"), "理解看清细节的上下文成本。"),
                (10, ("扩散",), "掌握加噪与去噪的生成框架。"),
                (10, ("潜空间",), "理解生成成本为何能大幅下降。"),
                (10, ("条件", "引导"), "理解如何控制生成结果。"),
                (10, ("视频",), "理解时间一致性为何困难。"),
                (10, ("三维", "3D", "多视图", "空间"), "理解结构可控生成与空间智能。"),
                (0, ("世界模型", "世界模型"), "从可生成视频走向可动作交互的环境模拟。"),
            ],
        },
        {
            "id": "path-infra",
            "name": "工程落地：AI Infra 与推理引擎",
            "description": "从集群与并行，到 vLLM、SGLang、TensorRT-LLM，再到指标、编排和成本。",
            "color": "#63e6be",
            "steps": [
                (0, ("AI Infra 全栈",), "先建立训练与推理基础设施的全栈视角。"),
                (0, ("训练基础设施与推理基础设施",), "分清训练吞吐和线上服务的目标差异。"),
                (0, ("LLM 推理引擎",), "理解引擎在模型和业务之间做什么。"),
                (0, ("vLLM",), "看 PagedAttention、连续批处理与前缀缓存如何组合。"),
                (0, ("连续批处理",), "理解请求如何动态进出批次。"),
                (0, ("PagedAttention",), "理解 KV Cache 的分页管理。"),
                (0, ("前缀缓存",), "理解多轮对话与 Agent 为什么能复用计算。"),
                (0, ("SGLang",), "理解生成程序与 RadixAttention 路线。"),
                (0, ("RadixAttention",), "看基数树如何组织共享前缀。"),
                (0, ("TensorRT-LLM",), "理解 NVIDIA 硬件深度优化的路线与代价。"),
                (0, ("Prefill/Decode 分离",), "理解系统级拆分与 KV 传输。"),
                (0, ("TTFT",), "用首 token 延迟和 TPOT 描述用户体验。"),
                (0, ("Goodput",), "把吞吐和 SLO 合成有效服务能力。"),
                (0, ("推理服务编排",), "把单实例引擎扩展到可扩缩容的生产服务。"),
            ],
        },
        {
            "id": "path-agi-rsi",
            "name": "前沿认知：AGI 与 RSI",
            "description": "从 AGI 定义与评测，到 AI 研发自动化和递归自我改进的证据、瓶颈与治理。",
            "color": "#ffb86b",
            "steps": [
                (0, ("AGI：通用人工智能",), "先理解 AGI 为何没有统一定义。"),
                (0, ("AGI 能力等级框架",), "用能力、广度和自主性拆解目标。"),
                (0, ("AGI 评测与部署差距",), "区分榜单高分与真实任务可靠性。"),
                (0, ("RSI：递归自我改进",), "理解 AI 参与自身研发的反馈回路。"),
                (0, ("AI 研发自动化",), "看研发流程中哪些环节已经能被自动化。"),
                (0, ("RSI 的证据边界",), "把已发生的自动化与完整闭环分开。"),
                (0, ("RSI 的现实瓶颈",), "理解算力、实验与评估为什么限制加速。"),
                (0, ("RSI 监督与治理",), "用独立评估、权限与暂停机制回应风险。"),
                (0, ("AGI 安全与治理",), "把能力讨论连接到真实部署责任。"),
            ],
        },
    ]

    paths = []
    for spec in path_specs:
        steps = []
        used = set()
        for lecture, needles, note in spec["steps"]:
            node = pick(lecture, *needles)
            if node and node["id"] not in used:
                used.add(node["id"])
                steps.append({"nodeId": node["id"], "note": note})
            else:
                warnings.append(f"Path {spec['id']}: no node for L{lecture:02d} {needles}")
        paths.append({**spec, "steps": steps})

    # Linear evolution tracks. Unlike "paths", these preserve the historical direction of each
    # subfield and intentionally include older approaches alongside current/frontier nodes.
    evolution_specs = [
        {
            "id": "evo-sequence",
            "title": "序列建模架构",
            "subtitle": "历史路线：循环 → 注意力 → 线性化 → 状态空间 → 混合",
            "color": "#60a5fa",
            "steps": [
                ("L02-bptt", "循环网络沿时间反向传播，梯度会连乘。"),
                ("L02-gated-rnn", "LSTM/GRU 用门控改善长程梯度。"),
                ("L02-self-attention", "Transformer 一次并行读取整段历史。"),
                ("L02-linear-attention", "调整结合顺序，把二次复杂度压到线性。"),
                ("L02-mamba", "用输入相关的状态空间做选择性记忆。"),
                ("L02-hybrid", "按层混合全量注意力与线性状态。"),
            ],
        },
        {
            "id": "evo-alignment",
            "title": "对齐与后训练",
            "subtitle": "从人类偏好到可验证奖励，再到可扩展监督",
            "color": "#f472b6",
            "steps": [
                ("L04-rlhf-pipeline", "RLHF 把偏好变成奖励模型与策略优化。"),
                ("L04-dpo", "DPO 用偏好对直接优化策略，绕开显式奖励模型。"),
                ("L04-rlaif", "宪法 AI/RLAIF 用 AI 反馈扩展标注。"),
                ("L04-process-supervision", "从只看结果转向监督推理过程。"),
                ("L04-scalable-oversight", "当人类难以直接判断时，设计可扩展监督。"),
                ("FI-agi-safety-governance", "把对齐扩展到部署、权限与研发流程治理。"),
            ],
        },
        {
            "id": "evo-reasoning",
            "title": "推理增强",
            "subtitle": "从提示词技巧到训练信号与测试时计算",
            "color": "#fbbf24",
            "steps": [
                ("L05-cot", "用逐步书写把隐式计算展开。"),
                ("L05-self-consistency", "多次采样投票，以计算换稳定性。"),
                ("L05-orm", "结果监督只判断最终答案。"),
                ("L05-prm", "过程监督给中间步骤打分。"),
                ("L05-rlvr", "用可验证结果直接做强化学习。"),
                ("L05-ttc", "把更多算力投入推理阶段。"),
                ("F-ttt", "进一步在测试时更新参数或记忆。"),
            ],
        },
        {
            "id": "evo-retrieval",
            "title": "检索、长上下文与记忆",
            "subtitle": "从一次检索到自适应检索，再到持久记忆",
            "color": "#34d399",
            "steps": [
                ("L06-rag-2020", "RAG 把文档检索接入生成。"),
                ("L06-dual-encoder", "双编码器把查询和文档映射到向量空间。"),
                ("L06-rerank", "召回后重排，提高送入上下文的质量。"),
                ("L06-self-rag-crag", "让模型决定是否检索、何时修正。"),
                ("L06-iterative-rag", "分阶段检索替代一次性塞满窗口。"),
                ("L06-rag-vs-long", "长上下文与 RAG 按成本、更新和溯源分工。"),
                ("L06-graph-rag", "用图与摘要树组织结构化记忆。"),
                ("L06-memgpt", "把上下文窗口当内存，做分页式持久记忆。"),
            ],
        },
        {
            "id": "evo-agent",
            "title": "智能体与互操作",
            "subtitle": "从工具调用到循环、协作与跨框架协议",
            "color": "#22d3ee",
            "steps": [
                ("L07-text-contract", "先把动作写成有类型的文本契约。"),
                ("L07-react", "用思考—行动—观察循环接上外部环境。"),
                ("L07-reflexion", "把失败反馈写回上下文，形成反思。"),
                ("L07-org-forms", "多智能体通过分工扩展任务范围。"),
                ("L07-mcp-protocol", "MCP 标准化模型与工具、资源的连接。"),
                ("F-a2a", "A2A 标准化智能体之间的发现与任务委派。"),
                ("F-vla", "VLA 把动作空间延伸到具身环境。"),
            ],
        },
        {
            "id": "evo-multimodal",
            "title": "多模态理解与生成",
            "subtitle": "从对比学习、投影拼接走向统一与实时全模态",
            "color": "#c084fc",
            "steps": [
                ("L08-clip-contrastive", "CLIP 用图文对比学习建立共享空间。"),
                ("L08-blip2", "BLIP-2 用查询接口把视觉压成固定数量 token。"),
                ("L08-llava", "LLaVA 用线性投影和指令数据做视觉对话。"),
                ("L08-discrete-ar", "把视觉离散成 token，与语言共用自回归。"),
                ("L08-unified-criterion", "用视觉是否离散化区分统一架构路线。"),
                ("F-omni-realtime", "全模态实时交互把语音、视觉和动作放进同一流。"),
                ("F-world-model", "世界模型进一步预测动作条件下的环境状态。"),
            ],
        },
        {
            "id": "evo-serving",
            "title": "推理系统与部署",
            "subtitle": "从显存管理到多引擎、分离式服务与 goodput",
            "color": "#2dd4bf",
            "steps": [
                ("L09-prefill-decode", "先区分 prefill 与 decode 的不同瓶颈。"),
                ("L09-paged-attention", "分页管理 KV Cache，降低显存碎片。"),
                ("L09-evidence-vllm", "vLLM 把分页与批处理带进开源服务。"),
                ("FI-sglang", "SGLang 用 RadixAttention 优化共享前缀与生成程序。"),
                ("FI-tensorrt-llm", "TensorRT-LLM 走 NVIDIA 硬件深度优化路线。"),
                ("FI-pd-disaggregation", "把 prefill 与 decode 分开扩缩容。"),
                ("FI-goodput-slo", "用满足 SLO 的 goodput 衡量真实服务能力。"),
                ("FI-serving-orchestration", "由编排层管理副本、路由和 GPU 资源。"),
            ],
        },
        {
            "id": "evo-vision",
            "title": "生成式视觉",
            "subtitle": "扩散 → 潜空间 → 少步采样 → 视频/三维 → 世界模型",
            "color": "#fb7185",
            "steps": [
                ("L10-diffusion-why-win", "扩散把生成训练转成逐噪声水平的回归。"),
                ("L10-latent-diffusion", "在潜空间去噪，降低高分辨率生成成本。"),
                ("L10-ddim", "DDIM 减少反向采样步数。"),
                ("L10-step-distillation", "把长采样轨迹蒸馏成少步生成。"),
                ("L10-spacetime-patch", "时空 patch 把视频生成纳入统一 Transformer。"),
                ("L10-sds", "多视图扩散与分数蒸馏把生成推进到三维。"),
                ("F-world-model", "从生成像素进一步走向可交互的世界状态预测。"),
            ],
        },
    ]
    evolutions = []
    for spec in evolution_specs:
        steps = []
        seen_steps = set()
        for node_id, note in spec["steps"]:
            if node_id in nodes and node_id not in seen_steps:
                seen_steps.add(node_id)
                steps.append({"nodeId": node_id, "note": note})
            else:
                warnings.append(f"Evolution {spec['id']}: missing node {node_id}")
        evolutions.append({**spec, "steps": steps})

    payload = {
        "meta": {
            "title": "人工智能前沿知识图谱",
            "subtitle": "十讲全量知识网络与学习路径",
            "generatedFrom": "武汉大学《人工智能前沿》课件（2026）",
            "warnings": warnings,
        },
        "lectures": sorted(lectures.values(), key=lambda x: int(x.get("number", 0))),
        "nodes": sorted(nodes.values(), key=lambda n: (int(n.get("lecture", 0)), TYPE_ORDER.get(n.get("type"), 99), n.get("name", ""))),
        "edges": edges,
        "paths": paths,
        "evolutions": evolutions,
    }
    OUT.write_text(json.dumps(payload, ensure_ascii=False, indent=2), encoding="utf-8")
    print(f"Wrote {OUT}")
    print(f"lectures={len(payload['lectures'])} nodes={len(payload['nodes'])} edges={len(payload['edges'])} paths={len(paths)} evolutions={len(evolutions)}")
    print(f"Path step counts: {[len(p['steps']) for p in paths]}")
    print(f"Evolution step counts: {[len(e['steps']) for e in evolutions]}")
    if warnings:
        print("Warnings:")
        for warning in warnings:
            print(" -", warning)


if __name__ == "__main__":
    main()
