/* ------------------------------------------------------------------
 * 画布 · MD 阅读器 / 节点规范（NODE.md）
 *
 * 这是运行时注入的独立前端，不修改 Next 打包产物本身：
 *   - 左侧抽屉：渲染 Markdown（含 LaTeX）、浏览规范库、给节点选规范、回放回答
 *   - 节点卡片角标：显示该节点当前生效的规范，点击直接打开规范面板
 *
 * 所有网络请求都走画布本地桥的 /api/*，与画布自身的数据完全同源。
 * ------------------------------------------------------------------ */
(() => {
  "use strict";

  if (window.__DSH_CANVAS_MD_TOOLS__) return;
  window.__DSH_CANVAS_MD_TOOLS__ = true;

  const SVG = {
    book: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M4 5.5A2.5 2.5 0 0 1 6.5 3H20v15.5H6.5A2.5 2.5 0 0 0 4 21z"/><path d="M4 18.5A2.5 2.5 0 0 1 6.5 16H20"/></svg>',
    close: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M6 6l12 12M18 6L6 18"/></svg>',
    refresh: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M20 11a8 8 0 1 0-2.3 5.7"/><path d="M20 4v7h-7"/></svg>',
    doc: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/><path d="M14 3v5h5"/><path d="M9 13h6M9 17h4"/></svg>',
    rule: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M4 7h16M4 12h10M4 17h13"/><circle cx="18" cy="17" r="2.4"/></svg>',
    chat: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12a8 8 0 0 1-8 8H7l-4 3v-7a8 8 0 1 1 18-4z"/></svg>',
    copy: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="9" y="9" width="11" height="11" rx="2"/><path d="M5 15V5a2 2 0 0 1 2-2h9"/></svg>',
    plus: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M12 5v14M5 12h14"/></svg>',
    back: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M15 5l-7 7 7 7"/></svg>',
  };

  const state = {
    open: false,
    tab: "docs",
    canvasId: null,
    canvasName: "",
    digest: null,
    digestError: null,
    nodes: [],
    edges: [],
    nodeMap: new Map(),
    parentMap: new Map(),
    effective: new Map(),
    selectedNodeId: null,
    files: null,
    filesDir: "",
    filesError: null,
    fileQuery: "",
    currentFile: null,
    currentFileContent: null,
    ruleInfo: null,
    ruleLoading: false,
    ruleError: null,
    rulePreview: null,
    conv: null,
    convLoading: false,
    convError: null,
    convOnlyAssistant: true,
    busy: false,
  };

  const root = document.createElement("div");
  root.id = "dsh-md-root";
  let canvasObserver = null;

  // ------------------------------------------------------------------
  // 基础工具
  // ------------------------------------------------------------------
  function esc(value) {
    return String(value == null ? "" : value)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function escAttr(value) {
    return esc(value).replace(/'/g, "&#39;");
  }

  function debounce(fn, wait) {
    let timer = null;
    return (...args) => {
      clearTimeout(timer);
      timer = setTimeout(() => fn(...args), wait);
    };
  }

  function fmtTime(iso) {
    if (!iso) return "";
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return "";
    return d.toLocaleString("zh-CN", { month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" });
  }

  function fmtSize(bytes) {
    const n = Number(bytes) || 0;
    if (n < 1024) return `${n} B`;
    if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
    return `${(n / 1024 / 1024).toFixed(1)} MB`;
  }

  function truncate(value, max) {
    const text = String(value == null ? "" : value);
    return text.length > max ? `${text.slice(0, max - 1)}…` : text;
  }

  async function api(path, options = {}) {
    const opts = { ...options };
    if (opts.body != null && typeof opts.body !== "string") {
      opts.body = JSON.stringify(opts.body);
      opts.headers = { "content-type": "application/json; charset=utf-8", ...(opts.headers || {}) };
    }
    const res = await fetch(path, opts);
    let data = null;
    try {
      data = await res.json();
    } catch {
      data = null;
    }
    if (!res.ok) {
      const message = data && (data.message || data.error) ? data.message || data.error : `请求失败（HTTP ${res.status}）`;
      const error = new Error(message);
      error.status = res.status;
      error.data = data;
      throw error;
    }
    return data;
  }

  async function copyText(text) {
    const value = String(text == null ? "" : text);
    if (!value) return;
    try {
      await navigator.clipboard.writeText(value);
      toast("已复制到剪贴板");
    } catch {
      const ta = document.createElement("textarea");
      ta.value = value;
      ta.style.position = "fixed";
      ta.style.left = "-9999px";
      document.body.appendChild(ta);
      ta.select();
      try {
        document.execCommand("copy");
        toast("已复制到剪贴板");
      } catch {
        toast("复制失败（浏览器未授权剪贴板权限）");
      }
      ta.remove();
    }
  }

  let toastTimer = null;
  function toast(message, kind = "ok") {
    const el = root.querySelector("#md-toast");
    if (!el) return;
    el.textContent = message;
    el.dataset.kind = kind;
    el.classList.add("md-show");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.remove("md-show"), 2600);
  }

  function setStatus(text) {
    const el = root.querySelector("#md-status");
    if (el) el.textContent = text || "";
  }

  // ------------------------------------------------------------------
  // Markdown 渲染（自带，不依赖外部库；数学公式优先走 KaTeX）
  // ------------------------------------------------------------------
  function renderMath(tex, displayMode) {
    const source = String(tex == null ? "" : tex).trim();
    if (!source) return "";
    if (window.katex && typeof window.katex.renderToString === "function") {
      try {
        return window.katex.renderToString(source, {
          displayMode: Boolean(displayMode),
          throwOnError: false,
          strict: "ignore",
          trust: false,
          output: "html",
        });
      } catch {
        /* fallthrough */
      }
    }
    const body = displayMode ? `$$${source}$$` : `$${source}$`;
    return `<code class="md-math-fallback">${esc(body)}</code>`;
  }

  function safeUrl(url) {
    const value = String(url || "").trim();
    if (!value) return "#";
    if (/^(https?:|mailto:|#|\/|\.\/|\.\.\/)/i.test(value)) return value;
    if (!/^[a-z][a-z0-9+.-]*:/i.test(value)) return value;
    return "#";
  }

  function inlineMarkdown(text) {
    if (!text) return "";
    const slots = [];
    const stash = (html) => {
      slots.push(html);
      return `\u0001${slots.length - 1}\u0001`;
    };
    let s = String(text);

    // 行内代码（先抽走，避免里面的 * _ $ 被当成标记）
    s = s.replace(/(`+)([^\n]*?)\1/g, (_m, _ticks, code) => stash(`<code>${esc(code.trim())}</code>`));
    // 数学：$$...$$ / \(...\) / \[...\] / $...$
    s = s.replace(/\$\$([^$\n]+?)\$\$/g, (_m, tex) => stash(renderMath(tex, true)));
    s = s.replace(/\\\[([\s\S]+?)\\\]/g, (_m, tex) => stash(renderMath(tex, true)));
    s = s.replace(/\\\(([\s\S]+?)\\\)/g, (_m, tex) => stash(renderMath(tex, false)));
    s = s.replace(/(?<!\\)\$(?!\s)([^$\n]+?)(?<!\s)(?<!\\)\$/g, (_m, tex) => stash(renderMath(tex, false)));

    s = esc(s);

    // 图片与链接（只认简单形式；标题、引用式链接交给正文显示）
    s = s.replace(/!\[([^\]]*)\]\(([^)\s]+)\)/g, (_m, alt, url) => {
      return `<img src="${escAttr(safeUrl(url))}" alt="${escAttr(alt)}" loading="lazy">`;
    });
    s = s.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (_m, label, url) => {
      const href = safeUrl(url);
      const external = /^https?:/i.test(href);
      return `<a href="${escAttr(href)}"${external ? ' target="_blank" rel="noreferrer"' : ""}>${label}</a>`;
    });

    // 强调
    s = s.replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>");
    s = s.replace(/__([^_]+)__/g, "<strong>$1</strong>");
    s = s.replace(/(?<!\*)\*([^*\n]+)\*(?!\*)/g, "<em>$1</em>");
    s = s.replace(/(?<!_)_([^_\n]+)_(?!_)/g, "<em>$1</em>");
    s = s.replace(/~~([^~]+)~~/g, "<del>$1</del>");

    return s.replace(/\u0001(\d+)\u0001/g, (_m, index) => slots[Number(index)] ?? "");
  }

  function isTableSeparator(line) {
    return /^\s*\|?\s*:?-{3,}:?\s*(\|\s*:?-{3,}:?\s*)+\|?\s*$/.test(line);
  }

  function splitTableRow(line) {
    let row = String(line).trim();
    if (row.startsWith("|")) row = row.slice(1);
    if (row.endsWith("|")) row = row.slice(0, -1);
    return row.split("|").map((cell) => cell.trim());
  }

  function renderCodeBlock(code, lang) {
    const label = lang || "code";
    return [
      '<div class="md-code-block">',
      '<div class="md-code-bar">',
      `<span>${esc(label)}</span><span class="md-grow"></span>`,
      '<button type="button" data-md-copy-code>复制</button>',
      "</div>",
      `<pre><code>${esc(code)}</code></pre>`,
      "</div>",
    ].join("");
  }

  function renderList(lines, start) {
    const first = lines[start].match(/^(\s*)([-*+]|\d+[.)])\s+(.*)$/);
    const baseIndent = first[1].length;
    const ordered = /\d/.test(first[2]);
    const tag = ordered ? "ol" : "ul";
    let html = `<${tag}>`;
    let i = start;

    while (i < lines.length) {
      const line = lines[i];
      const match = line.match(/^(\s*)([-*+]|\d+[.)])\s+(.*)$/);
      if (!match) break;
      const indent = match[1].length;
      if (indent < baseIndent) break;
      if (indent > baseIndent) break;
      const itemOrdered = /\d/.test(match[2]);
      if (itemOrdered !== ordered) break;

      let content = match[3];
      const task = content.match(/^\[([ xX])\]\s+(.*)$/);
      if (task) {
        content = `<input type="checkbox" disabled${task[1].toLowerCase() === "x" ? " checked" : ""}> ${inlineMarkdown(task[2])}`;
      } else {
        content = inlineMarkdown(content);
      }
      html += `<li>${content}`;
      i += 1;

      // 续行 / 嵌套列表
      while (i < lines.length) {
        const current = lines[i];
        if (/^\s*$/.test(current)) break;
        const nested = current.match(/^(\s*)([-*+]|\d+[.)])\s+(.*)$/);
        if (nested && nested[1].length > baseIndent) {
          const sub = renderList(lines, i);
          html += sub.html;
          i = sub.next;
          continue;
        }
        if (nested) break;
        if (/^\s{2,}\S/.test(current)) {
          html += ` ${inlineMarkdown(current.trim())}`;
          i += 1;
          continue;
        }
        break;
      }
      html += "</li>";

      const next = lines[i] && lines[i].match(/^(\s*)([-*+]|\d+[.)])\s+/);
      if (!next) break;
      if (next[1].length !== baseIndent) break;
      if (/\d/.test(next[2]) !== ordered) break;
    }

    html += `</${tag}>`;
    return { html, next: i };
  }

  function markdownToHtml(source) {
    const text = String(source == null ? "" : source).replace(/\r\n?/g, "\n");
    const lines = text.split("\n");
    const out = [];
    let i = 0;

    while (i < lines.length) {
      const line = lines[i];
      if (/^\s*$/.test(line)) {
        i += 1;
        continue;
      }

      // 围栏代码
      const fence = line.match(/^\s*```([^\s`]*)\s*$/);
      if (fence) {
        const lang = fence[1] || "";
        const buffer = [];
        i += 1;
        while (i < lines.length && !/^\s*```\s*$/.test(lines[i])) {
          buffer.push(lines[i]);
          i += 1;
        }
        if (i < lines.length) i += 1;
        out.push(renderCodeBlock(buffer.join("\n"), lang));
        continue;
      }

      // 块级公式
      const oneLineMath = line.match(/^\s*\$\$(.+?)\$\$\s*$/);
      if (oneLineMath) {
        out.push(`<div class="katex-display">${renderMath(oneLineMath[1], true)}</div>`);
        i += 1;
        continue;
      }
      if (/^\s*\$\$\s*$/.test(line)) {
        const buffer = [];
        i += 1;
        while (i < lines.length && !/^\s*\$\$\s*$/.test(lines[i])) {
          buffer.push(lines[i]);
          i += 1;
        }
        if (i < lines.length) i += 1;
        out.push(`<div class="katex-display">${renderMath(buffer.join("\n"), true)}</div>`);
        continue;
      }

      // 标题
      const heading = line.match(/^(#{1,6})\s+(.*)$/);
      if (heading) {
        const level = heading[1].length;
        out.push(`<h${level}>${inlineMarkdown(heading[2].trim())}</h${level}>`);
        i += 1;
        continue;
      }

      // 分隔线
      if (/^\s{0,3}((\*\s*){3,}|(-\s*){3,}|(_\s*){3,})$/.test(line)) {
        out.push("<hr>");
        i += 1;
        continue;
      }

      // 引用
      if (/^\s{0,3}>/.test(line)) {
        const buffer = [];
        while (i < lines.length && /^\s{0,3}>/.test(lines[i])) {
          buffer.push(lines[i].replace(/^\s{0,3}>\s?/, ""));
          i += 1;
        }
        out.push(`<blockquote>${markdownToHtml(buffer.join("\n"))}</blockquote>`);
        continue;
      }

      // 表格
      if (line.includes("|") && i + 1 < lines.length && isTableSeparator(lines[i + 1])) {
        const headers = splitTableRow(line);
        const aligns = splitTableRow(lines[i + 1]).map((cell) => {
          const left = cell.startsWith(":");
          const right = cell.endsWith(":");
          if (left && right) return "center";
          if (right) return "right";
          if (left) return "left";
          return "";
        });
        i += 2;
        const rows = [];
        while (i < lines.length && lines[i].includes("|") && !/^\s*$/.test(lines[i])) {
          rows.push(splitTableRow(lines[i]));
          i += 1;
        }
        const thead = headers.map((cell, index) => `<th${aligns[index] ? ` style="text-align:${aligns[index]}"` : ""}>${inlineMarkdown(cell)}</th>`).join("");
        const tbody = rows.map((row) => `<tr>${headers.map((_h, index) => `<td${aligns[index] ? ` style="text-align:${aligns[index]}"` : ""}>${inlineMarkdown(row[index] ?? "")}</td>`).join("")}</tr>`).join("");
        out.push(`<table><thead><tr>${thead}</tr></thead><tbody>${tbody}</tbody></table>`);
        continue;
      }

      // 列表
      if (/^\s{0,3}([-*+]|\d+[.)])\s+/.test(line)) {
        const list = renderList(lines, i);
        out.push(list.html);
        i = list.next;
        continue;
      }

      // 段落
      const buffer = [];
      while (i < lines.length) {
        const current = lines[i];
        if (/^\s*$/.test(current)) break;
        if (/^\s*```/.test(current) || /^\s*\$\$/.test(current)) break;
        if (/^#{1,6}\s+/.test(current)) break;
        if (/^\s{0,3}>/.test(current)) break;
        if (/^(\s*)([-*+]|\d+[.)])\s+/.test(current) && buffer.length > 0) break;
        if (current.includes("|") && i + 1 < lines.length && isTableSeparator(lines[i + 1])) break;
        buffer.push(current.trim());
        i += 1;
      }
      if (buffer.length > 0) out.push(`<p>${inlineMarkdown(buffer.join("\n"))}</p>`);
      else i += 1;
    }

    return out.join("\n");
  }

  function renderMarkdownInto(element, source) {
    if (!element) return;
    element.innerHTML = markdownToHtml(source);
  }

  /**
   * 给 Next 打包产物里的「详情」消息气泡用。
   *
   * 原应用把 e.text 直接当纯文本渲染，所以 $$...$$ 会原样显示。我们不去改 React
   * 的文本节点（会被它自己的调和冲掉），而是把渲染函数挂到 window，让 chunk 里
   * 的消息气泡改成 dangerouslySetInnerHTML 调它 —— React 仍然拥有那个 div，安全。
   */
  const detailMdCache = new Map();
  window.__DSH_RENDER_MD__ = (source) => {
    const key = String(source == null ? "" : source);
    if (!detailMdCache.has(key)) {
      if (detailMdCache.size > 80) detailMdCache.clear();
      detailMdCache.set(key, markdownToHtml(key));
    }
    return detailMdCache.get(key);
  };

  // ------------------------------------------------------------------
  // 画布数据
  // ------------------------------------------------------------------
  function currentCanvasId() {
    // 两种地址都支持：
    //   /canvas/<id>            直接打开
    //   /canvas/?id=<id>        列表页卡片实际使用的链接
    const match = location.pathname.match(/\/canvas\/([^/?#]+)/);
    if (match) return decodeURIComponent(match[1]);
    const id = new URLSearchParams(location.search).get("id");
    return id ? decodeURIComponent(id) : null;
  }

  function buildParentMap(nodes, edges) {
    const parent = new Map();
    for (const edge of edges || []) {
      if (edge.role === "main" && edge.targetId && edge.sourceId) parent.set(edge.targetId, edge.sourceId);
    }
    for (const node of nodes || []) {
      if (!parent.has(node.id) && node.parentNodeId) parent.set(node.id, node.parentNodeId);
    }
    return parent;
  }

  function buildEffectiveMap() {
    state.effective.clear();
    for (const node of state.nodes) {
      let cursor = node;
      let guard = 0;
      while (cursor && guard < 300) {
        if (cursor.instructionPath) {
          state.effective.set(node.id, {
            name: cursor.instructionPath,
            sourceNodeId: cursor.id,
            sourceTitle: cursor.title || "（未命名节点）",
            inherited: cursor.id !== node.id,
          });
          break;
        }
        cursor = state.nodeMap.get(state.parentMap.get(cursor.id));
        guard += 1;
      }
    }
  }

  async function loadDigest(force = false) {
    if (!state.canvasId) return null;
    if (state.digest && !force) return state.digest;
    try {
      const data = await api(`/api/canvases/${encodeURIComponent(state.canvasId)}/digest`);
      state.digest = data;
      state.canvasName = data.name || state.canvasName || "";
      state.digestError = null;
      state.nodes = Array.isArray(data.nodes) ? data.nodes : [];
      state.edges = Array.isArray(data.edges) ? data.edges : [];
      state.nodeMap = new Map(state.nodes.map((node) => [node.id, node]));
      state.parentMap = buildParentMap(state.nodes, state.edges);
      buildEffectiveMap();
      return data;
    } catch (error) {
      state.digestError = error.message;
      state.digest = null;
      state.nodes = [];
      state.edges = [];
      state.nodeMap = new Map();
      state.parentMap = new Map();
      state.effective.clear();
      return null;
    }
  }

  function orderedNodes() {
    const children = new Map();
    const roots = [];
    for (const node of state.nodes) {
      const parentId = state.parentMap.get(node.id);
      if (parentId && state.nodeMap.has(parentId)) {
        const list = children.get(parentId) || [];
        list.push(node);
        children.set(parentId, list);
      } else {
        roots.push(node);
      }
    }
    const output = [];
    const seen = new Set();
    const walk = (node, depth) => {
      if (seen.has(node.id)) return;
      seen.add(node.id);
      output.push({ node, depth });
      for (const child of children.get(node.id) || []) walk(child, depth + 1);
    };
    for (const node of roots) walk(node, 0);
    for (const node of state.nodes) if (!seen.has(node.id)) walk(node, 0);
    return output;
  }

  function nodeLabel(node) {
    return (node && (node.title || "").trim()) || "（未命名节点）";
  }

  function pickDefaultNode() {
    if (state.selectedNodeId && state.nodeMap.has(state.selectedNodeId)) return state.selectedNodeId;
    const withAnswer = state.nodes
      .filter((node) => node.lastAnswerMd)
      .sort((a, b) => String(b.lastAnswerAt || "").localeCompare(String(a.lastAnswerAt || "")))[0];
    state.selectedNodeId = (withAnswer || state.nodes[0] || {}).id || null;
    return state.selectedNodeId;
  }

  function effectiveForNode(nodeId) {
    return state.effective.get(nodeId) || null;
  }

  function canvasName() {
    if (state.canvasName) return state.canvasName;
    if (state.canvasId) return state.canvasId;
    return "画布";
  }

  // ------------------------------------------------------------------
  // 节点卡片上的「规范」入口
  //
  // 不能放卡片右上角：那里是原有的「删除该节点」垃圾桶（hover 时出现），
  // 角标会被它整个盖住。改挂到卡片底部操作栏，和「详情 / 分支 / 归档」并列。
  // ------------------------------------------------------------------
  function syncNodeBadges() {
    if (!state.canvasId) return;
    const nodeEls = document.querySelectorAll(".react-flow__node[data-id]");
    for (const el of nodeEls) {
      const nodeId = el.getAttribute("data-id");
      const node = state.nodeMap.get(nodeId);
      if (!node) continue;

      // 清掉旧版挂在右上角的角标（0.3.0 初版的位置）
      el.querySelectorAll(":scope > .dsh-node-badge").forEach((old) => old.remove());

      // 底部操作栏：找到「详情」按钮，再把「规范」插到它前面
      const detailButton = [...el.querySelectorAll("button")].find((button) => button.textContent.trim() === "详情");
      if (!detailButton || !detailButton.parentElement) continue;
      const group = detailButton.parentElement;

      const own = node.instructionPath;
      const effective = effectiveForNode(nodeId);
      const signature = own ? `own:${own}` : effective ? `inherit:${effective.name}:${effective.sourceNodeId}` : "none";

      let action = group.querySelector(":scope > .dsh-node-spec");
      if (!action) {
        action = document.createElement("button");
        action.type = "button";
        action.className = "dsh-node-spec nodrag nopan";
        action.setAttribute("data-dsh-node-spec", nodeId);
        action.addEventListener("pointerdown", (event) => event.stopPropagation());
        action.addEventListener("mousedown", (event) => event.stopPropagation());
        action.addEventListener("click", (event) => {
          event.preventDefault();
          event.stopPropagation();
          openDrawer("rules", nodeId);
        });
        group.insertBefore(action, detailButton);
      }
      if (action.dataset.signature === signature) continue;
      action.dataset.signature = signature;
      if (own) {
        action.className = "dsh-node-spec nodrag nopan md-own";
        action.textContent = `规范·${own}`;
        action.title = `本节点选择规范：${own}（点击更换）`;
      } else if (effective) {
        action.className = "dsh-node-spec nodrag nopan md-inherited";
        action.textContent = `规范↳${effective.name}`;
        action.title = `继承自「${effective.sourceTitle}」：${effective.name}（点击更换）`;
      } else {
        action.className = "dsh-node-spec nodrag nopan md-none";
        action.textContent = "＋ 规范";
        action.title = "给这个节点选择回答规范（NODE.md）";
      }
    }
  }

  function observeCanvasNodes() {
    if (canvasObserver) return;
    canvasObserver = new MutationObserver(debounce(syncNodeBadges, 220));
    canvasObserver.observe(document.body, { childList: true, subtree: true });
  }

  /**
   * 画布列表 → 画布页是 Next 的客户端路由，整页脚本不会重新执行。
   * 监听地址变化，在同一个 document 里重新绑定当前画布并补上入口。
   */
  function watchLocation() {
    const nextId = currentCanvasId();
    if (nextId === state.canvasId) return;

    state.canvasId = nextId;
    state.canvasName = "";
    state.digest = null;
    state.digestError = null;
    state.nodes = [];
    state.edges = [];
    state.nodeMap = new Map();
    state.parentMap = new Map();
    state.effective.clear();
    state.selectedNodeId = null;
    state.ruleInfo = null;
    state.ruleError = null;
    state.conv = null;
    state.convError = null;

    // 旧画布卡片上的按钮由 React 卸载；这里清一下残留，避免新页面短暂串台
    document.querySelectorAll(".dsh-node-spec").forEach((button) => button.remove());

    if (!nextId && state.open && (state.tab === "rules" || state.tab === "conv")) state.tab = "docs";
    renderTabs();
    if (state.open) renderActiveTab();

    if (nextId) {
      loadDigest().then(() => {
        pickDefaultNode();
        syncNodeBadges();
        if (state.open) renderActiveTab();
      });
    }
  }

  // ------------------------------------------------------------------
  // 页面外壳
  // ------------------------------------------------------------------
  function tabsForPage() {
    return state.canvasId
      ? [
          { id: "docs", label: "文档", icon: SVG.doc },
          { id: "rules", label: "规范", icon: SVG.rule },
          { id: "conv", label: "回答", icon: SVG.chat },
        ]
      : [{ id: "docs", label: "文档", icon: SVG.doc }];
  }

  function buildShell() {
    root.innerHTML = [      `<button id="dsh-md-launcher" type="button" title="打开 MD 阅读器（渲染 Markdown / 节点规范）">${SVG.book}<span>MD 阅读</span></button>`,
      '<div id="dsh-md-backdrop" data-md-close></div>',
      '<aside id="dsh-md-drawer" aria-label="MD 阅读器">',
      '  <div class="md-head">',
      '    <div class="md-brand">',
      `      <span class="md-brand-mark">${SVG.book}</span>`,
      '      <div><div class="md-brand-title">MD 阅读器</div><div class="md-brand-sub" id="md-brand-sub">渲染 Markdown · 节点规范</div></div>',
      "    </div>",
      '    <div class="md-head-actions">',
      `      <button class="md-icon-btn" type="button" data-md-close title="关闭">${SVG.close}</button>`,
      "    </div>",
      "  </div>",
      '  <div class="md-tabs" id="md-tabs"></div>',
      '  <div class="md-body" id="md-body"></div>',
      '  <div class="md-foot"><span id="md-status"></span><span class="md-grow"></span><span id="md-foot-hint">Esc 关闭</span></div>',
      "</aside>",
      '<div id="md-toast"></div>',
    ].join("");
    document.body.appendChild(root);

    root.querySelector("#dsh-md-launcher").addEventListener("click", () => openDrawer("docs"));
    root.addEventListener("click", onRootClick);
    root.addEventListener("change", onRootChange);
    root.addEventListener("input", onRootInput);
    root.addEventListener("keydown", (event) => {
      if (event.key === "Escape" && state.open) closeDrawer();
    });
  }

  function renderTabs() {
    const tabs = tabsForPage();
    if (!tabs.some((tab) => tab.id === state.tab)) state.tab = "docs";
    const html = tabs.map((tab) => {
      const active = tab.id === state.tab ? " md-active" : "";
      let count = "";
      if (tab.id === "docs" && state.files) count = `<span class="md-tab-count">${state.files.length}</span>`;
      return `<button type="button" class="md-tab${active}" data-md-tab="${tab.id}">${tab.label}${count}</button>`;
    }).join("");
    root.querySelector("#md-tabs").innerHTML = html;
    root.querySelector("#md-brand-sub").textContent = state.canvasId
      ? `${canvasName()} · 节点规范 / 回答回放`
      : "渲染 Markdown · 规范库浏览";
  }

  function openDrawer(tab, nodeId) {
    state.open = true;
    root.classList.add("md-open");
    if (nodeId) state.selectedNodeId = nodeId;
    if (tab) state.tab = tab;
    renderTabs();
    renderActiveTab();
    if (state.canvasId) {
      loadDigest().then(() => {
        pickDefaultNode();
        syncNodeBadges();
        if (state.tab === "rules") renderActiveTab();
        if (state.tab === "conv") renderActiveTab();
      });
    }
  }

  function closeDrawer() {
    state.open = false;
    root.classList.remove("md-open");
  }

  function switchTab(tab) {
    state.tab = tab;
    renderTabs();
    renderActiveTab();
  }

  function renderActiveTab() {
    if (state.tab === "docs") renderDocs();
    else if (state.tab === "rules") renderRules();
    else renderConversation();
  }

  // ------------------------------------------------------------------
  // 文档 / 规范库
  // ------------------------------------------------------------------
  async function loadFiles(force = false) {
    if (state.files && !force) return state.files;
    try {
      const data = await api("/api/instructions");
      state.files = Array.isArray(data.items) ? data.items : [];
      state.filesDir = data.dir || "";
      state.filesError = null;
      setStatus(`${state.files.length} 个规范文件`);
    } catch (error) {
      state.files = [];
      state.filesError = error.message;
      setStatus("规范库读取失败");
    }
    return state.files;
  }

  function fileMatches(file, query) {
    if (!query) return true;
    const q = query.toLowerCase();
    return `${file.name} ${file.title}`.toLowerCase().includes(q);
  }

  /** 下拉选项：标题里已经带文件名时不再重复追加 */
  function fileOptionLabel(file) {
    const title = String(file.title || file.name);
    return title.includes(file.name) ? title : `${title}（${file.name}）`;
  }

  function fileListHtml() {
    const files = (state.files || []).filter((file) => fileMatches(file, state.fileQuery));
    if (!files.length) {
      if (state.filesError) return `<div class="md-empty">规范库读取失败：<b>${esc(state.filesError)}</b></div>`;
      if (state.fileQuery) return `<div class="md-empty">没有匹配 <b>${esc(state.fileQuery)}</b> 的文件</div>`;
      return '<div class="md-empty">规范库还是空的。<br>点上方「导入 .md」，把 <b>TUTOR.md</b> 之类的规范放进来。</div>';
    }
    return `<div class="md-file-list">${files.map((file) => `
      <button type="button" class="md-file" data-md-open-file="${escAttr(file.name)}">
        <span class="md-file-icon">${SVG.doc}</span>
        <span class="md-file-main">
          <span class="md-file-title">${esc(file.title || file.name)}</span>
          <span class="md-file-sub">${esc(file.name)} · ${fmtSize(file.size)} · ${fmtTime(file.updatedAt)}</span>
        </span>
        ${file.builtin ? '<span class="md-file-flag">内置</span>' : ""}
      </button>`).join("")}</div>`;
  }

  function renderDocs() {
    const body = root.querySelector("#md-body");
    if (state.currentFile) {
      const file = state.currentFile;
      const content = state.currentFileContent || "";
      body.innerHTML = `
        <div class="md-panel">
          <div class="md-doc-head">
            <button class="md-btn" type="button" data-md-back>${SVG.back}返回</button>
            <div class="md-doc-title"><b>${esc(file.title || file.name)}</b><span>${file.local ? "本地文件 · " : ""}${esc(file.name)} · ${fmtSize(file.size)}</span></div>
            <button class="md-btn" type="button" data-md-copy-doc>${SVG.copy}复制</button>
            <button class="md-btn" type="button" data-md-download>下载</button>
          </div>
          <article class="md-rendered" id="md-doc-content">${markdownToHtml(content)}</article>
        </div>`;
      setStatus(`${content.length} 字 · ${file.name}`);
      return;
    }

    body.innerHTML = `
      <div class="md-panel">
        <div class="md-toolbar">
          <input class="md-input" id="md-file-search" type="search" placeholder="搜索规范文件…" value="${escAttr(state.fileQuery)}">
          <button class="md-btn" type="button" data-md-refresh-files title="刷新">${SVG.refresh}</button>
          <button class="md-btn" type="button" data-md-open-local>打开 .md</button>
          <button class="md-btn md-primary" type="button" data-md-import>${SVG.plus}导入 .md</button>
        </div>
        <div class="md-dir" title="${escAttr(state.filesDir)}"><span>目录</span><code>${esc(state.filesDir || "读取中…")}</code><button class="md-btn" type="button" data-md-copy-dir>复制</button></div>
        <div class="md-hint" style="margin-bottom:10px">规范文件放在这个目录里，节点就可以选择它。点击文件即可渲染阅读；只想临时看一个本地 .md 用「打开 .md」。</div>
        <div id="md-file-list">${fileListHtml()}</div>
        <input type="file" id="md-file-input" accept=".md,text/markdown" hidden>
        <input type="file" id="md-open-input" accept=".md,text/markdown" hidden>
      </div>`;
    setStatus(state.files ? `${state.files.length} 个规范文件` : "读取规范库…");
    if (!state.files) {
      loadFiles().then(() => {
        if (state.open && state.tab === "docs" && !state.currentFile) renderDocs();
      });
    }
  }

  async function openFile(name) {
    if (!name) return;
    setStatus(`读取 ${name}…`);
    try {
      const file = await api(`/api/instructions/read?name=${encodeURIComponent(name)}`);
      state.currentFile = file;
      state.currentFileContent = file.content || "";
      state.tab = "docs";
      renderTabs();
      renderDocs();
    } catch (error) {
      toast(error.message, "error");
    }
  }

  /** 临时打开任意本地 .md（不写入规范库，只渲染阅读） */
  async function openLocalFile(file) {
    if (!file) return;
    if (!/\.md$/i.test(file.name)) {
      toast("只支持 .md 文件", "error");
      return;
    }
    const text = await file.text();
    const heading = text.match(/^\s*#\s+(.+?)\s*$/m);
    state.currentFile = {
      name: file.name,
      title: heading ? heading[1].trim() : file.name.replace(/\.md$/i, ""),
      size: file.size,
      chars: text.length,
      updatedAt: new Date().toISOString(),
      builtin: false,
      local: true,
    };
    state.currentFileContent = text;
    state.tab = "docs";
    renderTabs();
    renderDocs();
    toast(`已打开 ${file.name}（仅阅读，未写入规范库）`);
  }

  async function importFile(file) {
    if (!file) return;
    if (!/\.md$/i.test(file.name)) {
      toast("只支持 .md 文件", "error");
      return;
    }
    const text = await file.text();
    const save = async (overwrite) => {
      await api("/api/instructions", {
        method: "POST",
        body: { name: file.name, content: text, overwrite },
      });
    };
    try {
      await save(false);
    } catch (error) {
      if (error.data && error.data.details && error.data.details.exists) {
        if (!window.confirm(`规范文件「${file.name}」已存在，覆盖它？`)) return;
        try {
          await save(true);
        } catch (err) {
          toast(err.message, "error");
          return;
        }
      } else {
        toast(error.message, "error");
        return;
      }
    }
    state.files = null;
    await loadFiles(true);
    toast(`已导入 ${file.name}`);
    await openFile(file.name);
    renderTabs();
  }

  // ------------------------------------------------------------------
  // 节点规范
  // ------------------------------------------------------------------
  function nodeRowsHtml() {
    const rows = orderedNodes();
    if (!rows.length) {
      return `<div class="md-empty">这张画布还没有节点。${state.digestError ? `<br><b>${esc(state.digestError)}</b>` : ""}</div>`;
    }
    return `<div class="md-node-list">${rows.map(({ node, depth }) => {
      const own = node.instructionPath;
      const effective = effectiveForNode(node.id);
      const selected = node.id === state.selectedNodeId ? " md-selected" : "";
      const badge = own
        ? `<span class="md-pill md-pill-accent">${esc(truncate(own, 18))}</span>`
        : effective
          ? `<span class="md-pill md-pill-green">↳ ${esc(truncate(effective.name, 16))}</span>`
          : '<span class="md-pill">未设置</span>';
      return `<button type="button" class="md-node-row${selected}" data-md-select-node="${escAttr(node.id)}">
        <span class="md-node-branch">${depth ? "└" : "•"}</span>
        <span class="md-node-name" style="padding-left:${depth * 10}px">${esc(nodeLabel(node))}</span>
        ${badge}
      </button>`;
    }).join("")}</div>`;
  }

  function ruleDetailHtml() {
    const node = state.nodeMap.get(state.selectedNodeId);
    if (!node) return '<div class="md-empty">先在上面选择一个节点。</div>';
    if (state.ruleLoading) return '<div class="md-empty">读取节点规范…</div>';
    if (state.ruleError) return `<div class="md-empty">读取失败：<b>${esc(state.ruleError)}</b></div>`;
    const info = state.ruleInfo;
    const effective = info && info.effective;
    const own = node.instructionPath || "";
    const files = state.files || [];
    const options = [
      `<option value=""${own ? "" : " selected"}>（不使用自己的规范，继承上游）</option>`,
      ...files.map((file) => `<option value="${escAttr(file.name)}"${own === file.name ? " selected" : ""}>${esc(fileOptionLabel(file))}</option>`),
    ].join("");

    let effectiveLine = '<span class="md-pill">未设置</span>';
    if (effective) {
      if (effective.missing) {
        effectiveLine = `<span class="md-pill md-pill-amber">${esc(effective.name)}（文件缺失）</span>`;
      } else {
        effectiveLine = `<span class="md-pill md-pill-green">${esc(effective.name)}</span>
          <span class="md-hint">${effective.inherited ? `继承自「${esc(effective.sourceTitle)}」` : "本节点直接选择"} · ${effective.chars} 字</span>`;
      }
    }

    const chain = (info && info.chain ? info.chain : []).map((item, index) => {
      const name = item.instruction ? `<span class="md-pill md-pill-accent">${esc(item.instruction)}</span>` : '<span class="md-hint">—</span>';
      return `${index ? '<span class="md-chain-arrow">→</span>' : ""}<span class="md-chain-item${item.isCurrent ? " md-current" : ""}">${esc(truncate(item.title, 14))} ${name}</span>`;
    }).join("");

    return `
      <div class="md-card">
        <div class="md-detail-title">${SVG.rule}<span>${esc(nodeLabel(node))}</span></div>
        <div class="md-kv"><span class="md-k">生效规范</span><span class="md-v">${effectiveLine}</span></div>
        <div class="md-kv"><span class="md-k">规范链</span><span class="md-v"><div class="md-chain">${chain || '<span class="md-hint">无上游</span>'}</div></span></div>
        <div class="md-rule-form">
          <select class="md-select" id="md-rule-select" aria-label="选择节点规范">${options}</select>
          <button class="md-btn md-primary" type="button" data-md-save-rule>保存</button>
        </div>
        <div class="md-rule-actions">
          <button class="md-btn" type="button" data-md-clear-rule>清除本节点选择</button>
          ${effective && !effective.missing ? `<button class="md-btn" type="button" data-md-preview-rule data-file="${escAttr(effective.name)}">查看规范正文</button>` : ""}
          <button class="md-btn" type="button" data-md-goto-docs>规范库</button>
        </div>
        ${files.length === 0 ? '<div class="md-hint" style="margin-top:8px">规范库为空。去「文档」标签导入 TUTOR.md 等文件。</div>' : ""}
        ${effective && !effective.missing ? `<details class="md-preview"><summary>规范内容预览</summary><article class="md-rendered" id="md-rule-preview">读取中…</article></details>` : ""}
      </div>`;
  }

  function renderRules() {
    const body = root.querySelector("#md-body");
    if (!state.canvasId) {
      body.innerHTML = '<div class="md-empty">打开任意一张画布后，才能给节点选择规范。</div>';
      return;
    }
    body.innerHTML = `
      <div class="md-panel">
        <div class="md-canvas-line">${SVG.rule}<span>画布：<b>${esc(canvasName())}</b></span><span class="md-grow"></span><span class="md-hint">点击节点设置</span></div>
        ${nodeRowsHtml()}
        <div id="md-rule-detail">${ruleDetailHtml()}</div>
        <div class="md-hint" style="margin-top:10px">规则：本节点选择的规范优先；没有选择时，沿主根链向上找最近一个。子节点选别的规范即可覆盖根节点，清除后重新继承。</div>
      </div>`;

    if (!state.files) loadFiles().then(() => { if (state.tab === "rules") renderActiveTab(); });
    if (!state.digest) {
      loadDigest().then(() => {
        pickDefaultNode();
        if (state.tab === "rules") renderActiveTab();
        syncNodeBadges();
      });
    } else {
      pickDefaultNode();
      loadRuleInfo(state.selectedNodeId);
    }
    setStatus(state.files ? `${state.files.length} 个规范文件` : "读取规范库…");
  }

  async function loadRuleInfo(nodeId) {
    if (!nodeId) return;
    state.ruleLoading = true;
    state.ruleError = null;
    state.rulePreview = null;
    const token = nodeId;
    const detail = root.querySelector("#md-rule-detail");
    if (detail) detail.innerHTML = ruleDetailHtml();
    try {
      const info = await api(`/api/nodes/${encodeURIComponent(nodeId)}/instruction`);
      if (state.selectedNodeId !== token) return;
      state.ruleInfo = info;
      state.ruleLoading = false;
      const detail2 = root.querySelector("#md-rule-detail");
      if (detail2) detail2.innerHTML = ruleDetailHtml();
      const effective = info && info.effective;
      if (effective && !effective.missing) {
        api(`/api/instructions/read?name=${encodeURIComponent(effective.name)}`).then((file) => {
          const preview = root.querySelector("#md-rule-preview");
          if (preview) preview.innerHTML = markdownToHtml(file.content);
        }).catch(() => {});
      }
    } catch (error) {
      if (state.selectedNodeId !== token) return;
      state.ruleError = error.message;
      state.ruleLoading = false;
      const detail2 = root.querySelector("#md-rule-detail");
      if (detail2) detail2.innerHTML = ruleDetailHtml();
    }
  }

  async function saveNodeRule(name) {
    const nodeId = state.selectedNodeId;
    if (!nodeId || state.busy) return;
    state.busy = true;
    setStatus("保存中…");
    try {
      const result = await api(`/api/nodes/${encodeURIComponent(nodeId)}/instruction`, {
        method: "POST",
        body: { name: name || "" },
      });
      const node = state.nodeMap.get(nodeId);
      if (node) node.instructionPath = result.node ? result.node.instructionPath : name || null;
      buildEffectiveMap();
      syncNodeBadges();
      state.ruleInfo = result.instruction || null;
      state.ruleLoading = false;
      toast(name ? `已选择规范：${name}` : "已清除本节点规范，改为继承上游");
      const list = root.querySelector(".md-node-list");
      if (list) list.outerHTML = nodeRowsHtml();
      const detail = root.querySelector("#md-rule-detail");
      if (detail) detail.innerHTML = ruleDetailHtml();
      const effective = state.ruleInfo && state.ruleInfo.effective;
      if (effective && !effective.missing) {
        api(`/api/instructions/read?name=${encodeURIComponent(effective.name)}`).then((file) => {
          const preview = root.querySelector("#md-rule-preview");
          if (preview) preview.innerHTML = markdownToHtml(file.content);
        }).catch(() => {});
      }
    } catch (error) {
      toast(error.message, "error");
    } finally {
      state.busy = false;
      setStatus("");
    }
  }

  // ------------------------------------------------------------------
  // 回答回放
  // ------------------------------------------------------------------
  async function loadConversation(force = false) {
    const nodeId = state.selectedNodeId;
    if (!nodeId) return;
    if (state.conv && state.convNodeId === nodeId && !force) return;
    state.convLoading = true;
    state.convError = null;
    state.convNodeId = nodeId;
    const body = root.querySelector("#md-conv-body");
    if (body) body.innerHTML = '<div class="md-empty">读取会话…</div>';
    try {
      const data = await api(`/api/nodes/${encodeURIComponent(nodeId)}/conversation`);
      if (state.selectedNodeId !== nodeId) return;
      state.conv = data;
      state.convLoading = false;
      renderConversationBody();
    } catch (error) {
      if (state.selectedNodeId !== nodeId) return;
      state.convError = error.message;
      state.convLoading = false;
      renderConversationBody();
    }
  }

  function renderConversation() {
    const body = root.querySelector("#md-body");
    if (!state.canvasId) {
      body.innerHTML = '<div class="md-empty">打开任意一张画布后，才能回放节点上的回答。</div>';
      return;
    }
    const rows = orderedNodes();
    const options = rows.map(({ node, depth }) => `<option value="${escAttr(node.id)}"${node.id === state.selectedNodeId ? " selected" : ""}>${"\u00a0\u00a0".repeat(depth)}${esc(nodeLabel(node))}</option>`).join("");
    body.innerHTML = `
      <div class="md-panel">
        <div class="md-conv-head">
          <select class="md-select" id="md-conv-node" aria-label="选择节点">${options}</select>
          <button class="md-btn" type="button" data-md-refresh-conv title="刷新">${SVG.refresh}</button>
          <label class="md-switch"><input type="checkbox" id="md-only-assistant"${state.convOnlyAssistant ? " checked" : ""}>只看回答</label>
        </div>
        <div id="md-conv-body"></div>
      </div>`;
    if (!state.digest) {
      loadDigest().then(() => { pickDefaultNode(); if (state.tab === "conv") renderConversation(); });
      return;
    }
    pickDefaultNode();
    loadConversation(true);
    setStatus("回答回放");
  }

  function renderConversationBody() {
    const body = root.querySelector("#md-conv-body");
    if (!body) return;
    if (state.convLoading) {
      body.innerHTML = '<div class="md-empty">读取会话…</div>';
      return;
    }
    if (state.convError) {
      body.innerHTML = `<div class="md-empty">读取失败：<b>${esc(state.convError)}</b></div>`;
      return;
    }
    const node = state.nodeMap.get(state.selectedNodeId);
    if (!node) {
      body.innerHTML = '<div class="md-empty">先选择一个节点。</div>';
      return;
    }
    const snapshot = state.conv || {};
    const messages = Array.isArray(snapshot.messages) ? snapshot.messages : [];
    const filtered = messages.filter((message) => !state.convOnlyAssistant || message.role === "assistant");
    const instruction = snapshot.instruction && snapshot.instruction.effective;
    const head = [];
    if (instruction) head.push(`<div class="md-inline-note">本节点按 <b>${esc(instruction.name)}</b> 回答${instruction.inherited ? `（继承自「${esc(instruction.sourceTitle)}」）` : "（本节点选择）"}</div>`);
    if (snapshot.connected === false) head.push('<div class="md-inline-note">DSH 会话当前未载入内存；以下内容可能来自画布缓存。</div>');

    if (!filtered.length) {
      if (messages.length === 0 && node.lastAnswerMd) {
        // 会话未载入时的缓存兜底
        body.innerHTML = `${head.join("")}
          <div class="md-msg">
            <div class="md-msg-head"><span class="md-msg-role">Agent</span><span class="md-grow"></span><span>画布缓存</span><button type="button" data-md-copy-msg>复制</button></div>
            <div class="md-msg-body"><article class="md-rendered">${markdownToHtml(node.lastAnswerMd)}</article></div>
          </div>`;
        return;
      }
      body.innerHTML = `${head.join("")}<div class="md-empty">这个节点还没有可显示的回答。${state.convOnlyAssistant ? "取消「只看回答」可以查看用户提问。" : ""}</div>`;
      return;
    }

    body.innerHTML = head.join("") + filtered.map((message, index) => {
      const role = message.role === "assistant" ? "Agent" : "你";
      const cls = message.role === "assistant" ? "" : " md-user";
      return `<div class="md-msg${cls}">
        <div class="md-msg-head">
          <span class="md-msg-role">${role}</span>
          <span class="md-grow"></span>
          <span>${message.role === "assistant" ? `第 ${index + 1} 条回答 · ` : ""}${fmtTime(message.time)}</span>
          <button type="button" data-md-copy-msg data-msg-index="${index}">复制</button>
        </div>
        <div class="md-msg-body"><article class="md-rendered">${markdownToHtml(message.text)}</article></div>
      </div>`;
    }).join("");
    setStatus(`${filtered.length} 条消息`);
  }

  // ------------------------------------------------------------------
  // 事件
  // ------------------------------------------------------------------
  function onRootClick(event) {
    const close = event.target.closest("[data-md-close]");
    if (close) {
      closeDrawer();
      return;
    }
    const tab = event.target.closest("[data-md-tab]");
    if (tab) {
      switchTab(tab.getAttribute("data-md-tab"));
      return;
    }
    const open = event.target.closest("[data-md-open-file]");
    if (open) {
      openFile(open.getAttribute("data-md-open-file"));
      return;
    }
    if (event.target.closest("[data-md-back]")) {
      state.currentFile = null;
      state.currentFileContent = null;
      renderDocs();
      return;
    }
    if (event.target.closest("[data-md-copy-doc]")) {
      copyText(state.currentFileContent || "");
      return;
    }
    if (event.target.closest("[data-md-download]")) {
      const file = state.currentFile;
      if (!file) return;
      const blob = new Blob([state.currentFileContent || ""], { type: "text/markdown;charset=utf-8" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = file.name;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 3000);
      return;
    }
    if (event.target.closest("[data-md-refresh-files]")) {
      state.files = null;
      loadFiles(true).then(() => { renderTabs(); renderDocs(); });
      return;
    }
    if (event.target.closest("[data-md-import]")) {
      const input = root.querySelector("#md-file-input");
      if (input) input.click();
      return;
    }
    if (event.target.closest("[data-md-open-local]")) {
      const input = root.querySelector("#md-open-input");
      if (input) input.click();
      return;
    }
    if (event.target.closest("[data-md-copy-dir]")) {
      copyText(state.filesDir || "");
      return;
    }
    const selectNode = event.target.closest("[data-md-select-node]");
    if (selectNode) {
      state.selectedNodeId = selectNode.getAttribute("data-md-select-node");
      state.ruleInfo = null;
      state.ruleError = null;
      renderRules();
      syncNodeBadges();
      return;
    }
    if (event.target.closest("[data-md-save-rule]")) {
      const select = root.querySelector("#md-rule-select");
      saveNodeRule(select ? select.value : "");
      return;
    }
    if (event.target.closest("[data-md-clear-rule]")) {
      const select = root.querySelector("#md-rule-select");
      if (select) select.value = "";
      saveNodeRule("");
      return;
    }
    const preview = event.target.closest("[data-md-preview-rule]");
    if (preview) {
      const name = preview.getAttribute("data-file");
      if (name) {
        state.tab = "docs";
        renderTabs();
        openFile(name);
      }
      return;
    }
    if (event.target.closest("[data-md-goto-docs]")) {
      state.tab = "docs";
      renderTabs();
      renderDocs();
      return;
    }
    if (event.target.closest("[data-md-refresh-conv]")) {
      loadConversation(true);
      return;
    }
    const copyMessage = event.target.closest("[data-md-copy-msg]");
    if (copyMessage) {
      const article = copyMessage.closest(".md-msg")?.querySelector(".md-rendered");
      copyText(article ? article.innerText : "");
      return;
    }
    const copyCode = event.target.closest("[data-md-copy-code]");
    if (copyCode) {
      const code = copyCode.closest(".md-code-block")?.querySelector("code");
      copyText(code ? code.innerText : "");
      return;
    }
  }

  function onRootChange(event) {
    if (event.target.id === "md-file-input") {
      const file = event.target.files && event.target.files[0];
      event.target.value = "";
      importFile(file);
      return;
    }
    if (event.target.id === "md-open-input") {
      const file = event.target.files && event.target.files[0];
      event.target.value = "";
      openLocalFile(file);
      return;
    }
    if (event.target.id === "md-rule-select") {
      // 只更新选择，等用户点保存
      return;
    }
    if (event.target.id === "md-only-assistant") {
      state.convOnlyAssistant = event.target.checked;
      renderConversationBody();
      return;
    }
    if (event.target.id === "md-conv-node") {
      state.selectedNodeId = event.target.value;
      state.conv = null;
      state.ruleInfo = null;
      renderRulesBadgeOnly();
      loadConversation(true);
    }
  }

  function renderRulesBadgeOnly() {
    const detail = root.querySelector("#md-rule-detail");
    if (detail) {
      state.ruleLoading = true;
      detail.innerHTML = ruleDetailHtml();
      loadRuleInfo(state.selectedNodeId);
    }
  }

  function onRootInput(event) {
    if (event.target.id === "md-file-search") {
      state.fileQuery = event.target.value;
      const list = root.querySelector("#md-file-list");
      if (list) list.innerHTML = fileListHtml();
    }
  }

  // 点击节点卡片时同步“当前节点”，这样详情面板打开后可以直接看它的规范 / 回答
  function onDocumentClick(event) {
    if (!state.canvasId) return;
    const nodeEl = event.target.closest && event.target.closest(".react-flow__node[data-id]");
    if (!nodeEl) return;
    const nodeId = nodeEl.getAttribute("data-id");
    if (!nodeId || nodeId === state.selectedNodeId) return;
    state.selectedNodeId = nodeId;
    state.ruleInfo = null;
    state.conv = null;
    syncNodeBadges();
    if (state.open && state.tab === "rules") {
      state.ruleLoading = true;
      const detail = root.querySelector("#md-rule-detail");
      if (detail) detail.innerHTML = ruleDetailHtml();
      loadRuleInfo(nodeId);
    }
    if (state.open && state.tab === "conv") {
      state.conv = null;
      loadConversation(true);
    }
  }

  // ------------------------------------------------------------------
  // 启动
  // ------------------------------------------------------------------
  /**
   * Next 的水合有时会清掉 body 上后挂的兄弟节点（界面的 React 根被替换）。
   * 根被摘掉时把整棵阅读器重新挂回去；抽屉的展开状态保存在 shell 的 class 上，
   * 所以重挂之后仍然是打开的样子。
   */
  function ensureRootMounted() {
    if (!root.isConnected && document.body) document.body.appendChild(root);
  }

  function init() {
    if (!document.body) {
      setTimeout(init, 60);
      return;
    }
    if (document.getElementById("dsh-md-root")) return;
    state.canvasId = currentCanvasId();
    buildShell();
    renderTabs();
    ensureRootMounted();
    setInterval(() => {
      ensureRootMounted();
      watchLocation();
    }, 800);
    observeCanvasNodes();
    window.addEventListener("popstate", watchLocation);
    if (state.canvasId) {
      loadDigest().then(() => {
        pickDefaultNode();
        syncNodeBadges();
      });
    }
    document.addEventListener("click", onDocumentClick, true);
    // 详情面板里的代码块复制按钮不在 #dsh-md-root 内，单独接一次
    document.addEventListener("click", (event) => {
      const button = event.target.closest?.("[data-md-copy-code]");
      if (!button || button.closest("#dsh-md-root")) return;
      const code = button.closest(".md-code-block")?.querySelector("code");
      copyText(code ? code.innerText : "");
    });
    document.addEventListener("keydown", (event) => {
      if (event.key === "Escape" && state.open) closeDrawer();
    });
  }

  /**
   * 等 React 水合完成后再往 body / 节点卡片里挂东西。
   *
   * 早于水合插入兄弟节点或改卡片内容会触发 React #418（hydration text mismatch），
   * 虽然界面通常还能用，但会在控制台刷错误，也可能让 React 重渲染时把角标冲掉。
   * 500ms 对本地画布足够；即使个别机器更慢，MutationObserver 也会把角标补回来。
   */
  function scheduleInit() {
    setTimeout(init, 500);
  }

  if (document.readyState === "complete") scheduleInit();
  else window.addEventListener("load", scheduleInit, { once: true });
})();
