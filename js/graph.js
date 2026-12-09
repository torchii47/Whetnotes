"use strict";
// The graph of links between notes.
// One of the page's scripts: they load in order (see index.html) and share one set of names.

/* ================= graph of links ================= */
const graphPos = new Map();   // where each node sits, kept while the app is open
let graph = null;
function graphData(){
  const nodes = new Map(), edges = [], seen = new Set(), key = s => s.trim().toLowerCase(), withLists = prefs.graphLists !== false;
  const add = (id, label, kind, file) => { if (!nodes.has(id)) nodes.set(id, {id, label, kind, file, deg:0}); return nodes.get(id); };
  for (const N of state.notes) add("n:" + N.file, stem(N.file), "note", N.file);
  if (withLists) for (const L of state.lists) add("l:" + L.file, L.doc.title, "list", L.file);
  const resolve = name => {
    const f = findNamed(name);
    if (f.N) return "n:" + f.N.file;
    if (f.L) return withLists ? "l:" + f.L.file : null;
    return "u:" + key(name);
  };
  const link = (from, raw) => {
    const name = splitLink(raw).name; if (!name) return;
    const to = resolve(name); if (!to || to === from) return;
    if (to.startsWith("u:")) add(to, name, "missing");
    const k = [from, to].sort().join("|"); if (seen.has(k)) return; seen.add(k);
    edges.push([from, to]); nodes.get(from).deg++; nodes.get(to).deg++;
  };
  const linksOf = text => [...text.matchAll(/\[\[([^\[\]\n]+)\]\]/g)].map(m => m[1]);
  for (const N of state.notes) for (const t of linksOf(N.text)) if (!IMG_EXT.test(t.split("|")[0].trim())) link("n:" + N.file, t);
  if (withLists) for (const L of state.lists) for (const t of linksOf(L.text)) link("l:" + L.file, t);
  return graphFilter({nodes:[...nodes.values()], edges});
}
function openGraph(){ if (MODE || document.body.classList.contains("mini")) return; hideHover(); setView("graph"); render(); $("#main").scrollTop = 0; }
function renderGraph(){
  document.title = "Graph – Whetnotes";
  $("#bar").style.visibility = ""; $("#tagbar").innerHTML = "";
  const sheet = $("#sheet"); sheet.classList.add("wide");
  const g = graphData(), sig = JSON.stringify([g.nodes.map(n => n.id + n.label), g.edges, prefs.graphLists, prefs.graphOrphans, prefs.graphGroups, g.nodes.map(n => n.gi)]);
  if (graph && graph.cv.isConnected && graph.sig === sig){ graph.draw(); return; }
  const btn = n => n.kind === "note" ? `<button class="origin" data-open-note="${esc(n.file)}">${esc(n.label)}${n.deg ? ` (${n.deg})` : ""}</button>`
    : n.kind === "list" ? `<button class="origin" data-open-list="${esc(n.file)}">List: ${esc(n.label)} (${n.deg})</button>` : "";
  const top = g.nodes.filter(n => n.kind !== "missing" && n.deg).sort((a, b) => b.deg - a.deg || a.label.localeCompare(b.label)).slice(0, 15);
  const lonely = g.nodes.filter(n => n.kind === "note" && !n.deg);
  const missing = g.nodes.filter(n => n.kind === "missing");
  sheet.innerHTML = `<div class="holes"></div><header class="sheet-head"><h2 class="title static">Graph of links</h2>
      <div class="note-tools"><button class="btn" data-act="graph-back">← Back to notes</button></div>
      <div class="headmeta"><span><b>${state.notes.length}</b> notes</span><span><b>${g.edges.length}</b> links</span>
        <label class="chk"><input type="checkbox" id="graph-lists"${prefs.graphLists !== false ? " checked" : ""}> Include checklists</label>
        <label class="chk"><input type="checkbox" id="graph-orphans"${prefs.graphOrphans !== false ? " checked" : ""}> Show things with no links</label></div>${graphControlsHTML()}</header>
    <div class="graph-wrap"><canvas id="graph-canvas" role="img" aria-label="Graph of links between your notes and lists. The buttons below open the same notes."></canvas></div>
    <p class="graph-key"><b>●</b> Note &nbsp; <b>■</b> Checklist &nbsp; <b>◌</b> Linked but not made yet &nbsp; Filled: the note you last had open &nbsp;·&nbsp; Click to open · Drag to move · Scroll to zoom · Type in Search to highlight</p>
    <section class="graph-list"><h3>Most linked</h3><div>${top.map(btn).join("") || "<span>Nothing is linked yet. Type [[ in a note to link it to another.</span>"}</div>
      ${lonely.length ? `<h3>Notes with no links</h3><div>${lonely.map(btn).join("")}</div>` : ""}
      ${missing.length ? `<h3>Linked but not made yet</h3><div>${missing.map(n => `<button class="wlink" data-link="${esc(n.label)}">${esc(n.label)}</button>`).join(" ")}</div>` : ""}</section>`;
  startGraph(g, sig);
}
function startGraph(g, sig){
  const cv = $("#graph-canvas"), ctx = cv.getContext("2d");
  const nodes = prefs.graphOrphans === false ? g.nodes.filter(n => n.deg) : g.nodes;
  const byId = new Map(nodes.map(n => [n.id, n]));
  const edges = g.edges.map(([a, b]) => [byId.get(a), byId.get(b)]).filter(([a, b]) => a && b);
  const near = new Map(nodes.map(n => [n, new Set()]));
  edges.forEach(([a, b]) => { near.get(a).add(b); near.get(b).add(a); });
  let fresh = 0;
  nodes.forEach((n, i) => {
    let p = graphPos.get(n.id);
    if (!p){ const ang = i * 2.399963, rad = 20 + 16 * Math.sqrt(i); p = {x:Math.cos(ang) * rad, y:Math.sin(ang) * rad, vx:0, vy:0}; graphPos.set(n.id, p); fresh++; }
    n.p = p; n.r = 6 + Math.min(12, Math.sqrt(n.deg) * 3);
  });
  const G = graph = {cv, sig, view:{x:0, y:0, k:1, ...(prefs.graphView || {})}, alpha:0, hover:null, drag:null, running:false};
  let W = 0, H = 0, dpr = 1;
  const css = n => getComputedStyle(document.body).getPropertyValue(n).trim();
  const scr = p => [W / 2 + (p.x + G.view.x) * G.view.k, H / 2 + (p.y + G.view.y) * G.view.k];
  const world = (sx, sy) => [(sx - W / 2) / G.view.k - G.view.x, (sy - H / 2) / G.view.k - G.view.y];
  const rad = n => n.r * Math.max(.6, Math.min(1.6, G.view.k));
  G.draw = () => {
    if (!W) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0); ctx.clearRect(0, 0, W, H);
    const ink = css("--ink"), paper = css("--surface"), pen = css("--pen"), q = state.search;
    const focus = G.drag?.node || G.hover, nb = focus ? near.get(focus) : null;
    for (const [a, b] of edges){
      const on = focus && (a === focus || b === focus);
      ctx.globalAlpha = focus ? (on ? .95 : .1) : .35; ctx.strokeStyle = on ? pen : ink; ctx.lineWidth = on ? 2.2 : 1.2;
      const [x1, y1] = scr(a.p), [x2, y2] = scr(b.p); ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); ctx.stroke();
    }
    for (const n of nodes){
      const [x, y] = scr(n.p), r = rad(n), cur = n.kind === "note" && n.file === state.note && state.view === "graph";
      const match = q && n.label.toLowerCase().includes(q), dim = focus && n !== focus && !nb.has(n);
      ctx.globalAlpha = dim ? .18 : 1;
      ctx.beginPath();
      if (n.kind === "list") ctx.rect(x - r * .9, y - r * .9, r * 1.8, r * 1.8); else ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.fillStyle = n === focus || cur ? ink : n.gc || paper; ctx.fill();
      ctx.setLineDash(n.kind === "missing" ? [3, 3] : []); ctx.lineWidth = 2; ctx.strokeStyle = ink; ctx.stroke(); ctx.setLineDash([]);
      if (n.gi && !(n === focus || cur)){ ctx.font = `700 ${Math.max(9, Math.min(13, r * 1.1))}px "Segoe UI", sans-serif`; ctx.textAlign = "center"; ctx.textBaseline = "middle"; ctx.fillStyle = "#111"; ctx.fillText(String(n.gi), x, y + .5); }
      if (match){ ctx.beginPath(); ctx.arc(x, y, r + 6, 0, Math.PI * 2); ctx.lineWidth = 3; ctx.strokeStyle = pen; ctx.stroke(); }
      if (G.view.k > .85 || n.deg >= 3 || n === focus || nb?.has(n) || cur || match){
        const label = n.label.length > 32 ? n.label.slice(0, 31) + "…" : n.label;
        ctx.font = `${n === focus || match ? "700 " : ""}12.5px "Segoe UI", sans-serif`; ctx.textAlign = "center"; ctx.textBaseline = "top";
        ctx.lineWidth = 4; ctx.strokeStyle = paper; ctx.strokeText(label, x, y + r + 5); ctx.fillStyle = ink; ctx.fillText(label, x, y + r + 5);
      }
    }
    ctx.globalAlpha = 1;
  };
  const step = () => {
    const a = G.alpha;
    for (let i = 0; i < nodes.length; i++){
      const p = nodes[i].p;
      for (let j = i + 1; j < nodes.length; j++){
        const o = nodes[j].p; let dx = p.x - o.x, dy = p.y - o.y, d2 = dx * dx + dy * dy;
        if (d2 < 1){ dx = Math.random() - .5; dy = Math.random() - .5; d2 = 1; }
        if (d2 > 160000) continue;
        const f = 160 * a / d2; p.vx += dx * f; p.vy += dy * f; o.vx -= dx * f; o.vy -= dy * f;
      }
    }
    for (const [s, t] of edges){
      let dx = t.p.x - s.p.x, dy = t.p.y - s.p.y; const d = Math.hypot(dx, dy) || 1, k = (d - 80) / d * a * .25;
      dx *= k; dy *= k; t.p.vx -= dx; t.p.vy -= dy; s.p.vx += dx; s.p.vy += dy;
    }
    for (const n of nodes){
      const p = n.p;
      if (G.drag?.node === n){ p.vx = p.vy = 0; continue; }
      p.vx = (p.vx - p.x * .02 * a) * .6; p.vy = (p.vy - p.y * .02 * a) * .6; p.x += p.vx; p.y += p.vy;
    }
  };
  const loop = () => {
    if (!cv.isConnected){ G.running = false; return; }
    step(); G.alpha = G.drag?.node ? Math.max(G.alpha, .25) : G.alpha * .985; G.draw();
    if (G.alpha > .004) requestAnimationFrame(loop); else G.running = false;
  };
  G.kick = a => { G.alpha = Math.max(G.alpha, a); if (!G.running){ G.running = true; requestAnimationFrame(loop); } };
  const size = () => { const r = cv.getBoundingClientRect(); dpr = devicePixelRatio || 1; W = r.width; H = r.height; cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr); G.draw(); };
  const hit = (sx, sy) => { let best = null, bd = Infinity; for (const n of nodes){ const [x, y] = scr(n.p), d = Math.hypot(sx - x, sy - y); if (d < rad(n) + 5 && d < bd){ best = n; bd = d; } } return best; };
  const at = e => { const r = cv.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
  const keepView = () => { prefs.graphView = {x:G.view.x, y:G.view.y, k:G.view.k}; savePrefs(); };
  cv.onpointerdown = e => { const [sx, sy] = at(e), n = hit(sx, sy); cv.setPointerCapture(e.pointerId); G.drag = {node:n, sx, sy, moved:false, vx:G.view.x, vy:G.view.y}; cv.style.cursor = n ? "grabbing" : "move"; };
  cv.onpointermove = e => {
    const [sx, sy] = at(e), D = G.drag;
    if (D){
      if (Math.hypot(sx - D.sx, sy - D.sy) > 4) D.moved = true;
      if (!D.moved) return;
      if (D.node){ const [wx, wy] = world(sx, sy); D.node.p.x = wx; D.node.p.y = wy; G.kick(.25); G.draw(); }
      else { G.view.x = D.vx + (sx - D.sx) / G.view.k; G.view.y = D.vy + (sy - D.sy) / G.view.k; G.draw(); }
      return;
    }
    const n = hit(sx, sy);
    if (n !== G.hover){ G.hover = n; cv.style.cursor = n ? "pointer" : "grab"; cv.title = n ? `${n.kind === "missing" ? "Not made yet: " : n.kind === "list" ? "List: " : ""}${n.label}` : ""; G.draw(); }
  };
  cv.onpointerup = () => {
    const D = G.drag; G.drag = null; cv.style.cursor = G.hover ? "pointer" : "grab";
    if (!D) return;
    if (D.moved) keepView();
    else if (D.node){ const n = D.node; if (n.kind === "note") openNote(n.file); else if (n.kind === "list"){ setView("list", n.file); render(); } else openLink(n.label); }
  };
  cv.onpointerleave = () => { if (!G.drag && G.hover){ G.hover = null; G.draw(); } };
  cv.onwheel = e => {
    e.preventDefault();
    const [sx, sy] = at(e), [wx, wy] = world(sx, sy);
    G.view.k = Math.min(4, Math.max(.2, G.view.k * Math.exp(-e.deltaY * .0015)));
    const [nx, ny] = world(sx, sy); G.view.x += nx - wx; G.view.y += ny - wy; G.draw(); keepView();
  };
  new ResizeObserver(() => cv.isConnected && size()).observe(cv);
  size();
  G.kick(fresh > nodes.length / 3 ? 1 : fresh ? .5 : .15);
}
