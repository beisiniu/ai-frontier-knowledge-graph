#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""构建离线单文件知识图谱 index.html。

用法：
    python src/build.py

工作流程：
    1. 读取 data/knowledge.json（若不存在，则自动合并 data/lectures/*.json 与 data/frontier.json）
    2. 读取 src/template.html / src/styles.css / src/app.js
    3. 将 CSS、JS、JSON 全部内联，输出项目根目录 index.html
    4. 生成结果不依赖任何 CDN、网络或后端，双击即可打开

退出码：
    0 成功
    1 输入缺失 / 数据非法 / 模板占位符缺失
"""

from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path
from typing import Any, Dict, List, Optional

ROOT = Path(__file__).resolve().parent.parent
SRC_DIR = ROOT / "src"
DATA_DIR = ROOT / "data"
OUT_PATH = ROOT / "index.html"

TEMPLATE_PATH = SRC_DIR / "template.html"
CSS_PATH = SRC_DIR / "styles.css"
JS_PATH = SRC_DIR / "app.js"

TOKEN_CSS = "@@INLINE_CSS@@"
TOKEN_JS = "@@INLINE_JS@@"
TOKEN_DATA = "@@INLINE_DATA@@"


def fail(message: str) -> "None":
    """打印清晰错误并退出。"""
    print("[build] 构建失败：%s" % message, file=sys.stderr)
    raise SystemExit(1)


def warn(message: str) -> None:
    print("[build] 警告：%s" % message, file=sys.stderr)


def info(message: str) -> None:
    print("[build] %s" % message)


def _rel(path: Path) -> str:
    """把路径转成相对项目根的短路径；项目外路径原样返回（避免 ValueError）。"""
    try:
        return path.relative_to(ROOT).as_posix()
    except ValueError:
        return str(path)


def read_text(path: Path, label: str) -> str:
    if not path.exists():
        fail("缺少 %s：%s" % (label, _rel(path)))
    try:
        return path.read_text(encoding="utf-8")
    except UnicodeDecodeError as exc:
        fail("%s 不是合法 UTF-8 文件：%s（%s）" % (label, _rel(path), exc))
    except OSError as exc:
        fail("无法读取 %s：%s（%s）" % (label, _rel(path), exc))


def load_json(path: Path) -> Any:
    try:
        with path.open("r", encoding="utf-8") as fh:
            return json.load(fh)
    except json.JSONDecodeError as exc:
        fail("JSON 解析失败：%s 第 %d 行第 %d 列 —— %s"
             % (_rel(path), exc.lineno, exc.colno, exc.msg))
    except OSError as exc:
        fail("无法读取 JSON：%s（%s）" % (_rel(path), exc))


def merge_fragments() -> Dict[str, Any]:
    """knowledge.json 不存在时，合并 lectures/*.json 与 frontier.json。"""
    payload: Dict[str, Any] = {
        "lectures": [],
        "nodes": [],
        "edges": [],
        "paths": [],
        "evolutions": [],
    }
    files: List[Path] = sorted((DATA_DIR / "lectures").glob("*.json"))
    frontier = DATA_DIR / "frontier.json"
    if frontier.exists():
        files.append(frontier)
    paths_file = DATA_DIR / "paths.json"
    if paths_file.exists():
        files.append(paths_file)

    if not files:
        return payload

    for path in files:
        data = load_json(path)
        if not isinstance(data, dict):
            warn("跳过（顶层不是对象）：%s" % _rel(path))
            continue
        for key in ("lectures", "nodes", "edges"):
            chunk = data.get(key)
            if isinstance(chunk, list):
                payload[key].extend(chunk)
        chunk_paths = data.get("paths")
        if isinstance(chunk_paths, list):
            payload["paths"].extend(chunk_paths)
        knowledge = data.get("knowledge")
        if isinstance(knowledge, dict) and isinstance(knowledge.get("paths"), list):
            payload["paths"].extend(knowledge["paths"])
        chunk_evos = data.get("evolutions")
        if isinstance(chunk_evos, list):
            payload["evolutions"].extend(chunk_evos)
        elif isinstance(knowledge, dict) and isinstance(knowledge.get("evolutions"), list):
            payload["evolutions"].extend(knowledge["evolutions"])
        info("已合并 %s" % _rel(path))
    return payload


def load_knowledge(data_path: Path) -> Dict[str, Any]:
    if data_path.exists():
        info("读取 %s" % _rel(data_path))
        data = load_json(data_path)
        if not isinstance(data, dict):
            fail("%s 顶层必须是 JSON 对象" % _rel(data_path))
        payload: Dict[str, Any] = {
            "lectures": data.get("lectures") if isinstance(data.get("lectures"), list) else [],
            "nodes": data.get("nodes") if isinstance(data.get("nodes"), list) else [],
            "edges": data.get("edges") if isinstance(data.get("edges"), list) else [],
            "paths": [],
            "evolutions": [],
        }
        if isinstance(data.get("paths"), list):
            payload["paths"] = data["paths"]
        elif isinstance(data.get("knowledge"), dict) and isinstance(data["knowledge"].get("paths"), list):
            payload["paths"] = data["knowledge"]["paths"]
        if isinstance(data.get("evolutions"), list):
            payload["evolutions"] = data["evolutions"]
        elif isinstance(data.get("knowledge"), dict) and isinstance(data["knowledge"].get("evolutions"), list):
            payload["evolutions"] = data["knowledge"]["evolutions"]
        return payload

    if data_path != DATA_DIR / "knowledge.json":
        fail("指定的数据文件不存在：%s" % _rel(data_path))
    warn("data/knowledge.json 不存在，改用 data/lectures/*.json + data/frontier.json 合并")
    return merge_fragments()


def dedupe_payload(payload: Dict[str, Any]) -> Dict[str, Any]:
    """按固定优先级去重：先出现的胜出。

    lectures 以 number 为键，nodes 以 id，edges 以 (source, target, type)。
    合并顺序固定为文件名升序（frontier / paths 排在末尾），因此结果是确定性的。
    """
    lectures: List[Any] = []
    seen_lec = set()
    for lec in payload.get("lectures") or []:
        if isinstance(lec, dict):
            num = lec.get("number")
            if num in seen_lec:
                continue
            seen_lec.add(num)
        lectures.append(lec)

    nodes: List[Any] = []
    seen_ids = set()
    dropped_nodes = 0
    for node in payload.get("nodes") or []:
        if isinstance(node, dict):
            nid = node.get("id")
            if isinstance(nid, str) and nid.strip():
                if nid in seen_ids:
                    dropped_nodes += 1
                    continue
                seen_ids.add(nid)
        nodes.append(node)

    edges: List[Any] = []
    seen_edges = set()
    dropped_edges = 0
    for edge in payload.get("edges") or []:
        if isinstance(edge, dict):
            key = (edge.get("source"), edge.get("target"), edge.get("type"))
            if key in seen_edges:
                dropped_edges += 1
                continue
            seen_edges.add(key)
        edges.append(edge)

    if dropped_nodes:
        warn("合并时丢弃 %d 个重复 id 的节点（先出现者胜出）" % dropped_nodes)
    if dropped_edges:
        warn("合并时丢弃 %d 条重复关系" % dropped_edges)

    paths: List[Any] = []
    seen_paths = set()
    dropped_paths = 0
    for item in payload.get("paths") or []:
        if isinstance(item, dict):
            pid = item.get("id")
            if isinstance(pid, str) and pid.strip():
                if pid in seen_paths:
                    dropped_paths += 1
                    continue
                seen_paths.add(pid)
        paths.append(item)
    if dropped_paths:
        warn("合并时丢弃 %d 条重复 id 的学习路径（先出现者胜出）" % dropped_paths)

    payload["lectures"] = lectures
    payload["nodes"] = nodes
    payload["edges"] = edges
    payload["paths"] = paths
    return payload


def validate(payload: Dict[str, Any]) -> None:
    """结构校验 + 无效边统计（不阻断构建）。"""
    nodes = payload.get("nodes", [])
    edges = payload.get("edges", [])
    if not isinstance(nodes, list):
        fail("节点集合 nodes 必须是数组")
    if not isinstance(edges, list):
        fail("关系集合 edges 必须是数组")

    ids = set()
    no_name = 0
    for node in nodes:
        if not isinstance(node, dict):
            warn("存在非对象节点，前端会跳过")
            continue
        nid = node.get("id")
        if not isinstance(nid, str) or not nid.strip():
            warn("存在缺少 id 的节点，前端会跳过")
            continue
        if nid in ids:
            warn("节点 id 重复：%s（前端只保留第一个）" % nid)
            continue
        ids.add(nid)
        if not node.get("name"):
            no_name += 1

    invalid = 0
    for edge in edges:
        if not isinstance(edge, dict):
            invalid += 1
            continue
        src = edge.get("source")
        tgt = edge.get("target")
        if not isinstance(src, str) or not isinstance(tgt, str) or not src or not tgt:
            invalid += 1
            continue
        if src == tgt or src not in ids or tgt not in ids:
            invalid += 1

    info("节点 %d 个，关系 %d 条，讲座 %d 个，学习路径 %d 条"
         % (len(nodes), len(edges),
            len(payload.get("lectures") or []), len(payload.get("paths") or [])))
    if invalid:
        warn("检测到 %d 条无效关系（端点缺失 / 自环），前端渲染时会被忽略" % invalid)
    if no_name:
        warn("%d 个节点缺少 name，前端会回退显示 id" % no_name)
    if not nodes:
        warn("节点集合为空，生成的页面会显示空态引导")


def serialize_payload(payload: Dict[str, Any]) -> str:
    """序列化并做 script 安全转义：把 < 转为 \\u003c（JSON 合法转义）。"""
    text = json.dumps(payload, ensure_ascii=False, separators=(",", ":"))
    return text.replace("<", "\\u003c")


def build(data_path: Path, out_path: Path) -> Path:
    template = read_text(TEMPLATE_PATH, "HTML 模板")
    css = read_text(CSS_PATH, "样式表")
    js = read_text(JS_PATH, "脚本")

    missing = [t for t in (TOKEN_CSS, TOKEN_JS, TOKEN_DATA) if t not in template]
    if missing:
        fail("模板缺少占位符：%s" % ", ".join(missing))

    payload = load_knowledge(data_path)
    payload = dedupe_payload(payload)
    validate(payload)
    data_text = serialize_payload(payload)

    if "</script" in js.lower():
        fail("src/app.js 中含有 </script 字面量，会破坏内联")

    html = template.replace(TOKEN_CSS, css)
    html = html.replace(TOKEN_JS, js)
    html = html.replace(TOKEN_DATA, data_text)

    leftover = [t for t in (TOKEN_CSS, TOKEN_JS, TOKEN_DATA) if t in html]
    if leftover:
        fail("占位符替换不完整：%s" % ", ".join(leftover))

    try:
        out_path.write_text(html, encoding="utf-8", newline="\n")
    except OSError as exc:
        fail("写入 %s 失败：%s" % (out_path.name, exc))

    size_kb = out_path.stat().st_size / 1024.0
    info("已生成 %s（%.1f KB，完全内联、可离线打开）"
         % (_rel(out_path), size_kb))
    return out_path


def parse_args(argv: Optional[List[str]] = None) -> argparse.Namespace:
    parser = argparse.ArgumentParser(
        description="把 HTML 模板、CSS、JS 与知识数据内联为一个可离线打开的 index.html",
    )
    parser.add_argument("--data", default=str(DATA_DIR / "knowledge.json"),
                        help="知识数据 JSON 路径（默认 data/knowledge.json）")
    parser.add_argument("--out", default=str(OUT_PATH),
                        help="输出文件路径（默认项目根目录 index.html）")
    return parser.parse_args(argv)


def main(argv: Optional[List[str]] = None) -> int:
    args = parse_args(argv)
    data_path = Path(args.data)
    out_path = Path(args.out)
    if not data_path.is_absolute():
        data_path = (ROOT / data_path).resolve()
    if not out_path.is_absolute():
        out_path = (ROOT / out_path).resolve()
    try:
        out_path.parent.mkdir(parents=True, exist_ok=True)
        build(data_path, out_path)
    except SystemExit as exc:
        return int(exc.code or 0)
    except Exception as exc:  # noqa: BLE001 - 兜底，保证错误信息清晰
        print("[build] 未预期错误：%s: %s" % (type(exc).__name__, exc), file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
