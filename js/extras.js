"use strict";
// Search filters, footnotes, Mermaid, embedded searches and bases, properties, bookmarks, tabs, panes, layouts, outline, slides, audio, clipper, vaults, and starting up.
// One of the page's scripts: they load in order (see index.html) and share one set of names.

/* ================= search filters: tag: path: file: line:( ) section:( ) task: [property] /regex/ -not OR ================= */
const Q_OPS = new Set(["tag", "path", "file", "line", "section", "task", "task-todo", "task-done", "content"]);
const Q_SCOPED = new Set(["line", "section", "task", "task-todo", "task-done"]);
function qRegex(src, flags){ try { return new RegExp(src, (flags || "").replace(/[gy]/g, "") + (flags?.includes("i") ? "" : "i")); } catch { return null; } }
function qClose(s, i){ let depth = 1, j = i; while (j < s.length && depth){ if (s[j] === "(") depth++; else if (s[j] === ")") depth--; j++; } return j; }
function qParse(src){
  const s = String(src || ""), groups = [[]]; let i = 0, m;
  const push = t => groups[groups.length - 1].push(t);
  while (i < s.length){
    if (/\s/.test(s[i])){ i++; continue; }
    let neg = false;
    if (s[i] === "-" && s[i + 1] && !/\s/.test(s[i + 1])){ neg = true; i++; }
    const rest = s.slice(i);
    if ((m = rest.match(/^([\w-]+):\(/)) && Q_OPS.has(m[1].toLowerCase())){
      const j = qClose(s, i + m[0].length);
      push({neg, op:m[1].toLowerCase(), sub:qParse(s.slice(i + m[0].length, j - 1))}); i = j; continue;
    }
    if ((m = rest.match(/^([\w-]+):(?:"([^"]*)"|\/((?:\\.|[^\/])+)\/([a-z]*)|(\S+))/)) && Q_OPS.has(m[1].toLowerCase())){
      const op = m[1].toLowerCase(), raw = m[2] ?? m[5] ?? "";
      const t = {neg, op, value:raw.toLowerCase(), re:m[3] !== undefined ? qRegex(m[3], m[4]) : null};
      if (Q_SCOPED.has(op)) t.sub = m[3] !== undefined ? [[{op:"regex", re:t.re}]] : qParse(m[2] !== undefined ? `"${m[2]}"` : raw);
      push(t); i += m[0].length; continue;
    }
    if ((m = rest.match(/^\[([^\]]*)\]/))){ push({neg, op:"prop", value:m[1]}); i += m[0].length; continue; }
    if ((m = rest.match(/^"([^"]*)"/))){ push({neg, op:"text", value:m[1].toLowerCase()}); i += m[0].length; continue; }
    if ((m = rest.match(/^\/((?:\\.|[^\/])+)\/([a-z]*)/))){ push({neg, op:"regex", re:qRegex(m[1], m[2])}); i += m[0].length; continue; }
    if (rest[0] === "("){ const j = qClose(s, i + 1); push({neg, op:"group", sub:qParse(s.slice(i + 1, j - 1))}); i = j; continue; }
    m = rest.match(/^\S+/);
    if (m[0] === "OR" && !neg){ groups.push([]); i += 2; continue; }
    if (/^#[\p{L}\w][\w\/-]*$/u.test(m[0])) push({neg, op:"tag", value:m[0].slice(1).toLowerCase()});
    else push({neg, op:"text", value:m[0].toLowerCase()});
    i += m[0].length;
  }
  return groups.filter(g => g.length);
}
/* A query is "advanced" when it uses anything beyond plain words. */
const qAdvanced = s => /(^|\s)-?(tag|path|file|line|section|task|task-todo|task-done|content):|(^|\s)-\S|\[[^\]]*\]|(^|\s)\/.+\/|(^|\s)OR(\s|$)|"|(^|\s)\(/.test(String(s || ""));
const qMemo = new Map();
function qCtx(N){
  const key = N.file + "\u0000" + N.text, hit = qMemo.get(key); if (hit) return hit;
  const raw = String(N.text).replace(/^\s*(```|~~~)\s*(query|base)\b[\s\S]*?^\s*\1\s*$/gm, "");
  const lines = raw.split("\n"), sections = [];
  let cur = [];
  for (const l of lines){ if (/^#{1,6}\s/.test(l) && cur.length){ sections.push(cur.join("\n")); cur = []; } cur.push(l); }
  if (cur.length) sections.push(cur.join("\n"));
  const c = {N, file:N.file.toLowerCase(), stem:stem(N.file).toLowerCase(), raw, low:raw.toLowerCase(), lines, sections, props:N.file.endsWith(".md") ? propsOf(N.text) : {}, tags:N.file.endsWith(".md") ? noteTags(N.text) : new Set(), level:"note"};
  qMemo.set(key, c); if (qMemo.size > 2000) qMemo.delete(qMemo.keys().next().value);
  return c;
}
function qMatch(groups, c){ return !groups.length || groups.some(g => g.every(t => qTerm(t, c) !== !!t.neg)); }
const qVal = (t, s) => t.re ? t.re.test(s) : String(s).toLowerCase().includes(t.value);
function qPropCmp(have, want){
  const h = String(have).replace(/^["']|["']$/g, "").toLowerCase(), m = want.match(/^(<=|>=|<|>|=)?\s*(.*)$/), op = m[1] || "", w = m[2].toLowerCase();
  if (!op) return w === "" ? !h || h === "[]" : h.includes(w);
  const hn = parseFloat(h), wn = parseFloat(w), num = !isNaN(hn) && !isNaN(wn) && !/^\d{4}-/.test(w);
  const a = num ? hn : h, b = num ? wn : w;
  return op === "<" ? a < b : op === ">" ? a > b : op === "<=" ? a <= b : op === ">=" ? a >= b : a === b;
}
function qTerm(t, c){
  const line = c.level !== "note";
  switch (t.op){
    case "text": case "content": return c.low.includes(t.value) || (!line && t.op === "text" && c.stem.includes(t.value));
    case "regex": return !!t.re && t.re.test(c.raw);
    case "group": return qMatch(t.sub, c);
    case "file": return qVal(t, c.stem);
    case "path": return qVal(t, c.file);
    case "tag": {
      const v = t.value.replace(/^#/, "");
      if (line) return new RegExp(`(^|[\\s(])#${reEsc(v)}(?![\\w-])`, "i").test(c.raw);
      for (const x of c.tags) if (x === v || x.startsWith(v + "/")) return true;
      return false;
    }
    case "line": return c.lines.some(l => qMatch(t.sub, {...c, level:"line", raw:l, low:l.toLowerCase()}));
    case "section": return c.sections.some(s => qMatch(t.sub, {...c, level:"section", raw:s, low:s.toLowerCase()}));
    case "task": case "task-todo": case "task-done":
      return c.lines.some(l => { const m = l.match(/^\s*[-*+]\s+\[([ xX])\]\s*(.*)$/); if (!m) return false;
        if (t.op === "task-todo" && m[1] !== " " || t.op === "task-done" && m[1] === " ") return false;
        return !t.value && !t.re || qMatch(t.sub, {...c, level:"line", raw:m[2], low:m[2].toLowerCase()}); });
    case "prop": {
      const m = t.value.match(/^\s*([^:]+?)\s*(?::\s*(.*))?$/); if (!m) return false;
      const k = m[1].toLowerCase(); if (!(k in c.props)) return false;
      return m[2] === undefined ? true : qPropCmp(c.props[k], m[2].trim());
    }
  }
  return false;
}
/* Which lines of a note to show under a result. */
function qLines(groups, c){
  const terms = groups.flat().filter(t => !t.neg && ["text", "content", "regex", "line", "task", "task-todo", "task-done", "tag"].includes(t.op));
  if (!terms.length) return [];
  const out = [];
  c.lines.forEach((l, i) => {
    const lc = {...c, level:"line", raw:l, low:l.toLowerCase(), lines:[l], sections:[l]};
    if (terms.some(t => t.op === "line" ? qMatch(t.sub, lc) : t.op.startsWith("task") ? qTerm(t, lc) : qTerm(t, lc))) out.push(i);
  });
  return out;
}
const Q_HELP = `Filters: <code>tag:#msc</code> <code>path:MSc</code> <code>file:week</code> <code>line:(mark essay)</code> <code>section:(due)</code> <code>task-todo:email</code> <code>[due:&lt;2026-12-31]</code> <code>/regex/</code> <code>-word</code> (not) <code>OR</code>`;

/* ================= footnotes, hidden comments, block ids ================= */
let fnCtx = null;           // the footnotes of the note being drawn: key -> {n, text}
function footnotesOf(text){
  const defs = new Map(), order = [], body = String(text).replace(/```[\s\S]*?```/g, "");
  for (const m of body.matchAll(/^\[\^([^\]\s]+)\]:\s?(.*)$/gm)) defs.set(m[1], m[2]);
  for (const m of body.matchAll(/\[\^([^\]\s]+)\](?!:)|\^\[([^\]\n]+)\]/g)){ const k = m[1] ? m[1] : "inline:" + m[2]; if (!order.includes(k)) order.push(k); }
  const out = new Map();
  order.forEach((k, i) => out.set(k, {n:i + 1, text:k.startsWith("inline:") ? k.slice(7) : defs.get(k) ?? ""}));
  for (const [k, t] of defs) if (!out.has(k)) out.set(k, {n:out.size + 1, text:t});
  return out;
}
function fnRef(k){
  const f = fnCtx?.get(k);
  return `<sup class="fn-ref"><button type="button" class="fn-btn" data-act="fn-jump" data-fn="${esc(k)}" title="${esc(f ? plainText(f.text) || "(empty footnote)" : "This footnote isn't written yet")}" aria-label="Footnote ${f ? f.n : "?"}">${f ? f.n : "?"}</button></sup>`;
}
function fnListHTML(keys){
  if (!fnCtx || !keys.length) return "";
  return `<section class="footnotes" aria-label="Footnotes"><h4>Footnotes</h4><ol>${keys.map(k => { const f = fnCtx.get(k);
    return `<li value="${f.n}" data-fn="${esc(k)}">${mdInline(f.text) || "<i>(empty)</i>"}</li>`; }).join("")}</ol></section>`;
}
function blockOf(text, id){
  const lines = String(text).split("\n"), re = new RegExp(`(^|\\s)\\^${reEsc(id)}\\s*$`);
  const i = lines.findIndex(l => re.test(l)); if (i < 0) return null;
  const strip = l => l.replace(re, "").replace(/\s+$/, "");
  if (!strip(lines[i]).trim()){                    // ^id on its own line: the block above
    let a = i - 1; while (a >= 0 && !lines[a].trim()) a--; let b = a; while (a > 0 && lines[a - 1].trim()) a--;
    return a < 0 ? "" : lines.slice(a, b + 1).join("\n");
  }
  if (/^\s*([-*+]|\d+[.)])\s/.test(lines[i])){       // a list item and anything indented under it
    const ind = lines[i].match(/^\s*/)[0].length; let b = i + 1;
    while (b < lines.length && lines[b].trim() && lines[b].match(/^\s*/)[0].length > ind) b++;
    return [strip(lines[i]).replace(/^\s+/, ""), ...lines.slice(i + 1, b)].join("\n");
  }
  let a = i, b = i;
  const edge = l => !l.trim() || /^(#{1,6}\s|\s*([-*+]|\d+[.)])\s|\s*>|\s*(```|~~~)|\s*\||---\s*$)/.test(l);
  while (a > 0 && !edge(lines[a - 1]) && !edge(lines[a])) a--;
  while (b + 1 < lines.length && !edge(lines[b + 1])) b++;
  return lines.slice(a, b + 1).map((l, k) => a + k === i ? strip(l) : l).join("\n");
}
const partOf = (text, head) => head.startsWith("^") ? blockOf(text, head.slice(1)) : sectionOf(text, head);
const newBlockId = () => Math.random().toString(36).slice(2, 8);
function blockChoices(T){
  const lines = T.text.split("\n"), out = []; let fence = false, props = /^---\s*$/.test(lines[0] || "");
  lines.forEach((l, i) => {
    if (props){ if (i > 0 && /^---\s*$/.test(l)) props = false; return; }
    if (/^\s*(```|~~~)/.test(l)){ fence = !fence; return; }
    if (fence || !l.trim() || /^#{1,6}\s/.test(l) || /^\s*\|?\s*:?-+/.test(l) || /^\[\^/.test(l)) return;
    const id = (l.match(/(?:^|\s)\^([A-Za-z0-9-]+)\s*$/) || [])[1];
    out.push({i, id, text:plainText(l.replace(/(?:^|\s)\^[A-Za-z0-9-]+\s*$/, "").replace(/^\s*([-*+]\s+(\[[ xX]\]\s+)?|\d+[.)]\s+|>\s*)/, ""))});
  });
  return out;
}
/* Give line i of note T a ^id (if it hasn't one) and return the id. Works while that note is being written in. */
function ensureBlockId(T, i, have){
  if (have) return have;
  const id = newBlockId(), lines = T.text.split("\n"), add = " ^" + id;
  const ta = T === curNote() ? (document.getElementById("note-text") || document.getElementById("lp-edit")) : null;
  const inTa = ta && (ta.id === "note-text" || i >= lp.from && i <= lp.to);
  if (inTa){
    const tl = ta.value.split("\n"), k = ta.id === "note-text" ? i : i - lp.from;
    const at = tl.slice(0, k).reduce((n, l) => n + l.length + 1, 0) + tl[k].replace(/\s+$/, "").length;
    const s = ta.selectionStart, e = ta.selectionEnd;
    ta.value = ta.value.slice(0, at) + add + ta.value.slice(at + (tl[k].length - tl[k].replace(/\s+$/, "").length));
    const shift = p => p >= at ? p + add.length : p;
    ta.setSelectionRange(shift(s), shift(e)); ta.dispatchEvent(new Event("input", {bubbles:true}));
  } else {
    lines[i] = lines[i].replace(/\s+$/, "") + add; T.text = lines.join("\n"); queueNoteSave(T);
  }
  return id;
}
function jumpToBlock(id){
  const N = curNote(); if (!N) return false;
  if (prefs.folds?.[N.file]){ delete prefs.folds[N.file]; savePrefs(); applyFolds(); }
  const el = document.querySelector(`#note-read [data-block-id="${CSS.escape(id)}"]`);
  if (el && noteMode(N) !== "edit"){ const b = el.closest(".lp-block, li, p, .md-table, blockquote, .callout") || el; b.scrollIntoView({block:"center"}); b.classList.add("flash"); setTimeout(() => b.classList.remove("flash"), 1600); return true; }
  const ta = $("#note-text"), i = N.text.split("\n").findIndex(l => new RegExp(`(^|\\s)\\^${reEsc(id)}\\s*$`).test(l));
  if (!ta || i < 0) return false;
  const pos = N.text.split("\n").slice(0, i).reduce((n, l) => n + l.length + 1, 0);
  ta.focus({preventScroll:true}); ta.setSelectionRange(pos, pos);
  const main = $("#main"); main.scrollTop += caretXY(ta, pos).y - main.getBoundingClientRect().top - 120;
  return true;
}

/* ================= Mermaid diagrams (vendor/mermaid, loaded the first time one is shown) ================= */
const mmd = {cache:new Map(), loading:null, n:0, theme:null, timer:0};
const mmdKey = src => (isDarkTheme() ? "d|" : "l|") + src;
function mermaidHTML(src){
  const hit = mmd.cache.get(mmdKey(src));
  if (hit) return `<div class="mermaid-block" role="img" aria-label="Diagram">${hit}</div>`;
  clearTimeout(mmd.timer); mmd.timer = setTimeout(drawMermaid, 30);
  return `<div class="mermaid-block pending" data-src="${esc(src)}"><pre class="mmd-src">${esc(src)}</pre><span class="mmd-note">Drawing the diagram…</span></div>`;
}
async function drawMermaid(){
  if (!document.querySelector(".mermaid-block.pending")) return;
  if (!window.mermaid){
    mmd.loading ||= new Promise(res => { const el = document.createElement("script"); el.src = "/vendor/mermaid/mermaid.min.js"; el.onload = () => res(true); el.onerror = () => res(false); document.head.append(el); });
    if (!await mmd.loading){ document.querySelectorAll(".mermaid-block.pending .mmd-note").forEach(n => n.textContent = "The diagram library didn't load."); return; }
  }
  const dark = isDarkTheme();
  if (mmd.theme !== dark){ mermaid.initialize({startOnLoad:false, theme:dark ? "dark" : "neutral", securityLevel:"strict", fontFamily:"Segoe UI, sans-serif"}); mmd.theme = dark; }
  for (const el of [...document.querySelectorAll(".mermaid-block.pending[data-src]")]){
    if (!el.isConnected || !el.dataset.src) continue;
    const src = el.dataset.src, key = mmdKey(src);
    let svg = mmd.cache.get(key);
    if (!svg){
      const id = "mmd" + (++mmd.n);
      try { svg = (await mermaid.render(id, src)).svg; }
      catch (e){ svg = `<p class="mmd-error"><b>This diagram has a mistake:</b> ${esc(String(e?.message || e).split("\n")[0].slice(0, 200))}</p><pre class="mmd-src">${esc(src)}</pre>`; }
      document.getElementById("d" + id)?.remove(); document.getElementById(id)?.remove();
      mmd.cache.set(key, svg); if (mmd.cache.size > 200) mmd.cache.delete(mmd.cache.keys().next().value);
    }
    document.querySelectorAll(".mermaid-block.pending[data-src]").forEach(b => { if (b.dataset.src === src){ b.innerHTML = svg; b.classList.remove("pending"); b.removeAttribute("data-src"); b.setAttribute("role", "img"); b.setAttribute("aria-label", "Diagram"); } });
  }
}

/* ================= embedded searches (```query) and bases (```base) ================= */
function queryBlockHTML(src, line){
  const q = src.trim(), edit = `<button type="button" class="btn small qb-edit" data-act="block-src" data-line="${line}">Edit</button>`;
  if (!q) return `<div class="query-block"><div class="qb-head"><b>Search</b>${edit}</div><p class="md-empty">Write a search inside the block, e.g. <code>tag:#msc</code> or <code>path:Daily</code>.</p></div>`;
  const groups = qParse(q), self = curNote(), hits = [];
  for (const N of state.notes.slice().sort(byNoteName)){ if (N === self) continue; const c = qCtx(N); if (qMatch(groups, c)) hits.push({N, c, lines:qLines(groups, c)}); }
  return `<div class="query-block"><div class="qb-head"><b>Search:</b> <code>${esc(q)}</code> · ${hits.length} note${hits.length === 1 ? "" : "s"}${edit}</div>${hits.length ? `<ul>${hits.slice(0, 60).map(h =>
    `<li><button type="button" class="wlink" data-link="${esc(h.N.file.replace(/\.md$/i, ""))}">${esc(stem(h.N.file))}</button>${noteFolder(h.N.file) ? ` <small>${esc(noteFolder(h.N.file))}</small>` : ""}${h.lines.slice(0, 3).map(i => `<div class="ctx">${esc(tidyCtx(h.c.lines[i]).slice(0, 200))}</div>`).join("")}</li>`).join("")}</ul>` : `<p class="md-empty">No notes match.</p>`}</div>`;
}
const BASE_COLS = {file:"Name", name:"Name", folder:"Folder", tags:"Tags", modified:"Modified", words:"Words", links:"Links out", backlinks:"Linked from"};
function baseSpec(src){
  const o = {filter:"", view:"table", columns:["file", "folder", "tags", "modified"], sort:"", group:"", limit:200, name:""};
  for (const l of String(src).split("\n")){
    const m = l.match(/^\s*([\w-]+)\s*:\s*(.*)$/); if (!m) continue;
    const k = m[1].toLowerCase(), v = m[2].trim();
    if (k === "filter" || k === "filters") o.filter = v;
    else if (k === "view") o.view = ["table", "cards", "list"].includes(v.toLowerCase()) ? v.toLowerCase() : "table";
    else if (k === "columns" || k === "order" || k === "properties") o.columns = v.split(",").map(x => x.trim()).filter(Boolean);
    else if (k === "sort") o.sort = v;
    else if (k === "group" || k === "groupby") o.group = v;
    else if (k === "limit") o.limit = Math.max(1, parseInt(v, 10) || 200);
    else if (k === "name") o.name = v;
  }
  return o;
}
const stampOf = mt => { const ms = +String(mt || "").slice(0, -6); if (!ms) return ""; const d = new Date(ms), p = n => String(n).padStart(2, "0"); return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`; };
function propRows(text){
  const m = String(text).match(/^---[ \t]*\n([\s\S]*?)\n---[ \t]*(?:\n|$)/); if (!m) return null;
  const rows = []; let last = null, k;
  for (const l of m[1].split("\n")){
    if ((k = l.match(/^([\w][\w -]*):\s*(.*)$/))){
      last = {k:k[1].trim(), raw:k[2].trim(), list:null}; rows.push(last);
      if (/^\[.*\]$/.test(last.raw)) last.list = last.raw.slice(1, -1).split(",").map(x => x.trim().replace(/^["']|["']$/g, "")).filter(Boolean);
    } else if ((k = l.match(/^\s*-\s+(.*)$/)) && last) (last.list ||= []).push(k[1].trim().replace(/^["']|["']$/g, ""));
  }
  return rows;
}
function propValue(text, key){
  const r = (propRows(text) || []).find(x => x.k.toLowerCase() === key.toLowerCase()); if (!r) return null;
  if (r.list) return r.list;
  const v = r.raw.replace(/^["']|["']$/g, "");
  if (/^(true|false)$/i.test(v)) return /^true$/i.test(v);
  if (/^-?\d+(\.\d+)?$/.test(v)) return +v;
  return v;
}
function baseValue(N, col){
  const c = col.toLowerCase();
  if (c === "file" || c === "name") return stem(N.file);
  if (c === "folder") return noteFolder(N.file);
  if (c === "tags") return [...noteTags(N.text)];
  if (c === "modified") return stampOf(N.mtime);
  if (c === "words") return wordsIn(N.text);
  if (c === "links") return [...N.text.matchAll(/\[\[[^\[\]\n]+\]\]/g)].length;
  if (c === "backlinks") return linksTo(stem(N.file)).length;
  return propValue(N.text, c);
}
function baseCmp(a, b){
  const e = v => v === null || v === undefined || v === "" || Array.isArray(v) && !v.length;
  if (e(a) || e(b)) return e(a) && e(b) ? 0 : e(a) ? 1 : -1;
  if (typeof a === "number" && typeof b === "number") return a - b;
  return String(Array.isArray(a) ? a.join(", ") : a).localeCompare(String(Array.isArray(b) ? b.join(", ") : b), "en-GB", {numeric:true, sensitivity:"base"});
}
function baseCellHTML(v, col){
  if (v === null || v === undefined || v === "") return "";
  if (typeof v === "boolean") return v ? "✓ Yes" : "✗ No";
  if (Array.isArray(v)) return v.map(x => `<span class="chip">${esc((/^tags?$/i.test(col) ? "#" : "") + String(x).replace(/^#/, ""))}</span>`).join(" ");
  if (typeof v === "number") return v.toLocaleString("en-GB");
  return mdInline(String(v));
}
const baseColName = c => BASE_COLS[c.toLowerCase()] || c;
const baseEditable = c => !(c.toLowerCase() in BASE_COLS);
function baseHTML(src, line){
  const o = baseSpec(src), groups = o.filter ? qParse(o.filter) : [];
  let rows = state.notes.filter(N => qMatch(groups, qCtx(N)));
  const [sc, sd] = o.sort.split(/\s+/), desc = /^desc/i.test(sd || "");
  rows.sort(sc ? (a, b) => baseCmp(baseValue(a, sc), baseValue(b, sc)) * (desc ? -1 : 1) || byNoteName(a, b) : byNoteName);
  const total = rows.length; rows = rows.slice(0, o.limit);
  const cols = o.columns.length ? o.columns : ["file"], rest = cols.filter(c => !/^(file|name)$/i.test(c));
  const name = N => `<button type="button" class="wlink" data-link="${esc(N.file.replace(/\.md$/i, ""))}">${esc(stem(N.file))}</button>`;
  const cell = (N, c, tag = "td") => /^(file|name)$/i.test(c) ? `<${tag}>${name(N)}</${tag}>`
    : `<${tag} class="base-cell${baseEditable(c) ? " edit" : ""}" data-file="${esc(N.file)}" data-key="${esc(c)}"${baseEditable(c) ? ` tabindex="0" title="Click to change"` : ""}>${baseCellHTML(baseValue(N, c), c)}</${tag}>`;
  const draw = list => o.view === "cards"
    ? `<div class="base-cards">${list.map(N => `<div class="base-card"><div class="base-card-title">${name(N)}</div><dl>${rest.map(c => `<div><dt>${esc(baseColName(c))}</dt>${cell(N, c, "dd")}</div>`).join("")}</dl></div>`).join("")}</div>`
    : o.view === "list"
    ? `<ul class="base-list">${list.map(N => `<li>${name(N)}${rest.map(c => { const h = baseCellHTML(baseValue(N, c), c); return h ? ` <span class="base-meta"><b>${esc(baseColName(c))}:</b> ${h}</span>` : ""; }).join("")}</li>`).join("")}</ul>`
    : `<div class="md-table base-table"><table><thead><tr>${cols.map(c => { const on = sc && sc.toLowerCase() === c.toLowerCase();
        return `<th><button type="button" class="base-sort" data-act="base-sort" data-col="${esc(c)}" aria-label="Sort by ${esc(baseColName(c))}${on ? desc ? ", now Z to A" : ", now A to Z" : ""}">${esc(baseColName(c))}${on ? desc ? " ▼" : " ▲" : ""}</button></th>`; }).join("")}</tr></thead><tbody>${list.map(N => `<tr>${cols.map(c => cell(N, c)).join("")}</tr>`).join("")}</tbody></table></div>`;
  let body;
  if (!rows.length) body = `<p class="md-empty">No notes match${o.filter ? " the filter" : ""}.</p>`;
  else if (o.group){
    const by = new Map();
    for (const N of rows){ const v = baseValue(N, o.group), k = Array.isArray(v) ? v[0] ?? "" : v ?? ""; if (!by.has(String(k))) by.set(String(k), []); by.get(String(k)).push(N); }
    body = [...by].sort((a, b) => baseCmp(a[0], b[0])).map(([k, list]) => `<h5 class="base-group">${esc(baseColName(o.group))}: ${k === "" ? "(none)" : baseCellHTML(k === "true" ? true : k === "false" ? false : k, o.group)} <small>(${list.length})</small></h5>${draw(list)}`).join("");
  } else body = draw(rows);
  const views = ["table", "cards", "list"].map(v => `<button type="button" class="btn small" data-act="base-view" data-view="${v}" aria-pressed="${o.view === v}">${o.view === v ? "✓ " : ""}${v[0].toUpperCase() + v.slice(1)}</button>`).join("");
  return `<div class="base-block" data-line="${line}"><div class="base-head"><b>${esc(o.name || "Base")}</b> · ${total} note${total === 1 ? "" : "s"}${o.filter ? ` matching <code>${esc(o.filter)}</code>` : ""}${total > rows.length ? ` (the first ${rows.length})` : ""}</div>
    <div class="base-tools" role="group" aria-label="Base">${views}<button type="button" class="btn small" data-act="base-filter">Filter…</button><button type="button" class="btn small" data-act="base-col">+ Column</button><button type="button" class="btn small" data-act="block-src" data-line="${line}">Edit</button></div>${body}</div>`;
}
/* Change the text of the ```base block an element sits in. fn gets and returns the lines between the fences. */
function baseEdit(el, fn){
  const N = curNote(), blk = el.closest(".base-block"); if (!N || !blk) return;
  if (lp.open) lpClose(false);
  const start = +blk.dataset.line, lines = N.text.split("\n");
  const fm = (lines[start] || "").match(/^\s*(`{3,}|~{3,})\s*base\b/i);
  if (!fm){ toast("Could not find the base in the note. Try again."); rerenderNote(); return; }
  let end = start + 1; while (end < lines.length && !lines[end].trim().startsWith(fm[1])) end++;
  const next = fn(lines.slice(start + 1, end)); if (!next) return;
  lines.splice(start + 1, end - start - 1, ...next);
  N.text = lines.join("\n"); queueNoteSave(N); rerenderNote();
}
const specSet = (body, key, value) => {
  const i = body.findIndex(l => new RegExp(`^\\s*${key}\\s*:`, "i").test(l)), line = `${key}: ${value}`;
  if (value === null){ if (i >= 0) body.splice(i, 1); } else if (i >= 0) body[i] = line; else body.push(line);
  return body;
};
async function baseAddColumn(el){
  const known = new Set(); for (const N of state.notes) for (const r of propRows(N.text) || []) known.add(r.k);
  const v = await ask({title:"Add a column", text:"", textLabel:"A property name, or one of: folder, tags, modified, words, links, backlinks", ok:"Add",
    note:known.size ? "Properties in your notes: " + [...known].sort().slice(0, 30).join(", ") : ""});
  if (!v?.text) return;
  baseEdit(el, body => { const o = baseSpec(body.join("\n")); if (o.columns.some(c => c.toLowerCase() === v.text.toLowerCase())) return null; return specSet(body, "columns", [...o.columns, v.text].join(", ")); });
}
function baseBody(el){
  const N = curNote(), blk = el.closest(".base-block"); if (!N || !blk) return "";
  const lines = N.text.split("\n"), start = +blk.dataset.line, fm = (lines[start] || "").match(/^\s*(`{3,}|~{3,})/); if (!fm) return "";
  let end = start + 1; while (end < lines.length && !lines[end].trim().startsWith(fm[1])) end++;
  return lines.slice(start + 1, end).join("\n");
}
async function baseSetFilter(el){
  const now = baseSpec(baseBody(el)).filter;
  const v = await ask({title:"Which notes?", text:now, textLabel:"Search filter (empty for every note)", optional:true, ok:"Use it",
    note:"For example: tag:#msc   path:MSc   [status:draft]   [due:<2027-01-01]   -path:Daily"});
  if (!v) return;
  baseEdit(el, body => specSet(body, "filter", v.text || null));
}
function baseEditCell(td){
  if (td.querySelector("input")) return;
  const N = noteByFile(td.dataset.file), key = td.dataset.key; if (!N) return;
  const r = (propRows(N.text) || []).find(x => x.k.toLowerCase() === key.toLowerCase());
  const was = r ? (r.list ? r.list.join(", ") : r.raw.replace(/^["']|["']$/g, "")) : "";
  td.innerHTML = `<input class="base-in" value="${esc(was)}" aria-label="${esc(key)} for ${esc(stem(N.file))}">`;
  const inp = td.querySelector("input"); inp.focus(); inp.select();
  let done = false;
  const finish = keep => {
    if (done) return; done = true;
    if (keep && inp.value.trim() !== was){
      const val = inp.value.trim(), list = r?.list || /^(tags?|aliases)$/i.test(key);
      N.text = setProp(N.text, r ? r.k : key, !val ? null : list ? `[${val.split(",").map(x => x.trim()).filter(Boolean).join(", ")}]` : val);
      queueNoteSave(N);
    }
    rerenderNote();
  };
  inp.addEventListener("keydown", e => { if (e.key === "Enter"){ e.preventDefault(); finish(true); } if (e.key === "Escape"){ e.preventDefault(); e.stopPropagation(); finish(false); } });
  inp.addEventListener("blur", () => finish(true));
}
function rerenderNote(){
  const N = curNote(); if (!N || state.view !== "notes") return;
  if (lp.open) lpClose(false);
  const live = $("#note-read.live");
  if (live && noteMode(N) === "live"){ live.innerHTML = liveHTML(N.text); noteMeta(N); }
  else { delete $("#sheet").dataset.key; render(); }
  p2Sync(true); outlineSync();
}
async function newBase(){
  const v = await ask({title:"New base", text:"", textLabel:"Name", folder:curNote() ? noteFolder(curNote().file) : "", ok:"Create",
    note:"A base is a table of notes, picked by a search filter and showing their properties. It lives in a note as a ```base block."});
  if (!v?.text) return;
  const f = await ask({title:"Which notes go in it?", text:"", textLabel:"Search filter (empty for every note)", optional:true, ok:"Next",
    note:"For example: tag:#msc   path:MSc   [status]   -path:Daily"});
  if (!f) return;
  try { await createNote(v.text, `# ${v.text}\n\n\`\`\`base\nname: ${v.text}\nfilter: ${f.text}\nview: table\ncolumns: file, folder, tags, modified\nsort: modified desc\n\`\`\`\n`, v.folder); }
  catch { toast("Could not make the base."); }
}

/* ================= properties with types ================= */
const PROP_TYPES = [["text", "Text", "Text"], ["list", "List", "List"], ["number", "Number", "Num"], ["checkbox", "Tick box", "Tick"], ["date", "Date", "Date"], ["datetime", "Date and time", "Time"]];
function propType(r){
  const set = settings.propTypes?.[r.k.toLowerCase()]; if (set && PROP_TYPES.some(t => t[0] === set)) return set;
  const v = r.raw.replace(/^["']|["']$/g, "");
  if (r.list || /^(tags?|aliases|cssclasses)$/i.test(r.k)) return "list";
  if (/^(true|false)$/i.test(v)) return "checkbox";
  if (/^\d{4}-\d{2}-\d{2}$/.test(v)) return "date";
  if (/^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}/.test(v)) return "datetime";
  if (/^-?\d+(\.\d+)?$/.test(v)) return "number";
  return "text";
}
function propsEditorHTML(text, from, to){
  const rows = propRows(text) || [];
  const ctl = r => {
    const t = propType(r), v = r.raw.replace(/^["']|["']$/g, "");
    if (t === "list"){
      const items = r.list || (v ? [v] : []);
      return `<span class="pe-list">${items.map((x, i) => `<span class="pe-chip">${esc(/^tags?$/i.test(r.k) ? "#" + x.replace(/^#/, "") : x)}<button type="button" data-act="pe-chip-del" data-i="${i}" aria-label="Remove ${esc(x)}">×</button></span>`).join("")}<input class="pe-add" placeholder="Add…" aria-label="Add to ${esc(r.k)}"></span>`;
    }
    if (t === "checkbox") return `<label class="pe-check"><input type="checkbox" class="pe-in" data-type="checkbox"${/^true$/i.test(v) ? " checked" : ""}> ${/^true$/i.test(v) ? "Yes" : "No"}</label>`;
    const type = {number:"number", date:"date", datetime:"datetime-local"}[t] || "text";
    return `<input type="${type}" class="pe-in" data-type="${t}" value="${esc(t === "datetime" ? v.replace(" ", "T").slice(0, 16) : v)}" aria-label="${esc(r.k)}">`;
  };
  return `<div class="props-ed" data-from="${from}" data-to="${to}" role="group" aria-label="Properties">${rows.map(r => { const t = PROP_TYPES.find(x => x[0] === propType(r));
    return `<div class="pe-row" data-key="${esc(r.k)}"><button type="button" class="pe-type" data-act="pe-type" title="Type: ${t[1]}. Click to change." aria-label="${esc(r.k)} is ${t[1]}. Change the type">${t[2]}</button><span class="pe-key">${esc(r.k)}</span><span class="pe-val">${ctl(r)}</span><button type="button" class="pe-del" data-act="pe-del" aria-label="Remove the property ${esc(r.k)}">×</button></div>`; }).join("")}
    <div class="pe-foot"><button type="button" class="btn small" data-act="pe-add">+ Add property</button><button type="button" class="btn small" data-act="pe-raw">Edit as text</button></div></div>`;
}
function propWrite(key, type, value){
  const N = curNote(); if (!N) return;
  let v = value;
  if (type === "list") v = value.length ? `[${value.map(x => /[,\[\]]/.test(x) ? JSON.stringify(x) : x).join(", ")}]` : "[]";
  else if (type === "checkbox") v = value ? "true" : "false";
  N.text = setProp(N.text, key, v); queueNoteSave(N); rerenderNote();
}
const peRow = el => { const row = el.closest(".pe-row"), N = curNote(); if (!row || !N) return {}; const r = (propRows(N.text) || []).find(x => x.k === row.dataset.key); return {row, r, N, type:r ? propType(r) : "text"}; };
async function addPropertyAsk(){
  const N = curNote(); if (!N) return;
  const v = await ask({title:"Add a property", text:"", textLabel:"Name", ok:"Add", choice:{label:"Type", options:PROP_TYPES.map(t => [t[0], t[1]]), value:"text"},
    note:"Properties sit at the top of the note between --- lines. Bases can show them as columns."});
  if (!v?.text) return;
  const key = v.text.replace(/[^\w -]/g, "").trim(); if (!key){ toast("Use letters, numbers, spaces or - in the name."); return; }
  if ((propRows(N.text) || []).some(r => r.k.toLowerCase() === key.toLowerCase())){ toast("That property is already there."); return; }
  if (v.choice !== "text"){ settings.propTypes = {...(settings.propTypes || {}), [key.toLowerCase()]:v.choice}; saveSettings(false); }
  if (noteMode(N) === "read") setNoteMode(N, "live");
  N.text = setProp(N.text, key, {list:"[]", checkbox:"false", number:"0", date:todayIso(), datetime:todayIso() + "T" + nowHm()}[v.choice] ?? "");
  queueNoteSave(N); rerenderNote();
  setTimeout(() => document.querySelector(`.pe-row[data-key="${CSS.escape(key)}"] input`)?.focus(), 30);
}

/* ================= bookmarks (notes, headings, searches, folders, groups) ================= */
async function loadBookmarks(){
  try {
    const r = await api("GET", "/api/bookmarks");
    state.bookmarks = r.items || [];
    if (r.missing && prefs.starred?.length){ state.bookmarks = prefs.starred.map(f => ({type:"file", path:f})); saveBookmarks(); }
  } catch { state.bookmarks ||= []; }
  if (state.view === "notes"){ delete $("#sheet").dataset.key; render(); }
}
let bmTimer;
function saveBookmarks(){ clearTimeout(bmTimer); bmTimer = setTimeout(() => api("PUT", "/api/bookmarks", {items:state.bookmarks}).catch(() => toast("Could not save the bookmarks.")), 200); }
function bmWalk(fn, list = state.bookmarks || [], path = ""){ list.forEach((b, i) => { const id = path ? path + "." + i : String(i); fn(b, id, list, i); if (b.type === "group") bmWalk(fn, b.items || [], id); }); }
function bmGet(id){ let list = state.bookmarks || [], b = null; for (const k of String(id).split(".")){ b = list[+k]; if (!b) return {}; list = b.items || []; } const parts = String(id).split("."), i = +parts.pop(); return {b, parent:parts.length ? bmGet(parts.join(".")).b.items : state.bookmarks, i}; }
function bmHasFile(f){ let on = false; bmWalk(b => { if (b.type === "file" && b.path === f && !b.subpath) on = true; }); return on; }
function bmToggleFile(f){
  let found = false;
  bmWalk((b, id, list, i) => { if (!found && b.type === "file" && b.path === f && !b.subpath){ list.splice(i, 1); found = true; } });
  if (!found) (state.bookmarks ||= []).push({type:"file", path:f});
  saveBookmarks(); return !found;
}
function bmAdd(item){ (state.bookmarks ||= []).push(item); saveBookmarks(); delete $("#sheet").dataset.key; render(); toast("Bookmarked."); }
function bmRename(oldFile, newFile){ let n = 0; bmWalk(b => { if (b.type === "file" && b.path === oldFile){ b.path = newFile; n++; } }); if (n) saveBookmarks(); }
const bmLabel = b => b.title || (b.type === "file" ? stem(b.path) + (b.subpath ? " › " + b.subpath.replace(/^#\^?/, "") : "") : b.type === "search" ? b.query : b.type === "folder" ? b.path.split("/").pop() : "Group");
function bookmarksHTML(){
  const items = state.bookmarks || []; if (!items.length) return "";
  const draw = (list, path) => list.map((b, i) => {
    const id = path ? path + "." + i : String(i);
    if (b.type === "group") return `<details class="bm-group" open><summary class="bm" data-bm="${id}">${esc(b.title || "Group")}</summary><div class="bm-kids">${draw(b.items || [], id) || `<p class="md-empty">Empty. Move bookmarks here from their right-click menu.</p>`}</div></details>`;
    if (b.type === "file" && !b.subpath){
      const n = noteByFile(b.path) || canvasByFile(b.path);
      if (n) return `<button class="tn bm${n.file === state.note ? " on" : ""}" data-note="${esc(n.file)}" data-bm="${id}" title="${esc(n.file)}">${esc(b.title || stem(n.file))}</button>`;
      return `<button class="bm missing" data-act="bm-open" data-bm="${id}" title="Can't find ${esc(b.path)}">${esc(bmLabel(b))} (missing)</button>`;
    }
    const kind = b.type === "search" ? "Search: " : b.type === "folder" ? "Folder: " : b.subpath ? (b.subpath.startsWith("#^") ? "Block: " : "Heading: ") : "";
    return `<button class="bm" data-act="bm-open" data-bm="${id}" title="${esc(b.type === "search" ? b.query : b.path || "")}">${kind}${esc(bmLabel(b))}</button>`;
  }).join("");
  return `<div class="tree-star"><div class="tree-sub">★ Bookmarks</div>${draw(items, "")}</div>`;
}
function bmOpen(id){
  const {b} = bmGet(id); if (!b) return;
  if (b.type === "file"){
    const n = noteByFile(b.path) || canvasByFile(b.path); if (!n){ toast(`Can't find ${b.path}.`); return; }
    const cur0 = curNote() || curCanvas(); if (cur0) flushNote(cur0);
    setView("notes"); state.note = prefs.note = n.file; savePrefs(); state.jumpHeading = b.subpath ? b.subpath.replace(/^#/, "") : null;
    delete $("#sheet").dataset.key; render(); if (!b.subpath) $("#main").scrollTop = 0; return;
  }
  if (b.type === "search"){ $("#search").value = b.query; state.searchRaw = b.query; state.search = b.query.toLowerCase(); goSearch(); return; }
  if (b.type === "folder"){ prefs.closedFolders = (prefs.closedFolders || []).filter(f => b.path !== f && !b.path.startsWith(f + "/")); savePrefs(); setView("notes"); render();
    setTimeout(() => { const el = document.querySelector(`#note-tree .tf[data-folder="${CSS.escape(b.path)}"]`); el?.scrollIntoView({block:"center"}); el?.classList.add("flash"); }, 30); }
}
function bmMenu(at, id){
  const {b, parent, i} = bmGet(id); if (!b) return;
  const groups = []; bmWalk((x, gid) => { if (x.type === "group" && gid !== id && !gid.startsWith(id + ".")) groups.push([gid, x.title || "Group"]); });
  openMenu(at, [
    b.type !== "group" && {label:"Open", run:() => bmOpen(id)},
    {label:"Rename…", run:async () => { const v = await ask({title:"Rename the bookmark", text:bmLabel(b), textLabel:"Shown as", ok:"Rename"}); if (!v?.text) return; b.title = v.text; saveBookmarks(); delete $("#sheet").dataset.key; render(); }},
    i > 0 && {label:"Move up", run:() => { parent.splice(i - 1, 0, parent.splice(i, 1)[0]); saveBookmarks(); delete $("#sheet").dataset.key; render(); }},
    i < parent.length - 1 && {label:"Move down", run:() => { parent.splice(i + 1, 0, parent.splice(i, 1)[0]); saveBookmarks(); delete $("#sheet").dataset.key; render(); }},
    {label:"Move to a group…", run:async () => {
      const v = await ask({title:"Move to a group", choice:{label:"Group", options:[["", "(Top level)"], ...groups], value:""}, ok:"Move"}); if (!v) return;
      const item = parent.splice(i, 1)[0];
      const dest = v.choice ? bmGet(v.choice).b : null;
      (dest ? (dest.items ||= []) : state.bookmarks).push(item); saveBookmarks(); delete $("#sheet").dataset.key; render();
    }},
    "-",
    {label:"New group…", run:newBookmarkGroup},
    {label:b.type === "group" ? "Remove the group (its bookmarks move up a level)" : "Remove bookmark", danger:true, run:() => { const x = parent.splice(i, 1)[0]; if (x.type === "group") parent.splice(i, 0, ...(x.items || [])); saveBookmarks(); delete $("#sheet").dataset.key; render(); }},
  ]);
}
async function newBookmarkGroup(){ const v = await ask({title:"New bookmark group", text:"", textLabel:"Name", ok:"Make it"}); if (!v?.text) return; bmAdd({type:"group", title:v.text, items:[]}); }

/* ================= tabs ================= */
const tabFileOk = f => !!(noteByFile(f) || canvasByFile(f));
function tabsSync(){
  if (SOLO_PAGE || state.view !== "notes") return;
  const main = $(".note-main"); if (!main) return;
  let tabs = [...new Set((prefs.tabs || []).filter(tabFileOk))], at = prefs.tabAt ?? 0, changed = JSON.stringify(tabs) !== JSON.stringify(prefs.tabs || []);
  if (state.note && tabFileOk(state.note)){
    const k = tabs.indexOf(state.note);
    if (k >= 0) at = k;
    else if (state.newTab || !tabs.length){ tabs.push(state.note); at = tabs.length - 1; }
    else { at = Math.max(0, Math.min(at, tabs.length - 1)); tabs[at] = state.note; tabs = [...new Set(tabs)]; at = tabs.indexOf(state.note); }
  }
  state.newTab = false;
  if (changed || JSON.stringify(tabs) !== JSON.stringify(prefs.tabs || []) || at !== prefs.tabAt){ prefs.tabs = tabs; prefs.tabAt = at; savePrefs(); }
  const html = tabs.map((f, i) => `<span class="ntab-wrap"><button class="ntab${f === state.note ? " on" : ""}" role="tab" aria-selected="${f === state.note}" data-note="${esc(f)}" title="${esc(f.replace(/\.(md|canvas)$/i, ""))} (middle-click to close)">${f.endsWith(".canvas") ? "▦ " : ""}${esc(stem(f))}</button><button type="button" class="ntab-x" data-act="tab-close" data-i="${i}" aria-label="Close the tab ${esc(stem(f))}" title="Close">×</button></span>`).join("")
    + `<button type="button" class="ntab-new" data-act="tab-new" title="Open a note in a new tab (or Ctrl+click a link)" aria-label="New tab">+</button>`;
  let strip = main.querySelector(":scope > .ntabs");
  if (!strip){ strip = document.createElement("div"); strip.className = "ntabs"; strip.setAttribute("role", "tablist"); strip.setAttribute("aria-label", "Open notes"); main.prepend(strip); }
  if (strip.dataset.html !== html){ strip.innerHTML = html; strip.dataset.html = html; }
}
function openInNewTab(file){
  const N = curNote() || curCanvas(); if (N) flushNote(N);
  if (lp.open) lpClose(false);
  state.newTab = true; openNote(file);
}
function closeTab(i){
  const tabs = prefs.tabs || []; if (i < 0 || i >= tabs.length) return;
  const f = tabs[i], N = noteByFile(f) || canvasByFile(f); if (N) flushNote(N);
  tabs.splice(i, 1); prefs.tabs = tabs;
  if (f === state.note){
    if (lp.open) lpClose(false);
    const next = tabs[Math.min(i, tabs.length - 1)] || null;
    prefs.tabAt = Math.max(0, Math.min(i, tabs.length - 1));
    state.note = prefs.note = next; if (!next){ prefs.tabs = []; }
  } else if ((prefs.tabAt ?? 0) > i) prefs.tabAt--;
  savePrefs(); delete $("#sheet").dataset.key; render();
}
function stepTab(d){
  const tabs = prefs.tabs || []; if (tabs.length < 2) return;
  const k = tabs.indexOf(state.note), f = tabs[(k + d + tabs.length) % tabs.length];
  const N = curNote() || curCanvas(); if (N) flushNote(N);
  if (lp.open) lpClose(false);
  state.note = prefs.note = f; savePrefs(); delete $("#sheet").dataset.key; render();
}

/* ================= the right pane (a second note beside the first) ================= */
function p2Open(file, head){
  if (SOLO_PAGE){ openNote(file); return; }
  prefs.pane2 = {mode:"read", linked:false, ...(prefs.pane2 || {}), file}; savePrefs();
  if (state.view !== "notes"){ setView("notes"); render(); } else p2Sync(true);
  if (head) setTimeout(() => { const box = $("#pane2"); if (!box) return;
    const el = head.startsWith("^") ? box.querySelector(`[data-block-id="${CSS.escape(head.slice(1))}"]`) : [...box.querySelectorAll(".md-h")].find(h => h.dataset.h === headKey(head));
    el?.scrollIntoView({block:"start"}); }, 40);
}
function p2Close(){ if (prefs.pane2) prefs.pane2.file = null; savePrefs(); $("#pane2")?.remove(); $(".notes-layout")?.classList.remove("has-p2"); }
function p2Sync(force){
  const lay = $(".notes-layout"), P = prefs.pane2, N = P?.file ? noteByFile(P.file) : null;
  if (!lay || !N || state.view !== "notes" || SOLO_PAGE){ $("#pane2")?.remove(); lay?.classList.remove("has-p2"); return; }
  let el = $("#pane2");
  if (!el){ el = document.createElement("aside"); el.id = "pane2"; el.className = "pane2"; el.setAttribute("aria-label", "Right pane"); lay.append(el); lay.classList.add("has-p2"); force = true; }
  const key = JSON.stringify([N.file, P.mode, P.linked, N.text]);
  const ta = $("#p2-text");
  if (ta && document.activeElement === ta && el.dataset.file === N.file && P.mode === "edit") return;
  if (!force && el.dataset.key === key) return;
  el.dataset.key = key; el.dataset.file = N.file;
  const seg = [["read", "Read"], ["edit", "Markdown"]].map(([m, l]) => `<button type="button" data-p2mode="${m}" aria-pressed="${P.mode === m}">${l}</button>`).join("");
  el.innerHTML = `<div class="p2-head"><button type="button" class="p2-title" data-p2="main" title="Open it in the main pane">${esc(stem(N.file))}</button>
    <div class="segbtn" role="group" aria-label="How to show it">${seg}</div>
    <button type="button" class="btn small" data-p2="linked" aria-pressed="${!!P.linked}" title="When on, links clicked in the main note open here">${P.linked ? "✓ " : ""}Linked</button>
    <button type="button" class="btn small" data-p2="swap" title="Swap the two notes">Swap</button>
    <button type="button" class="icon-btn" data-p2="close" aria-label="Close the right pane" title="Close">×</button></div>`
    + (P.mode === "edit" ? `<textarea id="p2-text" class="note-paper p2-text" spellcheck="true" aria-label="Text of ${esc(stem(N.file))}">${esc(N.text)}</textarea>` : `<div class="note-read p2-read">${mdHTML(N.text)}</div>`);
  const t2 = $("#p2-text"); if (t2){ t2.style.height = "auto"; t2.style.height = t2.scrollHeight + "px"; }
}
let p2Timer;
document.addEventListener("input", e => {
  if (e.target.id !== "p2-text") return;
  const N = noteByFile(prefs.pane2?.file); if (!N) return;
  N.text = e.target.value; queueNoteSave(N);
  e.target.style.height = "auto"; e.target.style.height = e.target.scrollHeight + "px";
  if (N === curNote()){ clearTimeout(p2Timer); p2Timer = setTimeout(() => { if (!lp.open) render(); }, 300); }
});
document.addEventListener("click", e => {
  const pane = e.target.closest?.("#pane2"); if (!pane) return;
  const P = prefs.pane2, N = P && noteByFile(P.file); if (!N) return;
  const b = e.target.closest("[data-p2]"), seg = e.target.closest("[data-p2mode]"), wl = e.target.closest(".wlink"), box = e.target.closest("button.md-box[data-line]");
  const baseAct = e.target.closest(".base-block [data-act], .base-cell, .qb-edit");
  if (!b && !seg && !wl && !box && !baseAct) return;
  e.stopPropagation(); e.preventDefault();
  if (baseAct){ toast("Open the note in the main pane to change it."); return; }
  if (seg){ P.mode = seg.dataset.p2mode; savePrefs(); p2Sync(true); return; }
  if (wl){
    const l = splitLink(wl.dataset.link || "");
    if (isAttachment(l.name)){ openAttachment(l.name, l.head); return; }
    const f = l.name ? findNamed(l.name) : {N};
    if (f.N) p2Open(f.N.file, l.head); else if (f.L){ setView("list", f.L.file); render(); } else openLink(wl.dataset.link);
    return;
  }
  if (box){
    const i = +box.dataset.line, lines = N.text.split("\n");
    lines[i] = lines[i].replace(/\[([ xX])\]/, (_, c) => c === " " ? "[x]" : "[ ]"); N.text = lines.join("\n"); queueNoteSave(N);
    p2Sync(true); if (N === curNote()) rerenderNote(); return;
  }
  switch (b.dataset.p2){
    case "main": { const C = curNote() || curCanvas(); if (C) flushNote(C); openNote(N.file); break; }
    case "linked": P.linked = !P.linked; savePrefs(); p2Sync(true); break;
    case "swap": { const a = state.note; if (!a || !noteByFile(a)){ openNote(N.file); p2Close(); break; } flushNote(curNote()); P.file = a; savePrefs(); openNote(N.file); break; }
    case "close": p2Close(); break;
  }
}, true);

/* ================= a note in its own window ================= */
async function openNoteWindow(file){
  const N = noteByFile(file) || canvasByFile(file); if (!N) return;
  await flushNote(N);
  if (typeof window.pywebview?.api?.open_note_window === "function"){ if (await shell.call("open_note_window", file)) return; }
  const w = open(`/?solo=${encodeURIComponent(file)}`, "_blank", "popup,width=900,height=900");
  if (!w) toast("The window was blocked. Allow pop-ups for this page.");
}

/* ================= saved layouts ================= */
function layoutNow(){
  const files = [state.note, ...(prefs.tabs || []), prefs.pane2?.file].filter(Boolean);
  return {view:state.view === "graph" ? "graph" : "notes", note:state.note, tabs:[...(prefs.tabs || [])], tabAt:prefs.tabAt || 0, pane2:prefs.pane2?.file ? {...prefs.pane2} : null,
    modes:Object.fromEntries(files.map(f => [f, prefs.noteMode?.[f]]).filter(x => x[1])), pdf:state.pdf ? {...state.pdf} : null, graphLocal:!!prefs.graphLocal, outline:!!prefs.outlineOpen};
}
async function saveLayout(){
  const v = await ask({title:"Save this layout", text:"", textLabel:"Name", ok:"Save",
    note:"Keeps the open tabs, the note in the right pane, how each note is shown, the outline and any PDF beside the note. Load it again from the command palette (Ctrl+P)."});
  if (!v?.text) return;
  prefs.layouts = {...(prefs.layouts || {}), [v.text]:layoutNow()}; savePrefs(); toast(`Saved the layout “${v.text}”.`);
}
async function pickLayout(title, ok){
  const names = Object.keys(prefs.layouts || {});
  if (!names.length){ toast("No saved layouts yet. Use “Save this layout” first."); return null; }
  const v = await ask({title, choice:{label:"Layout", options:names.map(n => [n, n]), value:names[0]}, ok});
  return v ? v.choice : null;
}
async function loadLayout(name){
  name ??= await pickLayout("Load a layout", "Load"); const L = name && prefs.layouts?.[name]; if (!L) return;
  const N = curNote() || curCanvas(); if (N) await flushNote(N);
  if (lp.open) lpClose(false);
  Object.assign(prefs, {tabs:L.tabs.slice(), tabAt:L.tabAt, pane2:L.pane2 ? {...L.pane2} : prefs.pane2 && {...prefs.pane2, file:null}, noteMode:{...(prefs.noteMode || {}), ...L.modes}, graphLocal:L.graphLocal, outlineOpen:L.outline});
  state.note = prefs.note = L.note; savePrefs();
  setView(L.view === "graph" ? "graph" : "notes"); delete $("#sheet").dataset.key; render();
  if (L.pdf) pdfOpen(L.pdf.name, L.pdf.page); else if (state.pdf) pdfClose();
  toast(`Layout: ${name}.`);
}
async function deleteLayout(){ const name = await pickLayout("Delete a layout", "Delete"); if (!name) return; delete prefs.layouts[name]; savePrefs(); toast(`Deleted the layout “${name}”.`); }

/* ================= outline panel (drag headings to move their sections) ================= */
function sectionRange(lines, hs, i){ const end = hs.slice(i + 1).find(h => h.lvl <= hs[i].lvl); return [hs[i].line, end ? end.line : lines.length]; }
function moveSection(N, from, to, after){
  const lines = N.text.split("\n"), hs = headingsOf(N.text);
  if (!hs[from] || !hs[to] || from === to) return false;
  const [a, b] = sectionRange(lines, hs, from), [c, d] = sectionRange(lines, hs, to);
  if (hs[to].line >= a && hs[to].line < b) return false;            // into itself
  const block = lines.slice(a, b); while (block.length && !block[block.length - 1].trim()) block.pop(); block.push("");
  let at = after ? d : c;
  lines.splice(a, b - a);
  if (at > a) at -= b - a;
  if (at > 0 && lines[at - 1]?.trim()) block.unshift("");
  lines.splice(at, 0, ...block);
  N.text = lines.join("\n").replace(/\n{3,}/g, m => m.length > 3 ? "\n\n" : m).replace(/\n*$/, "\n");
  queueNoteSave(N); rerenderNote(); return true;
}
function siblingOf(hs, i, d){
  for (let k = i + d; k >= 0 && k < hs.length; k += d){ if (hs[k].lvl < hs[i].lvl) return -1; if (hs[k].lvl === hs[i].lvl) return k; }
  return -1;
}
function outlineHTML(N){
  const hs = headingsOf(N.text);
  if (!hs.length) return `<p class="md-empty">No headings yet. Start a line with # to make one.</p>`;
  const min = Math.min(...hs.map(h => h.lvl));
  return `<ol class="ol-list">${hs.map((h, i) => { const t = esc(plainText(h.text) || "(empty heading)");
    return `<li class="ol-row" draggable="true" data-i="${i}" style="padding-left:${(h.lvl - min) * 14}px"><button type="button" class="ol-go" data-ol="go" data-i="${i}" title="Go to it. Drag to move the section.">${t}</button><span class="ol-move"><button type="button" data-ol="up" data-i="${i}" aria-label="Move “${t}” up"${siblingOf(hs, i, -1) < 0 ? " disabled" : ""}>▲</button><button type="button" data-ol="down" data-i="${i}" aria-label="Move “${t}” down"${siblingOf(hs, i, 1) < 0 ? " disabled" : ""}>▼</button></span></li>`; }).join("")}</ol>`;
}
function outlineSync(){
  const box = $("#outline-pane"); if (!box) return;
  const N = curNote();
  if (!prefs.outlineOpen || !N || state.view !== "notes" || MODE){ box.hidden = true; return; }
  box.hidden = false;
  const h = outlineHTML(N); if (box.dataset.h !== h){ $("#ol-body").innerHTML = h; box.dataset.h = h; }
}
function toggleOutline(){ prefs.outlineOpen = !prefs.outlineOpen; savePrefs(); outlineSync(); if (prefs.outlineOpen) $("#ol-body .ol-go")?.focus(); }
let olDrag = null;
function initOutline(){
  const box = $("#outline-pane");
  box.addEventListener("click", e => {
    const b = e.target.closest("[data-ol]"); if (!b){ if (e.target.closest("#ol-close")){ prefs.outlineOpen = false; savePrefs(); outlineSync(); } return; }
    const N = curNote(); if (!N) return; const hs = headingsOf(N.text), i = +b.dataset.i;
    if (b.dataset.ol === "go"){ jumpToHeading(hs[i].text); return; }
    const j = siblingOf(hs, i, b.dataset.ol === "up" ? -1 : 1); if (j < 0) return;
    moveSection(N, i, j, b.dataset.ol === "down");
    setTimeout(() => { const nh = headingsOf(N.text), k = nh.findIndex(h => h.text === hs[i].text); box.querySelector(`[data-ol="${b.dataset.ol}"][data-i="${k}"]`)?.focus(); }, 30);
  });
  box.addEventListener("dragstart", e => { const r = e.target.closest(".ol-row"); if (!r) return; olDrag = +r.dataset.i; e.dataTransfer.effectAllowed = "move"; e.dataTransfer.setData("text/plain", r.textContent); r.classList.add("dragging"); });
  box.addEventListener("dragover", e => { const r = e.target.closest(".ol-row"); if (olDrag === null || !r) return; e.preventDefault(); box.querySelectorAll(".drop-before,.drop-after").forEach(x => x.classList.remove("drop-before", "drop-after"));
    const rc = r.getBoundingClientRect(); r.classList.add(e.clientY < rc.top + rc.height / 2 ? "drop-before" : "drop-after"); });
  box.addEventListener("drop", e => { const r = e.target.closest(".ol-row"); if (olDrag === null || !r) return; e.preventDefault(); e.stopPropagation();
    const after = r.classList.contains("drop-after"), from = olDrag; olDrag = null; const N = curNote(); if (N && !moveSection(N, from, +r.dataset.i, after)) toast("A section can't go inside itself."); });
  box.addEventListener("dragend", () => { olDrag = null; box.querySelectorAll(".dragging,.drop-before,.drop-after").forEach(x => x.classList.remove("dragging", "drop-before", "drop-after")); });
}

/* ================= slides from a note (--- between slides) ================= */
function slidesOf(text){
  const out = [[]]; let fence = false;
  for (const l of stripProps(text).split("\n")){
    if (/^\s*(```|~~~)/.test(l)) fence = !fence;
    if (!fence && /^---\s*$/.test(l)){ out.push([]); continue; }
    out[out.length - 1].push(l);
  }
  return out.map(s => s.join("\n").trim()).filter(Boolean);
}
const slides = {list:[], i:0};
function startSlides(){
  const N = curNote(); if (!N) return;
  slides.list = slidesOf(N.text); slides.i = 0;
  if (!slides.list.length){ toast("This note is empty."); return; }
  const box = $("#slides"); box.hidden = false; document.body.classList.add("presenting");
  drawSlide(); box.focus();
  try { box.requestFullscreen?.().catch(() => {}); } catch {}
  if (slides.list.length === 1) toast("Put a line with just --- between slides.");
}
function drawSlide(){
  const box = $("#slides"); fnCtx = footnotesOf(slides.list.join("\n\n"));
  $("#slide-body").innerHTML = mdHTML(slides.list[slides.i], {inner:true, embed:true});
  $("#slide-count").textContent = `${slides.i + 1} / ${slides.list.length}`;
  box.scrollTop = 0;
}
function stepSlide(d){ const n = Math.max(0, Math.min(slides.list.length - 1, slides.i + d)); if (n !== slides.i){ slides.i = n; drawSlide(); } }
function endSlides(){ $("#slides").hidden = true; document.body.classList.remove("presenting"); if (document.fullscreenElement) document.exitFullscreen().catch(() => {}); }
function initSlides(){
  const box = $("#slides");
  box.addEventListener("keydown", e => {
    if (["ArrowRight", "PageDown", " ", "Enter"].includes(e.key)){ e.preventDefault(); stepSlide(1); }
    else if (["ArrowLeft", "PageUp", "Backspace"].includes(e.key)){ e.preventDefault(); stepSlide(-1); }
    else if (e.key === "Home"){ e.preventDefault(); slides.i = 0; drawSlide(); }
    else if (e.key === "End"){ e.preventDefault(); slides.i = slides.list.length - 1; drawSlide(); }
    else if (e.key === "Escape"){ e.preventDefault(); e.stopPropagation(); endSlides(); }
  });
  box.addEventListener("click", e => {
    if (e.target.closest("#slide-end")){ endSlides(); return; }
    if (e.target.closest("#slide-prev")){ stepSlide(-1); return; }
    if (e.target.closest("#slide-next") || !e.target.closest("button, a, .code-wrap, .wlink")) stepSlide(1);
  });
  document.addEventListener("fullscreenchange", () => { if (!document.fullscreenElement && !box.hidden) box.focus(); });
}

/* ================= audio recorder ================= */
const rec = {mr:null, chunks:[], t0:0, timer:0, stream:null};
async function startRecording(){
  if (rec.mr) return;
  const N = curNote(); if (!N){ toast("Open a note first. The recording goes into it."); return; }
  if (!navigator.mediaDevices?.getUserMedia){ toast("Recording isn't available here."); return; }
  try { rec.stream = await navigator.mediaDevices.getUserMedia({audio:true}); }
  catch { toast("Couldn't use the microphone. Check it's plugged in and allowed in Windows' privacy settings."); return; }
  const type = ["audio/webm;codecs=opus", "audio/webm", "audio/ogg;codecs=opus"].find(t => window.MediaRecorder?.isTypeSupported?.(t)) || "";
  rec.chunks = []; rec.file = N.file;
  rec.mr = new MediaRecorder(rec.stream, type ? {mimeType:type} : {});
  rec.mr.ondataavailable = e => e.data.size && rec.chunks.push(e.data);
  rec.mr.start(1000); rec.t0 = Date.now();
  const bar = $("#rec-bar"); bar.hidden = false;
  const tick = () => { const s = Math.floor((Date.now() - rec.t0) / 1000); $("#rec-time").textContent = `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`; };
  tick(); rec.timer = setInterval(tick, 500);
  $("#rec-stop").focus();
}
function stopRecording(keep){
  if (!rec.mr) return;
  const mr = rec.mr; rec.mr = null; clearInterval(rec.timer); $("#rec-bar").hidden = true;
  mr.onstop = async () => {
    rec.stream?.getTracks().forEach(t => t.stop()); rec.stream = null;
    if (!keep || !rec.chunks.length) return;
    const ext = /ogg/.test(mr.mimeType) ? "ogg" : "webm", stamp = `${todayIso()} ${new Date().toTimeString().slice(0, 8).replace(/:/g, "")}`;
    const file = new File(rec.chunks, `Recording ${stamp}.${ext}`, {type:mr.mimeType || "audio/webm"});
    if (state.note !== rec.file && noteByFile(rec.file)) openNote(rec.file);
    const N = curNote(); if (N && noteMode(N) === "read") setNoteMode(N, prefs.lastEditMode || "live");
    await insertImages([file], $("#lp-edit") || $("#note-text"));
    toast("Saved the recording in the note.");
  };
  mr.stop();
}

/* ================= random note, unique notes ================= */
function randomNote(){
  const pool = state.notes.filter(n => n.file !== state.note);
  if (!pool.length){ toast("There's only one note."); return; }
  const N = curNote(); if (N) flushNote(N);
  openNote(pool[Math.floor(Math.random() * pool.length)].file);
}
async function uniqueNote(){
  const d = new Date(), p = n => String(n).padStart(2, "0");
  let name = `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}${p(d.getHours())}${p(d.getMinutes())}`;
  if (state.notes.some(n => stem(n.file) === name)) name += p(d.getSeconds());
  try { await createNote(name, "", settings.uniqueFolder || ""); } catch { toast("Could not make the note."); }
}
async function uniqueFolderAsk(){
  const v = await ask({title:"Folder for unique notes", folder:settings.uniqueFolder || "", folderLabel:"Put new unique notes in", ok:"Save",
    note:"A unique note is named by the date and time it was made, like 202612081430. Useful for a Zettelkasten."});
  if (!v) return; settings.uniqueFolder = v.folder; saveSettings(false); toast(`Unique notes go in ${v.folder || "the top level"}.`);
}

/* ================= web clipper ================= */
function openClip(url = ""){
  if (MODE) return;
  const d = $("#dlg-clip"); if (d.open) { $("#clip-url").value = url || $("#clip-url").value; return; }
  $("#clip-url").value = url; $("#clip-status").textContent = ""; $("#clip-ok").disabled = false;
  $("#clip-folder").innerHTML = folderOptions(settings.clipFolder ?? "Clippings");
  if (![...$("#clip-folder").options].some(o => o.value === (settings.clipFolder ?? "Clippings"))) $("#clip-folder").insertAdjacentHTML("beforeend", `<option value="${esc(settings.clipFolder ?? "Clippings")}" selected>${esc(settings.clipFolder ?? "Clippings")} (new)</option>`);
  $("#clip-bm").href = `javascript:(()=>{window.open('${location.origin}/?clip='+encodeURIComponent(location.href),'whetclip','width=760,height=620')})()`;
  d.returnValue = ""; d.showModal(); (url ? $("#clip-ok") : $("#clip-url")).focus();
}
async function runClip(){
  const url = $("#clip-url").value.trim(), folder = $("#clip-folder").value;
  if (!/^https?:\/\//i.test(url)){ $("#clip-status").textContent = "Give a web address starting with http:// or https://"; $("#clip-url").focus(); return; }
  $("#clip-status").textContent = "Getting the page…"; $("#clip-ok").disabled = true;
  try {
    const r = await api("POST", "/api/clip", {url});
    const title = oneLine(r.title).replace(/[\\/:*?"<>|]/g, "-").slice(0, 100) || "Clipped page";
    const text = `---\nsource: ${r.url}\nsite: ${r.site}\nclipped: ${todayIso()}\ntags: [clipping]\n---\n# ${oneLine(r.title)}\n\n${r.markdown}`;
    settings.clipFolder = folder; saveSettings(false);
    $("#dlg-clip").close();
    await createNote(title, text, folder);
    toast("Clipped. The page's pictures stay on the web; the text is yours.");
  } catch (e){ $("#clip-status").textContent = e.message || "Could not clip that page."; $("#clip-ok").disabled = false; }
}

/* ================= vaults ================= */
async function loadVaults(){ try { const r = await api("GET", "/api/vaults"); state.vaults = r.vaults; state.vault = r.vault; } catch { state.vaults = [{name:"Notes", main:true}]; state.vault = "Notes"; } }
async function vaultSwitch(name){
  if (name === state.vault) return;
  await Promise.all([...state.notes, ...(state.canvases || [])].map(flushNote));
  try { await api("POST", "/api/vaults", {action:"switch", name}); } catch (e){ toast(e.message || "Could not switch."); return; }
  prefs.tabs = []; prefs.tabAt = 0; if (prefs.pane2) prefs.pane2.file = null; prefs.note = null; savePrefs();
  location.reload();
}
async function vaultNew(){
  const v = await ask({title:"New vault", text:"", textLabel:"Name", ok:"Make it",
    note:"A vault is a separate notes folder, with its own notes, attachments, templates and bookmarks. New vaults go in the vaults folder beside the notes folder, so Git and OneDrive sync them too. Lists stay shared."});
  if (!v?.text) return;
  try { await api("POST", "/api/vaults", {action:"create", name:v.text}); await loadVaults(); vaultSwitch(v.text); } catch (e){ toast(e.message || "Could not make the vault."); }
}
async function vaultAdd(){
  let path = null;
  if (typeof window.pywebview?.api?.pick_folder === "function") path = await shell.call("pick_folder");
  if (!path){ const v = await ask({title:"Open a folder as a vault", text:"", textLabel:"The folder's full path, e.g. C:\\Users\\me\\Documents\\Old notes", ok:"Next"}); if (!v?.text) return; path = v.text; }
  const n = await ask({title:"Name the vault", text:path.split(/[\\/]/).filter(Boolean).pop() || "", textLabel:"Name", ok:"Add"});
  if (!n?.text) return;
  try { await api("POST", "/api/vaults", {action:"add", name:n.text, path}); await loadVaults(); vaultSwitch(n.text); } catch (e){ toast(e.message || "Could not add the folder."); }
}
async function vaultRemove(){
  const others = (state.vaults || []).filter(v => !v.main);
  if (!others.length){ toast("There's only the main vault."); return; }
  const v = await ask({title:"Forget a vault", choice:{label:"Vault", options:others.map(x => [x.name, x.name]), value:others[0].name}, ok:"Forget it",
    note:"Only takes it off this list. The folder and its notes stay where they are."});
  if (!v) return;
  try { const r = await api("POST", "/api/vaults", {action:"remove", name:v.choice}); if (r.vault !== state.vault) location.reload(); else { await loadVaults(); render(); } } catch { toast("Could not remove it."); }
}
function vaultMenu(at){
  openMenu(at, [{label:"Vaults (separate notes folders)"}, ...(state.vaults || []).map(v => ({label:`${v.name === state.vault ? "✓ " : "    "}${v.name}`, run:() => vaultSwitch(v.name)})), "-",
    {label:"New vault…", run:vaultNew}, {label:"Open a folder as a vault…", run:vaultAdd}, {label:"Forget a vault…", run:vaultRemove}]);
}

/* ================= several cursors (Ctrl+D, Ctrl+Shift+L, Alt+click) ================= */
const mc = {ta:null, extra:[], busy:false, prev:null};
function mcClear(){ if (!mc.extra.length && !mc.ta) return; mc.extra = []; mc.ta = null; document.querySelectorAll(".mc-mirror").forEach(m => m.remove()); }
function mcAll(ta){
  const all = [...mc.extra, {s:ta.selectionStart, e:ta.selectionEnd, p:true}].sort((a, b) => a.s - b.s), out = [];
  for (const r of all){ const last = out[out.length - 1]; if (last && r.s < last.e || last && r.s === last.s){ if (r.p) last.p = true; continue; } out.push(r); }
  return out;
}
function mcPaint(ta){
  document.querySelectorAll(".mc-mirror").forEach(m => m.remove());
  if (!mc.extra.length) return;
  const main = $("#main"), cs = getComputedStyle(ta), div = document.createElement("div");
  for (const p of ["fontFamily", "fontSize", "fontWeight", "fontStyle", "lineHeight", "letterSpacing", "paddingTop", "paddingRight", "paddingBottom", "paddingLeft",
    "borderTopWidth", "borderRightWidth", "borderBottomWidth", "borderLeftWidth", "borderStyle", "boxSizing", "tabSize", "textIndent", "wordSpacing"]) div.style[p] = cs[p];
  let x = 0, y = 0, el = ta; while (el && el !== main){ x += el.offsetLeft; y += el.offsetTop; el = el.offsetParent; }
  Object.assign(div.style, {left:x + "px", top:y + "px", width:ta.offsetWidth + "px", height:ta.offsetHeight + "px"});
  div.className = "fb-mirror mc-mirror"; div.setAttribute("aria-hidden", "true");
  const v = ta.value; let html = "", last = 0;
  for (const r of mc.extra.slice().sort((a, b) => a.s - b.s)){
    if (r.s < last) continue;
    html += esc(v.slice(last, r.s)) + (r.s === r.e ? `<span class="mc-caret"></span>` : `<mark class="mc-sel">${esc(v.slice(r.s, r.e))}</mark>`); last = r.e;
  }
  div.innerHTML = html + esc(v.slice(last)) + "\n";
  main.append(div);
}
function mcNote(n){ if (n === 2) toast("2 cursors. Type to change every one. Esc goes back to one."); }
function mcAddNext(ta, every){
  const v = ta.value, s = ta.selectionStart, e = ta.selectionEnd;
  if (mc.ta !== ta){ mc.extra = []; mc.ta = ta; }
  if (s === e){
    const L = v.slice(0, s).match(/[\p{L}\p{N}_]*$/u)[0].length, R = v.slice(s).match(/^[\p{L}\p{N}_]*/u)[0].length;
    if (!L && !R) return; ta.setSelectionRange(s - L, s + R); if (!every) return;
    return mcAddNext(ta, true);
  }
  const word = v.slice(s, e), taken = mcAll(ta), starts = [];
  for (let k = v.indexOf(word); k >= 0; k = v.indexOf(word, k + 1)) starts.push(k);
  const free = starts.filter(k => !taken.some(r => k < r.e && k + word.length > r.s));
  if (!free.length){ toast(every ? "Every match already has a cursor." : "No more matches."); return; }
  const before = mc.extra.length + 1;
  if (every) for (const k of free) mc.extra.push({s:k, e:k + word.length});
  else {
    const end = Math.max(...taken.map(r => r.e)), k = free.find(x => x >= end) ?? free[0];
    mc.extra.push({s, e}); ta.setSelectionRange(k, k + word.length);
  }
  mcPaint(ta); if (before === 1) mcNote(mc.extra.length + 1);
}
function mcLine(ta, d){
  const v = ta.value, p = ta.selectionStart, ls = v.lastIndexOf("\n", p - 1) + 1, col = p - ls;
  let ns;
  if (d < 0){ if (!ls) return; ns = v.lastIndexOf("\n", ls - 2) + 1; }
  else { const le = v.indexOf("\n", p); if (le < 0) return; ns = le + 1; }
  const ne = v.indexOf("\n", ns), len = (ne < 0 ? v.length : ne) - ns, q = ns + Math.min(col, len);
  if (mc.ta !== ta){ mc.extra = []; mc.ta = ta; }
  mc.extra.push({s:ta.selectionStart, e:ta.selectionEnd}); ta.setSelectionRange(q, q); mcPaint(ta); if (mc.extra.length === 1) mcNote(2);
}
function mcBeforeInput(e){
  const ta = e.target; if (mc.busy || mc.ta !== ta || !mc.extra.length) return;
  const t = e.inputType; let ins = null;
  if (t === "insertText" || t === "insertReplacementText" || t === "insertFromPaste") ins = e.data ?? e.dataTransfer?.getData("text/plain") ?? null;
  else if (t === "insertLineBreak" || t === "insertParagraph") ins = "\n";
  else if (!/^delete(Content|Word)(Backward|Forward)$/.test(t)){ mcClear(); return; }
  if ((t === "insertText" || t === "insertFromPaste") && ins === null){ mcClear(); return; }
  e.preventDefault();
  const v = ta.value, rs = mcAll(ta); let out = "", last = 0; const next = [];
  for (const r of rs){
    let s = r.s, en = r.e;
    if (s === en && ins === null){
      if (/Forward$/.test(t)) en = Math.min(v.length, en + 1);
      else if (/Word/.test(t)){ const m = v.slice(last, s).match(/[\p{L}\p{N}_]+\s*$|\s+$|.$/u); s -= m ? m[0].length : 0; }
      else s = Math.max(last, s - 1);
    }
    out += v.slice(last, s) + (ins ?? ""); next.push({c:out.length, p:r.p}); last = en;
  }
  out += v.slice(last);
  const main = $("#main"), y = main.scrollTop;
  mc.busy = true;
  try { ta.setSelectionRange(0, v.length); document.execCommand("insertText", false, out); } finally { mc.busy = false; }
  if (ta.value !== out){ ta.value = out; ta.dispatchEvent(new Event("input", {bubbles:true})); }
  main.scrollTop = y;
  const p = next.find(x => x.p) || next[next.length - 1];
  mc.extra = next.filter(x => x !== p).map(x => ({s:x.c, e:x.c})); mc.ta = ta;
  ta.setSelectionRange(p.c, p.c); mcPaint(ta);
}
document.addEventListener("beforeinput", e => { if (e.target.id === "note-text" || e.target.id === "lp-edit") mcBeforeInput(e); }, true);
document.addEventListener("mousedown", e => {
  const ta = e.target.closest?.("#note-text, #lp-edit");
  if (ta && e.altKey && e.button === 0){ mc.prev = {ta, s:ta.selectionStart, e:ta.selectionEnd}; return; }
  if (mc.extra.length && !e.target.closest?.("#menu")) mcClear();
}, true);
document.addEventListener("mouseup", e => {
  const ta = e.target.closest?.("#note-text, #lp-edit"); if (!ta || !mc.prev || mc.prev.ta !== ta) return;
  const pr = mc.prev; mc.prev = null;
  setTimeout(() => { if (mc.ta !== ta){ mc.extra = []; mc.ta = ta; } if (!(pr.s === ta.selectionStart && pr.e === ta.selectionEnd)){ mc.extra.push({s:pr.s, e:pr.e}); mcPaint(ta); if (mc.extra.length === 1) mcNote(2); } }, 0);
}, true);
/* Keys for several cursors. Returns true when it used the key. */
function mcKeys(e, ta){
  const mod = e.ctrlKey || e.metaKey;
  if (mod && !e.altKey && e.key.toLowerCase() === "d" && !e.shiftKey){ e.preventDefault(); mcAddNext(ta, false); return true; }
  if (mod && e.shiftKey && e.key.toLowerCase() === "l"){ e.preventDefault(); mcAddNext(ta, true); return true; }
  if (e.altKey && e.shiftKey && (e.key === "ArrowUp" || e.key === "ArrowDown")){ e.preventDefault(); mcLine(ta, e.key === "ArrowUp" ? -1 : 1); return true; }
  if (mc.extra.length && e.key === "Escape"){ e.preventDefault(); e.stopPropagation(); mcClear(); return true; }
  if (mc.extra.length && /^(Arrow|Home|End|Page)/.test(e.key)) mcClear();
  return false;
}

/* ================= move text out to a new note; merge notes ================= */
let noteSel = null;   // the last text selected in the note being written in
function trackSel(ta){
  const N = curNote(); if (!N || !ta) return;
  if (ta.selectionStart === ta.selectionEnd){ noteSel = null; return; }
  const base = ta.id === "lp-edit" ? lineStart(N.text.split("\n"), lp.from) : 0;
  noteSel = {file:N.file, from:base + ta.selectionStart, to:base + ta.selectionEnd, text:ta.value.slice(ta.selectionStart, ta.selectionEnd)};
}
for (const ev of ["keyup", "mouseup", "select"]) document.addEventListener(ev, e => { if (e.target?.id === "note-text" || e.target?.id === "lp-edit") trackSel(e.target); }, true);
async function extractSelection(){
  const S = noteSel, N = S && noteByFile(S.file);
  if (!N || N.text.slice(S.from, S.to) !== S.text){ toast("Select the text to move first (in the note itself), then try again."); return; }
  const first = (S.text.split("\n").find(l => l.trim()) || "").replace(/^#+\s*|^[-*+]\s+(\[[ xX]\]\s+)?/g, "").replace(/[\\/:*?"<>|#^\[\]]/g, "").trim().slice(0, 60);
  const v = await ask({title:"Move the selected text to a new note", text:first, textLabel:"New note's title", folder:noteFolder(N.file), ok:"Move it",
    choice:{label:"Leave behind", options:[["link", "A link to the new note"], ["embed", "The new note, embedded (shows its text here)"], ["none", "Nothing"]], value:"link"}});
  if (!v?.text) return;
  if (N.text.slice(S.from, S.to) !== S.text){ toast("The note changed meanwhile. Select the text again."); return; }
  if (lp.open) lpClose(false);
  try {
    let body = S.text.replace(/^\n+|\s+$/g, "") + "\n";
    const hm = body.match(/^#{1,6}\s+(.+)\n/); if (hm && oneLine(hm[1]) === v.text) body = body.slice(hm[0].length).replace(/^\n+/, "");
    const r = await api("POST", "/api/notes", {title:v.text, text:body, folder:v.folder});
    state.notes.push({file:r.file, mtime:r.mtime, text:body, timer:null, saving:null, again:false});
    const name = stem(r.file), leave = v.choice === "link" ? `[[${name}]]` : v.choice === "embed" ? `![[${name}]]` : "";
    N.text = N.text.slice(0, S.from) + leave + N.text.slice(S.to); noteSel = null;
    queueNoteSave(N); delete $("#sheet").dataset.key; render();
    toast(`Moved to “${name}”.`, "Open it", () => openNote(r.file));
  } catch { toast("Could not make the new note."); }
}
async function mergeNote(){
  const N = curNote(); if (!N) return;
  const others = state.notes.filter(n => n !== N).sort(byNoteName);
  if (!others.length){ toast("There's no other note to merge into."); return; }
  const v = await ask({title:`Merge “${stem(N.file)}” into another note`, choice:{label:"Add it to the end of", options:others.map(n => [n.file, n.file.replace(/\.md$/i, "")]), value:others[0].file}, ok:"Merge",
    note:`Its text goes at the end of the note you pick, links to “${stem(N.file)}” are changed to point there, and “${stem(N.file)}” goes to notes\\_bin.`});
  if (!v) return;
  const T = noteByFile(v.choice); if (!T) return;
  if (lp.open) lpClose(false);
  await flushNote(N);
  const props = propsOf(N.text), body = stripProps(N.text).trim();
  T.text = T.text.replace(/\s*$/, "") + `\n\n## ${stem(N.file)}\n\n` + body + "\n";
  if (props.tags){ const add = [...noteTags(N.text)].filter(t => !noteTags(T.text).has(t)); if (add.length) T.text = setProp(T.text, "tags", `[${[...noteTags(T.text), ...add].join(", ")}]`); }
  queueNoteSave(T); await flushNote(T);
  try { await api("POST", "/api/delete", {kind:"notes", file:N.file}); } catch { toast("Merged, but could not move the old note to the bin."); }
  state.notes = state.notes.filter(n => n !== N);
  updateLinks(stem(N.file), stem(T.file));
  openNote(T.file); toast(`Merged into “${stem(T.file)}”.`);
}

/* ================= dropping files and links ================= */
async function importNotes(files, folder){
  let n = 0;
  for (const f of files){
    const canvas = /\.canvas$/i.test(f.name), title = f.name.replace(/\.(md|markdown|canvas)$/i, "");
    try { await api("POST", "/api/notes", {title, text:await f.text(), folder, ext:canvas ? "canvas" : undefined}); n++; } catch { toast(`Could not add “${f.name}”.`); }
  }
  if (n){ await refresh(true); toast(`Added ${n} note${n === 1 ? "" : "s"}${folder ? " to " + folder.replace(/\//g, " / ") : ""}.`); }
}
async function attachToItem(files, L, id){
  const names = [];
  for (const f of files){ try { names.push(await uploadFile(f)); } catch (e){ toast(e?.message || `Could not save “${f.name}”.`); } }
  const fnd = findEntry(L.doc, id); if (!names.length || !fnd) return;
  mutate(() => fnd.e.text = fnd.e.text + names.map(n => ` [[${n}]]`).join(""), L);
  toast(names.length === 1 ? `Attached “${names[0]}”. Click it to open.` : `Attached ${names.length} files.`);
}
async function dropToNewNote(files, folder = ""){
  const stamp = `${todayIso()} ${new Date().toTimeString().slice(0, 5).replace(":", "")}`;
  try { await createNote(`Dropped files ${stamp}`, "", folder); } catch { toast("Could not make a note for the files."); return; }
  insertImages(files, $("#lp-edit") || $("#note-text"));
}
function dropTarget(e){
  const notes = state.view === "notes" || state.view === "graph";
  const folderEl = e.target.closest?.(".tf[data-folder], .tf-kids, .tree-root");
  const folder = folderEl ? (folderEl.closest(".tf")?.dataset.folder ?? folderEl.previousElementSibling?.dataset?.folder ?? folderEl.dataset.folder ?? "") : null;
  return {notes, folder};
}

/* ================= graph: filter, local graph, colour groups ================= */
const GRAPH_COLOURS = [["Blue", "#a8c8f0"], ["Orange", "#f6c39a"], ["Green", "#b9e0a5"], ["Pink", "#f4b6c8"], ["Lilac", "#d7c4ef"], ["Yellow", "#f3e19b"]];
function graphFilter(g){
  const groups = (prefs.graphGroups || []).map(x => ({...x, q:qParse(x.query || "")}));
  for (const n of g.nodes){
    n.gi = 0; n.gc = null; const N = n.kind === "note" ? noteByFile(n.file) : null; if (!N) continue;
    const k = groups.findIndex(x => x.query && qMatch(x.q, qCtx(N)));
    if (k >= 0){ n.gi = k + 1; n.gc = GRAPH_COLOURS[(groups[k].colour ?? k) % GRAPH_COLOURS.length][1]; }
  }
  let keep = null;
  if (prefs.graphFilter?.trim()){ const q = qParse(prefs.graphFilter); keep = new Set(g.nodes.filter(n => n.kind !== "note" || qMatch(q, qCtx(noteByFile(n.file)))).map(n => n.id)); }
  if (prefs.graphLocal && state.note && noteByFile(state.note)){
    const start = "n:" + state.note, depth = Math.max(1, Math.min(3, +prefs.graphDepth || 1)), near = new Map();
    for (const [a, b] of g.edges){ if (!near.has(a)) near.set(a, []); if (!near.has(b)) near.set(b, []); near.get(a).push(b); near.get(b).push(a); }
    const seen = new Set([start]); let front = [start];
    for (let d = 0; d < depth; d++){ const nx = []; for (const id of front) for (const o of near.get(id) || []) if (!seen.has(o) && (!keep || keep.has(o))){ seen.add(o); nx.push(o); } front = nx; }
    keep = seen;
  }
  if (!keep) return g;
  const nodes = g.nodes.filter(n => keep.has(n.id)), ids = new Set(nodes.map(n => n.id));
  const edges = g.edges.filter(([a, b]) => ids.has(a) && ids.has(b));
  for (const n of nodes) n.deg = 0;
  const byId = new Map(nodes.map(n => [n.id, n])); for (const [a, b] of edges){ byId.get(a).deg++; byId.get(b).deg++; }
  return {nodes, edges};
}
function graphControlsHTML(){
  const groups = prefs.graphGroups || [], N = noteByFile(state.note || "");
  return `<div class="graph-ctl">
    <label class="chk"><input type="checkbox" id="graph-local"${prefs.graphLocal ? " checked" : ""}${N ? "" : " disabled"}> Only around ${N ? `“${esc(stem(N.file))}”` : "the open note"}</label>
    <label class="chk">Steps out <select id="graph-depth">${[1, 2, 3].map(d => `<option${(+prefs.graphDepth || 1) === d ? " selected" : ""}>${d}</option>`).join("")}</select></label>
    <label class="chk">Filter <input type="search" id="graph-filter" value="${esc(prefs.graphFilter || "")}" placeholder="e.g. tag:#msc -path:Daily" aria-label="Show only notes matching"></label></div>
    <details class="graph-groups"${groups.length ? " open" : ""}><summary><b>Colour groups</b> (${groups.length})</summary>
    <p>Notes matching a group are filled in its colour and show its number, so you can tell groups apart without colour.</p>
    ${groups.map((g, i) => `<div class="gg-row" data-i="${i}"><b class="gg-n" style="background:${GRAPH_COLOURS[(g.colour ?? i) % 6][1]}">${i + 1}</b><input class="gg-q" value="${esc(g.query || "")}" placeholder="e.g. tag:#maths" aria-label="Group ${i + 1} search">
      <select class="gg-c" aria-label="Group ${i + 1} colour">${GRAPH_COLOURS.map(([n], k) => `<option value="${k}"${(g.colour ?? i) % 6 === k ? " selected" : ""}>${n}</option>`).join("")}</select>
      <button type="button" class="btn small" data-act="graph-group-del" data-i="${i}">Remove</button></div>`).join("")}
    <button type="button" class="btn small" data-act="graph-group-add">+ Add a group</button></details>`;
}

function fnJump(btn){
  const k = btn.dataset.fn, root = btn.closest(".note-read, #slide-body, .p2-read") || document;
  const el = root.querySelector(`.footnotes [data-fn="${CSS.escape(k)}"], .fn-def[data-fn="${CSS.escape(k)}"]`);
  if (el){ el.scrollIntoView({block:"center"}); el.classList.add("flash"); setTimeout(() => el.classList.remove("flash"), 1600); }
  else toast(btn.title);
}
const searchQ = () => { const q = state.search; return (state.searchRaw || "").trim().toLowerCase() === q ? state.searchRaw.trim() : q; };
function listItemCtx(L, e){
  const raw = e.text + (e.note.length ? "\n" + e.note.join("\n") : "");
  return {N:null, file:L.file.toLowerCase(), stem:L.doc.title.toLowerCase(), raw, low:raw.toLowerCase(), lines:raw.split("\n"), sections:[raw], props:{}, tags:new Set(), level:"line"};
}

/* ================= wiring for all of the above ================= */
$("#rec-stop").onclick = () => stopRecording(true);
$("#rec-cancel").onclick = () => stopRecording(false);
$("#clip-ok").onclick = e => { e.preventDefault(); runClip(); };
$("#clip-url").addEventListener("keydown", e => { if (e.key === "Enter"){ e.preventDefault(); runClip(); } });
$("#clip-bm").onclick = e => { e.preventDefault(); toast("Drag this button onto your browser's bookmarks bar, then click it on any web page."); };
$("#sheet").addEventListener("click", e => {
  if (e.target.closest("#pane2")) return;
  const cell = e.target.closest(".base-cell.edit"); if (cell && !e.target.closest("input, .wlink, a")){ baseEditCell(cell); return; }
  const act = e.target.closest("[data-act]"); if (!act) return;
  const N = curNote();
  switch (act.dataset.act){
    case "tab-close": closeTab(+act.dataset.i); break;
    case "tab-new": openSwitcher(); state.switchNewTab = true; break;
    case "bm-open": bmOpen(act.dataset.bm); break;
    case "bm-search": bmAdd({type:"search", query:searchQ()}); break;
    case "vault-menu": vaultMenu(act); break;
    case "fn-jump": fnJump(act); break;
    case "block-src": {
      if (!N) break; const at = lpLine(+act.dataset.line);
      if (noteMode(N) === "live"){ lpClose(true); const b = lpBlocks(N.text.split("\n")).find(x => x.from === at); if (b) lpOpen(b.from, b.to, 0); }
      else setNoteMode(N, "edit");
      break;
    }
    case "base-view": baseEdit(act, body => specSet(body, "view", act.dataset.view)); break;
    case "base-sort": baseEdit(act, body => { const o = baseSpec(body.join("\n")), [c, d] = o.sort.split(/\s+/), col = act.dataset.col;
      return specSet(body, "sort", c && c.toLowerCase() === col.toLowerCase() && !/^desc/i.test(d || "") ? col + " desc" : col); }); break;
    case "base-filter": baseSetFilter(act); break;
    case "base-col": baseAddColumn(act); break;
    case "pe-add": addPropertyAsk(); break;
    case "pe-raw": { const ed = act.closest(".props-ed"); lpClose(true); lpOpen(+ed.dataset.from, +ed.dataset.to, 0); break; }
    case "pe-del": { const {r} = peRow(act); if (!r || !N) break; N.text = setProp(N.text, r.k, null); queueNoteSave(N); rerenderNote(); break; }
    case "pe-chip-del": { const {r} = peRow(act); if (!r) break; propWrite(r.k, "list", (r.list || (r.raw ? [r.raw] : [])).filter((_, i) => i !== +act.dataset.i)); break; }
    case "pe-type": {
      const {r} = peRow(act); if (!r) break;
      openMenu(act, PROP_TYPES.map(([t, name]) => ({label:(propType(r) === t ? "✓ " : "    ") + name, run:() => {
        settings.propTypes = {...(settings.propTypes || {}), [r.k.toLowerCase()]:t}; saveSettings(false);
        const v = r.list ? r.list.join(", ") : r.raw.replace(/^["']|["']$/g, ""), M = curNote(); if (!M) return;
        const nv = t === "list" ? `[${(r.list || (v ? v.split(",").map(x => x.trim()) : [])).join(", ")}]` : t === "checkbox" ? (/^(true|yes|1)$/i.test(v) ? "true" : "false")
          : t === "number" ? (isNaN(parseFloat(v)) ? "" : String(parseFloat(v))) : t === "date" ? (v.match(/\d{4}-\d{2}-\d{2}/) || [""])[0]
          : t === "datetime" ? (v.match(/\d{4}-\d{2}-\d{2}/) || [todayIso()])[0] + "T" + (v.match(/\d{2}:\d{2}/) || ["09:00"])[0] : v;
        M.text = setProp(M.text, r.k, nv); queueNoteSave(M); rerenderNote();
      }})));
      break;
    }
    case "graph-group-add": prefs.graphGroups = [...(prefs.graphGroups || []), {query:"", colour:(prefs.graphGroups || []).length % 6}]; savePrefs(); render(); setTimeout(() => [...document.querySelectorAll(".gg-q")].pop()?.focus(), 30); break;
    case "graph-group-del": prefs.graphGroups.splice(+act.dataset.i, 1); savePrefs(); render(); break;
  }
});
$("#sheet").addEventListener("change", e => {
  const t = e.target;
  if (t.matches?.(".pe-in")){ const {r} = peRow(t); if (r) propWrite(r.k, t.dataset.type, t.dataset.type === "checkbox" ? t.checked : t.value.trim()); return; }
  if (t.id === "graph-local"){ prefs.graphLocal = t.checked; savePrefs(); render(); }
  if (t.id === "graph-depth"){ prefs.graphDepth = +t.value; savePrefs(); render(); }
  if (t.id === "graph-filter"){ prefs.graphFilter = t.value.trim(); savePrefs(); render(); }
  const gg = t.closest?.(".gg-row");
  if (gg){ const g = prefs.graphGroups[+gg.dataset.i]; if (t.matches(".gg-q")) g.query = t.value.trim(); if (t.matches(".gg-c")) g.colour = +t.value; savePrefs(); render(); }
});
$("#sheet").addEventListener("keydown", e => {
  const t = e.target;
  if (t.matches?.(".pe-add") && e.key === "Enter"){
    e.preventDefault(); const {r} = peRow(t), v = t.value.trim(); if (!r || !v) return;
    propWrite(r.k, "list", [...(r.list || (r.raw ? [r.raw] : [])), /^tags?$/i.test(r.k) ? v.replace(/^#/, "") : v]);
    setTimeout(() => document.querySelector(`.pe-row[data-key="${CSS.escape(r.k)}"] .pe-add`)?.focus(), 30);
  } else if (t.matches?.(".pe-in") && e.key === "Enter"){ e.preventDefault(); t.blur(); }
  else if (t.matches?.(".base-cell.edit") && (e.key === "Enter" || e.key === "F2")){ e.preventDefault(); baseEditCell(t); }
  else if (t.id === "graph-filter" && e.key === "Enter"){ e.preventDefault(); t.blur(); }
});
$("#sheet").addEventListener("auxclick", e => {
  if (e.button !== 1) return;
  const t = e.target.closest(".ntab[data-note]"); if (t){ e.preventDefault(); closeTab((prefs.tabs || []).indexOf(t.dataset.note)); return; }
  const n = e.target.closest(".tn[data-note]"); if (n){ e.preventDefault(); openInNewTab(n.dataset.note); return; }
  const wl = e.target.closest(".wlink"); if (wl && !wl.closest("#pane2")){ e.preventDefault(); openLink(wl.dataset.link, {ctrlKey:true}); }
});


/* ================= themes made in the app ================= */
const TH_COLOURS = [
  ["Page", "desk", "Desk (around the paper)"], ["Page", "paper", "Paper"], ["Page", "margin", "Margin line"],
  ["Page", "bind", "Top bar and binding"], ["Page", "bind-ink", "Text on the top bar"],
  ["Page", "desk-ink", "Text on the desk"], ["Page", "desk-soft", "Soft text on the desk"],
  ["Text", "ink", "Text"], ["Text", "ink-soft", "Soft text"], ["Text", "ink-faint", "Faint text (hints)"],
  ["Text", "pen", "Links and ticks"], ["Text", "warn", "Warnings"], ["Text", "stamp", "Overdue stamp"],
  ["Boxes and lines", "line", "Borders and lines"], ["Boxes and lines", "rule", "Dividers between items"],
  ["Boxes and lines", "surface", "Boxes and text fields"], ["Boxes and lines", "tint", "Tinted boxes"],
  ["Boxes and lines", "code", "Code background"], ["Boxes and lines", "hover", "Under the pointer"],
  ["Boxes and lines", "on", "Selected"], ["Boxes and lines", "hi", "Highlighter (==text== and search)"],
  ["Boxes and lines", "over", "Overdue background"], ["Boxes and lines", "track", "Progress bar track"],
];
const TH_FONTS = [["hand", "Handwriting (titles and headings)", "cursive"], ["serif", "Writing (notes and list items)", "serif"],
  ["ui", "Buttons and menus", "sans-serif"], ["mono", "Code", "monospace"]];
const TH_ELEMENTS = [
  ["title", "Page titles", ".title"], ["body", "Body text", ".note-read"],
  ...[1, 2, 3, 4, 5, 6].map(n => [`h${n}`, `Heading ${n} (${"#".repeat(n)})`, `.note-read .md-h${n}`]),
  ["strong", "Bold (**text**)", ".note-read strong"], ["em", "Italic (*text*)", ".note-read em"],
  ["del", "Struck out (~~text~~)", ".note-read del"], ["mark", "Highlight (==text==)", ".note-read mark"],
  ["link", "Links ([[Note]])", ".note-read .wlink, .note-read a"], ["tag", "Tags (#tag)", ".note-read .tag"],
  ["code", "Inline code (`code`)", ".note-read :not(pre) > code"], ["pre", "Code blocks", ".note-read pre, .note-read pre code"],
  ["quote", "Quotes (> text)", ".note-read blockquote"], ["marker", "Bullets and numbers", ".note-read li::marker"],
  ["task", "Ticked tasks", ".md-task.on > span"], ["th", "Table headings", ".note-read th"], ["td", "Table cells", ".note-read td"],
  ["callout", "Callout titles", ".callout-title"], ["math", "Maths ($x$)", ".note-read .katex"],
  ["fn", "Footnotes", ".footnotes, .fn-ref .fn-btn"], ["comment", "Hidden comments (in Live)", ".md-comment"],
  ["props", "Properties", ".props-ed, .md-props"], ["editor", "Markdown while writing", ".note-paper"],
  ["item", "Checklist items", ".item .text"],
];
const TH_CODE = [
  ["keyword", "Keywords (def, if, return)", ".hljs-keyword, .hljs-selector-tag, .hljs-built_in, .hljs-literal, .hljs-type, .hljs-doctag"],
  ["string", "Text in quotes", ".hljs-string, .hljs-regexp, .hljs-char, .hljs-template-tag, .hljs-template-variable"],
  ["number", "Numbers", ".hljs-number, .hljs-symbol, .hljs-bullet, .hljs-variable.constant_"],
  ["comment", "Comments (# note)", ".hljs-comment, .hljs-quote"],
  ["title", "Names of functions and classes", ".hljs-title, .hljs-section, .hljs-name"],
  ["attr", "Attributes and properties", ".hljs-meta, .hljs-attr, .hljs-attribute, .hljs-property"],
];
const TH_PATTERNS = [["plain", "Plain"], ["lines", "Lines"], ["grid", "Squares"], ["dots", "Dots"]];
const isHex = c => /^#[0-9a-f]{6}$/i.test(c || "");
const cleanFont = f => String(f || "").replace(/["'\\;{}<>()]/g, "").trim().slice(0, 60);

/* Colour maths: hex, RGB, HSV, contrast and a name in words. */
function hexOf(c){
  if (isHex(c)) return c.toLowerCase();
  const x = hexOf.ctx ||= document.createElement("canvas").getContext("2d");
  x.fillStyle = "#000"; x.fillStyle = String(c || "").trim() || "#000";
  const v = x.fillStyle; if (isHex(v)) return v;
  const m = v.match(/(\d+(?:\.\d+)?)/g); return m ? "#" + m.slice(0, 3).map(n => Math.round(+n).toString(16).padStart(2, "0")).join("") : "#000000";
}
const rgbOf = h => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16));
const hexRgb = (r, g, b) => "#" + [r, g, b].map(n => Math.max(0, Math.min(255, Math.round(n))).toString(16).padStart(2, "0")).join("");
function hsvOf(h){
  const [r, g, b] = rgbOf(h).map(x => x / 255), mx = Math.max(r, g, b), mn = Math.min(r, g, b), d = mx - mn;
  let hue = 0;
  if (d){ hue = mx === r ? ((g - b) / d) % 6 : mx === g ? (b - r) / d + 2 : (r - g) / d + 4; hue = (hue * 60 + 360) % 360; }
  return [hue, mx ? d / mx : 0, mx];
}
function hsvHex(h, s, v){
  const f = n => { const k = (n + h / 60) % 6; return v - v * s * Math.max(0, Math.min(k, 4 - k, 1)); };
  return hexRgb(f(5) * 255, f(3) * 255, f(1) * 255);
}
function luminance(h){ return rgbOf(hexOf(h)).map(x => { x /= 255; return x <= .03928 ? x / 12.92 : ((x + .055) / 1.055) ** 2.4; }).reduce((a, x, i) => a + x * [.2126, .7152, .0722][i], 0); }
function contrast(a, b){ const [x, y] = [luminance(a), luminance(b)].sort((p, q) => q - p); return (x + .05) / (y + .05); }
function colourWords(h){
  const [r, g, b] = rgbOf(hexOf(h)).map(x => x / 255), mx = Math.max(r, g, b), mn = Math.min(r, g, b), l = (mx + mn) / 2, d = mx - mn;
  const s = d ? d / (1 - Math.abs(2 * l - 1)) : 0, hue = hsvOf(hexOf(h))[0];
  if (s < .15 || d < .012) return l > .93 ? "white" : l < .1 ? "black" : l > .7 ? "light grey" : l < .3 ? "dark grey" : "grey";
  let name = hue < 15 || hue >= 345 ? "red" : hue < 40 ? "orange" : hue < 65 ? "yellow" : hue < 160 ? "green" : hue < 190 ? "teal" : hue < 250 ? "blue" : hue < 290 ? "purple" : "pink";
  if (name === "orange" && l < .4) name = "brown";
  if (name === "red" && l > .72) name = "pink";
  if (name === "yellow" && l < .35) name = "olive";
  return (l > .82 ? "very pale " : l > .66 ? "pale " : l < .22 ? "very dark " : l < .38 ? "dark " : "") + (s < .3 ? "greyish " : "") + name;
}

/* Built-in themes as a starting point: read their colours from the page's own CSS. */
function themeFromBase(key){
  const b = document.body, was = b.dataset.theme; b.dataset.theme = key;
  const cs = getComputedStyle(b), colours = {};
  for (const [, k] of TH_COLOURS) colours[k] = hexOf(cs.getPropertyValue("--" + k));
  b.dataset.theme = was;
  const dark = key === "night", graph = key === "graph";
  return {format:"whetnotes-theme", version:1, name:"", base:key, colours,
    pattern:{kind:graph ? "grid" : "plain", colour:graph ? "#e3ebf5" : colours.rule, size:graph ? 24 : 32, texture:true},
    fonts:{hand:"", serif:"", ui:"", mono:""}, elements:{},
    code:{keyword:colours.pen, string:dark ? "#f0bf86" : "#8a4300", number:dark ? "#e0aef0" : "#7b2d86", comment:colours["ink-soft"], title:colours.ink, attr:colours["ink-soft"]}};
}
/* Keep only what a theme may hold, so a file from elsewhere can't put anything else in the page. */
function themeClean(T){
  const base = THEMES.some(t => t.key === T?.base) ? T.base : "paper", out = themeFromBase(base);
  out.name = String(T?.name || "").replace(/[\\/:*?"<>|\x00-\x1f]/g, "").trim().slice(0, 60);
  for (const [, k] of TH_COLOURS) if (isHex(T?.colours?.[k])) out.colours[k] = T.colours[k].toLowerCase();
  const P = T?.pattern || {};
  out.pattern = {kind:TH_PATTERNS.some(p => p[0] === P.kind) ? P.kind : out.pattern.kind, colour:isHex(P.colour) ? P.colour : out.pattern.colour,
    size:Math.max(8, Math.min(80, Math.round(+P.size) || out.pattern.size)), texture:P.texture !== false};
  for (const [k] of TH_FONTS) out.fonts[k] = cleanFont(T?.fonts?.[k]);
  for (const [k] of TH_ELEMENTS){ const e = T?.elements?.[k]; if (!e) continue; const c = isHex(e.colour) ? e.colour : "", f = cleanFont(e.font); if (c || f) out.elements[k] = {colour:c, font:f}; }
  for (const [k] of TH_CODE) if (isHex(T?.code?.[k])) out.code[k] = T.code[k];
  return out;
}
function patternCSS(P = {}, paper){
  const c = P.colour || "#e3ebf5", s = Math.max(8, Math.min(80, +P.size || 32)), tex = P.texture !== false ? "var(--noise)," : "";
  const lay = P.kind === "lines" ? `linear-gradient(transparent ${s - 1}px,${c} ${s - 1}px) 0 0/100% ${s}px,`
    : P.kind === "grid" ? `linear-gradient(${c} 1px,transparent 1px) 0 0/${s}px ${s}px,linear-gradient(90deg,${c} 1px,transparent 1px) 0 0/${s}px ${s}px,`
    : P.kind === "dots" ? `radial-gradient(circle,${c} 1.4px,transparent 1.8px) 0 0/${s}px ${s}px,` : "";
  return lay + tex + paper;
}
const fontStack = (name, generic) => `"${cleanFont(name)}",${generic}`;
function themeCSS(T, scope){
  const c = T.colours, v = TH_COLOURS.map(([, k]) => `--${k}:${c[k]}`);
  for (const [k, , generic] of TH_FONTS) if (T.fonts[k]) v.push(`--${k}:${fontStack(T.fonts[k], generic)}`);
  v.push(`--hl-mix:${luminance(c.paper) < .2 ? "28%" : "100%"}`, `--paper-bg:${patternCSS(T.pattern, c.paper)}`, `--tape-ink:${c.ink}`);
  const within = sel => sel.split(",").map(x => `${scope} ${x.trim()}`).join(",");
  let css = `${scope}{${v.join(";")}}\n`;
  for (const [k, , sel] of TH_ELEMENTS){
    const e = T.elements[k]; if (!e) continue;
    const r = (e.colour ? `color:${e.colour};` : "") + (e.font ? `font-family:${fontStack(e.font, k === "pre" || k === "code" ? "monospace" : "serif")};` : "");
    if (r) css += `${within(sel)}{${r}}\n`;
  }
  for (const [k, , sel] of TH_CODE) if (T.code[k]) css += `${within(sel)}{color:${T.code[k]}}\n`;
  return css;
}
const customTheme = key => String(key || "").startsWith("custom:") ? (state.themes || []).find(t => t.name === key.slice(7)) : null;
const themeKey = () => settings.localTheme && customTheme(settings.localTheme) ? settings.localTheme : settings.theme;
const isDarkTheme = () => document.body.dataset.theme === "night" || document.body.dataset.dark === "1";
function applyCustomTheme(entry){
  let st = document.getElementById("theme-custom");
  if (!entry){ st?.remove(); delete document.body.dataset.dark; return; }
  if (!st){ st = document.createElement("style"); st.id = "theme-custom"; document.head.append(st); }
  const T = themeClean(entry.theme);
  st.textContent = themeCSS(T, "body[data-theme=custom]");
  document.body.dataset.dark = luminance(T.colours.paper) < .2 ? "1" : "0";
}
async function loadThemes(){ try { const r = await api("GET", "/api/themes"); state.themes = r.themes || []; state.themeSyncFolder = r.syncFolder; } catch { state.themes ||= []; } }
function useTheme(key){
  const C = customTheme(key);
  if (C && !C.synced){ settings.localTheme = key; }
  else { settings.theme = key; settings.localTheme = ""; }
  applySettings(); saveSettings();
}

/* ---------- the designer ---------- */
const td = {T:null, old:null, path:null, fonts:null};
const tdGet = path => path.split(".").reduce((o, k) => o?.[k], td.T);
function tdSet(path, value){
  const ks = path.split("."), last = ks.pop(); let o = td.T;
  for (const k of ks) o = o[k] ||= {};
  o[last] = value;
  if (ks[0] === "elements"){ const e = td.T.elements[ks[1]]; if (e && !e.colour && !e.font) delete td.T.elements[ks[1]]; }
  tdPreview();
}
const TD_SAMPLE = "# Heading 1\n## Heading 2\n### Heading 3\nBody text with **bold**, *italic*, ~~struck out~~, ==highlighted== and `inline code`. A link to [[Another note]] and a #tag.[^1]\n\n> A quote from somewhere.\n\n- A bullet point\n1. A numbered point\n- [ ] A task\n- [x] A ticked task\n\n| Name | Mark |\n|---|---|\n| Sam | 7 |\n\n> [!note] A callout\n> Inside the callout.\n\n```python\ndef mean(xs):\n    # the average of a list\n    return sum(xs) / len(xs) if xs else \"none\" + str(42)\n```\n\nMaths: $x^2 + 1$\n\n[^1]: A footnote.\n";
function tdSwatch(path, allowDefault){
  const v = tdGet(path), on = isHex(v);
  return `<button type="button" class="td-sw${on ? "" : " none"}" data-cp="${path}"${allowDefault ? ' data-def="1"' : ""} aria-label="Change the colour: ${on ? `${v}, ${colourWords(v)}` : "default"}"><i style="${on ? `background:${v}` : ""}"></i><code>${on ? v : "Default"}</code></button>`;
}
function tdFont(path, ph){
  const v = tdGet(path) || "";
  return `<input class="td-font" list="td-fontlist" data-k="${path}" value="${esc(v)}" placeholder="${esc(ph)}" aria-label="Font" style="${v ? `font-family:${esc(fontStack(v, "inherit"))}` : ""}">`;
}
function tdControls(){
  const T = td.T, groups = [...new Set(TH_COLOURS.map(c => c[0]))];
  return `<details open><summary>Paper</summary>
      <div class="td-row"><span>Pattern</span><span class="seg td-pat" role="radiogroup" aria-label="Paper pattern">${TH_PATTERNS.map(([k, n]) => `<label><input type="radio" name="td-pat" value="${k}"${T.pattern.kind === k ? " checked" : ""}>${n}</label>`).join("")}</span></div>
      <div class="td-row"><span>Pattern colour</span>${tdSwatch("pattern.colour")}</div>
      <div class="td-row"><span>Pattern spacing</span><span><input type="range" id="td-size" min="8" max="80" value="${T.pattern.size}" aria-label="Pattern spacing in pixels"> <b id="td-size-n">${T.pattern.size}</b> px</span></div>
      <div class="td-row"><span>Paper texture</span><label class="chk"><input type="checkbox" id="td-tex"${T.pattern.texture ? " checked" : ""}> Speckled, like real paper</label></div></details>
    ${groups.map(g => `<details${g === "Page" ? " open" : ""}><summary>${g === "Page" ? "Page colours" : g}</summary>${TH_COLOURS.filter(c => c[0] === g).map(([, k, label]) => `<div class="td-row"><span>${label}</span>${tdSwatch("colours." + k)}</div>`).join("")}</details>`).join("")}
    <details><summary>Fonts</summary>${TH_FONTS.map(([k, label]) => `<div class="td-row"><span>${label}</span>${tdFont("fonts." + k, "App's own")}</div>`).join("")}
      <p class="td-hint">Fonts come from this computer. A font another computer doesn't have falls back to the app's own.${window.queryLocalFonts ? ` <button type="button" class="btn small" id="td-morefonts">Find more fonts</button>` : ""}</p></details>
    <details><summary>Markdown</summary><p class="td-hint">Leave a colour or font as Default to use the theme's text colour and font.</p>
      ${TH_ELEMENTS.map(([k, label]) => `<div class="td-row td-el"><span>${label}</span>${tdSwatch(`elements.${k}.colour`, true)}${tdFont(`elements.${k}.font`, "Default")}</div>`).join("")}</details>
    <details><summary>Code colours</summary>${TH_CODE.map(([k, label]) => `<div class="td-row"><span>${label}</span>${tdSwatch("code." + k)}</div>`).join("")}</details>`;
}
function tdContrast(){
  const c = td.T.colours, el = k => td.T.elements[k]?.colour, rows = [
    ["Text on the paper", c.ink, c.paper], ["Soft text on the paper", c["ink-soft"], c.paper], ["Links on the paper", el("link") || c.pen, c.paper],
    ["Text in boxes", c.ink, c.surface], ["Top bar text", c["bind-ink"], c.bind], ["Text on the desk", c["desk-ink"], c.desk],
    ...TH_ELEMENTS.filter(([k]) => el(k) && k !== "link").map(([k, label]) => [label, el(k), ["code", "pre"].includes(k) ? c.code : k === "mark" ? c.hi : c.paper]),
    ...TH_CODE.map(([k, label]) => ["Code: " + label.replace(/ \(.*\)$/, ""), td.T.code[k], c.code]),
  ];
  const bad = rows.filter(([, a, b]) => contrast(a, b) < 4.5);
  return `<h3>Can it be read?</h3><p class="td-hint">Checks each pair against the WCAG guide of 4.5 to 1.</p><ul class="td-contrast">${rows.slice(0, 6).concat(bad.filter(r => !rows.slice(0, 6).includes(r))).map(([label, a, b]) => {
    const r = contrast(a, b); return `<li><b>${r >= 4.5 ? "✓" : "⚠"}</b> ${esc(label)}: ${r.toFixed(1)} to 1${r >= 4.5 ? "" : " <b>hard to read</b>"}</li>`; }).join("")}</ul>${bad.length ? "" : `<p class="td-hint">Everything checked passes.</p>`}`;
}
let tdTimer = 0;
function tdPreview(){
  clearTimeout(tdTimer);
  tdTimer = setTimeout(() => {
    const T = themeClean(td.T);
    let st = document.getElementById("theme-preview-css");
    if (!st){ st = document.createElement("style"); st.id = "theme-preview-css"; document.head.append(st); }
    st.textContent = themeCSS(T, "#theme-preview");
    $("#td-contrast").innerHTML = tdContrast();
    $("#td-controls").querySelectorAll("[data-cp]").forEach(b => { const v = tdGet(b.dataset.cp), on = isHex(v);
      b.classList.toggle("none", !on); b.querySelector("i").style.background = on ? v : ""; b.querySelector("code").textContent = on ? v : "Default";
      b.setAttribute("aria-label", `Change the colour: ${on ? `${v}, ${colourWords(v)}` : "default"}`); });
  }, 30);
}
async function openThemeDesigner(start){
  await loadLibs().catch(() => {});
  if (!td.fonts){ try { td.fonts = (await api("GET", "/api/fonts")).fonts; } catch { td.fonts = []; } }
  const cur = customTheme(themeKey());
  td.T = themeClean(start || (cur ? cur.theme : themeFromBase(THEMES.some(t => t.key === settings.theme) ? settings.theme : "paper")));
  td.old = start ? null : cur ? cur.name : null;
  if (!td.T.name) td.T.name = cur && !start ? cur.name : "My theme";
  $("#td-name").value = td.T.name;
  $("#td-base").innerHTML = THEMES.map(t => `<option value="${t.key}"${t.key === td.T.base ? " selected" : ""}>${t.name}</option>`).join("");
  $("#td-sync").checked = !!(start ? false : cur?.synced);
  $("#td-sync-where").textContent = state.themeSyncFolder || "";
  $("#td-fontlist").innerHTML = td.fonts.map(f => `<option value="${esc(f)}">`).join("");
  $("#td-controls").innerHTML = tdControls();
  $("#td-msg").textContent = "";
  $("#theme-preview").innerHTML = `<div class="tp-bar">Whetnotes</div><div class="tp-desk"><div class="tp-sheet"><h2 class="title static">A sample note</h2><div class="note-read">${mdHTML(TD_SAMPLE)}</div>
    <textarea class="note-paper tp-ed" readonly tabindex="-1" aria-label="Sample Markdown">## Writing in Markdown\n- [ ] like this</textarea><ul class="items tp-items"><li class="item"><div class="ibody"><div class="text">A checklist item</div></div></li></ul></div></div>`;
  tdPreview();
  $("#dlg-theme").showModal();
}
function tdBase(key){
  const keep = {name:td.T.name, elements:td.T.elements, fonts:td.T.fonts};
  td.T = {...themeFromBase(key), ...keep};
  $("#td-controls").innerHTML = tdControls(); tdPreview();
}
async function tdSave(){
  const name = $("#td-name").value.replace(/[\\/:*?"<>|\x00-\x1f]/g, "").trim();
  if (!name){ $("#td-msg").textContent = "Give the theme a name first."; $("#td-name").focus(); return; }
  if (name !== td.old && (state.themes || []).some(t => t.name === name) && !await confirmBox("Replace the theme?", `There is already a theme called “${name}”. Replace it with this one?`, "Replace")) return;
  td.T.name = name;
  try { await api("POST", "/api/themes", {theme:themeClean(td.T), synced:$("#td-sync").checked, oldName:td.old}); }
  catch (e){ $("#td-msg").textContent = e.message || "Could not save the theme."; return; }
  await loadThemes(); useTheme("custom:" + name);
  $("#dlg-theme").close(); if ($("#dlg-prefs").open) prefThemes();
  toast(`Saved the theme “${name}”${$("#td-sync").checked ? " (synced)" : " (this computer only)"}.`);
}
async function exportTheme(name){
  const C = (state.themes || []).find(t => t.name === name); if (!C) return;
  await download(`${name}.whetnotes-theme.json`, JSON.stringify(themeClean(C.theme), null, 1), "application/json");
}
function importTheme(){
  const inp = document.createElement("input"); inp.type = "file"; inp.accept = ".json,application/json";
  inp.addEventListener("change", async () => {
    const f = inp.files[0]; if (!f) return;
    try { const T = JSON.parse(await f.text()); if (!T || typeof T !== "object" || !(T.colours || T.format === "whetnotes-theme")) throw 0;
      T.name ||= f.name.replace(/\.whetnotes-theme\.json$|\.json$/i, ""); openThemeDesigner(T); toast("Check it over, then press Save."); }
    catch { toast("That file isn't a Whetnotes theme."); }
  });
  inp.click();
}
async function deleteTheme(name){
  if (!await confirmBox("Delete the theme?", `Delete “${name}”? This can't be undone, so export it first if you might want it again.`, "Delete")) return;
  try { await api("POST", "/api/themes-delete", {name}); } catch { toast("Could not delete the theme."); return; }
  const was = themeKey() === "custom:" + name;
  await loadThemes();
  if (was){ settings.localTheme = ""; if (settings.theme === "custom:" + name) settings.theme = "paper"; applySettings(); saveSettings(); }
  if ($("#dlg-prefs").open) prefThemes();
  toast(`Deleted “${name}”.`);
}

/* ---------- colour picker: wheel, brightness, hex, the system picker and an eyedropper ---------- */
const cp = {path:null, h:0, s:0, v:1, btn:null, drag:false};
function cpDraw(){
  const cv = $("#cp-wheel"), x = cv.getContext("2d"), W = cv.width, R = W / 2 - 6, img = x.createImageData(W, W);
  for (let y = 0; y < W; y++) for (let i = 0; i < W; i++){
    const dx = i - W / 2, dy = y - W / 2, d = Math.hypot(dx, dy), o = (y * W + i) * 4;
    if (d > R + 1) continue;
    const [r, g, b] = rgbOf(hsvHex((Math.atan2(dy, dx) * 180 / Math.PI + 360) % 360, Math.min(1, d / R), cp.v));
    img.data.set([r, g, b, d > R ? Math.round((R + 1 - d) * 255) : 255], o);
  }
  x.putImageData(img, 0, 0);
  const a = cp.h * Math.PI / 180, mx = W / 2 + Math.cos(a) * cp.s * R, my = W / 2 + Math.sin(a) * cp.s * R;
  x.lineWidth = 3; x.strokeStyle = "#000"; x.beginPath(); x.arc(mx, my, 7, 0, 7); x.stroke();
  x.lineWidth = 1.5; x.strokeStyle = "#fff"; x.beginPath(); x.arc(mx, my, 7, 0, 7); x.stroke();
  $("#cp-v").style.background = `linear-gradient(90deg,#000,${hsvHex(cp.h, cp.s, 1)})`;
}
function cpShow(hex, from){
  const h = hexOf(hex);
  if (from !== "hsv"){ const [hh, s, v] = hsvOf(h); if (s > 0.004) cp.h = hh; cp.s = s; cp.v = v; }
  if (from !== "hex") $("#cp-hex").value = h;
  $("#cp-native").value = h; $("#cp-v").value = Math.round(cp.v * 100);
  $("#cp-now").style.background = h; $("#cp-name").textContent = `${h} · ${colourWords(h)}`;
  cpDraw();
  if (cp.path){ tdSet(cp.path, h); }
}
function cpOpen(btn){
  cp.path = btn.dataset.cp; cp.btn = btn;
  const box = $("#cpick"), v = tdGet(cp.path);
  $("#cp-default").hidden = !btn.dataset.def;
  $("#cp-drop").hidden = !window.EyeDropper;
  $("#cp-title").textContent = btn.closest(".td-row")?.querySelector("span")?.textContent || "Colour";
  const path = cp.path; cp.path = null; cpShow(isHex(v) ? v : td.T.colours.ink); cp.path = path;
  box.hidden = false;
  const dlg = $("#dlg-theme").getBoundingClientRect(), r = btn.getBoundingClientRect();
  box.style.left = Math.max(8, Math.min(r.left - dlg.left, dlg.width - box.offsetWidth - 8)) + "px";
  box.style.top = Math.max(8, Math.min(r.bottom - dlg.top + 6, dlg.height - box.offsetHeight - 8)) + "px";
  $("#cp-wheel").focus();
}
function cpClose(){ $("#cpick").hidden = true; const b = cp.btn; cp.path = null; cp.btn = null; b?.focus(); }
function cpPoint(e){
  const cv = $("#cp-wheel"), r = cv.getBoundingClientRect(), W = cv.width, R = W / 2 - 6;
  const dx = (e.clientX - r.left) * W / r.width - W / 2, dy = (e.clientY - r.top) * W / r.height - W / 2;
  cp.h = (Math.atan2(dy, dx) * 180 / Math.PI + 360) % 360; cp.s = Math.min(1, Math.hypot(dx, dy) / R);
  if (cp.v < .05) cp.v = 1;
  cpShow(hsvHex(cp.h, cp.s, cp.v), "hsv");
}
function initThemeDesigner(){
  const D = $("#dlg-theme"); if (!D) return;
  const W = $("#cp-wheel");
  W.addEventListener("pointerdown", e => { cp.drag = true; W.setPointerCapture(e.pointerId); cpPoint(e); });
  W.addEventListener("pointermove", e => { if (cp.drag) cpPoint(e); });
  W.addEventListener("pointerup", () => { cp.drag = false; });
  W.addEventListener("keydown", e => {
    const k = e.key; if (!/^Arrow/.test(k)) return; e.preventDefault();
    if (k === "ArrowLeft") cp.h = (cp.h + 355) % 360; if (k === "ArrowRight") cp.h = (cp.h + 5) % 360;
    if (k === "ArrowUp") cp.s = Math.min(1, cp.s + .05); if (k === "ArrowDown") cp.s = Math.max(0, cp.s - .05);
    cpShow(hsvHex(cp.h, cp.s, cp.v), "hsv");
  });
  $("#cp-v").addEventListener("input", e => { cp.v = +e.target.value / 100; cpShow(hsvHex(cp.h, cp.s, cp.v), "hsv"); });
  $("#cp-hex").addEventListener("input", e => { let v = e.target.value.trim(); if (!v.startsWith("#")) v = "#" + v; if (/^#[0-9a-f]{3}$/i.test(v)) v = "#" + [...v.slice(1)].map(x => x + x).join(""); if (isHex(v)) cpShow(v, "hex"); });
  $("#cp-native").addEventListener("input", e => cpShow(e.target.value));
  $("#cp-drop").addEventListener("click", async () => { try { const r = await new EyeDropper().open(); cpShow(r.sRGBHex); } catch {} });
  $("#cp-default").addEventListener("click", () => { if (cp.path) tdSet(cp.path, ""); cpClose(); });
  $("#cp-done").addEventListener("click", cpClose);
  $("#cpick").addEventListener("keydown", e => { if (e.key === "Escape"){ e.preventDefault(); e.stopPropagation(); cpClose(); } });
  D.addEventListener("cancel", e => { if (!$("#cpick").hidden){ e.preventDefault(); cpClose(); } });
  D.addEventListener("click", e => {
    const sw = e.target.closest("[data-cp]"); if (sw){ cpOpen(sw); return; }
    if (!$("#cpick").hidden && !e.target.closest("#cpick")) cpClose();
    if (e.target.closest("#td-morefonts")) tdMoreFonts();
    if (e.target.closest("#td-save")){ e.preventDefault(); tdSave(); }
  });
  D.addEventListener("input", e => {
    const t = e.target;
    if (t.id === "td-size"){ td.T.pattern.size = +t.value; $("#td-size-n").textContent = t.value; tdPreview(); }
    else if (t.classList.contains("td-font")){ const f = cleanFont(t.value); t.style.fontFamily = f ? fontStack(f, "inherit") : ""; tdSet(t.dataset.k, f); }
  });
  D.addEventListener("change", e => {
    const t = e.target;
    if (t.name === "td-pat"){ td.T.pattern.kind = t.value; tdPreview(); }
    else if (t.id === "td-tex"){ td.T.pattern.texture = t.checked; tdPreview(); }
    else if (t.id === "td-base") tdBase(t.value);
  });
  for (const ev of ["click", "mousedown", "contextmenu", "dblclick"]) $("#theme-preview").addEventListener(ev, e => { e.preventDefault(); e.stopPropagation(); }, true);
}
async function tdMoreFonts(){
  try {
    const got = await window.queryLocalFonts();
    const all = new Set(td.fonts); for (const f of got) all.add(f.family);
    td.fonts = [...all].sort((a, b) => a.localeCompare(b));
    $("#td-fontlist").innerHTML = td.fonts.map(f => `<option value="${esc(f)}">`).join("");
    toast(`${td.fonts.length} fonts.`);
  } catch { toast("Whetnotes wasn't allowed to list more fonts."); }
}

function prefThemes(){
  const made = (state.themes || []).map(C => { const T = themeClean(C.theme); return {key:"custom:" + C.name, name:esc(C.name) + (C.synced ? " <small>(synced)</small>" : ""), desk:T.colours.desk, paper:T.colours.paper, bind:T.colours.bind, rule:T.pattern.colour}; });
  const cur = themeKey(), curMade = customTheme(cur);
  $("#pref-themes").innerHTML = [...THEMES, ...made].map(t => `<label class="theme-card"><input type="radio" name="pref-theme" value="${esc(t.key)}"${t.key === cur ? " checked" : ""}><span class="tprev" style="background:${t.desk}" aria-hidden="true"><i style="background:${t.bind}"></i><b style="background:${t.paper}"></b>
      <u style="top:48%;background:${t.rule}"></u><u style="top:64%;background:${t.rule}"></u><u style="top:80%;background:${t.rule}"></u></span>${t.name}</label>`).join("");
  $("#pref-theme-tools").innerHTML = `<button type="button" class="btn small" data-td="new">+ Make a theme…</button>`
    + (curMade ? `<button type="button" class="btn small" data-td="edit">Change “${esc(curMade.name)}”…</button><button type="button" class="btn small" data-td="export">Export it</button><button type="button" class="btn small" data-td="delete">Delete it</button>` : "")
    + `<button type="button" class="btn small" data-td="import">Import a theme…</button>`;
}

/* In a browser tab there is no tray to quit from: save everything, then stop the server. */
async function quitApp(){
  state.lists.forEach(l => l.timer && save(l)); state.notes.forEach(n => n.timer && saveNote(n));
  for (let i = 0; i < 60 && busy(); i++) await new Promise(r => setTimeout(r, 50));
  try { await api("POST", "/api/quit", {}); } catch { toast("Could not stop Whetnotes."); return; }
  document.body.innerHTML = `<main style="max-width:520px;margin:20vh auto;font:18px/1.5 var(--serif);text-align:center"><h1 style="font-family:var(--hand)">Whetnotes has stopped</h1><p>Everything is saved. You can close this tab.</p></main>`;
}
addEventListener("beforeunload", e => { if (busy()){ state.lists.forEach(l => l.timer && save(l)); state.notes.forEach(n => n.timer && saveNote(n)); e.preventDefault(); } });

(async () => {
  initThemeDesigner();
  await loadSettings();
  if (MODE){ initPopup(); return; }
  loadArchive().then(() => state.view === "archive" || renderSide());
  loadEvents();
  state.current = prefs.current || null;
  state.view = ["today", "calendar", "notes", "graph", "review", "archive"].includes(prefs.view) ? prefs.view : "list";
  state.note = prefs.note || null;
  if (SOLO_PAGE){ state.view = "notes"; state.note = SOLO_PAGE; document.body.classList.add("solo"); }
  await loadVaults();
  initOutline(); initSlides();
  await refresh(true);
  loadBookmarks();
  if (!cur() && state.lists.length){ state.current = state.lists[0].file; render(); }
  const pq = new URLSearchParams(location.search);
  if (pq.get("clip")) openClip(pq.get("clip"));
  if (pq.get("print")){          // opened by the Mac app to print in a browser
    const f = pq.get("file");
    if (pq.get("print") === "note" && noteByFile(f)){ setView("notes"); state.note = f; render(); printNote(noteByFile(f)); }
    else if (listByFile(f)){ setView("list", f); render(); openPrint(); }
  }
  if (settings.lastMini) toggleMini(true);
  shellReady();
  setInterval(() => { if (document.visibilityState === "visible") refresh(false); }, 3000);
  addEventListener("focus", () => refresh(false));
  let day = todayIso();
  setInterval(() => { if (todayIso() !== day){ day = todayIso(); render(); } else if (!editingNow() && !document.activeElement?.closest?.("input, textarea, select") && !document.querySelector("dialog[open]") && !menu.classList.contains("open") && state.view !== "notes" && state.view !== "graph" && !document.body.classList.contains("mini")) render(); }, 60000);   // due labels move on with the clock
  setInterval(pollNotifications, 15000); pollNotifications();
})();
