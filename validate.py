#!/usr/bin/env python3
"""Structural and content checks for the merged knowledge graph."""
from __future__ import annotations

import json
import re
import sys
from collections import Counter
from pathlib import Path

ROOT = Path(__file__).resolve().parent
DATA_FILE = ROOT / "data" / "knowledge.json"
HTML_FILE = ROOT / "index.html"


def fail(errors: list[str], message: str) -> None:
    errors.append(message)


def main() -> None:
    errors: list[str] = []
    warnings: list[str] = []
    if not DATA_FILE.exists():
        print("FAIL: data/knowledge.json is missing")
        sys.exit(1)
    data = json.loads(DATA_FILE.read_text(encoding="utf-8"))
    nodes = data.get("nodes", [])
    edges = data.get("edges", [])
    paths = data.get("paths", [])
    by_id = {n.get("id"): n for n in nodes}
    if len(by_id) != len(nodes):
        fail(errors, "Duplicate node ids detected")
    lectures = Counter(n.get("lecture") for n in nodes if n.get("type") not in {"lecture"})
    for number in range(1, 11):
        count = sum(1 for n in nodes if n.get("lecture") == number and n.get("type") not in {"lecture"})
        if count < 20:
            fail(errors, f"Lecture {number} has only {count} content nodes")
    if len(nodes) < 250:
        fail(errors, f"Only {len(nodes)} nodes; expected full-course coverage")
    if len(edges) < 300:
        fail(errors, f"Only {len(edges)} edges; graph is too sparse")
    for node in nodes:
        nid = node.get("id", "?")
        for field in ("name", "type", "lecture", "summary", "explanation", "status", "sourceType", "sources"):
            if field not in node:
                fail(errors, f"{nid}: missing {field}")
        if node.get("sourceType") == "course":
            if not node.get("sources") or not any(s.get("pdfPage") for s in node.get("sources", []) if isinstance(s, dict)):
                fail(errors, f"{nid}: course node has no pdfPage source")
        if node.get("sourceType") == "supplement":
            if not node.get("sources") or not any(s.get("url") for s in node.get("sources", []) if isinstance(s, dict)):
                fail(errors, f"{nid}: supplement node has no URL source")
        if len(node.get("summary", "")) < 8:
            warnings.append(f"{nid}: very short summary")
    for edge in edges:
        if edge.get("source") not in by_id or edge.get("target") not in by_id:
            fail(errors, f"Edge points to missing node: {edge.get('source')} -> {edge.get('target')}")
        if edge.get("source") == edge.get("target"):
            fail(errors, f"Self edge on {edge.get('source')}")
    if len(paths) < 4:
        fail(errors, f"Only {len(paths)} learning paths")
    for path in paths:
        steps = path.get("steps", [])
        if len(steps) < 8:
            fail(errors, f"Path {path.get('id')} has only {len(steps)} steps")
        for step in steps:
            if step.get("nodeId") not in by_id:
                fail(errors, f"Path {path.get('id')} references missing node {step.get('nodeId')}")
    html = ""
    if not HTML_FILE.exists():
        fail(errors, "index.html is missing")
    else:
        html = HTML_FILE.read_text(encoding="utf-8", errors="ignore")
        if len(html) < 100_000:
            warnings.append("index.html seems small; verify data was embedded")
        for token in ("https://cdn", "http://cdn", "unpkg.com", "jsdelivr"):
            if token in html:
                fail(errors, f"index.html references external dependency {token}")
        for label in ("学习路径", "技术演进", "搜索"):
            if label not in html:
                warnings.append(f"index.html may lack UI label: {label}")

    print(f"nodes={len(nodes)} edges={len(edges)} paths={len(paths)} lectures={sorted(lectures)}")
    print("type counts:", dict(Counter(n.get("type") for n in nodes)))
    print("status counts:", dict(Counter(n.get("status") for n in nodes)))
    if warnings:
        print(f"WARNINGS ({len(warnings)}):")
        for warning in warnings[:30]:
            print(" -", warning)
    if errors:
        print(f"ERRORS ({len(errors)}):")
        for error in errors:
            print(" -", error)
        sys.exit(1)
    print("PASS: structural checks passed")


if __name__ == "__main__":
    main()
