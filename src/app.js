/* =========================================================
 * AI 前沿知识图谱 — 渲染与交互（无外部依赖，可离线运行）
 * ---------------------------------------------------------
 * 结构：
 *   1. 常量 / 工具
 *   2. 数据规范化（防御式，字段缺失安全回退）
 *   3. 布局（确定性力导向 + Barnes-Hut）
 *   4. 相机与 Canvas 渲染（LOD / 节流）
 *   5. 交互（缩放 / 平移 / 拖拽 / 点击 / 键盘）
 *   6. UI（搜索 / 筛选 / 抽屉 / 学习路径 / 技术演进）
 * ========================================================= */
(function () {
  'use strict';

  /* =======================================================
   * 1. 常量与工具
   * ===================================================== */

  var TYPE_META = {
    lecture:     { label: '讲座',   color: '#f472b6' },
    chapter:     { label: '章节',   color: '#fb923c' },
    concept:     { label: '概念',   color: '#60a5fa' },
    method:      { label: '方法',   color: '#34d399' },
    model:       { label: '模型',   color: '#a78bfa' },
    dataset:     { label: '数据集', color: '#fbbf24' },
    evidence:    { label: '证据',   color: '#22d3ee' },
    risk:        { label: '风险',   color: '#f87171' },
    application: { label: '应用',   color: '#4ade80' },
    frontier:    { label: '前沿',   color: '#e879f9' }
  };
  var TYPE_ORDER = ['lecture', 'chapter', 'concept', 'method', 'model',
                    'dataset', 'evidence', 'risk', 'application', 'frontier'];

  var EDGE_META = {
    belongs:    { label: '属于',     color: '#41506b', width: 1.0, dash: [] },
    prereq:     { label: '前置依赖', color: '#7f8ea8', width: 1.4, dash: [] },
    component:  { label: '组成',     color: '#41506b', width: 1.0, dash: [] },
    evolution:  { label: '演进',     color: '#22d3ee', width: 1.7, dash: [] },
    contrast:   { label: '对比',     color: '#f472b6', width: 1.4, dash: [5, 4] },
    complement: { label: '互补',     color: '#5f6f8a', width: 1.1, dash: [2, 3] },
    optimize:   { label: '优化',     color: '#34d399', width: 1.3, dash: [] },
    tradeoff:   { label: '权衡',     color: '#fbbf24', width: 1.4, dash: [1.5, 3.5] },
    causes:     { label: '导致',     color: '#fb7185', width: 1.3, dash: [] },
    mitigates:  { label: '缓解',     color: '#34d399', width: 1.3, dash: [6, 3] },
    evaluates:  { label: '评估',     color: '#a78bfa', width: 1.2, dash: [] },
    applies:    { label: '应用于',   color: '#7cc4dd', width: 1.2, dash: [] }
  };
  var EDGE_ORDER = ['prereq', 'evolution', 'contrast', 'tradeoff', 'component',
                    'optimize', 'causes', 'mitigates', 'evaluates', 'applies',
                    'complement', 'belongs'];

  var STATUS_META = {
    core:     { label: '入门必学', short: '核心', color: '#38bdf8', glyph: '●' },
    current:  { label: '当前常用', short: '当前', color: '#34d399', glyph: '◆' },
    history:  { label: '历史背景', short: '历史', color: '#94a3b8', glyph: '◌' },
    frontier: { label: '前沿探索', short: '前沿', color: '#e879f9', glyph: '✦' },
    optional: { label: '可选拓展', short: '可选', color: '#a1a1aa', glyph: '○' }
  };
  var STATUS_ORDER = ['core', 'current', 'history', 'frontier', 'optional'];

  var DIFF_META = { 1: '入门', 2: '进阶', 3: '深入' };

  var PATH_COLORS = ['#22d3ee', '#a78bfa', '#34d399', '#fbbf24', '#f472b6', '#60a5fa'];

  var MIN_SCALE = 0.05;
  var MAX_SCALE = 2.8;
  var LS_PREFIX = 'aifkg:progress:';

  var HAS_DOM = typeof document !== 'undefined';
  var prefersReducedMotion = false;
  var statsCounted = false;
  try {
    prefersReducedMotion = window.matchMedia &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  } catch (e) { prefersReducedMotion = false; }

  function $(sel, root) { return (root || document).querySelector(sel); }
  function $$(sel, root) {
    return Array.prototype.slice.call((root || document).querySelectorAll(sel));
  }
  function clamp(v, min, max) { return v < min ? min : (v > max ? max : v); }
  function asString(v, fallback) {
    if (typeof v === 'string') return v;
    if (typeof v === 'number' && isFinite(v)) return String(v);
    return fallback == null ? '' : fallback;
  }
  function asArray(v) {
    if (Array.isArray(v)) return v;
    if (v == null || v === '') return [];
    return [v];
  }
  function esc(value) {
    return String(value == null ? '' : value)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }
  function hash01(str) {
    var h = 2166136261 >>> 0;
    var s = String(str);
    for (var i = 0; i < s.length; i++) {
      h ^= s.charCodeAt(i);
      h = Math.imul(h, 16777619) >>> 0;
    }
    return (h >>> 0) / 4294967296;
  }
  function isTypingTarget(el) {
    if (!el) return false;
    var tag = (el.tagName || '').toLowerCase();
    return tag === 'input' || tag === 'textarea' || tag === 'select' || el.isContentEditable;
  }
  function fmtNum(n) {
    return String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  }

  /* =======================================================
   * 2. 状态
   * ===================================================== */

  var state = {
    raw: null,
    nodes: [],
    edges: [],
    lectures: [],
    lectureByNumber: new Map(),
    paths: [],
    evolutions: [],
    nodeById: new Map(),
    adj: new Map(),
    warnings: [],
    invalidEdges: 0,
    duplicateNodes: 0,
    filters: {
      lectures: new Set(),
      types: new Set(),
      statuses: new Set(),
      difficulties: new Set(),
      hideHistory: false
    },
    view: 'overview',
    selectedId: null,
    hoverId: null,
    focusNeighborhoodOnly: false,
    searchQuery: '',
    searchMatches: [],
    searchActive: 0,
    activePathId: null,
    pathStep: 0,
    camera: { x: 0, y: 0, scale: 1 },
    cameraTween: null,
    dims: { w: 0, h: 0, dpr: 1 },
    temperature: 0,
    simRunning: false,
    needsDraw: true,
    shownCount: 0,
    rafId: 0,
    lastFrameTime: 0,
    reveal: { active: true, start: 0, dur: 1500 },
    revealK: 0
  };

  var canvas = null;
  var ctx = null;
  var els = {};

  /* =======================================================
   * 3. 数据规范化
   * ===================================================== */

  function normalizeSources(list) {
    var out = [];
    asArray(list).forEach(function (s) {
      if (!s || typeof s !== 'object') {
        if (typeof s === 'string' && s.trim()) {
          out.push({ pdfPage: null, section: '', note: s.trim(), url: '', title: '' });
        }
        return;
      }
      var url = asString(s.url).trim();
      out.push({
        pdfPage: Number.isFinite(Number(s.pdfPage)) && s.pdfPage !== null && s.pdfPage !== ''
          ? Math.round(Number(s.pdfPage)) : null,
        section: asString(s.section),
        note: asString(s.note),
        url: url,
        title: asString(s.title)
      });
    });
    return out;
  }

  function normalizeNode(raw, id) {
    var type = TYPE_META[raw.type] ? raw.type : 'concept';
    var status = STATUS_META[raw.status] ? raw.status : 'core';
    var difficulty = Math.round(Number(raw.difficulty));
    if (!isFinite(difficulty)) difficulty = 1;
    difficulty = clamp(difficulty, 1, 3);
    var lecture = Number(raw.lecture);
    if (raw.lecture === null || raw.lecture === undefined || raw.lecture === '' || !isFinite(lecture)) {
      lecture = null;
    } else {
      lecture = Math.round(lecture);
    }

    var node = {
      id: id,
      name: asString(raw.name).trim() || id,
      aliases: asArray(raw.aliases).map(function (a) { return asString(a).trim(); }).filter(Boolean),
      type: type,
      status: status,
      difficulty: difficulty,
      lecture: lecture,
      chapters: asArray(raw.chapters).map(function (c) { return asString(c).trim(); }).filter(Boolean),
      summary: asString(raw.summary).trim(),
      explanation: asString(raw.explanation).trim(),
      why: asString(raw.why).trim(),
      example: asString(raw.example).trim(),
      keyPoints: asArray(raw.keyPoints).map(function (k) { return asString(k).trim(); }).filter(Boolean),
      prerequisites: asArray(raw.prerequisites).map(function (p) { return asString(p).trim(); }).filter(Boolean),
      misconceptions: asArray(raw.misconceptions).map(function (m) { return asString(m).trim(); }).filter(Boolean),
      limitations: asArray(raw.limitations).map(function (l) { return asString(l).trim(); }).filter(Boolean),
      tags: asArray(raw.tags).map(function (t) { return asString(t).trim(); }).filter(Boolean),
      sourceType: (raw.sourceType === 'course' || raw.sourceType === 'inferred' ||
                   raw.sourceType === 'supplement') ? raw.sourceType : 'course',
      sources: normalizeSources(raw.sources),
      // ---- 运行时字段 ----
      degree: 0,
      x: 0, y: 0, dx: 0, dy: 0,
      sx: 0, sy: 0,
      pinned: false,
      visible: true,
      r: 4,
      labelScale: 0.6,
      fxPhase: hash01(id + '|fx') * Math.PI * 2,
      jitterX: hash01(id + '|jx') - 0.5,
      jitterY: hash01(id + '|jy') - 0.5
    };
    return node;
  }

  function buildGraph(raw) {
    var nodes = [];
    var nodeById = new Map();
    var warnings = [];
    var invalidEdges = 0;
    var duplicateNodes = 0;
    var rawNodes = Array.isArray(raw.nodes) ? raw.nodes : [];
    var i;

    for (i = 0; i < rawNodes.length; i++) {
      var rn = rawNodes[i];
      if (!rn || typeof rn !== 'object') { invalidEdges += 0; continue; }
      var id = asString(rn.id).trim();
      if (!id) { warnings.push('存在缺少 id 的节点，已跳过'); continue; }
      if (nodeById.has(id)) { duplicateNodes++; continue; }
      var node = normalizeNode(rn, id);
      nodeById.set(id, node);
      nodes.push(node);
    }

    // ---- 讲座信息 ----
    var lectureMap = new Map();
    asArray(raw.lectures).forEach(function (lec) {
      if (!lec || typeof lec !== 'object') return;
      var num = Number(lec.number);
      if (!isFinite(num)) return;
      num = Math.round(num);
      lectureMap.set(num, {
        number: num,
        id: asString(lec.id) || ('L' + num),
        title: asString(lec.title),
        subtitle: asString(lec.subtitle),
        summary: asString(lec.summary),
        sourcePdf: asString(lec.sourcePdf),
        pageCount: Number(lec.pageCount) || 0,
        count: 0
      });
    });
    nodes.forEach(function (n) {
      var key = n.lecture == null ? -1 : n.lecture;
      if (!lectureMap.has(key)) {
        lectureMap.set(key, {
          number: key,
          id: key === -1 ? 'NA' : ('L' + key),
          title: key === -1 ? '未标注讲座' : ('第 ' + key + ' 讲'),
          subtitle: '', summary: '', sourcePdf: '', pageCount: 0, count: 0
        });
      }
      lectureMap.get(key).count += 1;
    });
    var lectures = Array.from(lectureMap.values()).sort(function (a, b) {
      return a.number - b.number;
    });
    lectures.forEach(function (l) {
      if (l.number === 0) l.label = '前沿补充';
      else if (l.number === -1) l.label = '未标注';
      else l.label = '第' + l.number + '讲';
      l.fullLabel = l.title && l.title !== l.label ? (l.label + ' · ' + l.title) : l.label;
    });

    // ---- 边 ----
    var edges = [];
    var seenEdge = new Set();
    var rawEdges = Array.isArray(raw.edges) ? raw.edges : [];
    for (i = 0; i < rawEdges.length; i++) {
      var re = rawEdges[i];
      if (!re || typeof re !== 'object') { invalidEdges++; continue; }
      var s = asString(re.source).trim();
      var t = asString(re.target).trim();
      if (!s || !t || s === t) { invalidEdges++; continue; }
      if (!nodeById.has(s) || !nodeById.has(t)) { invalidEdges++; continue; }
      var etype = EDGE_META[re.type] ? re.type : 'complement';
      var key = s + '\u0001' + t + '\u0001' + etype;
      if (seenEdge.has(key)) continue;
      seenEdge.add(key);
      edges.push({
        source: s,
        target: t,
        type: etype,
        description: asString(re.description).trim(),
        origin: asString(re.origin) || 'course',
        rest: 70 + (EDGE_REST[etype] || 90)
      });
    }

    // ---- 邻接表 / 度数 ----
    var adj = new Map();
    nodes.forEach(function (n) { adj.set(n.id, []); });
    edges.forEach(function (e) {
      adj.get(e.source).push({ otherId: e.target, edge: e, dir: 'out' });
      adj.get(e.target).push({ otherId: e.source, edge: e, dir: 'in' });
    });
    nodes.forEach(function (n) {
      var list = adj.get(n.id);
      n.degree = list.length;
      var base = 3.2 + n.difficulty * 0.85 + Math.min(n.degree, 12) * 0.22;
      if (n.type === 'lecture') base += 3.2;
      else if (n.type === 'chapter') base += 1.6;
      else if (n.type === 'frontier') base += 0.8;
      n.r = clamp(base, 3.2, 12);
      n.labelScale = clamp(0.86 - Math.min(n.degree, 14) * 0.04, 0.3, 0.92);
      if (n.type === 'lecture' || n.type === 'chapter') n.labelScale *= 0.62;
    });

    // ---- 学习路径 ----
    var rawPaths = raw.paths || (raw.knowledge && raw.knowledge.paths) || [];
    var paths = normalizePaths(rawPaths, nodeById);

    // ---- 技术演进多轨路线 ----
    var rawEvolutions = raw.evolutions || (raw.knowledge && raw.knowledge.evolutions) || [];
    var evolutions = normalizeEvolutions(rawEvolutions, nodeById);

    return {
      nodes: nodes,
      edges: edges,
      lectures: lectures,
      lectureMap: lectureMap,
      paths: paths,
      evolutions: evolutions,
      nodeById: nodeById,
      adj: adj,
      warnings: warnings,
      invalidEdges: invalidEdges,
      duplicateNodes: duplicateNodes
    };
  }

  var EDGE_REST = {
    belongs: 0, component: 10, prereq: 40, evolution: 70, contrast: 80,
    complement: 50, optimize: 40, tradeoff: 50, causes: 30, mitigates: 50,
    evaluates: 30, applies: 50
  };

  function normalizePaths(rawPaths, nodeById) {
    var out = [];
    var seen = new Set();
    asArray(rawPaths).forEach(function (p, idx) {
      if (!p || typeof p !== 'object') return;
      var id = asString(p.id).trim() || ('path-' + idx);
      if (seen.has(id)) return;
      seen.add(id);

      var steps = [];
      var missing = 0;
      asArray(p.steps).forEach(function (s) {
        if (!s || typeof s !== 'object') return;
        var nodeId = asString(s.nodeId).trim() || asString(s.id).trim();
        if (!nodeId) return;
        if (!nodeById.has(nodeId)) { missing++; return; }
        steps.push({ nodeId: nodeId, note: asString(s.note).trim() });
      });

      var color = asString(p.color).trim();
      if (!/^#[0-9a-fA-F]{3,8}$/.test(color) &&
          !/^(rgb|hsl)a?\(/.test(color)) {
        color = PATH_COLORS[idx % PATH_COLORS.length];
      }
      out.push({
        id: id,
        name: asString(p.name).trim() || ('学习路径 ' + (idx + 1)),
        description: asString(p.description).trim(),
        color: color,
        steps: steps,
        missingSteps: missing
      });
    });
    return out;
  }

  /**
   * 规范化技术演进轨道：[{id,title,subtitle,color,steps:[{nodeId,note}]}]
   * 缺失或引用不存在节点的步骤会被跳过并计数，避免渲染出死链。
   */
  function normalizeEvolutions(rawList, nodeById) {
    var out = [];
    var seen = new Set();
    asArray(rawList).forEach(function (item, idx) {
      if (!item || typeof item !== 'object') return;
      var id = asString(item.id).trim() || ('evo-' + idx);
      if (seen.has(id)) return;
      seen.add(id);

      var steps = [];
      var missing = 0;
      asArray(item.steps).forEach(function (step) {
        if (!step || typeof step !== 'object') return;
        var nodeId = asString(step.nodeId).trim() || asString(step.id).trim();
        if (!nodeId) return;
        if (!nodeById.has(nodeId)) { missing++; return; }
        steps.push({ nodeId: nodeId, note: asString(step.note).trim() });
      });

      var color = asString(item.color).trim();
      if (!/^#[0-9a-fA-F]{3,8}$/.test(color) && !/^(rgb|hsl)a?\(/.test(color)) {
        color = PATH_COLORS[idx % PATH_COLORS.length];
      }

      out.push({
        id: id,
        title: asString(item.title).trim() || ('演进路线 ' + (idx + 1)),
        subtitle: asString(item.subtitle).trim(),
        color: color,
        steps: steps,
        missingSteps: missing
      });
    });
    return out;
  }

  /* =======================================================
   * 4. 布局：确定性力导向（Barnes-Hut 近似）
   * ===================================================== */

  var lectureAnchor = new Map();

  function QuadNode(x, y, size) {
    this.x = x;
    this.y = y;
    this.size = size;
    this.body = null;
    this.children = null;
    this.mass = 0;
    this.cx = x;
    this.cy = y;
  }

  function quadIndex(node, body) {
    return (body.x >= node.x ? 1 : 0) + (body.y >= node.y ? 2 : 0);
  }

  function quadtreeInsert(node, body, depth) {
    if (node.children) {
      quadtreeInsert(node.children[quadIndex(node, body)], body, depth + 1);
      return;
    }
    if (!node.body) { node.body = body; return; }
    if (depth >= 14) { return; }
    var half = node.size / 2;
    var q = node.size / 4;
    node.children = [
      new QuadNode(node.x - q, node.y - q, half),
      new QuadNode(node.x + q, node.y - q, half),
      new QuadNode(node.x - q, node.y + q, half),
      new QuadNode(node.x + q, node.y + q, half)
    ];
    var existing = node.body;
    node.body = null;
    quadtreeInsert(node.children[quadIndex(node, existing)], existing, depth + 1);
    quadtreeInsert(node.children[quadIndex(node, body)], body, depth + 1);
  }

  function quadtreeMass(node) {
    var i;
    if (node.children) {
      var m = 0, cx = 0, cy = 0;
      for (i = 0; i < 4; i++) {
        var c = node.children[i];
        quadtreeMass(c);
        if (c.mass > 0) { m += c.mass; cx += c.cx * c.mass; cy += c.cy * c.mass; }
      }
      node.mass = m;
      node.cx = m > 0 ? cx / m : node.x;
      node.cy = m > 0 ? cy / m : node.y;
      return;
    }
    if (node.body) {
      node.mass = 1;
      node.cx = node.body.x;
      node.cy = node.body.y;
    } else {
      node.mass = 0;
      node.cx = node.x;
      node.cy = node.y;
    }
  }

  function computeBounds(nodes, pad) {
    var minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (var i = 0; i < nodes.length; i++) {
      var n = nodes[i];
      if (!isFinite(n.x) || !isFinite(n.y)) continue;
      if (n.x < minX) minX = n.x;
      if (n.x > maxX) maxX = n.x;
      if (n.y < minY) minY = n.y;
      if (n.y > maxY) maxY = n.y;
    }
    if (!isFinite(minX)) { minX = -100; minY = -100; maxX = 100; maxY = 100; }
    var w = Math.max(maxX - minX, 80);
    var h = Math.max(maxY - minY, 80);
    var size = Math.max(w, h) + (pad || 0) * 2;
    return {
      minX: minX, minY: minY, maxX: maxX, maxY: maxY,
      cx: (minX + maxX) / 2,
      cy: (minY + maxY) / 2,
      size: size
    };
  }

  function initLayout() {
    var nodes = state.nodes;
    if (!nodes.length) { lectureAnchor.clear(); return; }

    var groups = new Map();
    nodes.forEach(function (n) {
      var k = n.lecture == null ? -1 : n.lecture;
      if (!groups.has(k)) groups.set(k, []);
      groups.get(k).push(n);
    });
    var keys = Array.from(groups.keys()).sort(function (a, b) {
      if (a === -1) return 1;
      if (b === -1) return -1;
      return a - b;
    });

    // 讲座分簇：椭圆环布局，贴合宽屏画布，避免中间大片空白
    var radius = 170 + 22 * Math.sqrt(nodes.length) + 20 * keys.length;
    var ratioY = 0.62;
    lectureAnchor.clear();
    keys.forEach(function (k, i) {
      var angle = -Math.PI / 2 + (i / Math.max(keys.length, 1)) * Math.PI * 2;
      var r = k === 0 ? radius * 1.12 : radius;
      if (keys.length === 1) r = 0;
      lectureAnchor.set(k, { x: Math.cos(angle) * r, y: Math.sin(angle) * r * ratioY });
    });

    nodes.forEach(function (n) {
      var key = n.lecture == null ? -1 : n.lecture;
      var anchor = lectureAnchor.get(key) || { x: 0, y: 0 };
      var a1 = hash01(n.id + '|a') * Math.PI * 2;
      var a2 = hash01(n.id + '|r');
      var rad = (0.18 + a2 * 0.82) * 155;
      n.x = anchor.x + Math.cos(a1) * rad;
      n.y = anchor.y + Math.sin(a1) * rad;
      n.dx = 0;
      n.dy = 0;
      n.pinned = false;
    });
  }

  function stepSimulation() {
    var nodes = state.nodes;
    var nlen = nodes.length;
    if (nlen < 2) return;

    var i, node;
    for (i = 0; i < nlen; i++) {
      nodes[i].dx = 0;
      nodes[i].dy = 0;
    }

    var bounds = computeBounds(nodes, 30);
    var root = new QuadNode(bounds.cx, bounds.cy, bounds.size);
    for (i = 0; i < nlen; i++) quadtreeInsert(root, nodes[i], 0);
    quadtreeMass(root);

    var k = 82;
    var k2 = k * k;
    var theta2 = 0.81; // theta = 0.9
    var stack = [];

    for (i = 0; i < nlen; i++) {
      node = nodes[i];
      stack.length = 0;
      stack.push(root);
      while (stack.length) {
        var q = stack.pop();
        if (!q || q.mass < 1e-9) continue;
        var dx = node.x - q.cx;
        var dy = node.y - q.cy;
        var d2 = dx * dx + dy * dy;
        if (d2 < 1e-4) {
          dx = node.jitterX * 0.8 + 0.001;
          dy = node.jitterY * 0.8 + 0.001;
          d2 = dx * dx + dy * dy;
        }
        if (q.children && (q.size * q.size) / d2 < theta2) {
          var d = Math.sqrt(d2);
          var f = (k2 * q.mass) / d2;
          node.dx += (dx / d) * f;
          node.dy += (dy / d) * f;
        } else if (q.children) {
          stack.push(q.children[0]);
          stack.push(q.children[1]);
          stack.push(q.children[2]);
          stack.push(q.children[3]);
        } else if (q.body && q.body !== node) {
          var d1 = Math.sqrt(d2);
          var f1 = k2 / d2;
          node.dx += (dx / d1) * f1;
          node.dy += (dy / d1) * f1;
        }
      }
    }

    // 弹簧（边走线）
    var edges = state.edges;
    for (i = 0; i < edges.length; i++) {
      var e = edges[i];
      var a = state.nodeById.get(e.source);
      var b = state.nodeById.get(e.target);
      if (!a || !b) continue;
      var ex = b.x - a.x;
      var ey = b.y - a.y;
      var len = Math.sqrt(ex * ex + ey * ey) || 0.01;
      var force = (len - e.rest) * 0.055;
      if (force > 12) force = 12;
      if (force < -12) force = -12;
      var ux = ex / len;
      var uy = ey / len;
      a.dx += ux * force;
      a.dy += uy * force;
      b.dx -= ux * force;
      b.dy -= uy * force;
    }

    // 讲座锚点 + 向心
    for (i = 0; i < nlen; i++) {
      node = nodes[i];
      var key = node.lecture == null ? -1 : node.lecture;
      var anchor = lectureAnchor.get(key);
      if (anchor) {
        node.dx += (anchor.x - node.x) * 0.03;
        node.dy += (anchor.y - node.y) * 0.03;
      }
      node.dx += -node.x * 0.0022;
      node.dy += -node.y * 0.0022;
    }

    var temp = state.temperature;
    for (i = 0; i < nlen; i++) {
      node = nodes[i];
      if (node.pinned) { node.dx = 0; node.dy = 0; continue; }
      node.x += clamp(node.dx, -temp, temp);
      node.y += clamp(node.dy, -temp, temp);
      if (!isFinite(node.x)) node.x = 0;
      if (!isFinite(node.y)) node.y = 0;
    }
  }

  function runLayout(temperature, maxTicks) {
    state.temperature = temperature;
    var ticks = 0;
    while (state.temperature > 0.8 && ticks < maxTicks) {
      stepSimulation();
      state.temperature *= 0.986;
      ticks++;
    }
    state.temperature = 0;
    state.simRunning = false;
  }

  /* =======================================================
   * 5. 相机 / 渲染
   * ===================================================== */

  function worldToScreen(x, y) {
    var cam = state.camera;
    return {
      x: (x - cam.x) * cam.scale + state.dims.w / 2,
      y: (y - cam.y) * cam.scale + state.dims.h / 2
    };
  }

  function screenToWorld(x, y) {
    var cam = state.camera;
    return {
      x: (x - state.dims.w / 2) / cam.scale + cam.x,
      y: (y - state.dims.h / 2) / cam.scale + cam.y
    };
  }

  function projectAll() {
    var cam = state.camera;
    var cx = state.dims.w / 2;
    var cy = state.dims.h / 2;
    for (var i = 0; i < state.nodes.length; i++) {
      var n = state.nodes[i];
      n.sx = (n.x - cam.x) * cam.scale + cx;
      n.sy = (n.y - cam.y) * cam.scale + cy;
    }
  }

  function fitCamera(animate) {
    if (!state.dims.w || !state.dims.h) return;
    var visible = state.nodes.filter(function (n) { return n.visible; });
    var nodes = visible.length ? visible : state.nodes;
    if (!nodes.length) return;
    fitToNodes(nodes, animate, 40, 0);
  }

  function fitToNodes(nodes, animate, pad, bottomInset) {
    if (!nodes.length || !state.dims.w || !state.dims.h) return;
    var b = computeBounds(nodes, pad || 40);
    var bw = Math.max(b.maxX - b.minX, 240);
    var bh = Math.max(b.maxY - b.minY, 240);
    var availH = Math.max(state.dims.h - (bottomInset || 0), 220);
    var scale = clamp(
      Math.min(state.dims.w / (bw + 160), availH / (bh + 160)),
      MIN_SCALE, 2.0
    );
    var camY = b.cy + (bottomInset || 0) / 2 / scale;
    setCamera({ x: b.cx, y: camY, scale: scale }, animate);
  }

  function setCamera(target, animate) {
    var to = {
      x: Number.isFinite(target.x) ? target.x : state.camera.x,
      y: Number.isFinite(target.y) ? target.y : state.camera.y,
      scale: clamp(Number.isFinite(target.scale) ? target.scale : state.camera.scale, MIN_SCALE, MAX_SCALE)
    };
    if (!animate || prefersReducedMotion) {
      state.camera = to;
      state.cameraTween = null;
      requestDraw();
      return;
    }
    state.cameraTween = {
      from: { x: state.camera.x, y: state.camera.y, scale: state.camera.scale },
      to: to,
      t0: (typeof performance !== 'undefined' ? performance.now() : Date.now()),
      dur: 460
    };
    requestDraw();
  }

  function focusNode(node, zoom) {
    if (!node) return;
    var cam = state.camera;
    var targetScale = zoom || clamp(Math.max(cam.scale, 0.85), MIN_SCALE, MAX_SCALE);
    setCamera({ x: node.x, y: node.y, scale: targetScale }, true);
  }

  function updateTween(now) {
    var t = state.cameraTween;
    if (!t) return false;
    var p = clamp((now - t.t0) / t.dur, 0, 1);
    var e = 1 - Math.pow(1 - p, 3);
    state.camera.x = t.from.x + (t.to.x - t.from.x) * e;
    state.camera.y = t.from.y + (t.to.y - t.from.y) * e;
    state.camera.scale = t.from.scale + (t.to.scale - t.from.scale) * e;
    if (p >= 1) {
      state.camera = { x: t.to.x, y: t.to.y, scale: t.to.scale };
      state.cameraTween = null;
    }
    return true;
  }

  function requestDraw() {
    state.needsDraw = true;
    scheduleFrame();
  }

  function scheduleFrame() {
    if (state.rafId) return;
    if (typeof requestAnimationFrame !== 'function') return;
    state.rafId = requestAnimationFrame(frame);
  }

  function frame(now) {
    state.rafId = 0;
    var need = state.needsDraw;
    if (state.reveal.active) {
      var rv = state.reveal;
      var t = rv.dur > 0 ? (now - rv.start) / rv.dur : 1;
      if (t >= 1) {
        state.revealK = 1;
        state.reveal.active = false;
      } else {
        state.revealK = 1 - Math.pow(1 - Math.min(1, Math.max(0, t)), 3);
      }
      need = true;
    }
    if (state.cameraTween && updateTween(now)) need = true;
    if (state.simRunning) {
      stepSimulation();
      state.temperature *= 0.965;
      need = true;
      if (state.temperature < 0.9) state.simRunning = false;
    }
    if (need) {
      state.needsDraw = false;
      render();
    }
    if (state.cameraTween || state.simRunning || state.reveal.active) scheduleFrame();
  }

  // ---------- 视觉辅助 ----------

  function isDimmed(node, ctxInfo) {
    // 学习路径优先：路径之外的节点一律弱化，避免选中态干扰路径叙事
    if (state.view === 'path' && ctxInfo.pathSet) {
      return !ctxInfo.pathSet.has(node.id);
    }
    if (ctxInfo.focusSet && !ctxInfo.focusSet.has(node.id)) return true;
    if (state.view === 'evolution' && node.status === 'optional') return true;
    if (state.focusNeighborhoodOnly && ctxInfo.focusSet && !ctxInfo.focusSet.has(node.id)) return true;
    return false;
  }

  function buildRenderContext() {
    var sel = state.selectedId ? state.nodeById.get(state.selectedId) : null;
    var focusSet = null;
    if (sel) {
      focusSet = new Set([sel.id]);
      var list = state.adj.get(sel.id) || [];
      for (var i = 0; i < list.length; i++) focusSet.add(list[i].otherId);
    }
    var path = getActivePath();
    var pathSet = null;
    var pathPairs = null;
    if (state.view === 'path' && path && path.steps.length) {
      pathSet = new Set();
      pathPairs = new Set();
      path.steps.forEach(function (s) { pathSet.add(s.nodeId); });
      for (var j = 1; j < path.steps.length; j++) {
        pathPairs.add(path.steps[j - 1].nodeId + '\u0001' + path.steps[j].nodeId);
        pathPairs.add(path.steps[j].nodeId + '\u0001' + path.steps[j - 1].nodeId);
      }
    }
    return { sel: sel, focusSet: focusSet, path: path, pathSet: pathSet, pathPairs: pathPairs };
  }

  function edgeVisual(e, rc) {
    var meta = EDGE_META[e.type] || EDGE_META.complement;

    // 学习路径优先：只强调路径上的连接，避免选中态干扰
    if (state.view === 'path' && rc.pathSet) {
      if (rc.pathPairs && rc.pathPairs.has(e.source + '\u0001' + e.target)) {
        return {
          alpha: 1,
          color: rc.path.color,
          width: 2.8,
          dash: [],
          arrow: true,
          glow: true
        };
      }
      var bothIn = rc.pathSet.has(e.source) && rc.pathSet.has(e.target);
      return {
        alpha: bothIn ? 0.4 : 0.045,
        color: meta.color, width: meta.width, dash: meta.dash, arrow: false
      };
    }

    var touching = rc.sel && (e.source === rc.sel.id || e.target === rc.sel.id);

    if (touching) {
      return {
        alpha: 0.92,
        color: meta.color === '#41506b' ? '#7f8ea8' : meta.color,
        width: Math.max(meta.width, 1.6),
        dash: meta.dash,
        arrow: true
      };
    }

    if (state.view === 'evolution') {
      if (e.type === 'evolution') {
        return { alpha: 0.9, color: meta.color, width: 1.9, dash: [], arrow: true, glow: true };
      }
      return { alpha: 0.12, color: meta.color, width: meta.width, dash: meta.dash, arrow: false };
    }

    if (rc.focusSet) {
      return { alpha: 0.05, color: meta.color, width: 1, dash: [], arrow: false };
    }

    var baseAlpha = e.type === 'belongs' ? 0.2 : (e.type === 'component' ? 0.22 : 0.34);
    return { alpha: baseAlpha, color: meta.color, width: meta.width, dash: meta.dash, arrow: false };
  }

  function drawBackground() {
    var w = state.dims.w, h = state.dims.h;
    // 细点阵，随相机轻微移动，提供空间感
    var s = state.camera.scale;
    var step = 46 * clamp(s, 0.25, 2);
    if (step < 22) step = step * 2;
    var ox = (-state.camera.x * s + w / 2) % step;
    var oy = (-state.camera.y * s + h / 2) % step;
    ctx.save();
    ctx.fillStyle = 'rgba(148, 163, 184, 0.055)';
    for (var x = ox - step; x < w + step; x += step) {
      for (var y = oy - step; y < h + step; y += step) {
        ctx.fillRect(x, y, 1, 1);
      }
    }
    ctx.restore();
  }

  function drawPathTrail(rc) {
    if (!rc.path || !rc.pathSet || rc.path.steps.length < 2) return;
    var pts = [];
    rc.path.steps.forEach(function (s) {
      var n = state.nodeById.get(s.nodeId);
      if (n && n.visible) pts.push(n);
    });
    if (pts.length < 2) return;

    ctx.save();
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.strokeStyle = rc.path.color;
    ctx.shadowColor = rc.path.color;
    ctx.shadowBlur = 18;
    ctx.globalAlpha = 0.9;
    ctx.lineWidth = 2.6;
    ctx.beginPath();
    ctx.moveTo(pts[0].sx, pts[0].sy);
    for (var i = 1; i < pts.length; i++) {
      var cp = pathControl(pts[i - 1], pts[i]);
      ctx.quadraticCurveTo(cp.x, cp.y, pts[i].sx, pts[i].sy);
    }
    ctx.stroke();
    ctx.restore();
  }

  /** 路径相邻两点的二次贝塞尔控制点（略带弧度，避免长直段生硬）。 */
  function pathControl(a, b) {
    var dx = b.sx - a.sx;
    var dy = b.sy - a.sy;
    var len = Math.sqrt(dx * dx + dy * dy) || 1;
    var off = Math.min(26, len * 0.13);
    return {
      x: (a.sx + b.sx) / 2 - (dy / len) * off,
      y: (a.sy + b.sy) / 2 + (dx / len) * off
    };
  }

  /** 二次贝塞尔取点。 */
  function quadPoint(a, cp, b, u) {
    var iu = 1 - u;
    return {
      x: iu * iu * a.sx + 2 * iu * u * cp.x + u * u * b.sx,
      y: iu * iu * a.sy + 2 * iu * u * cp.y + u * u * b.sy
    };
  }

  function drawEdges(rc) {
    var buckets = new Map();
    var arrows = [];
    var edges = state.edges;
    var s = state.camera.scale;

    for (var i = 0; i < edges.length; i++) {
      var e = edges[i];
      var a = state.nodeById.get(e.source);
      var b = state.nodeById.get(e.target);
      if (!a || !b || !a.visible || !b.visible) continue;

      var v = edgeVisual(e, rc);
      if (!v || v.alpha < 0.02) continue;

      // 视口裁剪（两端都在屏幕外则跳过）
      if ((a.sx < -200 && b.sx < -200) || (a.sx > state.dims.w + 200 && b.sx > state.dims.w + 200) ||
          (a.sy < -200 && b.sy < -200) || (a.sy > state.dims.h + 200 && b.sy > state.dims.h + 200)) {
        continue;
      }

      // 端点裁剪到节点边缘
      var dx = b.sx - a.sx;
      var dy = b.sy - a.sy;
      var len = Math.sqrt(dx * dx + dy * dy);
      if (len < 0.01) continue;
      var ux = dx / len;
      var uy = dy / len;
      var ra = a.r * s + 1.5;
      var rb = b.r * s + 1.5;
      if (len < ra + rb) continue;
      var x1 = a.sx + ux * ra;
      var y1 = a.sy + uy * ra;
      var x2 = b.sx - ux * rb;
      var y2 = b.sy - uy * rb;

      var key = v.color + '|' + v.width.toFixed(1) + '|' + v.dash.join(',') + '|' + v.alpha.toFixed(2);
      var bucket = buckets.get(key);
      if (!bucket) {
        bucket = { color: v.color, width: v.width, dash: v.dash, alpha: v.alpha, pts: [] };
        buckets.set(key, bucket);
      }
      bucket.pts.push(x1, y1, x2, y2);
      if (v.arrow) arrows.push(x1, y1, x2, y2, v.color, v.alpha);
    }

    buckets.forEach(function (b) {
      ctx.save();
      ctx.globalAlpha = b.alpha * state.revealK * 0.85;
      ctx.strokeStyle = b.color;
      ctx.lineWidth = b.width;
      if (b.dash.length) ctx.setLineDash(b.dash);
      ctx.beginPath();
      var pts = b.pts;
      for (var j = 0; j < pts.length; j += 4) {
        ctx.moveTo(pts[j], pts[j + 1]);
        ctx.lineTo(pts[j + 2], pts[j + 3]);
      }
      ctx.stroke();
      ctx.restore();
    });

    // 箭头（仅高亮相，数量受控）
    var maxArrows = Math.min(arrows.length / 6, 420);
    for (var k = 0; k < maxArrows; k++) {
      var idx = k * 6;
      drawArrow(arrows[idx], arrows[idx + 1], arrows[idx + 2], arrows[idx + 3],
                arrows[idx + 4], arrows[idx + 5]);
    }
  }

  function drawArrow(x1, y1, x2, y2, color, alpha) {
    var dx = x2 - x1;
    var dy = y2 - y1;
    var len = Math.sqrt(dx * dx + dy * dy);
    if (len < 8) return;
    var ux = dx / len;
    var uy = dy / len;
    var size = 6.5;
    var tipX = x2;
    var tipY = y2;
    var baseX = x2 - ux * size;
    var baseY = y2 - uy * size;
    var px = -uy * size * 0.5;
    var py = ux * size * 0.5;
    ctx.save();
    ctx.globalAlpha = alpha * state.revealK;
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.moveTo(tipX, tipY);
    ctx.lineTo(baseX + px, baseY + py);
    ctx.lineTo(baseX - px, baseY - py);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  }

  function drawNodes(rc) {
    var s = state.camera.scale;
    var nodes = state.nodes;

    for (var i = 0; i < nodes.length; i++) {
      var n = nodes[i];
      if (!n.visible) continue;
      if (n.sx < -40 || n.sx > state.dims.w + 40 || n.sy < -40 || n.sy > state.dims.h + 40) continue;

      var dim = isDimmed(n, rc);
      var reveal = state.revealK;
      var r = Math.max(n.r * s * (0.35 + 0.65 * reveal) * 1.3, 0.7);
      var meta = TYPE_META[n.type] || TYPE_META.concept;
      var alpha = dim ? (state.focusNeighborhoodOnly && rc.focusSet ? 0.05 : 0.19) : 1;
      var isSel = rc.sel && rc.sel.id === n.id;
      var isHover = state.hoverId === n.id;
      var inPath = rc.pathSet ? rc.pathSet.has(n.id) : false;

      ctx.save();
      ctx.globalAlpha = alpha * reveal;

      // 选中 / 路径节点发光（前沿节点呼吸光晕已由 fx 层承担，避免每帧 shadowBlur 过重）
      if (!dim && (isSel || inPath)) {
        ctx.shadowColor = isSel ? '#ffffff' : (inPath ? rc.path.color : meta.color);
        ctx.shadowBlur = isSel ? 18 : 12;
      }

      if (n.status === 'optional') {
        ctx.beginPath();
        ctx.arc(n.sx, n.sy, r, 0, Math.PI * 2);
        ctx.fillStyle = 'rgba(30, 44, 66, 0.5)';
        ctx.fill();
        ctx.lineWidth = 1.6;
        ctx.strokeStyle = meta.color;
        ctx.stroke();
      } else if (n.status === 'history') {
        ctx.beginPath();
        ctx.arc(n.sx, n.sy, r, 0, Math.PI * 2);
        ctx.fillStyle = hexToRgba(meta.color, dim ? 0.5 : 0.32);
        ctx.fill();
        ctx.setLineDash([2.6, 2.2]);
        ctx.lineWidth = 1.5;
        ctx.strokeStyle = meta.color;
        ctx.stroke();
        ctx.setLineDash([]);
      } else {
        ctx.beginPath();
        ctx.arc(n.sx, n.sy, r, 0, Math.PI * 2);
        ctx.fillStyle = meta.color;
        ctx.fill();
        ctx.lineWidth = n.status === 'current' ? 1.4 : 0;
        if (n.status === 'current') {
          ctx.strokeStyle = 'rgba(6, 12, 22, 0.75)';
          ctx.stroke();
        }
      }

      // 前沿节点双环
      if (n.status === 'frontier' && !dim) {
        ctx.beginPath();
        ctx.arc(n.sx, n.sy, r + 3, 0, Math.PI * 2);
        ctx.setLineDash([1.8, 2.4]);
        ctx.lineWidth = 1;
        ctx.strokeStyle = hexToRgba(meta.color, 0.7);
        ctx.stroke();
        ctx.setLineDash([]);
      }

      ctx.shadowBlur = 0;

      if (isSel) {
        ctx.beginPath();
        ctx.arc(n.sx, n.sy, Math.max(r + 5, 9), 0, Math.PI * 2);
        ctx.lineWidth = 2;
        ctx.strokeStyle = '#eaf7ff';
        ctx.stroke();
      } else if (isHover) {
        ctx.beginPath();
        ctx.arc(n.sx, n.sy, r + 4, 0, Math.PI * 2);
        ctx.lineWidth = 1.5;
        ctx.strokeStyle = 'rgba(234, 247, 255, 0.6)';
        ctx.stroke();
      }

      // 路径步序
      if (inPath && rc.path && !dim) {
        var stepNo = -1;
        for (var q = 0; q < rc.path.steps.length; q++) {
          if (rc.path.steps[q].nodeId === n.id) { stepNo = q; break; }
        }
        if (stepNo >= 0 && s > 0.28) {
          ctx.beginPath();
          ctx.arc(n.sx, n.sy, Math.max(r, 6), 0, Math.PI * 2);
          ctx.fillStyle = rc.path.color;
          ctx.fill();
          ctx.fillStyle = '#04121b';
          ctx.font = '700 ' + Math.max(8, Math.min(11, r * 1.5)) + 'px ' +
                     '"Inter","PingFang SC",system-ui,sans-serif';
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText(String(stepNo + 1), n.sx, n.sy + 0.5);
        }
      }

      ctx.restore();
    }
  }

  function hexToRgba(hex, alpha) {
    if (typeof hex !== 'string' || hex.charAt(0) !== '#') return 'rgba(96,165,250,' + alpha + ')';
    var h = hex.slice(1);
    if (h.length === 3) h = h[0] + h[0] + h[1] + h[1] + h[2] + h[2];
    var num = parseInt(h, 16);
    if (!isFinite(num)) return 'rgba(96,165,250,' + alpha + ')';
    var r = (num >> 16) & 255;
    var g = (num >> 8) & 255;
    var b = num & 255;
    return 'rgba(' + r + ',' + g + ',' + b + ',' + alpha + ')';
  }

  function drawLabels(rc) {
    var s = state.camera.scale;
    var candidates = [];
    var nodes = state.nodes;

    for (var i = 0; i < nodes.length; i++) {
      var n = nodes[i];
      if (!n.visible) continue;
      if (isDimmed(n, rc)) continue;
      if (n.sx < -60 || n.sx > state.dims.w + 60 || n.sy < -20 || n.sy > state.dims.h + 20) continue;
      candidates.push(n);
    }

    candidates.sort(function (a, b) {
      return labelPriority(b, rc) - labelPriority(a, rc);
    });

    // 第一轮：按缩放级别（LOD）与路径/选中强制显示过滤
    var items = [];
    for (var j = 0; j < candidates.length; j++) {
      var cand = candidates[j];
      var forced = (rc.pathSet && rc.pathSet.has(cand.id)) || (rc.sel && rc.sel.id === cand.id);
      if (forced || s >= cand.labelScale) items.push(cand);
    }
    // 兜底：首屏缩放过小时补足主要节点名称，避免"一片无标签的点"。
    // 补多少由后续的避让算法决定：放不下的会被丢弃，所以窄屏也不会糊成一片。
    if (items.length < 12 && candidates.length > items.length) {
      items = candidates.slice(0, 45).concat(items);
      var seen = new Set();
      items = items.filter(function (item) {
        if (seen.has(item.id)) return false;
        seen.add(item.id);
        return true;
      });
    }

    var limit = Math.min(items.length, 240);
    var fontSize = clamp(11 + s * 1.7, 11, 14.5);
    ctx.save();
    ctx.font = '500 ' + fontSize.toFixed(1) + 'px "Inter","PingFang SC","Microsoft YaHei",system-ui,sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    ctx.lineJoin = 'round';

    // 标签避让：按优先级依次落位，与已放置标签重叠则跳过。
    // 这一步是窄屏/中等缩放下"标签糊成一团"的根治手段，
    // 也让首屏兜底可以安全地多补一些候选。
    var placed = [];
    var lineH = fontSize + 3;
    var pad = 2;

    for (var k = 0; k < limit; k++) {
      var node = items[k];
      var r = Math.max(node.r * s, 1.15);
      var y = node.sy + r + 4;
      var text = node.name;
      if (text.length > 22) text = text.slice(0, 21) + '…';
      var w = ctx.measureText(text).width;
      var x0 = node.sx - w / 2;
      if (labelCollides(placed, x0, y, w, lineH, pad)) continue;
      placed.push(x0, y, w, lineH);

      ctx.globalAlpha = state.revealK;
      ctx.lineWidth = 4;
      ctx.strokeStyle = 'rgba(2, 6, 12, 0.92)';
      ctx.strokeText(text, node.sx, y);
      ctx.fillStyle = (rc.sel && rc.sel.id === node.id) ? '#ffffff'
        : (rc.pathSet && rc.pathSet.has(node.id) ? '#ecfbff' : '#eef4ff');
      ctx.fillText(text, node.sx, y);
    }
    ctx.restore();
  }

  /** 标签矩形是否与已放置标签冲突；placed 为 [x,y,w,h, ...] 扁平数组。 */
  function labelCollides(placed, x, y, w, h, pad) {
    for (var i = 0; i < placed.length; i += 4) {
      if (x < placed[i] + placed[i + 2] + pad &&
          x + w + pad > placed[i] &&
          y < placed[i + 1] + placed[i + 3] + pad &&
          y + h + pad > placed[i + 1]) {
        return true;
      }
    }
    return false;
  }

  function labelPriority(n, rc) {
    var p = 0;
    if (rc.sel && rc.sel.id === n.id) p += 1000;
    if (rc.pathSet && rc.pathSet.has(n.id)) p += 800;
    if (state.hoverId === n.id) p += 700;
    if (n.type === 'lecture') p += 300;
    else if (n.type === 'chapter') p += 180;
    p += Math.min(n.degree, 20) * 8;
    p += n.difficulty * 4;
    return p;
  }

  function render() {
    if (!ctx || !state.dims.w || !state.dims.h) return;
    var dpr = state.dims.dpr;
    var w = state.dims.w;
    var h = state.dims.h;

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);

    drawBackground();
    projectAll();

    var rc = buildRenderContext();
    // 边与节点用 additive 混合，形成"发光星图"的霓虹观感；标签保持普通混合以保清晰。
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    drawEdges(rc);
    drawPathTrail(rc);
    drawNodes(rc);
    ctx.restore();
    // 拖拽/缩放时跳过标签（measureText + 碰撞检测较贵），松手后再补画，保证交互流畅。
    if (!pointer.active) drawLabels(rc);
  }


  /* =======================================================
   * 5.5 动效覆盖层（#fx-canvas）
   * -------------------------------------------------------
   * 只绘制脉冲光环 / 前沿呼吸 / 路径流光这类"独立于图谱数据"的
   * 轻量图形；主画布仍保持"状态变化才重绘"。
   * 静止时约 30fps，交互（拖拽 / 缩放 / 补间）时跟随主画布 60fps。
   * prefers-reduced-motion 下整层不启用。
   * ===================================================== */

  var FX_IDLE_FPS = 12;

  var fx = { canvas: null, ctx: null, raf: 0, last: 0, lastCam: null, hubs: null };

  function initFx() {
    fx.canvas = document.getElementById('fx-canvas');
    if (!fx.canvas) return;
    fx.ctx = fx.canvas.getContext('2d');
    syncFxSize();
  }

  function syncFxSize() {
    if (!fx.canvas) return;
    var d = state.dims;
    if (!d.w || !d.h) return;
    fx.canvas.width = Math.max(1, Math.round(d.w * d.dpr));
    fx.canvas.height = Math.max(1, Math.round(d.h * d.dpr));
    fx.canvas.style.width = d.w + 'px';
    fx.canvas.style.height = d.h + 'px';
    clearFx();
  }

  function fxNeeded() {
    if (!fx.ctx || prefersReducedMotion) return false;
    if (state.view === 'path' && getActivePath()) return true;
    if (state.selectedId) return true;
    // 全景视图保留一层极淡的漂浮微尘，让画面一直有"呼吸感"。
    if (state.view === 'overview' && state.shownCount > 0) return true;
    for (var i = 0; i < state.nodes.length; i++) {
      var n = state.nodes[i];
      if (n.visible && n.status === 'frontier') return true;
    }
    return false;
  }

  function ensureFxLoop() {
    if (!fx.ctx) return;
    if (!fxNeeded()) { stopFx(); clearFx(); return; }
    if (fx.raf) return;
    fx.last = 0;
    fx.raf = requestAnimationFrame(fxTick);
  }

  function stopFx() {
    if (fx.raf) { cancelAnimationFrame(fx.raf); fx.raf = 0; }
  }

  function clearFx() {
    if (!fx.ctx || !fx.canvas) return;
    fx.ctx.setTransform(1, 0, 0, 1, 0, 0);
    fx.ctx.clearRect(0, 0, fx.canvas.width, fx.canvas.height);
  }

  function fxTick(now) {
    fx.raf = 0;
    if (!fxNeeded()) { clearFx(); return; }
    // 帧率优先：无论是否交互，特效层都以较低的固定频率刷新，把主线程让给图谱重绘。
    var gap = 1000 / FX_IDLE_FPS;
    if (now - fx.last < gap) {
      fx.raf = requestAnimationFrame(fxTick);
      return;
    }
    fx.last = now;
    // 单帧异常不应该让整条动效链停摆，也不该刷屏报错
    try {
      drawFx(now);
    } catch (err) {
      stopFx();
      clearFx();
      if (window.console && console.warn) {
        console.warn('[知识图谱] 动效层已停止：', err && err.message ? err.message : err);
      }
      return;
    }
    fx.raf = requestAnimationFrame(fxTick);
  }

  function drawFx(now) {
    var c = fx.ctx;
    var d = state.dims;
    var s = state.camera.scale;
    var t = now / 1000;

    c.setTransform(d.dpr, 0, 0, d.dpr, 0, 0);
    c.clearRect(0, 0, d.w, d.h);

    // 相机/画布尺寸没变就复用主画布已算好的屏幕坐标，避免每帧重投影 457 个节点。
    var cam = state.camera;
    if (!fx.lastCam ||
        fx.lastCam.x !== cam.x || fx.lastCam.y !== cam.y || fx.lastCam.s !== cam.scale ||
        fx.lastCam.w !== d.w || fx.lastCam.h !== d.h) {
      projectAll();
      fx.lastCam = { x: cam.x, y: cam.y, s: cam.scale, w: d.w, h: d.h };
    }

    drawAmbientDust(c, d, t);
    drawHubPulse(c, d, t);
    drawFrontierBreath(c, d, s, t);
    drawSelectionPulse(c, t);
    if (state.view === 'path') drawPathFlow(c, t);
  }

  /** 从连接度最高的几个枢纽节点周期性扩散能量环，制造"有生命"的脉冲感。 */
  function drawHubPulse(c, d, t) {
    if (!fx.hubs) {
      var cand = [];
      for (var i = 0; i < state.nodes.length; i++) {
        var nn = state.nodes[i];
        if (nn.visible && nn.degree >= 6) cand.push(nn);
      }
      cand.sort(function (a, b) { return b.degree - a.degree; });
      fx.hubs = cand.slice(0, 4);
    }
    for (var h = 0; h < fx.hubs.length; h++) {
      var n = fx.hubs[h];
      if (!n.visible || n.sx < -50 || n.sx > d.w + 50 || n.sy < -50 || n.sy > d.h + 50) continue;
      var period = 4.2 + 1.6 * hash01('hub' + n.id);
      var k = (t % period) / period;
      var r = 6 + k * (24 + Math.min(n.degree, 24) * 0.8);
      var a = (1 - k) * (0.10 + 0.12 * Math.min(n.degree, 24) / 24);
      c.beginPath();
      c.arc(n.sx, n.sy, r, 0, Math.PI * 2);
      c.strokeStyle = hexToRgba((TYPE_META[n.type] || TYPE_META.concept).color, a);
      c.lineWidth = 1.2 + (1 - k) * 1.4;
      c.stroke();
    }
  }

  /** 极淡的漂浮微尘：给静态大图一层缓慢流动的生命感，跟随鼠标轻微视差。 */
  function drawAmbientDust(c, d, t) {
    var px = d.w > 0 ? ((pointer.lastX || d.w / 2) - d.w / 2) / d.w : 0;
    var py = d.h > 0 ? ((pointer.lastY || d.h / 2) - d.h / 2) / d.h : 0;
    var count = d.w < 640 ? 10 : 16;
    for (var i = 0; i < count; i++) {
      var h = hash01('dust' + i);
      var h2 = hash01('dust' + i + 'b');
      var wx = ((h + t * 0.012 * (0.4 + 0.6 * h2)) % 1 + 1) % 1;
      var wy = ((h2 + t * 0.008 * (0.4 + 0.6 * h)) % 1 + 1) % 1;
      var r = 0.6 + h * 1.1;
      var a = 0.07 + 0.11 * (0.5 + 0.5 * Math.sin(t * (0.5 + 0.5 * h) + h * 6.283));
      var x = wx * d.w + px * (10 + r * 6);
      var y = wy * d.h + py * (10 + r * 6);
      c.beginPath();
      c.arc(x, y, r, 0, Math.PI * 2);
      c.fillStyle = 'rgba(156, 196, 240,' + a.toFixed(3) + ')';
      c.fill();
    }
  }

  /** 前沿节点缓慢呼吸光晕（只画视口内，最多 140 个）。 */
  function drawFrontierBreath(c, d, s, t) {
    if (s < 0.16) return;
    var budget = 0;
    for (var i = 0; i < state.nodes.length && budget < 140; i++) {
      var n = state.nodes[i];
      if (!n.visible || n.status !== 'frontier') continue;
      if (n.sx < -30 || n.sx > d.w + 30 || n.sy < -30 || n.sy > d.h + 30) continue;
      budget++;
      var w = 0.5 + 0.5 * Math.sin(t * 1.15 + n.fxPhase);
      var r = Math.max(n.r * s, 2) + 2.5 + w * 3.2;
      c.beginPath();
      c.arc(n.sx, n.sy, r, 0, Math.PI * 2);
      c.strokeStyle = hexToRgba((TYPE_META[n.type] || TYPE_META.frontier).color,
                                0.055 + 0.13 * w);
      c.lineWidth = 1;
      c.stroke();
    }
  }

  /** 选中节点的双层脉冲光环。 */
  function drawSelectionPulse(c, t) {
    var sel = state.selectedId ? state.nodeById.get(state.selectedId) : null;
    if (!sel || !sel.visible) return;
    var base = Math.max(sel.r * state.camera.scale, 3);

    var g = c.createRadialGradient(sel.sx, sel.sy, base, sel.sx, sel.sy, base + 26);
    g.addColorStop(0, 'rgba(126, 222, 255, 0.16)');
    g.addColorStop(1, 'rgba(126, 222, 255, 0)');
    c.beginPath();
    c.arc(sel.sx, sel.sy, base + 26, 0, Math.PI * 2);
    c.fillStyle = g;
    c.fill();

    for (var k = 0; k < 2; k++) {
      var phase = (t * 0.5 + k * 0.5) % 1;
      c.beginPath();
      c.arc(sel.sx, sel.sy, base + 4 + phase * 17, 0, Math.PI * 2);
      c.strokeStyle = 'rgba(214, 242, 255, ' + ((1 - phase) * 0.42).toFixed(3) + ')';
      c.lineWidth = 1.4;
      c.stroke();
    }
  }

  /** 学习路径：流动虚线 + 沿线移动的光点。 */
  function drawPathFlow(c, t) {
    var path = getActivePath();
    if (!path || path.steps.length < 2) return;
    var pts = [];
    for (var i = 0; i < path.steps.length; i++) {
      var n = state.nodeById.get(path.steps[i].nodeId);
      if (n && n.visible) pts.push(n);
    }
    if (pts.length < 2) return;

    var color = path.color;
    var dash = 5;
    var gap = 13;

    c.save();
    c.lineCap = 'round';
    c.strokeStyle = hexToRgba(color, 0.55);
    c.lineWidth = 1.5;
    c.setLineDash([dash, gap]);
    c.lineDashOffset = -((t * 42) % (dash + gap));
    c.beginPath();
    c.moveTo(pts[0].sx, pts[0].sy);
    for (var j = 1; j < pts.length; j++) {
      var cp = pathControl(pts[j - 1], pts[j]);
      c.quadraticCurveTo(cp.x, cp.y, pts[j].sx, pts[j].sy);
    }
    c.stroke();
    c.restore();

    // 光点：每段两个，速度与相位错开，形成"流动"感
    for (var m = 1; m < pts.length; m++) {
      var a = pts[m - 1];
      var b = pts[m];
      var ctrl = pathControl(a, b);
      for (var q = 0; q < 2; q++) {
        var u = (t * 0.2 + m * 0.17 + q * 0.5) % 1;
        var pt = quadPoint(a, ctrl, b, u);
        var fade = 0.45 + 0.4 * Math.sin(u * Math.PI);
        c.beginPath();
        c.arc(pt.x, pt.y, 3.4, 0, Math.PI * 2);
        c.fillStyle = hexToRgba(color, 0.22 * fade);
        c.fill();
        c.beginPath();
        c.arc(pt.x, pt.y, 1.5, 0, Math.PI * 2);
        c.fillStyle = 'rgba(232, 253, 255, ' + (0.55 * fade).toFixed(3) + ')';
        c.fill();
      }
    }
  }

  /* =======================================================
   * 6. 尺寸
   * ===================================================== */

  function resizeCanvas() {
    if (!canvas || !canvas.parentElement) return;
    var rect = canvas.parentElement.getBoundingClientRect();
    var dpr = Math.min(window.devicePixelRatio || 1, 2);
    var w = Math.max(1, Math.round(rect.width));
    var h = Math.max(1, Math.round(rect.height));
    state.dims = { w: w, h: h, dpr: dpr };
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
    canvas.style.width = w + 'px';
    canvas.style.height = h + 'px';
    syncFxSize();
    requestDraw();
  }

  /* =======================================================
   * 7. 交互
   * ===================================================== */

  var pointer = {
    active: false,
    mode: null,          // 'pan' | 'node'
    id: 0,
    startX: 0,
    startY: 0,
    moved: 0,
    node: null,
    offsetX: 0,
    offsetY: 0,
    camStartX: 0,
    camStartY: 0,
    lastX: 0,
    lastY: 0,
    pinch: null
  };

  function canvasPoint(ev) {
    var rect = canvas.getBoundingClientRect();
    return { x: ev.clientX - rect.left, y: ev.clientY - rect.top };
  }

  function hitTest(mx, my) {
    var best = null;
    var bestD = Infinity;
    var nodes = state.nodes;
    for (var i = nodes.length - 1; i >= 0; i--) {
      var n = nodes[i];
      if (!n.visible) continue;
      var r = Math.max(n.r * state.camera.scale, 4) + 5;
      var dx = mx - n.sx;
      var dy = my - n.sy;
      var d = dx * dx + dy * dy;
      if (d <= r * r && d < bestD) {
        bestD = d;
        best = n;
      }
    }
    return best;
  }

  function onPointerDown(ev) {
    if (ev.button !== undefined && ev.button !== 0 && ev.pointerType === 'mouse') return;
    canvas.focus();
    var p = canvasPoint(ev);
    pointer.active = true;
    pointer.id = ev.pointerId;
    pointer.startX = p.x;
    pointer.startY = p.y;
    pointer.lastX = p.x;
    pointer.lastY = p.y;
    pointer.moved = 0;

    if (typeof canvas.setPointerCapture === 'function') {
      try { canvas.setPointerCapture(ev.pointerId); } catch (e) { /* ignore */ }
    }

    var node = hitTest(p.x, p.y);
    if (node) {
      pointer.mode = 'node';
      pointer.node = node;
      var wpt = screenToWorld(p.x, p.y);
      pointer.offsetX = wpt.x - node.x;
      pointer.offsetY = wpt.y - node.y;
      node.pinned = true;
      canvas.classList.add('is-dragging-node');
    } else {
      pointer.mode = 'pan';
      pointer.camStartX = state.camera.x;
      pointer.camStartY = state.camera.y;
      canvas.classList.add('is-panning');
    }
  }

  function onPointerMove(ev) {
    var p = canvasPoint(ev);

    if (!pointer.active) {
      var hover = hitTest(p.x, p.y);
      var hoverId = hover ? hover.id : null;
      if (hoverId !== state.hoverId) {
        state.hoverId = hoverId;
        canvas.classList.toggle('is-hover-node', !!hover);
        requestDraw();
      }
      if (hover) showTooltip(hover, p.x, p.y);
      else hideTooltip();
      return;
    }

    var dx = p.x - pointer.lastX;
    var dy = p.y - pointer.lastY;
    pointer.lastX = p.x;
    pointer.lastY = p.y;
    pointer.moved += Math.abs(dx) + Math.abs(dy);

    if (pointer.mode === 'pan') {
      state.camera.x -= dx / state.camera.scale;
      state.camera.y -= dy / state.camera.scale;
      state.cameraTween = null;
      requestDraw();
    } else if (pointer.mode === 'node' && pointer.node) {
      var wpt = screenToWorld(p.x, p.y);
      pointer.node.x = wpt.x - pointer.offsetX;
      pointer.node.y = wpt.y - pointer.offsetY;
      requestDraw();
    }
  }

  function onPointerUp(ev) {
    if (!pointer.active) return;
    pointer.active = false;
    var p = canvasPoint(ev);

    if (pointer.mode === 'node' && pointer.node) {
      pointer.node.pinned = false;
      if (pointer.moved < 6) {
        selectNode(pointer.node.id, { fromCanvas: true });
      } else {
        state.temperature = 9;
        state.simRunning = true;
        scheduleFrame();
      }
    } else if (pointer.mode === 'pan' && pointer.moved < 6) {
      // 点击空白处：清除选中
      if (state.selectedId) selectNode(null);
    }

    pointer.mode = null;
    pointer.node = null;
    canvas.classList.remove('is-panning', 'is-dragging-node');
    try {
      if (typeof canvas.releasePointerCapture === 'function' && ev.pointerId != null) {
        canvas.releasePointerCapture(ev.pointerId);
      }
    } catch (e) { /* ignore */ }
    requestDraw();
    void p;
  }

  function onWheel(ev) {
    ev.preventDefault();
    var p = canvasPoint(ev);
    var before = screenToWorld(p.x, p.y);
    var factor = Math.exp(-ev.deltaY * 0.0016);
    var next = clamp(state.camera.scale * factor, MIN_SCALE, MAX_SCALE);
    if (Math.abs(next - state.camera.scale) < 1e-5) return;
    state.camera.scale = next;
    var after = screenToWorld(p.x, p.y);
    state.camera.x += before.x - after.x;
    state.camera.y += before.y - after.y;
    state.cameraTween = null;
    requestDraw();
    hideTooltip();
  }

  function onKeyDownCanvas(ev) {
    var step = 60;
    // 路径视图下 ←/→ 交给「上一步/下一步」，避免同时平移画布
    if (state.view === 'path' && (ev.key === 'ArrowLeft' || ev.key === 'ArrowRight')) return;
    if (ev.key === 'ArrowLeft') { state.camera.x -= step / state.camera.scale; requestDraw(); ev.preventDefault(); }
    else if (ev.key === 'ArrowRight') { state.camera.x += step / state.camera.scale; requestDraw(); ev.preventDefault(); }
    else if (ev.key === 'ArrowUp') { state.camera.y -= step / state.camera.scale; requestDraw(); ev.preventDefault(); }
    else if (ev.key === 'ArrowDown') { state.camera.y += step / state.camera.scale; requestDraw(); ev.preventDefault(); }
    else if (ev.key === '+' || ev.key === '=') { zoomCenter(1.2); ev.preventDefault(); }
    else if (ev.key === '-' || ev.key === '_') { zoomCenter(1 / 1.2); ev.preventDefault(); }
  }

  function zoomCenter(factor) {
    state.camera.scale = clamp(state.camera.scale * factor, MIN_SCALE, MAX_SCALE);
    state.cameraTween = null;
    requestDraw();
  }

  // ---------- tooltip ----------

  function showTooltip(node, x, y) {
    var el = els.tooltip;
    if (!el) return;
    var meta = TYPE_META[node.type] || TYPE_META.concept;
    var sub = (STATUS_META[node.status] || STATUS_META.core).label +
              ' · ' + lectureLabel(node.lecture) +
              ' · 难度 ' + node.difficulty;
    el.innerHTML = '<div>' + esc(node.name) + '</div><div class="tt-sub">' + esc(sub) + '</div>';
    el.hidden = false;
    var maxX = state.dims.w - 10;
    el.style.left = clamp(x, 70, maxX - 70) + 'px';
    el.style.top = Math.max(y, 46) + 'px';
    void meta;
  }

  function hideTooltip() {
    if (els.tooltip) els.tooltip.hidden = true;
  }

  /* =======================================================
   * 8. 筛选与选中
   * ===================================================== */

  function initFilters() {
    var f = state.filters;
    f.lectures.clear();
    f.types.clear();
    f.statuses.clear();
    f.difficulties.clear();
    state.lectures.forEach(function (l) { f.lectures.add(l.number); });
    TYPE_ORDER.forEach(function (t) { f.types.add(t); });
    STATUS_ORDER.forEach(function (s) { f.statuses.add(s); });
    [1, 2, 3].forEach(function (d) { f.difficulties.add(d); });
    f.hideHistory = false;
  }

  function applyFilters() {
    var f = state.filters;
    var shown = 0;
    for (var i = 0; i < state.nodes.length; i++) {
      var n = state.nodes[i];
      var key = n.lecture == null ? -1 : n.lecture;
      var ok = f.lectures.has(key) && f.types.has(n.type) &&
               f.statuses.has(n.status) && f.difficulties.has(n.difficulty);
      if (ok && f.hideHistory && n.status === 'history') ok = false;
      n.visible = ok;
      if (ok) shown++;
    }
    state.shownCount = shown;
    updateStats();
    updateFilterEmptyHint();
    requestDraw();
    ensureFxLoop();
  }

  function updateFilterEmptyHint() {
    if (!els.empty) return;
    if (!state.nodes.length) return; // 空数据由 showEmptyState 处理
    if (state.shownCount === 0) {
      els.empty.hidden = false;
      els.empty.innerHTML =
        '<div class="empty-card">' +
          '<h2>当前筛选下没有节点</h2>' +
          '<p>所有节点都被筛选条件隐藏了（数据本身没有被删除）。放宽筛选条件，或点击左下角「重置视图」恢复。</p>' +
        '</div>';
    } else {
      els.empty.hidden = true;
      els.empty.innerHTML = '';
    }
  }

  function selectNode(id, opts) {
    opts = opts || {};
    if (id && !state.nodeById.has(id)) id = null;
    state.selectedId = id;
    var node = id ? state.nodeById.get(id) : null;

    if (node) {
      renderDrawer(node);
      openDrawer();
      if (!opts.fromCanvas) focusNode(node);
      updateFocusBar(node);
    } else {
      closeDrawer();
      updateFocusBar(null);
    }
    requestDraw();
    ensureFxLoop();
  }

  function updateFocusBar(node) {
    var bar = els.focusBar;
    if (!bar) return;
    // 演进面板占据画布时隐藏聚焦条，避免压住面板标题
    var suppressed = state.view === 'evolution' && state.evolutions.length > 0;
    if (!node || suppressed) {
      bar.hidden = true;
      if (els.focusLabel) els.focusLabel.innerHTML = '';
      return;
    }
    bar.hidden = false;
    var deg = (state.adj.get(node.id) || []).length;
    els.focusLabel.innerHTML = '已聚焦 <b>' + esc(node.name) + '</b> · 直连 ' + deg + ' 个节点';
  }

  /* =======================================================
   * 9. 学习路径
   * ===================================================== */

  function getActivePath() {
    if (!state.paths.length) return null;
    for (var i = 0; i < state.paths.length; i++) {
      if (state.paths[i].id === state.activePathId) return state.paths[i];
    }
    return state.paths[0];
  }

  function loadProgress(pathId) {
    try {
      var v = window.localStorage.getItem(LS_PREFIX + pathId);
      var n = parseInt(v, 10);
      return isFinite(n) && n >= 0 ? n : 0;
    } catch (e) { return 0; }
  }

  function saveProgress(pathId, step) {
    try {
      window.localStorage.setItem(LS_PREFIX + pathId, String(step));
    } catch (e) { /* localStorage 不可用时静默降级 */ }
  }

  function setActivePath(id, opts) {
    opts = opts || {};
    var path = null;
    for (var i = 0; i < state.paths.length; i++) {
      if (state.paths[i].id === id) { path = state.paths[i]; break; }
    }
    if (!path) path = state.paths[0] || null;
    state.activePathId = path ? path.id : null;
    state.pathStep = path ? clamp(loadProgress(path.id), 0, Math.max(path.steps.length - 1, 0)) : 0;
    renderPathPanel();
    if (path && opts.focus) {
      gotoPathStep(state.pathStep, { silent: true, noCamera: true });
      fitPathCamera(true);
    }
    requestDraw();
    ensureFxLoop();
  }

  function gotoPathStep(index, opts) {
    opts = opts || {};
    var path = getActivePath();
    if (!path || !path.steps.length) return;
    var idx = clamp(index, 0, path.steps.length - 1);
    state.pathStep = idx;
    saveProgress(path.id, idx);
    var step = path.steps[idx];
    var node = state.nodeById.get(step.nodeId);
    if (node) {
      state.selectedId = node.id;
      if (state.view === 'path' && !opts.noCamera) {
        // 保证整条路径都留在底部面板上方，而不是只追随当前步。
        // 跳到后段时若单步平移，前面步骤可能被推出画面、后段节点可能落进面板下方。
        var inset = pathPanelInset();
        var margin = 60;
        var needRefit = false;
        for (var pi = 0; pi < path.steps.length; pi++) {
          var pn = state.nodeById.get(path.steps[pi].nodeId);
          if (!pn || !pn.visible) continue;
          var pp = worldToScreen(pn.x, pn.y);
          if (pp.x < margin || pp.x > state.dims.w - margin ||
              pp.y < margin || pp.y > state.dims.h - inset - margin) {
            needRefit = true;
            break;
          }
        }
        if (needRefit) fitPathCamera(true);
      }
      updateFocusBar(node);
      if (opts.openDrawer) { renderDrawer(node); openDrawer(); }
    }
    renderPathPanel();
    requestDraw();
    ensureFxLoop();
  }

  /** 路径面板实际占用的高度（含外边距），用于取景时给底部留白。 */
  function pathPanelInset() {
    var panel = els.pathPanel;
    if (!panel || panel.hidden) return 0;
    var rect = panel.getBoundingClientRect();
    var h = rect ? rect.height : 0;
    return h > 0 ? Math.round(h) + 24 : 0;
  }

  function fitPathCamera(animate) {
    var path = getActivePath();
    if (!path || !path.steps.length) return;
    var list = path.steps.map(function (s) { return state.nodeById.get(s.nodeId); })
      .filter(function (n) { return n && n.visible; });
    fitToNodes(list, animate, 60, pathPanelInset());
  }

  /* ---------------- 技术演进：多轨线性路线 ---------------- */

  /** 按 state.evolutions 渲染轨道板；仅在切换视图时重建，不做每帧 DOM 更新。 */
  function renderEvolutionBoard() {
    var board = els.evolutionBoard;
    if (!board) return;
    if (state.view !== 'evolution' || !state.evolutions.length) {
      board.hidden = true;
      board.innerHTML = '';
      return;
    }

    var html = '<div class="evo-head">' +
      '<div class="evo-title">技术演进路线</div>' +
      '<div class="evo-sub">按不同方向拆成线性脉络，点击节点查看解释</div>' +
      '<div class="evo-count">' + state.evolutions.length + ' 条路线</div>' +
    '</div><div class="evo-lanes">';

    state.evolutions.forEach(function (lane, li) {
      var index = (li + 1 < 10 ? '0' : '') + (li + 1);
      var steps = lane.steps;
      html += '<div class="evo-lane" style="--c:' + esc(lane.color) + ';--i:' + li + '">' +
        '<div class="evo-lane-head">' +
          '<div class="evo-lane-title">' +
            '<span class="evo-idx">' + index + '</span>' +
            '<span class="evo-dot"></span>' +
            '<span class="evo-name" title="' + esc(lane.title) + '">' + esc(lane.title) + '</span>' +
            '<span class="evo-count-steps">' + steps.length + ' 步</span>' +
          '</div>' +
          (lane.subtitle
            ? '<div class="evo-lane-sub" title="' + esc(lane.subtitle) + '">' + esc(lane.subtitle) + '</div>'
            : '') +
        '</div>' +
        '<div class="evo-track" role="list" aria-label="' + esc(lane.title) + ' 演进步骤">' +
          '<div class="evo-chain">' +
            '<i class="evo-rail" aria-hidden="true"></i>';

      steps.forEach(function (step, si) {
        var node = state.nodeById.get(step.nodeId);
        if (!node) return;
        var status = STATUS_META[node.status] || STATUS_META.core;
        var note = step.note || node.summary || '';
        if (si > 0) html += '<span class="evo-arrow" aria-hidden="true"></span>';
        html += '<button class="evo-step" type="button" role="listitem" ' +
          'data-node="' + esc(node.id) + '" style="--sc:' + status.color + '" ' +
          'title="' + esc(node.name + ' · ' + status.label + (note ? ' · ' + note : '')) + '">' +
          '<span class="evo-step-top">' +
            '<span class="evo-step-no">' + (si + 1) + '</span>' +
            '<span class="evo-step-name">' + esc(node.name) + '</span>' +
          '</span>' +
          '<span class="evo-step-badge">' + esc(status.short) + '</span>' +
          (note ? '<span class="evo-step-note">' + esc(note) + '</span>' : '') +
        '</button>';
      });

      html += '</div></div></div>';
    });

    html += '</div>';
    board.innerHTML = html;
    board.hidden = false;
  }

  function renderPathPanel() {
    var panel = els.pathPanel;
    if (!panel) return;
    if (state.view !== 'path') {
      panel.hidden = true;
      panel.innerHTML = '';
      return;
    }
    panel.hidden = false;

    var path = getActivePath();
    // 面板头部（路径下拉 + 返回全景）在任何数据情况下都渲染，
    // 避免「只有一条空路径」时用户被卡在路径视图里无法退出。
    var headHtml =
      '<div class="path-head">' +
        (state.paths.length
          ? '<label class="sr-only" for="path-select">选择学习路径</label>' +
            '<select id="path-select" class="path-select" title="切换学习路径">' +
            state.paths.map(function (p) {
              return '<option value="' + esc(p.id) + '"' +
                (path && p.id === path.id ? ' selected' : '') + '>' +
                esc(p.name) + '（' + p.steps.length + ' 步）</option>';
            }).join('') + '</select>'
          : '<span class="path-name">暂无可选学习路径</span>') +
        '<button class="ghost-btn" type="button" data-action="exit-path" title="返回全景视图">返回全景</button>' +
      '</div>';

    if (!path) {
      panel.innerHTML = headHtml +
        '<div class="path-empty">当前数据中没有学习路径（<code>paths</code> 为空）。' +
        '内容代理补全 <code>data.knowledge.paths</code> 后重新构建即可使用。</div>';
      return;
    }

    if (!path.steps.length) {
      panel.innerHTML = headHtml +
        '<div class="path-empty">路径「' + esc(path.name) + '」没有有效步骤。' +
        '请检查 <code>steps[].nodeId</code> 是否与节点 id 对应。</div>';
      return;
    }

    var total = path.steps.length;
    var current = clamp(state.pathStep, 0, total - 1);
    var step = path.steps[current];
    var node = state.nodeById.get(step.nodeId);

    var stepChips = path.steps.map(function (s, i) {
      var n = state.nodeById.get(s.nodeId);
      var cls = 'path-step' + (i === current ? ' is-current' : (i < current ? ' is-done' : ''));
      return '<button class="' + cls + '" type="button" data-step="' + i + '" ' +
        'title="跳到第 ' + (i + 1) + ' 步">' +
        '<span class="step-no">' + (i + 1) + '</span>' +
        '<span class="step-name">' + esc(n ? n.name : s.nodeId) + '</span></button>';
    }).join('');

    var note = step.note || (node ? (node.summary || node.explanation) : '') ||
      '（此步骤未提供说明）';

    panel.innerHTML =
      headHtml +
      '<div class="path-meta">' +
        '<span class="path-name">' + esc(path.description || path.name) + '</span>' +
        '<span class="path-progress">' + (current + 1) + ' / ' + total + ' 步' +
          (path.missingSteps ? ' · 缺 ' + path.missingSteps + ' 步' : '') + '</span>' +
      '</div>' +
      '<div class="path-bar" style="--pc:' + esc(path.color) + '"><i style="width:' +
        Math.round(((current + 1) / total) * 100) + '%"></i></div>' +
      '<div class="path-steps" role="list">' + stepChips + '</div>' +
      '<div class="path-current" style="--pc:' + esc(path.color) + '">' +
        '<div class="path-current-title">' +
          '<span class="ptag">第 ' + (current + 1) + ' 步</span>' +
          '<span>' + esc(node ? node.name : step.nodeId) + '</span>' +
        '</div>' +
        '<p>' + esc(note) + '</p>' +
        '<div class="path-nav">' +
          '<button type="button" data-action="prev" title="上一步（←）"' +
            (current <= 0 ? ' disabled' : '') + '>← 上一步</button>' +
          '<button type="button" class="path-next-btn" data-action="next" title="下一步（→）"' +
            (current >= total - 1 ? ' disabled' : '') + '>下一步 →</button>' +
          '<button type="button" class="path-open-btn" data-action="open" title="在右侧打开当前节点详情">查看节点详情</button>' +
        '</div>' +
      '</div>';
  }

  /* =======================================================
   * 10. 抽屉
   * ===================================================== */

  function lectureLabel(num) {
    if (num == null) return '未标注讲座';
    if (num === 0) return '前沿补充';
    return '第' + num + '讲';
  }

  function openDrawer() {
    if (!els.drawer) return;
    els.drawer.classList.add('is-open');
    els.drawer.setAttribute('aria-hidden', 'false');
  }

  function closeDrawer() {
    if (!els.drawer) return;
    els.drawer.classList.remove('is-open');
    els.drawer.setAttribute('aria-hidden', 'true');
  }

  function setSidebarCollapsed(collapsed) {
    document.body.classList.toggle('sidebar-collapsed', !!collapsed);
    try { window.localStorage.setItem(LS_PREFIX + 'sidebarCollapsed', collapsed ? '1' : '0'); }
    catch (e) { /* ignore */ }
    // 等 CSS grid 过渡推进到目标列宽后再重算画布尺寸。
    requestAnimationFrame(function () {
      requestAnimationFrame(function () {
        resizeCanvas();
        if (state.view !== 'path') fitCamera(false);
        requestDraw();
      });
    });
  }

  function setDrawerWide(wide) {
    document.body.classList.toggle('drawer-wide', !!wide);
    if (els.drawerExpand) els.drawerExpand.setAttribute('aria-pressed', wide ? 'true' : 'false');
    try { window.localStorage.setItem(LS_PREFIX + 'drawerWide', wide ? '1' : '0'); }
    catch (e) { /* ignore */ }
  }

  var spotlight = { raf: 0, x: 0, y: 0, el: null };
  function onSpotlightMove(ev) {
    spotlight.x = ev.clientX;
    spotlight.y = ev.clientY;
    spotlight.el = ev.target && ev.target.closest
      ? ev.target.closest('.panel, .stat-card, .evo-step')
      : null;
    if (spotlight.raf) return;
    spotlight.raf = requestAnimationFrame(function () {
      spotlight.raf = 0;
      var el = spotlight.el;
      if (!el) return;
      var r = el.getBoundingClientRect();
      if (r.width <= 0 || r.height <= 0) return;
      el.style.setProperty('--mx', ((spotlight.x - r.left) / r.width * 100).toFixed(2) + '%');
      el.style.setProperty('--my', ((spotlight.y - r.top) / r.height * 100).toFixed(2) + '%');
    });
  }

  function section(title, body, cls) {
    if (!body) return '';
    return '<section class="d-section ' + (cls || '') + '"><h4>' + esc(title) + '</h4>' + body + '</section>';
  }

  function listHtml(items) {
    if (!items || !items.length) return '';
    return '<ul>' + items.map(function (t) {
      return '<li>' + esc(t) + '</li>';
    }).join('') + '</ul>';
  }

  function renderDrawer(node) {
    if (!node) return;
    var typeMeta = TYPE_META[node.type] || TYPE_META.concept;
    var statusMeta = STATUS_META[node.status] || STATUS_META.core;
    var lectureTitle = '';
    var lec = null;
    state.lectures.forEach(function (l) {
      if (l.number === (node.lecture == null ? -1 : node.lecture)) lec = l;
    });
    if (lec && lec.title) lectureTitle = lec.title;

    els.drawerTitle.textContent = node.name;
    var subParts = [];
    if (node.aliases.length) subParts.push(node.aliases.join(' / '));
    subParts.push(node.id);
    els.drawerSub.textContent = subParts.join(' · ');

    var html = '';

    // 徽章
    html += '<div class="badge-row">';
    html += '<span class="badge" style="--c:' + typeMeta.color + '">' + esc(typeMeta.label) + '</span>';
    html += '<span class="badge ghost" title="来源讲座">' + esc(lectureLabel(node.lecture)) +
            (lectureTitle ? ' · ' + esc(lectureTitle) : '') + '</span>';
    html += '<span class="badge ghost" title="学习属性">' + esc(statusMeta.short) + ' · ' +
            esc(statusMeta.label) + '</span>';
    html += '<span class="badge ghost" title="难度">难度 ' + node.difficulty + ' · ' +
            esc(DIFF_META[node.difficulty] || '入门') + '</span>';
    if (node.sourceType === 'supplement') {
      html += '<span class="badge warn" title="内容来自课件之外的补充材料">课件外补充</span>';
    } else if (node.sourceType === 'inferred') {
      html += '<span class="badge ghost" title="由多页课件内容归纳">多页归纳</span>';
    }
    html += '</div>';

    // 一句话解释
    if (node.summary) {
      html += '<p class="d-summary">' + esc(node.summary) + '</p>';
    }

    // 详细解释
    if (node.explanation) html += section('详细解释', '<p>' + esc(node.explanation) + '</p>');
    if (node.why) html += section('为什么需要它', '<p>' + esc(node.why) + '</p>');
    if (node.example) html += section('例子 / 类比', '<p>' + esc(node.example) + '</p>');
    if (node.keyPoints.length) html += section('关键点', listHtml(node.keyPoints), 'is-key');

    // 前置知识
    if (node.prerequisites.length) {
      var chips = node.prerequisites.map(function (pid) {
        var p = state.nodeById.get(pid);
        if (p) {
          return '<button class="chip-link" type="button" data-node="' + esc(pid) + '" ' +
            'title="查看 ' + esc(p.name) + '"><span class="dot" style="--c:' +
            TYPE_META[p.type].color + '"></span><span>' + esc(p.name) + '</span></button>';
        }
        return '<span class="chip-link is-missing" title="该前置节点在当前数据中不存在">' +
          '<span>' + esc(pid) + '（缺失）</span></span>';
      }).join('');
      html += section('前置知识', '<div class="chips">' + chips + '</div>');
    }

    if (node.misconceptions.length) {
      html += section('常见误解', listHtml(node.misconceptions), 'is-warn');
    }
    if (node.limitations.length) {
      html += section('局限与代价', listHtml(node.limitations), 'is-warn');
    }

    // 来源
    if (node.sources.length) {
      var srcHtml = '<div>' + node.sources.map(function (s) {
        var kind = node.sourceType === 'supplement' ? 'supplement'
          : (node.sourceType === 'inferred' ? 'inferred' : 'course');
        var kindLabel = kind === 'supplement' ? '课件外补充'
          : (kind === 'inferred' ? '多页归纳' : '课件');
        var main = '';
        if (s.pdfPage != null) {
          main = 'P' + s.pdfPage + (s.section ? ' · ' + esc(s.section) : '');
        } else if (s.url) {
          if (/^https?:\/\//i.test(s.url)) {
            main = '<a href="' + esc(s.url) + '" target="_blank" rel="noopener noreferrer">' +
              esc(s.title || s.url) + '</a>';
          } else {
            main = esc(s.title || s.url);
          }
        } else {
          main = '未标注位置';
        }
        return '<div class="source-item">' +
          '<span class="source-kind ' + kind + '">' + kindLabel + '</span>' +
          '<span>' + main + (s.note ? ' <span class="source-note">' + esc(s.note) + '</span>' : '') +
          '</span></div>';
      }).join('') + '</div>';
      html += section('来源', srcHtml);
    }

    // 关系
    var relList = state.adj.get(node.id) || [];
    if (relList.length) {
      var relHtml = '<div class="rel-list">' + relList.map(function (item) {
        var other = state.nodeById.get(item.otherId);
        var meta = EDGE_META[item.edge.type] || EDGE_META.complement;
        var dirLabel = item.dir === 'out' ? meta.label : (meta.label + '←');
        if (!other) return '';
        return '<div class="rel-item">' +
          '<span class="rel-type" style="--c:' + meta.color + '">' + esc(dirLabel) + '</span>' +
          '<button class="rel-node" type="button" data-node="' + esc(other.id) + '">' +
            esc(other.name) + '</button>' +
          (item.edge.description ? '<span class="rel-desc">' + esc(item.edge.description) + '</span>' : '') +
          '</div>';
      }).join('') + '</div>';
      html += section('关系（' + relList.length + '）', relHtml);
    }

    if (!html) {
      html = '<p class="d-summary">该节点暂未提供详细内容。</p>';
    }

    els.drawerBody.innerHTML = html;
    els.drawerBody.scrollTop = 0;
  }

  /* =======================================================
   * 11. 搜索
   * ===================================================== */

  function searchNodes(query) {
    var q = query.trim().toLowerCase();
    if (!q) return [];
    var results = [];
    for (var i = 0; i < state.nodes.length; i++) {
      var n = state.nodes[i];
      var score = 0;
      var name = n.name.toLowerCase();
      if (name === q) score = 100;
      else if (name.indexOf(q) === 0) score = 80;
      else if (name.indexOf(q) >= 0) score = 60;
      if (!score) {
        for (var a = 0; a < n.aliases.length; a++) {
          var al = n.aliases[a].toLowerCase();
          if (al === q) { score = Math.max(score, 70); break; }
          if (al.indexOf(q) >= 0) { score = Math.max(score, 50); break; }
        }
      }
      if (!score) {
        var idl = n.id.toLowerCase();
        if (idl.indexOf(q) >= 0) score = 30;
      }
      if (!score) {
        for (var t = 0; t < n.tags.length; t++) {
          if (n.tags[t].toLowerCase().indexOf(q) >= 0) { score = Math.max(score, 20); break; }
        }
      }
      if (score > 0) {
        results.push({ node: n, score: score });
      }
    }
    results.sort(function (x, y) {
      if (y.score !== x.score) return y.score - x.score;
      return x.node.name.length - y.node.name.length;
    });
    return results.slice(0, 30).map(function (r) { return r.node; });
  }

  function highlightMatch(text, q) {
    if (!q) return esc(text);
    var lower = text.toLowerCase();
    var ql = q.toLowerCase();
    var idx = lower.indexOf(ql);
    if (idx < 0) return esc(text);
    return esc(text.slice(0, idx)) + '<mark>' + esc(text.slice(idx, idx + ql.length)) +
      '</mark>' + esc(text.slice(idx + ql.length));
  }

  function renderSearchResults() {
    var box = els.searchResults;
    if (!box) return;
    var q = els.searchInput.value.trim();
    state.searchQuery = q;

    if (!q) {
      box.hidden = true;
      box.innerHTML = '';
      state.searchMatches = [];
      els.searchInput.setAttribute('aria-expanded', 'false');
      if (els.searchClear) els.searchClear.hidden = true;
      requestDraw();
      return;
    }
    if (els.searchClear) els.searchClear.hidden = false;

    var matches = searchNodes(q);
    state.searchMatches = matches;
    state.searchActive = 0;
    box.hidden = false;
    els.searchInput.setAttribute('aria-expanded', 'true');

    if (!matches.length) {
      box.innerHTML = '<div class="sr-empty"><b>没有找到匹配「' + esc(q) + '」的节点。</b><br>' +
        '可尝试：缩短关键词、换用英文名 / 别名、或检查左侧筛选是否隐藏了该内容。</div>';
      return;
    }

    box.innerHTML = matches.slice(0, 12).map(function (n, i) {
      var meta = TYPE_META[n.type] || TYPE_META.concept;
      var label = n.name;
      var sub = meta.label + ' · ' + STATUS_META[n.status].short;
      return '<button class="sr-item' + (i === 0 ? ' is-active' : '') + '" type="button" ' +
        'role="option" data-node="' + esc(n.id) + '" title="' + esc(n.name + ' · ' + sub) + '">' +
        '<span class="sr-dot" style="background:' + meta.color + '"></span>' +
        '<span class="sr-name">' + highlightMatch(label, q) + '</span>' +
        '<span class="sr-meta">' + esc(lectureLabel(n.lecture)) + '</span>' +
        '</button>';
    }).join('');
  }

  function chooseSearchResult(id) {
    var node = state.nodeById.get(id);
    if (!node) return;
    if (!node.visible) {
      // 节点被筛选隐藏 → 自动放开对应筛选，避免“搜到却看不见”
      revealNode(node);
    }
    selectNode(id);
    focusNode(node, Math.max(state.camera.scale, 1));
    if (els.searchResults) els.searchResults.hidden = true;
    if (els.searchInput) els.searchInput.setAttribute('aria-expanded', 'false');
    hideTooltip();
  }

  function revealNode(node) {
    var f = state.filters;
    var key = node.lecture == null ? -1 : node.lecture;
    f.lectures.add(key);
    f.types.add(node.type);
    f.statuses.add(node.status);
    f.difficulties.add(node.difficulty);
    if (node.status === 'history' && f.hideHistory) f.hideHistory = false;
    syncFilterInputs();
    applyFilters();
  }

  /* =======================================================
   * 12. UI 渲染
   * ===================================================== */

  function updateStats() {
    if (!els.stats) return;
    var total = state.nodes.length;
    var shown = state.shownCount;
    var html = '<span class="stat-card" title="知识图谱节点总数"><em>节点</em><b>' +
        fmtNum(total) + '</b></span>' +
      '<span class="stat-card" title="节点之间的关系总数"><em>关系</em><b>' +
        fmtNum(state.edges.length) + '</b></span>' +
      '<span class="stat-card" title="当前筛选后仍在画布上的节点数"><em>显示</em><b>' +
        fmtNum(shown) + '</b><i>/' + fmtNum(total) + '</i></span>';
    if (state.invalidEdges > 0) {
      html += '<span class="stat-warn" title="构建时忽略了 ' + state.invalidEdges +
        ' 条无效关系（端点缺失、自环或重复）">⚠ ' + state.invalidEdges + ' 条无效关系</span>';
    }
    els.stats.innerHTML = html;
    if (!statsCounted && !prefersReducedMotion) {
      statsCounted = true;
      animateStats();
    }
  }

  function animateStats() {
    var nums = $$('.stat-card b');
    if (!nums.length) return;
    var targets = nums.map(function (b) {
      return parseInt(String(b.textContent).replace(/[^0-9]/g, ''), 10) || 0;
    });
    var start = (typeof performance !== 'undefined' ? performance.now() : Date.now());
    var dur = 900;
    function tick(now) {
      var t = Math.min(1, (now - start) / dur);
      var e = 1 - Math.pow(1 - t, 3);
      for (var i = 0; i < nums.length; i++) {
        nums[i].textContent = fmtNum(Math.round(targets[i] * e));
      }
      if (t < 1) requestAnimationFrame(tick);
    }
    requestAnimationFrame(tick);
  }

  function renderFilterPanel() {
    // 十讲
    els.filterLectures.innerHTML = state.lectures.map(function (l) {
      var key = l.number;
      var checked = state.filters.lectures.has(key) ? ' checked' : '';
      return '<label class="chip" style="--c:#38bdf8" title="' + esc(l.fullLabel) + '">' +
        '<input type="checkbox" data-filter="lecture" value="' + key + '"' + checked + '>' +
        '<span class="chip-label">' + esc(l.label) + '</span>' +
        '<em>' + l.count + '</em></label>';
    }).join('');

    // 类型
    els.filterTypes.innerHTML = TYPE_ORDER.map(function (t) {
      var meta = TYPE_META[t];
      var count = countBy(function (n) { return n.type === t; });
      if (!count) return '';
      var checked = state.filters.types.has(t) ? ' checked' : '';
      return '<label class="chip" style="--c:' + meta.color + '" title="节点类型：' + esc(meta.label) + '">' +
        '<input type="checkbox" data-filter="type" value="' + t + '"' + checked + '>' +
        '<span class="dot"></span>' +
        '<span class="chip-label">' + esc(meta.label) + '</span>' +
        '<em>' + count + '</em></label>';
    }).join('');

    // 学习属性
    els.filterStatus.innerHTML = STATUS_ORDER.map(function (s) {
      var meta = STATUS_META[s];
      var count = countBy(function (n) { return n.status === s; });
      if (!count) return '';
      var checked = state.filters.statuses.has(s) ? ' checked' : '';
      return '<label class="chip" style="--c:' + meta.color + '" title="学习属性：' + esc(meta.label) + '">' +
        '<input type="checkbox" data-filter="status" value="' + s + '"' + checked + '>' +
        '<span class="dot"></span>' +
        '<span class="chip-label">' + esc(meta.short) + '</span>' +
        '<em>' + count + '</em></label>';
    }).join('');

    // 难度
    els.filterDifficulty.innerHTML = [1, 2, 3].map(function (d) {
      var count = countBy(function (n) { return n.difficulty === d; });
      var checked = state.filters.difficulties.has(d) ? ' checked' : '';
      return '<label class="chip" style="--c:#7dd3fc" title="难度 ' + d + '：' + DIFF_META[d] + '">' +
        '<input type="checkbox" data-filter="difficulty" value="' + d + '"' + checked + '>' +
        '<span class="chip-label">' + d + ' · ' + DIFF_META[d] + '</span>' +
        '<em>' + count + '</em></label>';
    }).join('');

    els.toggleHistory.checked = !state.filters.hideHistory;
    els.toggleNeighborhood.checked = state.focusNeighborhoodOnly;

    renderLegend();
  }

  function countBy(pred) {
    var c = 0;
    for (var i = 0; i < state.nodes.length; i++) if (pred(state.nodes[i])) c++;
    return c;
  }

  function renderLegend() {
    var types = TYPE_ORDER.filter(function (t) {
      return state.nodes.some(function (n) { return n.type === t; });
    }).map(function (t) {
      return '<div class="legend-row"><span class="legend-swatch" style="--c:' +
        TYPE_META[t].color + '"></span>' + esc(TYPE_META[t].label) + '</div>';
    }).join('');

    var statuses =
      '<div class="legend-row"><span class="legend-swatch" style="--c:#38bdf8"></span>实心 = 核心 / 当前</div>' +
      '<div class="legend-row"><span class="legend-swatch dashed" style="--c:#94a3b8"></span>虚线圈 = 历史背景</div>' +
      '<div class="legend-row"><span class="legend-swatch" style="--c:#e879f9"></span>外发光 = 前沿探索</div>' +
      '<div class="legend-row"><span class="legend-swatch ring" style="--c:#a1a1aa"></span>空心 = 可选拓展</div>';

    var edges =
      '<div class="legend-row"><span class="legend-line" style="--c:#7f8ea8"></span>前置依赖</div>' +
      '<div class="legend-row"><span class="legend-line" style="--c:#22d3ee"></span>技术演进</div>' +
      '<div class="legend-row"><span class="legend-line dashed" style="--c:#f472b6"></span>对比</div>' +
      '<div class="legend-row"><span class="legend-line dotted" style="--c:#fbbf24"></span>权衡</div>';

    els.legendTypes.innerHTML = '<div class="legend-title">节点类型</div>' + types;
    els.legendStatus.innerHTML = '<div class="legend-title">状态标记</div>' + statuses;
    els.legendEdges.innerHTML = '<div class="legend-title">关系样式</div>' + edges;
  }

  function syncFilterInputs() {
    $$('#filter-lectures input').forEach(function (inp) {
      inp.checked = state.filters.lectures.has(Number(inp.value));
    });
    $$('#filter-types input').forEach(function (inp) {
      inp.checked = state.filters.types.has(inp.value);
    });
    $$('#filter-status input').forEach(function (inp) {
      inp.checked = state.filters.statuses.has(inp.value);
    });
    $$('#filter-difficulty input').forEach(function (inp) {
      inp.checked = state.filters.difficulties.has(Number(inp.value));
    });
    els.toggleHistory.checked = !state.filters.hideHistory;
    els.toggleNeighborhood.checked = state.focusNeighborhoodOnly;
  }

  function setView(view) {
    if (['overview', 'path', 'evolution'].indexOf(view) < 0) return;
    state.view = view;
    $$('.view-btn').forEach(function (btn) {
      var active = btn.getAttribute('data-view') === view;
      btn.classList.toggle('is-active', active);
      btn.setAttribute('aria-selected', active ? 'true' : 'false');
    });
    document.body.setAttribute('data-view', view);

    if (view === 'path') {
      if (!state.paths.length) {
        toast('当前数据暂无学习路径，先看看全景吧');
      } else if (!state.activePathId) {
        setActivePath(state.paths[0].id, { focus: false });
      }
      renderPathPanel();
      if (state.paths.length) {
        var p = getActivePath();
        if (p && p.steps.length) {
          gotoPathStep(state.pathStep, { silent: true, noCamera: true });
          fitPathCamera(true);
        }
      }
    } else {
      els.pathPanel.hidden = true;
      els.pathPanel.innerHTML = '';
    }

    // 技术演进：有 evolutions 数据时展示多轨路线板，
    // 没有数据时退回画布上的 evolution 边高亮（不留空白视图）。
    if (view === 'evolution' && state.evolutions.length) {
      renderEvolutionBoard();
    } else {
      els.evolutionBoard.hidden = true;
      els.evolutionBoard.innerHTML = '';
    }

    updateFocusBar(state.selectedId ? state.nodeById.get(state.selectedId) : null);
    renderModeHint();
    requestDraw();
    ensureFxLoop();
  }

  function renderModeHint() {
    var hint = els.modeHint;
    if (!hint) return;
    if (state.view === 'overview') {
      hint.hidden = true;
      hint.innerHTML = '';
      return;
    }
    hint.hidden = false;
    if (state.view === 'path') {
      var p = getActivePath();
      hint.innerHTML = '<span class="hint-dot" style="--c:' + (p ? p.color : '#22d3ee') + '"></span>' +
        '<span>学习路径：仅高亮 <b>' + (p ? esc(p.name) : '路径') + '</b>，其余节点淡化；用底部面板逐步前进。</span>';
    } else if (state.evolutions.length) {
      hint.innerHTML = '<span class="hint-dot" style="--c:#22d3ee"></span>' +
        '<span>技术演进：按方向展示 <b>' + state.evolutions.length +
        '</b> 条线性演进路线，点击节点查看解释</span>';
    } else {
      var counts = { history: 0, current: 0, frontier: 0, core: 0, optional: 0 };
      state.nodes.forEach(function (n) { counts[n.status] = (counts[n.status] || 0) + 1; });
      hint.innerHTML = '<span class="hint-dot" style="--c:#22d3ee"></span>' +
        '<span>技术演进：青色边为演进关系。历史 <b>' + counts.history + '</b> · 当前 <b>' +
        counts.current + '</b> · 前沿 <b>' + counts.frontier + '</b>' +
        (state.filters.hideHistory ? ' · 历史已隐藏' : '') + '</span>';
    }
  }

  function toast(msg) {
    var el = els.toast;
    if (!el) return;
    el.textContent = msg;
    el.hidden = false;
    el.classList.add('is-show');
    clearTimeout(toast._timer);
    toast._timer = setTimeout(function () {
      el.classList.remove('is-show');
      setTimeout(function () { el.hidden = true; }, 220);
    }, 2200);
  }

  function showEmptyState() {
    var el = els.empty;
    if (!el) return;
    el.hidden = false;
    el.innerHTML =
      '<div class="empty-card">' +
        '<h2>还没有可显示的知识数据</h2>' +
        '<p>本页面由 <code>src/build.py</code> 把 <code>data/knowledge.json</code> 内联生成，' +
        '运行完全离线。当前内联数据为空，请先合并内容代理产出的数据：</p>' +
        '<code>python src/build.py</code>' +
        '<p>数据规范见 <code>data/SCHEMA.md</code>：节点需要 <code>id / name / type / lecture</code>，' +
        '关系需要 <code>source / target / type</code>。</p>' +
      '</div>';
  }

  /* =======================================================
   * 13. 事件绑定
   * ===================================================== */

  function bindUI() {
    // 视图切换
    $$('.view-btn').forEach(function (btn) {
      btn.addEventListener('click', function () {
        setView(btn.getAttribute('data-view'));
      });
    });

    // 筛选
    els.sidebar.addEventListener('change', function (ev) {
      var inp = ev.target;
      if (!inp || inp.tagName !== 'INPUT') return;
      var kind = inp.getAttribute('data-filter');
      if (!kind) return;
      var checked = inp.checked;
      if (kind === 'lecture') {
        var num = Number(inp.value);
        if (checked) state.filters.lectures.add(num); else state.filters.lectures.delete(num);
      } else if (kind === 'type') {
        if (checked) state.filters.types.add(inp.value); else state.filters.types.delete(inp.value);
      } else if (kind === 'status') {
        if (checked) state.filters.statuses.add(inp.value); else state.filters.statuses.delete(inp.value);
      } else if (kind === 'difficulty') {
        var d = Number(inp.value);
        if (checked) state.filters.difficulties.add(d); else state.filters.difficulties.delete(d);
      }
      applyFilters();
      renderModeHint();
    });

    els.toggleHistory.addEventListener('change', function () {
      state.filters.hideHistory = !els.toggleHistory.checked;
      applyFilters();
      renderModeHint();
      toast(state.filters.hideHistory ? '历史节点已淡化隐藏（数据未删除）' : '历史节点已恢复显示');
    });

    els.toggleNeighborhood.addEventListener('change', function () {
      state.focusNeighborhoodOnly = els.toggleNeighborhood.checked;
      if (state.focusNeighborhoodOnly && !state.selectedId) {
        toast('先在图中点选一个节点，再开启邻域聚焦');
      }
      requestDraw();
    });

    // 重置 / 适应
    els.resetView.addEventListener('click', function () {
      state.selectedId = null;
      state.hoverId = null;
      state.focusNeighborhoodOnly = false;
      state.filters.hideHistory = false;
      initFilters();
      syncFilterInputs();
      applyFilters();
      closeDrawer();
      updateFocusBar(null);
      setView('overview');
      renderModeHint();
      fitCamera(true);
      toast('已重置筛选、聚焦与视图');
    });

    els.fitView.addEventListener('click', function () {
      fitCamera(true);
    });

    // 聚焦条
    els.focusClear.addEventListener('click', function () {
      selectNode(null);
      fitCamera(true);
    });

    // 详情抽屉
    els.drawerClose.addEventListener('click', function () { closeDrawer(); });
    if (els.drawerExpand) {
      els.drawerExpand.addEventListener('click', function () {
        setDrawerWide(!document.body.classList.contains('drawer-wide'));
      });
    }
    // 侧栏收缩 / 展开（桌面端）
    if (els.sidebarCollapse) {
      els.sidebarCollapse.addEventListener('click', function () { setSidebarCollapsed(true); });
    }
    if (els.sidebarExpand) {
      els.sidebarExpand.addEventListener('click', function () { setSidebarCollapsed(false); });
    }
    els.drawerBody.addEventListener('click', function (ev) {
      var t = ev.target.closest ? ev.target.closest('[data-node]') : null;
      if (!t) return;
      var id = t.getAttribute('data-node');
      if (!id) return;
      var node = state.nodeById.get(id);
      if (!node) return;
      if (!node.visible) revealNode(node);
      selectNode(id);
      focusNode(node, Math.max(state.camera.scale, 1));
    });

    // 搜索
    var searchTimer = 0;
    els.searchInput.addEventListener('input', function () {
      clearTimeout(searchTimer);
      searchTimer = setTimeout(renderSearchResults, 90);
    });
    els.searchInput.addEventListener('focus', function () {
      if (els.searchInput.value.trim()) renderSearchResults();
    });
    els.searchInput.addEventListener('keydown', function (ev) {
      if (ev.key === 'ArrowDown' || ev.key === 'ArrowUp') {
        if (!state.searchMatches.length) return;
        ev.preventDefault();
        var delta = ev.key === 'ArrowDown' ? 1 : -1;
        var max = Math.min(state.searchMatches.length, 12) - 1;
        state.searchActive = clamp(state.searchActive + delta, 0, max);
        $$('.sr-item', els.searchResults).forEach(function (el2, i) {
          el2.classList.toggle('is-active', i === state.searchActive);
        });
      } else if (ev.key === 'Enter') {
        var node = state.searchMatches[state.searchActive] || state.searchMatches[0];
        if (node) { ev.preventDefault(); chooseSearchResult(node.id); }
      } else if (ev.key === 'Escape') {
        els.searchInput.value = '';
        renderSearchResults();
        els.searchInput.blur();
      }
    });
    els.searchResults.addEventListener('click', function (ev) {
      var t = ev.target.closest ? ev.target.closest('[data-node]') : null;
      if (!t) return;
      chooseSearchResult(t.getAttribute('data-node'));
    });
    els.searchClear.addEventListener('click', function () {
      els.searchInput.value = '';
      renderSearchResults();
      els.searchInput.focus();
    });

    // 点击外部关闭搜索
    document.addEventListener('pointerdown', function (ev) {
      if (!els.searchResults || els.searchResults.hidden) return;
      if (els.searchWrap && els.searchWrap.contains(ev.target)) return;
      els.searchResults.hidden = true;
      els.searchInput.setAttribute('aria-expanded', 'false');
    });

    // 路径面板
    els.pathPanel.addEventListener('click', function (ev) {
      var btn = ev.target.closest ? ev.target.closest('button') : null;
      if (!btn) return;
      var action = btn.getAttribute('data-action');
      if (btn.getAttribute('data-step') != null) {
        gotoPathStep(Number(btn.getAttribute('data-step')), { openDrawer: false });
        return;
      }
      if (action === 'prev') gotoPathStep(state.pathStep - 1);
      else if (action === 'next') gotoPathStep(state.pathStep + 1);
      else if (action === 'open') gotoPathStep(state.pathStep, { openDrawer: true });
      else if (action === 'exit-path') { setView('overview'); }
    });
    els.pathPanel.addEventListener('change', function (ev) {
      if (ev.target && ev.target.id === 'path-select') {
        setActivePath(ev.target.value, { focus: true });
      }
    });

    // 演进轨道：点击 / Enter / Space（button 原生）都走 selectNode
    if (els.evolutionBoard) {
      els.evolutionBoard.addEventListener('click', function (ev) {
        var btn = ev.target.closest ? ev.target.closest('[data-node]') : null;
        if (!btn) return;
        var id = btn.getAttribute('data-node');
        if (!id || !state.nodeById.has(id)) return;
        var node = state.nodeById.get(id);
        if (!node.visible) revealNode(node);
        selectNode(id);
      });
    }

    // 画布
    canvas.addEventListener('pointerdown', onPointerDown);
    canvas.addEventListener('pointermove', onPointerMove);
    canvas.addEventListener('pointerup', onPointerUp);
    canvas.addEventListener('pointercancel', onPointerUp);
    canvas.addEventListener('pointerleave', function () {
      if (!pointer.active) { state.hoverId = null; hideTooltip(); requestDraw(); }
    });
    canvas.addEventListener('wheel', onWheel, { passive: false });
    canvas.addEventListener('keydown', onKeyDownCanvas);
    canvas.addEventListener('dblclick', function () { fitCamera(true); });
    canvas.addEventListener('contextmenu', function (ev) { ev.preventDefault(); });

    // 移动端筛选面板
    els.panelToggle.addEventListener('click', function () {
      els.sidebar.classList.toggle('is-open');
    });
    els.sidebar.addEventListener('click', function (ev) {
      if (window.innerWidth > 980) return;
      if (ev.target.closest && ev.target.closest('.chip, .switch, button')) return;
    });

    // 卡片鼠标跟随高光
    document.addEventListener('pointermove', onSpotlightMove, { passive: true });

    // 键盘
    document.addEventListener('keydown', function (ev) {
      if (ev.key === 'Escape') {
        if (els.drawer.classList.contains('is-open')) { closeDrawer(); return; }
        if (els.searchResults && !els.searchResults.hidden) {
          els.searchResults.hidden = true;
          els.searchInput.setAttribute('aria-expanded', 'false');
          return;
        }
        if (state.view === 'path') { setView('overview'); return; }
        if (state.selectedId) selectNode(null);
        return;
      }
      if (ev.key === '/' && !isTypingTarget(ev.target)) {
        ev.preventDefault();
        els.searchInput.focus();
        els.searchInput.select();
        return;
      }
      if (state.view === 'path' && !isTypingTarget(ev.target)) {
        if (ev.key === 'ArrowRight') { gotoPathStep(state.pathStep + 1); ev.preventDefault(); }
        else if (ev.key === 'ArrowLeft') { gotoPathStep(state.pathStep - 1); ev.preventDefault(); }
      }
    });

    document.addEventListener('visibilitychange', function () {
      if (document.hidden) {
        stopFx();
      } else {
        ensureFxLoop();
        requestDraw();
      }
    });

    window.addEventListener('resize', function () {
      resizeCanvas();
      renderModeHint();
    });
    if (typeof ResizeObserver === 'function') {
      try {
        var ro = new ResizeObserver(function () { resizeCanvas(); });
        ro.observe(canvas.parentElement);
      } catch (e) { /* ignore */ }
    }
  }

  /* =======================================================
   * 14. 初始化
   * ===================================================== */

  function readRawData() {
    var el = document.getElementById('knowledge-data');
    if (!el) return null;
    var txt = (el.textContent || '').trim();
    if (!txt) return null;
    try {
      return JSON.parse(txt);
    } catch (e) {
      console.error('[知识图谱] 内联 JSON 解析失败：', e);
      return null;
    }
  }

  function cacheElements() {
    els = {
      app: $('#app'),
      stats: $('#stats'),
      searchWrap: $('.search-wrap'),
      searchInput: $('#search-input'),
      searchClear: $('#search-clear'),
      searchResults: $('#search-results'),
      sidebar: $('#sidebar'),
      panelToggle: $('#panel-toggle'),
      filterLectures: $('#filter-lectures'),
      filterTypes: $('#filter-types'),
      filterStatus: $('#filter-status'),
      filterDifficulty: $('#filter-difficulty'),
      toggleHistory: $('#toggle-history'),
      toggleNeighborhood: $('#toggle-neighborhood'),
      legendTypes: $('#legend-types'),
      legendStatus: $('#legend-status'),
      legendEdges: $('#legend-edges'),
      resetView: $('#reset-view'),
      fitView: $('#fit-view'),
      sidebarCollapse: $('#sidebar-collapse'),
      sidebarExpand: $('#sidebar-expand'),
      drawerExpand: $('#drawer-expand'),
      modeHint: $('#mode-hint'),
      focusBar: $('#focus-bar'),
      focusLabel: $('#focus-label'),
      focusClear: $('#focus-clear'),
      empty: $('#graph-empty'),
      pathPanel: $('#path-panel'),
      evolutionBoard: $('#evolution-board'),
      tooltip: $('#tooltip'),
      toast: $('#toast'),
      drawer: $('#drawer'),
      drawerTitle: $('#drawer-title'),
      drawerSub: $('#drawer-sub'),
      drawerClose: $('#drawer-close'),
      drawerBody: $('#drawer-body')
    };
  }

  function init() {
    if (!HAS_DOM) return;
    cacheElements();

    // 恢复上次的界面偏好（侧栏收缩 / 宽屏阅读）。
    try {
      if (window.localStorage.getItem(LS_PREFIX + 'sidebarCollapsed') === '1') {
        document.body.classList.add('sidebar-collapsed');
      }
      if (window.localStorage.getItem(LS_PREFIX + 'drawerWide') === '1') {
        document.body.classList.add('drawer-wide');
        if (els.drawerExpand) els.drawerExpand.setAttribute('aria-pressed', 'true');
      }
    } catch (e) { /* ignore */ }

    var raw = readRawData();
    if (!raw || typeof raw !== 'object') {
      raw = { lectures: [], nodes: [], edges: [], paths: [] };
    }
    state.raw = raw;

    var graph = buildGraph(raw);
    state.nodes = graph.nodes;
    state.edges = graph.edges;
    state.lectures = graph.lectures;
    state.lectureByNumber = graph.lectureMap;
    state.paths = graph.paths;
    state.evolutions = graph.evolutions;
    state.nodeById = graph.nodeById;
    state.adj = graph.adj;
    state.warnings = graph.warnings;
    state.invalidEdges = graph.invalidEdges;
    state.duplicateNodes = graph.duplicateNodes;

    initFilters();

    canvas = $('#graph-canvas');
    if (!canvas) return;
    ctx = canvas.getContext('2d');
    initFx();

    initLayout();
    runLayout(prefersReducedMotion ? 120 : 320, 460);

    applyFilters();
    renderFilterPanel();
    bindUI();
    resizeCanvas();

    if (!state.nodes.length) {
      showEmptyState();
      state.reveal.active = false;
      state.revealK = 1;
    } else {
      fitCamera(false);
      if (!prefersReducedMotion) {
        // 从略小的视野推近到完整视野，配合节点淡入形成"铺开"的观感。
        state.camera.scale *= 0.72;
      }
    }

    // 初始视图
    setView('overview');
    renderModeHint();
    updateStats();

    if (!prefersReducedMotion && state.nodes.length) {
      state.reveal.start = (typeof performance !== 'undefined' ? performance.now() : Date.now());
      state.reveal.active = true;
      state.revealK = 0;
      requestDraw();
      scheduleFrame();
      fitCamera(true);
    } else {
      requestDraw();
    }
    ensureFxLoop();

    // 入场动画结束后移除引导类，避免动画状态长期挂在 DOM 上
    var appEl = document.getElementById('app');
    if (appEl) {
      window.setTimeout(function () { appEl.classList.remove('is-booting'); }, 900);
    }

    if (state.invalidEdges > 0) {
      console.warn('[知识图谱] 已忽略 ' + state.invalidEdges + ' 条无效关系（端点缺失 / 自环 / 重复）。');
    }
    if (state.warnings.length) {
      console.warn('[知识图谱] 数据告警：', state.warnings);
    }
    console.info('[知识图谱] 已加载 ' + state.nodes.length + ' 个节点、' +
      state.edges.length + ' 条关系、' + state.paths.length + ' 条学习路径。');
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
