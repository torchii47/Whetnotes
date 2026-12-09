"use strict";
// Canvases (JSON Canvas .canvas files).
// One of the page's scripts: they load in order (see index.html) and share one set of names.

/* ================= canvas (Obsidian's JSON Canvas format, .canvas files in the notes folder) ================= */
const CV_COLOURS = [["1", "Red"], ["2", "Orange"], ["3", "Yellow"], ["4", "Green"], ["5", "Cyan"], ["6", "Purple"]];
const CV_SIDES = {top:[.5, 0, 0, -1], bottom:[.5, 1, 0, 1], left:[0, .5, -1, 0], right:[1, .5, 1, 0]};
const CV_OPP = {top:"bottom", bottom:"top", left:"right", right:"left"};
const canvasByFile = f => (state.canvases || []).find(c => c.file === f);
const curCanvas = () => state.view === "notes" || state.view === "graph" ? canvasByFile(state.note) : null;
const cvId = () => [...crypto.getRandomValues(new Uint8Array(8))].map(b => b.toString(16).padStart(2, "0")).join("");
const cv = {C:null, view:{x:0, y:0, z:1}, sel:null, drag:null, undo:[], editing:null, shown:null, justDragged:false, multi:new Set(), clip:null, pastes:0};
const CV_GRID = 24;
const cvSnap = v => prefs.cvSnap ? Math.round(v / CV_GRID) * CV_GRID : Math.round(v);
/* The cards picked: several (Shift+click or Shift+drag a box), or the one selected. */
function cvPicked(){
  const d = cv.C && cvData(cv.C); if (!d) return [];
  if (cv.multi.size) return d.nodes.filter(n => cv.multi.has(n.id));
  const n = cv.sel?.kind === "node" && d.nodes.find(x => x.id === cv.sel.id);
  return n ? [n] : [];
}
function cvSetMulti(ids){
  cv.multi = new Set(ids);
  cv.sel = cv.multi.size === 1 ? {kind:"node", id:[...cv.multi][0]} : null;
  if (cv.multi.size === 1) cv.multi.clear();
  cvSelClasses();
}
function cvCopy(cut){
  const nodes = cvPicked(); if (!nodes.length) return false;
  const ids = new Set(nodes.map(n => n.id)), d = cvData(cv.C);
  cv.clip = {nodes:structuredClone(nodes), edges:structuredClone(d.edges.filter(e => ids.has(e.fromNode) && ids.has(e.toNode)))};
  cv.pastes = 0;
  try { navigator.clipboard.writeText(nodes.map(n => n.text || n.file || n.label || n.url || "").filter(Boolean).join("\n\n")).catch(() => {}); } catch {}
  if (cut){ cvDeletePicked(); toast(`Cut ${nodes.length} card${nodes.length === 1 ? "" : "s"}.`); }
  else toast(`Copied ${nodes.length} card${nodes.length === 1 ? "" : "s"}. ${MOD}+V pastes them here or on another canvas.`);
  return true;
}
function cvPaste(){
  if (!cv.clip || !cv.C || cv.C.bad) return false;
  cv.pastes++;
  const map = new Map(), off = 40 * cv.pastes;
  const nodes = cv.clip.nodes.map(n => { const id = cvId(); map.set(n.id, id); return {...structuredClone(n), id, x:cvSnap(n.x + off), y:cvSnap(n.y + off)}; });
  const edges = cv.clip.edges.map(e => ({...structuredClone(e), id:cvId(), fromNode:map.get(e.fromNode), toNode:map.get(e.toNode)}));
  cvMutate(d => { d.nodes.push(...nodes); d.edges.push(...edges); });
  cvSetMulti(nodes.map(n => n.id));
  return true;
}
function cvDeletePicked(){
  const ids = new Set(cvPicked().map(n => n.id)); if (!ids.size) return;
  cvMutate(d => { d.nodes = d.nodes.filter(n => !ids.has(n.id)); d.edges = d.edges.filter(e => !ids.has(e.fromNode) && !ids.has(e.toNode)); });
  cv.multi.clear(); cv.sel = null; cvSelClasses();
}
function cvGroupPicked(){
  const ns = cvPicked(); if (!ns.length) return;
  const x0 = Math.min(...ns.map(n => n.x)) - 30, y0 = Math.min(...ns.map(n => n.y)) - 50, x1 = Math.max(...ns.map(n => n.x + n.width)) + 30, y1 = Math.max(...ns.map(n => n.y + n.height)) + 30;
  const id = cvId();
  cvMutate(d => d.nodes.unshift({id, type:"group", label:"Group", x:Math.round(x0), y:Math.round(y0), width:Math.round(x1 - x0), height:Math.round(y1 - y0)}));
  cv.multi.clear(); cv.sel = {kind:"node", id}; cvSelClasses(); cvLabel();
}
function cvToggleSnap(){
  prefs.cvSnap = !prefs.cvSnap; savePrefs();
  $("#cv-wrap")?.classList.toggle("cv-snap-on", !!prefs.cvSnap);
  const b = document.querySelector('[data-act="cv-snap"]'); if (b){ b.setAttribute("aria-pressed", String(!!prefs.cvSnap)); b.textContent = prefs.cvSnap ? "✓ Snap" : "Snap"; }
  toast(prefs.cvSnap ? "Cards snap to the grid when moved or resized." : "Snap to grid is off.");
}
function cvData(C){
  if (C.parsedFrom !== C.text){
    try {
      const d = JSON.parse(C.text || "{}");
      if (!d || typeof d !== "object" || Array.isArray(d)) throw new Error("not an object");
      C.data = {...d, nodes:Array.isArray(d.nodes) ? d.nodes.filter(n => n && n.id) : [], edges:Array.isArray(d.edges) ? d.edges.filter(e => e && e.id) : []};
      for (const n of C.data.nodes) for (const k of ["x", "y", "width", "height"]) n[k] = Number.isFinite(+n[k]) ? +n[k] : (k === "width" ? 250 : k === "height" ? 120 : 0);
      C.bad = false;
    } catch { C.data = {nodes:[], edges:[]}; C.bad = true; }
    C.parsedFrom = C.text;
  }
  return C.data;
}
const cvNode = id => cvData(cv.C).nodes.find(n => n.id === id);
const cvEl = id => $("#cv-stage")?.querySelector(`.cv-node[data-id="${CSS.escape(id)}"]`);
function cvSave(){ const C = cv.C; if (!C || C.bad) return; C.text = JSON.stringify(C.data, null, "\t"); C.parsedFrom = C.text; queueNoteSave(C); cvMeta(); }
function cvMutate(fn){
  const C = cv.C; if (!C || C.bad) return;
  cv.undo.push(C.text); if (cv.undo.length > 100) cv.undo.shift();
  fn(C.data); cvSave(); cvDraw();
}
function cvUndo(){
  const C = cv.C; if (!C || !cv.undo.length){ toast("Nothing to undo."); return; }
  C.text = cv.undo.pop(); C.parsedFrom = null; cvData(C); queueNoteSave(C); cv.sel = null; cvDraw();
}
function canvasPage(C){
  cvData(C);
  return `<header class="sheet-head note-head cv-head">
      <h2 class="title" id="note-title" title="Click to rename"><u>${esc(stem(C.file))}</u></h2>
      <div class="note-tools cv-tools">
        <button class="btn" data-act="cv-add" data-kind="text" title="A card to write in (or double-click the canvas)">+ Text</button>
        <button class="btn" data-act="cv-add" data-kind="file" title="Show a note on the canvas (or drag one from the list)">+ Note</button>
        <button class="btn" data-act="cv-add" data-kind="group" title="A labelled box to gather cards in">+ Group</button>
        <button class="btn" data-act="cv-snap" aria-pressed="${!!prefs.cvSnap}" title="Line cards up on the grid when moving or resizing them">${prefs.cvSnap ? "✓ Snap" : "Snap"}</button>
        <span class="segbtn" role="group" aria-label="Zoom"><button type="button" data-act="cv-zoom" data-z="0.8" aria-label="Zoom out">−</button><button type="button" data-act="cv-fit">Fit</button><button type="button" data-act="cv-zoom" data-z="1.25" aria-label="Zoom in">+</button></span>
        <button class="icon-btn" data-act="cv-star" aria-pressed="${isStarred(C.file)}" aria-label="${isStarred(C.file) ? "Unstar" : "Star"} this canvas" title="${isStarred(C.file) ? "Starred" : "Star"}">${isStarred(C.file) ? "★" : "☆"}</button>
        <button class="icon-btn" data-act="cv-menu" aria-haspopup="menu" aria-label="Options for this canvas">${DOTS}</button></div>
      <div class="headmeta" id="note-meta"></div></header>
    ${C.bad ? `<p class="cv-bad">⚠ This canvas file could not be read, so it is shown empty and nothing will be saved over it. Fix it in a text editor, or delete it.</p>` : ""}
    <div class="cv-wrap" id="cv-wrap" tabindex="0" aria-label="Canvas. Double-click to add a text card. Tab moves between cards, Enter edits or opens, Delete removes, arrow keys move.">
      <div class="cv-stage" id="cv-stage"></div><div class="cv-bar" id="cv-bar" hidden></div></div>
    <p class="cv-help">Double-click empty space for a text card. Drag a dot on a card's edge to another card to join them, or to empty space for a new card. Drag notes from the list on the left onto the canvas, or drop images on it. Shift+click or Shift+drag to pick several cards; Ctrl+C, Ctrl+V and Ctrl+D copy, paste and duplicate them. Scroll to move around, Ctrl+scroll to zoom, Ctrl+Z to undo.</p>`;
}
function cvMeta(){
  const C = cv.C, el = $("#note-meta"); if (!C || !el) return;
  const d = cvData(C);
  el.innerHTML = `<span><b>${d.nodes.length}</b> card${d.nodes.length === 1 ? "" : "s"}</span><span><b>${d.edges.length}</b> line${d.edges.length === 1 ? "" : "s"}</span><span>notes\\${esc(C.file.replace(/\//g, "\\"))}</span><span>Opens in Obsidian too</span>`;
}
function cvColourStyle(c){ return /^#[0-9a-f]{3,8}$/i.test(c || "") ? `--cv-c:${c};` : ""; }
function cvNodeHTML(n){
  const sel = cv.sel?.kind === "node" && cv.sel.id === n.id;
  let head = "", body = "", label = "";
  if (n.type === "text"){
    body = `<div class="cv-body note-read">${mdHTML(n.text || "", {inner:true, embed:true, depth:1}) || `<p class="md-empty">Empty card. Double-click to write.</p>`}</div>`;
    label = "Text card: " + plainText(String(n.text || "").split("\n")[0] || "empty");
  } else if (n.type === "file" && IMG_EXT.test(n.file || "")){
    body = `<img class="cv-img" src="/attachments/${encodeURIComponent(String(n.file).split("/").pop())}" alt="${esc(String(n.file).split("/").pop())}" draggable="false">`;
    label = "Image " + n.file;
  } else if (n.type === "file" && isAttachment(n.file)){
    body = `<div class="cv-body">${attachmentHTML(String(n.file).split("/").pop())}</div>`;
    label = "File " + n.file;
  } else if (n.type === "file"){
    const N = noteByFile(n.file), sub = String(n.subpath || "").replace(/^#/, "");
    head = `<div class="cv-file"><button type="button" class="cv-open" data-act="cv-open" data-file="${esc(n.file)}" title="Open the note">${esc(stem(n.file))}${sub ? ` › ${esc(sub)}` : ""}</button></div>`;
    body = N ? `<div class="cv-body note-read">${mdHTML(sub ? (sectionOf(N.text, sub) ?? "") : stripProps(N.text), {inner:true, embed:true, depth:1}) || `<p class="md-empty">Empty note.</p>`}</div>`
      : `<div class="cv-body"><p class="md-empty">⚠ “${esc(n.file)}” is not in the notes folder.</p></div>`;
    label = "Note card: " + stem(n.file);
  } else if (n.type === "link"){
    body = `<div class="cv-body"><p><b>Web link</b><br><a href="${esc(/^https?:\/\//i.test(n.url || "") ? n.url : "#")}" target="_blank" rel="noopener">${esc(n.url || "")}</a></p></div>`;
    label = "Web link " + (n.url || "");
  } else if (n.type === "group"){
    head = `<div class="cv-glabel">${esc(n.label || "Group")}</div>`; label = "Group: " + (n.label || "Group");
  }
  const handles = Object.keys(CV_SIDES).map(s => `<span class="cv-h cv-h-${s}" data-side="${s}" aria-hidden="true"></span>`).join("");
  return `<div class="cv-node cv-${esc(n.type || "text")}${sel ? " sel" : ""}" data-id="${esc(n.id)}" data-color="${esc(/^[1-6]$/.test(n.color || "") ? n.color : "")}" tabindex="0" role="group" aria-label="${esc(label)}"
    style="left:${n.x}px;top:${n.y}px;width:${n.width}px;height:${n.height}px;${cvColourStyle(n.color)}">${head}${body}${handles}<span class="cv-rs" aria-hidden="true" title="Drag to resize"></span></div>`;
}
function cvSidePt(n, side){ const s = CV_SIDES[side] || CV_SIDES.right; return {x:n.x + n.width * s[0], y:n.y + n.height * s[1], nx:s[2], ny:s[3]}; }
function cvBestSides(a, b){
  const dx = (b.x + b.width / 2) - (a.x + a.width / 2), dy = (b.y + b.height / 2) - (a.y + a.height / 2);
  return Math.abs(dx) > Math.abs(dy) ? (dx > 0 ? ["right", "left"] : ["left", "right"]) : (dy > 0 ? ["bottom", "top"] : ["top", "bottom"]);
}
function cvCurve(p, q){
  const k = Math.min(160, Math.max(40, Math.hypot(q.x - p.x, q.y - p.y) / 2));
  const c1 = {x:p.x + p.nx * k, y:p.y + p.ny * k}, c2 = {x:q.x + q.nx * k, y:q.y + q.ny * k};
  return {d:`M${p.x},${p.y} C${c1.x},${c1.y} ${c2.x},${c2.y} ${q.x},${q.y}`, mx:(p.x + 3 * c1.x + 3 * c2.x + q.x) / 8, my:(p.y + 3 * c1.y + 3 * c2.y + q.y) / 8};
}
function cvEdgeGeom(e, d){
  const a = d.nodes.find(n => n.id === e.fromNode), b = d.nodes.find(n => n.id === e.toNode); if (!a || !b) return null;
  const [fs, ts] = cvBestSides(a, b);
  return cvCurve(cvSidePt(a, e.fromSide || fs), cvSidePt(b, e.toSide || ts));
}
function cvEdges(){
  const svg = $("#cv-edges"), C = cv.C; if (!svg || !C) return;
  const d = cvData(C);
  let h = `<defs><marker id="cv-arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0,0L10,5L0,10z" fill="context-stroke"/></marker></defs>`;
  for (const e of d.edges){
    const g = cvEdgeGeom(e, d); if (!g) continue;
    const sel = cv.sel?.kind === "edge" && cv.sel.id === e.id;
    const ends = `${(e.toEnd ?? "arrow") === "arrow" ? ` marker-end="url(#cv-arrow)"` : ""}${e.fromEnd === "arrow" ? ` marker-start="url(#cv-arrow)"` : ""}`;
    h += `<g class="cv-edge${sel ? " sel" : ""}" data-edge="${esc(e.id)}" data-color="${esc(/^[1-6]$/.test(e.color || "") ? e.color : "")}"><path class="cv-hit" d="${g.d}"/><path class="cv-line" d="${g.d}"${ends}/>`
      + (e.label ? `<text class="cv-label" x="${g.mx}" y="${g.my}" text-anchor="middle" dominant-baseline="middle">${esc(e.label)}</text>` : "") + `</g>`;
  }
  const dr = cv.drag;
  if (dr?.kind === "link" && dr.to){
    const a = cvNode(dr.from);
    if (a){ const p = cvSidePt(a, dr.side), q = {x:dr.to.x, y:dr.to.y, nx:-(CV_SIDES[dr.side][2]), ny:-(CV_SIDES[dr.side][3])}; h += `<path class="cv-temp" d="${cvCurve(p, q).d}" marker-end="url(#cv-arrow)"/>`; }
  }
  svg.innerHTML = h;
}
function cvApply(){ const st = $("#cv-stage"); if (st) st.style.transform = `translate(${cv.view.x}px,${cv.view.y}px) scale(${cv.view.z})`; const w = $("#cv-wrap"); if (w) w.style.backgroundPosition = `${cv.view.x}px ${cv.view.y}px`, w.style.backgroundSize = `${24 * cv.view.z}px ${24 * cv.view.z}px`; }
let cvViewTimer;
function cvKeepView(){ clearTimeout(cvViewTimer); cvViewTimer = setTimeout(() => { if (!cv.C) return; prefs.cvView ||= {}; prefs.cvView[cv.C.file] = {...cv.view}; savePrefs(); }, 400); }
function cvDraw(){
  const C = cv.C, st = $("#cv-stage"); if (!C || !st) return;
  const d = cvData(C);
  st.innerHTML = `<svg class="cv-edges" id="cv-edges" aria-hidden="true"></svg>` + [...d.nodes.filter(n => n.type === "group"), ...d.nodes.filter(n => n.type !== "group")].map(cvNodeHTML).join("");
  cv.shown = C.text; cv.editing = null;
  cvEdges(); cvApply(); cvBar(); cvMeta();
}
function cvSelClasses(){
  $("#cv-stage")?.querySelectorAll(".cv-node").forEach(el => el.classList.toggle("sel", cv.multi.has(el.dataset.id) || cv.sel?.kind === "node" && cv.sel.id === el.dataset.id));
  $("#cv-stage")?.querySelectorAll(".cv-edge").forEach(el => el.classList.toggle("sel", cv.sel?.kind === "edge" && cv.sel.id === el.dataset.edge));
  cvBar();
}
function cvBar(){
  const bar = $("#cv-bar"), C = cv.C; if (!bar || !C) return;
  const d = cvData(C), s = cv.sel, z = cv.view.z;
  if (cv.multi.size > 1 && !cv.editing && !C.bad){
    const ns = cvPicked(); if (!ns.length){ bar.hidden = true; return; }
    const sw = CV_COLOURS.map(([v, name]) => `<button type="button" class="cv-sw" data-act="cv-colour" data-c="${v}" data-color="${v}" aria-label="${name}" title="${name}"></button>`).join("")
      + `<button type="button" class="cv-sw none" data-act="cv-colour" data-c="" aria-label="No colour" title="No colour"></button>`;
    bar.innerHTML = `<b style="padding:0 6px">${ns.length} cards</b><button type="button" class="btn small" data-act="cv-group">Group</button><span class="cv-sws" role="group" aria-label="Colour">${sw}</span><button type="button" class="btn small" data-act="cv-del">Delete</button>`;
    bar.hidden = false;
    const x = Math.min(...ns.map(n => n.x)) * z + cv.view.x, y = Math.min(...ns.map(n => n.y)) * z + cv.view.y - bar.offsetHeight - 8, w = $("#cv-wrap");
    bar.style.left = Math.max(6, Math.min(x, w.clientWidth - bar.offsetWidth - 6)) + "px";
    bar.style.top = Math.max(6, Math.min(y, w.clientHeight - bar.offsetHeight - 6)) + "px";
    return;
  }
  const it = s?.kind === "node" ? d.nodes.find(n => n.id === s.id) : s?.kind === "edge" ? d.edges.find(e => e.id === s.id) : null;
  if (!it || cv.editing || C.bad){ bar.hidden = true; return; }
  const sw = CV_COLOURS.map(([v, name]) => `<button type="button" class="cv-sw" data-act="cv-colour" data-c="${v}" data-color="${v}" aria-pressed="${it.color === v}" aria-label="${name}" title="${name}">${it.color === v ? "✓" : ""}</button>`).join("")
    + `<button type="button" class="cv-sw none" data-act="cv-colour" data-c="" aria-pressed="${!it.color}" aria-label="No colour" title="No colour">${!it.color ? "✓" : ""}</button>`;
  let btns;
  if (s.kind === "node"){
    btns = it.type === "text" ? `<button type="button" class="btn small" data-act="cv-edit">Edit</button>`
      : it.type === "file" && !IMG_EXT.test(it.file || "") ? `<button type="button" class="btn small" data-act="cv-open" data-file="${esc(it.file)}">Open note</button>`
      : it.type === "group" ? `<button type="button" class="btn small" data-act="cv-label">Rename</button>` : "";
  } else {
    const way = it.fromEnd === "arrow" ? "Both ways" : (it.toEnd ?? "arrow") === "none" ? "No arrow" : "One way";
    btns = `<button type="button" class="btn small" data-act="cv-label">Label…</button><button type="button" class="btn small" data-act="cv-arrows" title="Change the arrow heads">Arrow: ${way}</button>`;
  }
  bar.innerHTML = `${btns}<span class="cv-sws" role="group" aria-label="Colour">${sw}</span><button type="button" class="btn small" data-act="cv-del">Delete</button>`;
  bar.hidden = false;
  let x, y;
  if (s.kind === "node"){ x = it.x * z + cv.view.x; y = it.y * z + cv.view.y - bar.offsetHeight - 8; }
  else { const g = cvEdgeGeom(it, d); if (!g){ bar.hidden = true; return; } x = g.mx * z + cv.view.x - bar.offsetWidth / 2; y = g.my * z + cv.view.y - bar.offsetHeight - 14; }
  const w = $("#cv-wrap");
  bar.style.left = Math.max(6, Math.min(x, w.clientWidth - bar.offsetWidth - 6)) + "px";
  bar.style.top = Math.max(6, Math.min(y, w.clientHeight - bar.offsetHeight - 6)) + "px";
}
function cvPoint(e){ const r = $("#cv-wrap").getBoundingClientRect(); return {x:(e.clientX - r.left - cv.view.x) / cv.view.z, y:(e.clientY - r.top - cv.view.y) / cv.view.z}; }
function cvCentre(){ const w = $("#cv-wrap"); return {x:(w.clientWidth / 2 - cv.view.x) / cv.view.z, y:(w.clientHeight / 2 - cv.view.y) / cv.view.z}; }
function cvZoomAt(px, py, f){
  const z2 = Math.max(.15, Math.min(3, cv.view.z * f)), k = z2 / cv.view.z;
  cv.view.x = px - (px - cv.view.x) * k; cv.view.y = py - (py - cv.view.y) * k; cv.view.z = z2;
  cvApply(); cvBar(); cvKeepView();
}
function cvFit(){
  const w = $("#cv-wrap"), d = cv.C && cvData(cv.C); if (!w || !d) return;
  if (!d.nodes.length){ cv.view = {x:w.clientWidth / 2, y:w.clientHeight / 3, z:1}; cvApply(); return; }
  const x0 = Math.min(...d.nodes.map(n => n.x)), y0 = Math.min(...d.nodes.map(n => n.y)), x1 = Math.max(...d.nodes.map(n => n.x + n.width)), y1 = Math.max(...d.nodes.map(n => n.y + n.height));
  const z = Math.max(.15, Math.min(1.1, (w.clientWidth - 80) / (x1 - x0 || 1), (w.clientHeight - 80) / (y1 - y0 || 1)));
  cv.view = {z, x:(w.clientWidth - (x1 - x0) * z) / 2 - x0 * z, y:(w.clientHeight - (y1 - y0) * z) / 2 - y0 * z};
  cvApply(); cvBar(); cvKeepView();
}
function cvOpen(C){
  if (cv.C !== C){ cv.undo = []; cv.sel = null; cv.multi.clear(); cv.pastes = 0; }
  $("#cv-wrap")?.classList.toggle("cv-snap-on", !!prefs.cvSnap);
  cv.C = C; cv.drag = null; cv.editing = null;
  const w = $("#cv-wrap");
  w.addEventListener("wheel", cvWheel, {passive:false});
  cvDraw();
  const v = prefs.cvView?.[C.file];
  if (v && [v.x, v.y, v.z].every(Number.isFinite)){ cv.view = {...v}; cvApply(); cvBar(); } else cvFit();
}
function cvWheel(e){
  e.preventDefault();
  const r = $("#cv-wrap").getBoundingClientRect();
  if (e.ctrlKey || e.metaKey) return cvZoomAt(e.clientX - r.left, e.clientY - r.top, Math.exp(-e.deltaY * .0015));
  const body = e.target.closest(".cv-body"), node = body?.closest(".cv-node");
  if (body && node && cv.sel?.id === node.dataset.id && body.scrollHeight > body.clientHeight + 2){ body.scrollTop += e.deltaY; return; }   // a selected card scrolls
  cv.view.x -= e.shiftKey ? e.deltaY : e.deltaX; cv.view.y -= e.shiftKey ? 0 : e.deltaY;
  cvApply(); cvBar(); cvKeepView();
}
function cvAddNode(n, edit){
  const id = cvId();
  cv.multi.clear();
  cvMutate(d => d.nodes.push({id, ...n, x:cvSnap(n.x), y:cvSnap(n.y)}));
  cv.sel = {kind:"node", id}; cvSelClasses();
  if (edit) cvEditNode(id);
  return id;
}
async function cvAdd(kind, at){
  const c = at || cvCentre();
  if (kind === "text") return cvAddNode({type:"text", text:"", x:c.x - 130, y:c.y - 60, width:260, height:120}, true);
  if (kind === "group"){
    const s = cv.sel?.kind === "node" && cvNode(cv.sel.id);
    const box = s ? {x:s.x - 30, y:s.y - 50, width:s.width + 60, height:s.height + 80} : {x:c.x - 250, y:c.y - 170, width:500, height:340};
    const id = cvId();
    cvMutate(d => d.nodes.unshift({id, type:"group", label:"Group", ...box}));
    cv.sel = {kind:"node", id}; cvSelClasses(); return cvLabel();
  }
  if (!state.notes.length){ toast("No notes yet to put on the canvas."); return; }
  const v = await ask({title:"Put a note on the canvas", choice:{label:"Note", options:state.notes.slice().sort(byNoteName).map(n => [n.file, n.file.replace(/\.md$/, "").replace(/\//g, " / ")])}, ok:"Add"});
  if (v?.choice) cvAddNode({type:"file", file:v.choice, x:c.x - 200, y:c.y - 200, width:400, height:400});
}
function cvEditNode(id){
  const n = cvNode(id), el = cvEl(id); if (!n || n.type !== "text" || !el || cv.C.bad) return;
  cv.undo.push(cv.C.text);
  const body = el.querySelector(".cv-body");
  const ta = document.createElement("textarea");
  ta.id = "cv-edit"; ta.className = "cv-edit"; ta.value = n.text || ""; ta.spellcheck = true;
  ta.setAttribute("aria-label", "Card text. Esc to finish."); ta.setAttribute("aria-autocomplete", "list"); ta.setAttribute("aria-controls", "ac");
  body ? body.replaceWith(ta) : el.prepend(ta);
  cv.editing = id; cv.sel = {kind:"node", id}; cvSelClasses();
  ta.focus(); ta.setSelectionRange(ta.value.length, ta.value.length);
}
function cvEditInput(ta){ const n = cv.editing && cvNode(cv.editing); if (!n) return; n.text = ta.value; cvSave(); }
function cvEndEdit(){ if (!cv.editing) return; const id = cv.editing; cv.editing = null; acClose(); cvDraw(); cv.sel = {kind:"node", id}; cvSelClasses(); }
async function cvLabel(){
  const s = cv.sel, d = cvData(cv.C), it = s?.kind === "node" ? d.nodes.find(n => n.id === s.id) : d.edges.find(e => e.id === s?.id);
  if (!it) return;
  const isGroup = s.kind === "node";
  const v = await ask({title:isGroup ? "Group name" : "Line label", text:(isGroup ? it.label : it.label) || "", textLabel:isGroup ? "Name" : "Label (leave empty for none)", ok:"Save", optional:!isGroup});
  if (!v) return;
  cvMutate(() => { if (v.text) it.label = v.text; else if (isGroup) it.label = "Group"; else delete it.label; });
}
function cvDelete(){
  if (cv.multi.size > 1) return cvDeletePicked();
  const s = cv.sel; if (!s) return;
  cvMutate(d => {
    if (s.kind === "node"){ d.nodes = d.nodes.filter(n => n.id !== s.id); d.edges = d.edges.filter(e => e.fromNode !== s.id && e.toNode !== s.id); }
    else d.edges = d.edges.filter(e => e.id !== s.id);
  });
  cv.sel = null; cvBar(); $("#cv-wrap")?.focus({preventScroll:true});
}
function cvNearSide(n, p){
  const ds = {top:Math.abs(p.y - n.y), bottom:Math.abs(p.y - n.y - n.height), left:Math.abs(p.x - n.x), right:Math.abs(p.x - n.x - n.width)};
  return Object.entries(ds).sort((a, b) => a[1] - b[1])[0][0];
}
function cvDown(e){
  if (e.button !== 0 || !cv.C) return;
  if (e.target.closest(".cv-edit, .cv-bar, a, .wlink, .cv-open, summary, input, select, .code-copy, .md-box[data-list-file], .file-card button, audio, video")) return;
  const wrap = $("#cv-wrap"), nodeEl = e.target.closest(".cv-node"), edgeEl = e.target.closest(".cv-edge"), start = {cx:e.clientX, cy:e.clientY, moved:false};
  if (!nodeEl || cv.editing !== nodeEl.dataset.id) wrap.focus({preventScroll:true});
  if (cv.C.bad) return;
  if (nodeEl && e.target.classList.contains("cv-h")){ cv.drag = {...start, kind:"link", from:nodeEl.dataset.id, side:e.target.dataset.side}; e.preventDefault(); return; }
  if (nodeEl && e.target.classList.contains("cv-rs")){ const n = cvNode(nodeEl.dataset.id); cv.drag = {...start, kind:"resize", n, w:n.width, h:n.height, snap:cv.C.text}; e.preventDefault(); return; }
  if (nodeEl){
    if (cv.editing === nodeEl.dataset.id) return;
    const n = cvNode(nodeEl.dataset.id); if (!n) return;
    if (e.shiftKey){                                // add to or take from the cards picked
      const ids = new Set(cv.multi); if (!ids.size && cv.sel?.kind === "node") ids.add(cv.sel.id);
      ids.has(n.id) ? ids.delete(n.id) : ids.add(n.id);
      cvSetMulti(ids); e.preventDefault(); return;
    }
    const group = cv.multi.has(n.id) && cv.multi.size > 1 ? cvPicked() : [n];
    if (group.length === 1){ cv.multi.clear(); cv.sel = {kind:"node", id:n.id}; cvSelClasses(); }
    const d = cvData(cv.C), moving = new Set(group);
    for (const g of group) if (g.type === "group") for (const m of d.nodes) if (m !== g && m.x >= g.x && m.y >= g.y && m.x + m.width <= g.x + g.width && m.y + m.height <= g.y + g.height) moving.add(m);
    cv.drag = {...start, kind:"move", items:[...moving].map(m => ({m, x:m.x, y:m.y})), snap:cv.C.text};
    e.preventDefault(); return;
  }
  if (!edgeEl && e.shiftKey){ const p = cvPoint(e); cv.drag = {...start, kind:"box", p0:p, p1:p}; e.preventDefault(); return; }
  if (edgeEl){ cv.sel = {kind:"edge", id:edgeEl.dataset.edge}; cvSelClasses(); e.preventDefault(); return; }
  cv.drag = {...start, kind:"pan", vx:cv.view.x, vy:cv.view.y}; e.preventDefault();
}
function cvMove(e){
  const g = cv.drag; if (!g) return;
  const dx = e.clientX - g.cx, dy = e.clientY - g.cy, z = cv.view.z;
  if (!g.moved && Math.hypot(dx, dy) < 4) return;
  g.moved = true;
  if (g.kind === "pan"){ cv.view.x = g.vx + dx; cv.view.y = g.vy + dy; cvApply(); cvBar(); }
  else if (g.kind === "move"){
    const f = g.items[0], ox = cvSnap(f.x + dx / z) - f.x, oy = cvSnap(f.y + dy / z) - f.y;
    for (const o of g.items){ o.m.x = Math.round(o.x + ox); o.m.y = Math.round(o.y + oy); const el = cvEl(o.m.id); if (el){ el.style.left = o.m.x + "px"; el.style.top = o.m.y + "px"; } }
    cvEdges(); cvBar();
  } else if (g.kind === "box"){
    g.p1 = cvPoint(e);
    let box = $("#cv-box"); if (!box){ box = document.createElement("div"); box.id = "cv-box"; box.className = "cv-box"; $("#cv-stage").append(box); }
    Object.assign(box.style, {left:Math.min(g.p0.x, g.p1.x) + "px", top:Math.min(g.p0.y, g.p1.y) + "px", width:Math.abs(g.p1.x - g.p0.x) + "px", height:Math.abs(g.p1.y - g.p0.y) + "px"});
  } else if (g.kind === "resize"){
    g.n.width = Math.max(80, cvSnap(g.n.x + g.w + dx / z) - g.n.x); g.n.height = Math.max(40, cvSnap(g.n.y + g.h + dy / z) - g.n.y);
    const el = cvEl(g.n.id); if (el){ el.style.width = g.n.width + "px"; el.style.height = g.n.height + "px"; }
    cvEdges(); cvBar();
  } else if (g.kind === "link"){ g.to = cvPoint(e); cvEdges(); }
}
function cvUp(e){
  const g = cv.drag; if (!g) return;
  cv.drag = null;
  if (g.kind === "pan"){ if (!g.moved){ cv.sel = null; cv.multi.clear(); cvSelClasses(); } else cvKeepView(); return; }
  if (g.kind === "box"){
    $("#cv-box")?.remove();
    const x0 = Math.min(g.p0.x, g.p1.x), y0 = Math.min(g.p0.y, g.p1.y), x1 = Math.max(g.p0.x, g.p1.x), y1 = Math.max(g.p0.y, g.p1.y);
    const ids = cvData(cv.C).nodes.filter(n => n.x < x1 && n.x + n.width > x0 && n.y < y1 && n.y + n.height > y0 && !(n.type === "group" && !(n.x >= x0 && n.y >= y0 && n.x + n.width <= x1 && n.y + n.height <= y1))).map(n => n.id);
    cvSetMulti([...cv.multi, ...ids]); return;
  }
  if (g.kind === "move" || g.kind === "resize"){
    if (g.moved){ cv.undo.push(g.snap); cvSave(); cv.justDragged = true; setTimeout(() => cv.justDragged = false, 0); }
    cvBar(); return;
  }
  if (g.kind === "link"){
    cvEdges(); if (!g.moved) return;
    const p = cvPoint(e), el = document.elementFromPoint(e.clientX, e.clientY)?.closest(".cv-node");
    if (el && el.dataset.id !== g.from){
      const b = cvNode(el.dataset.id);
      cvMutate(d => d.edges.push({id:cvId(), fromNode:g.from, fromSide:g.side, toNode:b.id, toSide:cvNearSide(b, p)}));
    } else if (!el && e.target.closest?.("#cv-wrap")){
      const id = cvId(), side = CV_OPP[g.side], w = 260, h = 120;
      const pos = {x:side === "left" ? p.x : side === "right" ? p.x - w : p.x - w / 2, y:side === "top" ? p.y : side === "bottom" ? p.y - h : p.y - h / 2};
      cvMutate(d => { d.nodes.push({id, type:"text", text:"", x:Math.round(pos.x), y:Math.round(pos.y), width:w, height:h}); d.edges.push({id:cvId(), fromNode:g.from, fromSide:g.side, toNode:id, toSide:side}); });
      cvEditNode(id);
    }
  }
}
function cvDbl(e){
  if (!cv.C || cv.C.bad || e.target.closest(".cv-edit, .cv-bar")) return;
  const nodeEl = e.target.closest(".cv-node"), edgeEl = e.target.closest(".cv-edge");
  if (nodeEl){
    const n = cvNode(nodeEl.dataset.id); if (!n) return;
    if (n.type === "text") cvEditNode(n.id);
    else if (n.type === "group"){ cv.sel = {kind:"node", id:n.id}; cvLabel(); }
    else if (n.type === "file" && !IMG_EXT.test(n.file || "") && noteByFile(n.file)) openNote(n.file);
    return;
  }
  if (edgeEl){ cv.sel = {kind:"edge", id:edgeEl.dataset.edge}; cvSelClasses(); cvLabel(); return; }
  const p = cvPoint(e);
  cvAddNode({type:"text", text:"", x:p.x - 130, y:p.y - 30, width:260, height:120}, true);
}
function cvKeys(e){
  if (!cv.C || e.target.id === "cv-edit") return;
  const s = cv.sel, n = s?.kind === "node" && cvNode(s.id), mod = e.ctrlKey || e.metaKey, k = e.key.toLowerCase();
  if (mod && !e.altKey && getSelection().isCollapsed){
    if (k === "c" && cvCopy(false)){ e.preventDefault(); return; }
    if (k === "x" && cvCopy(true)){ e.preventDefault(); return; }
    if (k === "v" && cvPaste()){ e.preventDefault(); return; }
    if (k === "d" && cvPicked().length){ e.preventDefault(); const keep = cv.clip, p = cv.pastes; cvCopy(false); cvPaste(); cv.clip = keep; cv.pastes = p; return; }
    if (k === "a"){ e.preventDefault(); cvSetMulti(cvData(cv.C).nodes.map(x => x.id)); return; }
  }
  if ((e.key === "Delete" || e.key === "Backspace") && cv.multi.size > 1){ e.preventDefault(); cvDeletePicked(); return; }
  if (e.key === "Escape" && cv.multi.size){ e.preventDefault(); e.stopPropagation(); cv.multi.clear(); cv.sel = null; cvSelClasses(); return; }
  const dirM = {ArrowLeft:[-1, 0], ArrowRight:[1, 0], ArrowUp:[0, -1], ArrowDown:[0, 1]}[e.key];
  if (dirM && cv.multi.size > 1 && !cv.C.bad){
    e.preventDefault(); const st = e.shiftKey ? 50 : prefs.cvSnap ? CV_GRID : 10;
    cv.undo.push(cv.C.text);
    for (const m of cvPicked()){ m.x += dirM[0] * st; m.y += dirM[1] * st; const el = cvEl(m.id); if (el){ el.style.left = m.x + "px"; el.style.top = m.y + "px"; } }
    cvEdges(); cvBar(); cvSave(); return;
  }
  if ((e.key === "Delete" || e.key === "Backspace") && s){ e.preventDefault(); cvDelete(); return; }
  if (e.key === "Escape" && s){ e.preventDefault(); e.stopPropagation(); cv.sel = null; cvSelClasses(); $("#cv-wrap").focus({preventScroll:true}); return; }
  if (e.key === "Enter" && n){
    e.preventDefault();
    if (n.type === "text") cvEditNode(n.id); else if (n.type === "group") cvLabel(); else if (n.type === "file" && noteByFile(n.file)) openNote(n.file);
    return;
  }
  const dir = {ArrowLeft:[-1, 0], ArrowRight:[1, 0], ArrowUp:[0, -1], ArrowDown:[0, 1]}[e.key];
  if (dir && n && !cv.C.bad){
    e.preventDefault(); const k = e.shiftKey ? 50 : 10;
    cv.undo.push(cv.C.text); n.x += dir[0] * k; n.y += dir[1] * k;
    const el = cvEl(n.id); if (el){ el.style.left = n.x + "px"; el.style.top = n.y + "px"; }
    cvEdges(); cvBar(); cvSave();
  } else if (dir && !n){ e.preventDefault(); cv.view.x -= dir[0] * 60; cv.view.y -= dir[1] * 60; cvApply(); cvKeepView(); }
}
function cvBarAct(act, el){
  const s = cv.sel, d = cvData(cv.C), it = s?.kind === "node" ? d.nodes.find(n => n.id === s.id) : d.edges.find(e => e.id === s?.id);
  if (cv.multi.size > 1){
    if (act === "cv-del") return cvDeletePicked();
    if (act === "cv-colour"){ const ns = cvPicked(); cvMutate(() => ns.forEach(n => { if (el.dataset.c) n.color = el.dataset.c; else delete n.color; })); cvSelClasses(); }
    return;
  }
  if (act === "cv-del") return cvDelete();
  if (act === "cv-edit" && it) return cvEditNode(it.id);
  if (act === "cv-label") return cvLabel();
  if (!it) return;
  if (act === "cv-colour") cvMutate(() => { if (el.dataset.c) it.color = el.dataset.c; else delete it.color; });
  if (act === "cv-arrows") cvMutate(() => {
    const now = it.fromEnd === "arrow" ? "both" : (it.toEnd ?? "arrow") === "none" ? "none" : "one";
    if (now === "one"){ it.fromEnd = "arrow"; it.toEnd = "arrow"; } else if (now === "both"){ it.fromEnd = "none"; it.toEnd = "none"; } else { delete it.fromEnd; delete it.toEnd; }
  });
}
async function cvAddImages(files, p){
  let k = 0;
  for (const f of files){
    const img = /\.(png|jpe?g|gif|webp|bmp)$/i.test(f.name);
    if (!img && !isAttachment(f.name)){ toast(`“${f.name}” can't go on a canvas.`); continue; }
    try {
      const name = await uploadFile(f);
      cvAddNode({type:"file", file:"attachments/" + name, x:p.x + k * 30, y:p.y + k * 30, width:img ? 320 : 360, height:img ? 240 : 110}); k++;
    } catch (err){ toast(err?.status === 400 ? err.message : `Could not save “${f.name}”.`); }
  }
}
/* A note was renamed or moved: point canvas cards at its new file. */
function cvRelink(oldFile, newFile){
  for (const C of state.canvases || []){
    const d = cvData(C); if (C.bad) continue;
    let hit = false;
    for (const n of d.nodes) if (n.type === "file" && n.file === oldFile){ n.file = newFile; hit = true; }
    if (hit){ C.text = JSON.stringify(d, null, "\t"); C.parsedFrom = C.text; queueNoteSave(C); }
  }
}
async function newCanvas(folder){
  const N = curNote() || curCanvas();
  const v = await ask({title:"New canvas", text:"", textLabel:"Name", folder:folder ?? (N ? noteFolder(N.file) : ""), ok:"Create",
    note:"A board for laying out notes, text cards and images, joined by arrows. Saved as a .canvas file that Obsidian can open too."});
  if (!v?.text) return;
  const text = JSON.stringify({nodes:[], edges:[]}, null, "\t");
  try {
    const r = await api("POST", "/api/notes", {title:v.text, text, folder:v.folder, ext:"canvas"});
    (state.canvases ||= []).push({file:r.file, mtime:r.mtime, text, timer:null, saving:null, again:false});
    if (lp.open) lpClose(false);
    setView("notes"); state.note = prefs.note = r.file; savePrefs(); delete $("#sheet").dataset.key; render();
  } catch { toast("Could not make the canvas."); }
}
function canvasMenu(anchor){
  const C = curCanvas(); if (!C) return;
  openMenu(anchor, [
    {label:"Rename", run:editNoteTitle},
    {label:"Move to folder…", run:async () => { const v = await ask({title:`Move “${stem(C.file)}”`, folder:noteFolder(C.file), folderLabel:"Move to", ok:"Move"}); if (v) moveNote(C.file, v.folder); }},
    {label:"Fit everything in view", run:cvFit},
    {label:"Show in folder", run:() => api("POST", "/api/open-folder", {kind:"notes"}).catch(() => toast("Could not open the folder."))},
    "-",
    {label:"Delete canvas…", danger:true, run:async () => {
      if (!await confirmBox("Delete this canvas?", `“${stem(C.file)}” goes to notes\\_bin. The notes on it are not deleted.`, "Delete")) return;
      await flushNote(C);
      try { await api("POST", "/api/delete", {kind:"notes", file:C.file}); } catch { toast("Could not delete the canvas."); return; }
      state.canvases = state.canvases.filter(c => c !== C); state.note = null; cv.C = null; render();
    }},
  ]);
}
addEventListener("pointermove", cvMove);
addEventListener("pointerup", cvUp);
addEventListener("pointercancel", () => { if (cv.drag){ cv.drag = null; cvEdges(); } });

function toggleNoteLine(i){
  const N = curNote(); if (!N) return;
  i = lpLine(i); if (lp.open) lpClose(false);
  const lines = N.text.split("\n");
  lines[i] = lines[i].replace(/\[([ xX])\]/, (_, c) => c === " " ? "[x]" : "[ ]");
  N.text = lines.join("\n"); queueNoteSave(N); render();
}
const linkIn = text => { const m = text.match(/\[\[([^\[\]\n]+)\]\]/); return m ? splitLink(m[1]).target : null; };
function linksTo(name){
  const n = name.toLowerCase(), out = [];
  const has = t => [...t.matchAll(/\[\[([^\[\]\n]+)\]\]/g)].some(m => splitLink(m[1]).name.toLowerCase().split("/").pop() === n);
  for (const L of state.lists) for (const s of L.doc.sections) for (const e of itemsOf(s)) if (has(e.text) || e.note.some(has)) out.push({L, e});
  for (const N of state.notes) if (stem(N.file).toLowerCase() !== n && has(N.text)) out.push({N});
  return out;
}
async function openLink(raw, ev){
  const l = splitLink(raw), n = l.name.toLowerCase();
  if (isAttachment(l.name)) return openAttachment(l.name, l.head);
  if (document.body.classList.contains("mini")) await toggleMini(false);
  hideHover();
  if (!n){ if (l.head && curNote()) jumpToHeading(l.head); return; }
  const found = findNamed(l.name), note = found.N;
  if (note){
    const modk = ev && (ev.ctrlKey || ev.metaKey);
    if (modk && ev.altKey || !modk && prefs.pane2?.linked && prefs.pane2?.file && state.view === "notes" && !SOLO_PAGE){ p2Open(note.file, l.head); return; }
    if (modk) state.newTab = true;
    const N = curNote(); if (N && N !== note) flushNote(N);
    setView("notes"); state.note = prefs.note = note.file; savePrefs(); state.jumpHeading = l.head || null;
    delete $("#sheet").dataset.key; render(); if (!l.head) $("#main").scrollTop = 0; return;
  }
  if (found.L){ setView("list", found.L.file); render(); return; }
  if (!await confirmBox(`There's no note called “${l.name}”`, "Make a new note with that name?", "Make the note")) return;
  try { await createNote(l.name); } catch { toast("Could not make the note."); }
}
async function linkedNote(L, id){
  const f = findEntry(L.doc, id); if (!f) return;
  const title = plainText(f.e.text).replace(TAG, "$1").replace(/[\\/:*?"<>|]/g, "").replace(/\s+/g, " ").trim().slice(0, 60) || "Note";
  try {
    const r = await api("POST", "/api/notes", {title, text:`From the checklist [[${L.doc.title}]]\n\n`});
    state.notes.push({file:r.file, mtime:r.mtime, text:`From the checklist [[${L.doc.title}]]\n\n`, timer:null, saving:null, again:false});
    mutate(() => f.e.text = `${f.e.text} [[${stem(r.file)}]]`, L);
    if (lp.open) lpClose(false);
    setView("notes"); state.note = prefs.note = r.file; savePrefs(); delete $("#sheet").dataset.key; render();
    focusNoteEnd();
  } catch { toast("Could not make the note."); }
}
