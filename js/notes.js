"use strict";
// Notes: listing, the reader (maths, code, tables, callouts, embeds), modes, writing helpers, the quick switcher.
// One of the page's scripts: they load in order (see index.html) and share one set of names.

/* ================= notes ================= */
const noteByFile = f => state.notes.find(n => n.file === f);
const curNote = () => noteByFile(state.note);
const noteFocused = N => ["note-text", "lp-edit"].includes(document.activeElement?.id) && state.note === N.file;
async function refreshNotes(){
  let data;
  try { data = await api("GET", "/api/notes"); } catch { return false; }
  state.notesFolder = data.folder; state.noteFolders = data.folders || [];
  let changed = false;
  const seen = new Set();
  for (const f of data.notes){
    seen.add(f.file);
    const N = noteByFile(f.file);
    if (!N){ state.notes.push({file:f.file, mtime:f.mtime, text:f.text, timer:null, saving:null, again:false}); changed = true; }
    else if (N.mtime !== f.mtime && !N.timer && !N.saving && !noteFocused(N)){ if (N.text !== f.text){ N.text = f.text; changed = true; } N.mtime = f.mtime; }
  }
  const before = state.notes.length;
  state.notes = state.notes.filter(n => seen.has(n.file) || n.timer || n.saving);
  state.canvases ||= [];
  const seenC = new Set(), beforeC = state.canvases.length;
  for (const f of data.canvases || []){
    seenC.add(f.file);
    const C = canvasByFile(f.file);
    if (!C){ state.canvases.push({file:f.file, mtime:f.mtime, text:f.text, timer:null, saving:null, again:false}); changed = true; }
    else if (C.mtime !== f.mtime && !C.timer && !C.saving && !(cv.C === C && (cv.drag || cv.editing))){ if (C.text !== f.text){ C.text = f.text; changed = true; } C.mtime = f.mtime; }
  }
  state.canvases = state.canvases.filter(c => seenC.has(c.file) || c.timer || c.saving);
  return changed || state.notes.length !== before || state.canvases.length !== beforeC;
}
function queueNoteSave(N){ clearTimeout(N.timer); setStatus("Saving…"); N.timer = setTimeout(() => saveNote(N), 600); }
function saveNote(N){
  clearTimeout(N.timer); N.timer = null;
  if (N.saving){ N.again = true; return N.saving; }
  const text = N.text;
  N.saving = (async () => {
    try {
      const r = await api("PUT", "/api/notes/" + encodeURIComponent(N.file), {text, mtime:N.mtime});
      N.mtime = r.mtime; setStatus("Saved");
    } catch (e){
      if (e.status === 409){
        try { await api("POST", "/api/notes", {title:stem(N.file) + " (your copy)", text, folder:noteFolder(N.file), ext:N.file.endsWith(".canvas") ? "canvas" : undefined}); } catch {}
        toast("This note was changed in another program. Your version was kept as a copy beside it.");
        document.activeElement?.blur(); N.mtime = null; N.again = false;
        setTimeout(() => refresh(true), 0);
      } else if (e.status === 404){
        toast("That note has gone from the folder."); setTimeout(() => refresh(true), 0);
      } else {
        setStatus("Not saved – retrying", true); N.timer = setTimeout(() => saveNote(N), 3000);
      }
    } finally {
      N.saving = null;
      if (N.again){ N.again = false; saveNote(N); }
    }
  })();
  return N.saving;
}
async function flushNote(N){ while (N.timer || N.saving){ if (N.timer) await saveNote(N); else await N.saving; } }
function autosize(ta){ const y = $("#main").scrollTop; ta.style.height = "auto"; ta.style.height = ta.scrollHeight + "px"; $("#main").scrollTop = y; }
function noteMeta(N){
  const words = wordsIn(N.text);
  const back = linksTo(stem(N.file)).length;
  const el = $("#note-meta"); if (el) el.innerHTML = `${goalHTML(N, words)}<span><b>${back}</b> linked mention${back === 1 ? "" : "s"}</span><span>notes\\${esc(N.file.replace(/\//g, "\\"))}</span><span>Ctrl+O to jump to a note</span>`;
}
function renderNotes(){
  renderNotesCore();
  if (mc.ta && !mc.ta.isConnected) mcClear();
  tabsSync(); p2Sync(); outlineSync();
}
function renderNotesCore(){
  document.title = "Notes – Whetnotes";
  $("#bar").style.visibility = ""; $("#tagbar").innerHTML = "";
  loadLibs(); loadBib();
  if (!state.noteTemplates) loadNoteTemplates();
  if (!state.cardData) loadCards().then(() => state.view === "notes" && render());
  const notes = state.notes.slice().sort(byNoteName);
  if (!curNote() && !curCanvas() && notes.length) state.note = notes[0].file;
  const N = curNote();
  const mode = N ? noteMode(N) : "live";
  const sheet = $("#sheet"), key = JSON.stringify([state.note, mode]), tree = treeHTML(N);
  sheet.classList.add("notes-wide"); sheet.classList.toggle("wide", !!N && mode === "split");
  const C = curCanvas();
  if (C){
    sheet.classList.add("wide");
    const side = $("#note-tree"), ckey = JSON.stringify(["canvas", C.file]);
    if (side && sheet.dataset.key === ckey && $("#cv-stage")){
      if (side.dataset.html !== tree){ side.innerHTML = tree; side.dataset.html = tree; }
      if (cv.shown !== C.text && !cv.drag && !cv.editing) cvDraw();
      return;
    }
    if (lp.open) lpClose(false);
    sheet.dataset.key = ckey;
    sheet.innerHTML = `<div class="holes"></div><div class="notes-layout"><nav class="note-tree" id="note-tree" aria-label="Your notes and folders">${tree}</nav><div class="note-main">${canvasPage(C)}</div></div>`;
    $("#note-tree").dataset.html = tree; document.title = `${stem(C.file)} – Whetnotes`;
    cvOpen(C); state.just = null; return;
  }
  cv.C = null;
  const ta = $("#note-text"), live = $("#note-read.live"), side = $("#note-tree");
  if (N && side && (ta || live) && mode !== "read" && sheet.dataset.key === key && !state.jumpHeading){
    if (side.dataset.html !== tree){ side.innerHTML = tree; side.dataset.html = tree; }
    if (ta && document.activeElement !== ta && ta.value !== N.text){ ta.value = N.text; autosize(ta); if (mode === "split") queuePreview(0); }
    if (live && !lp.open && lp.shown !== N.text) live.innerHTML = liveHTML(N.text);
    noteMeta(N); return;
  }
  if (lp.open) lpClose(false);
  sheet.dataset.key = key;
  let html = `<div class="holes"></div><div class="notes-layout"><nav class="note-tree" id="note-tree" aria-label="Your notes and folders">${tree}</nav><div class="note-main">`;
  if (!N) html += `<div class="welcome"><h2>No notes yet</h2><p>Notes are for anything that isn't a checklist: plans, ideas, meeting notes.
    Each one is a Markdown file in the notes folder.</p><p><button class="btn primary" data-act="new-note">+ New note</button></p></div>`;
  else {
    const seg = [["live", "Live"], ["edit", "Markdown"], ["split", "Side by side"], ["read", "Read"]].map(([m, t]) =>
      `<button type="button" data-act="note-view" data-mode="${m}" aria-pressed="${mode === m}">${t}</button>`).join("");
    const writer = `<label for="note-text" class="sr">Note text</label>
      <textarea id="note-text" class="note-paper" spellcheck="true" aria-autocomplete="list" aria-controls="ac" placeholder="Write here. It saves as you type.
[[ links to a note or list · # makes a heading · $x^2$ for maths · \`\`\`python for code · paste or drop images">${esc(N.text)}</textarea>`;
    html += `<header class="sheet-head note-head" style="${cssVars(hashColour(stem(N.file)))}">
      <h2 class="title" id="note-title" title="Click to rename"><u>${esc(stem(N.file))}</u></h2>
      <div class="note-tools"><div class="segbtn" role="group" aria-label="How to show the note">${seg}</div>
        <button class="icon-btn star-btn" data-act="note-star" aria-pressed="${isStarred(N.file)}" aria-label="${isStarred(N.file) ? "Remove the bookmark for" : "Bookmark"} this note" title="${isStarred(N.file) ? "Bookmarked (click to remove)" : "Bookmark: keep it at the top of the list"}">${isStarred(N.file) ? "★" : "☆"}</button>
        <button class="icon-btn" data-act="note-outline" aria-haspopup="menu" aria-label="Outline panel" aria-pressed="${!!prefs.outlineOpen}" title="Outline: jump to headings, or drag them to move sections (Ctrl+Shift+O)">${ICON_OUTLINE}</button>
        <button class="icon-btn" data-act="note-menu" aria-label="Options for this note" aria-haspopup="menu">${DOTS}</button></div>
      <div class="headmeta" id="note-meta"></div></header>
    ${mode === "read" ? `<div class="note-read" id="note-read">${mdHTML(N.text)}</div>`
      : mode === "live" ? `<div class="note-read live" id="note-read" aria-label="The note. Click any part to change it.">${liveHTML(N.text)}</div>`
      : mode === "split" ? `<div class="note-split"><div class="split-edit">${writer}</div><div class="note-read split-read" id="note-read" aria-label="Preview">${mdHTML(N.text)}</div></div>`
      : writer}
    ${mentionsHTML(N)}`;
  }
  sheet.innerHTML = html + `</div></div>`;
  $("#note-tree").dataset.html = tree;
  if (N){
    if (mode === "edit" || mode === "split") autosize($("#note-text"));
    noteMeta(N);
    if (state.jumpHeading){ const h = state.jumpHeading; state.jumpHeading = null; requestAnimationFrame(() => jumpToHeading(h)); }
  }
  state.just = null;
}
/* ================= notes: the reader (maths, code, tables, callouts, embeds) ================= */
/* KaTeX and highlight.js live in the vendor folder and load the first time notes are shown. */
let libsLoading = null;
function loadLibs(){
  if (libsLoading) return libsLoading;
  const add = (tag, attrs) => new Promise(res => { const el = document.createElement(tag); Object.assign(el, attrs); el.onload = () => res(true); el.onerror = () => res(false); document.head.append(el); });
  libsLoading = (async () => {
    await Promise.all([add("link", {rel:"stylesheet", href:"/vendor/katex/katex.min.css"}), add("script", {src:"/vendor/katex/katex.min.js"}), add("script", {src:"/vendor/highlight/highlight.min.js"})]);
    if (window.hljs) await Promise.all(["lisp", "scheme", "haskell", "latex", "matlab", "clojure"].map(l => add("script", {src:`/vendor/highlight/${l}.min.js`})));
  })();
  libsLoading.then(() => {
    if (state.view !== "notes" || document.body.classList.contains("mini")) return;
    const N = curNote(); if (!N) return;
    const mode = noteMode(N);
    if (mode === "read"){ delete $("#sheet").dataset.key; render(); }
    else if (mode === "split") queuePreview(0);
    else if (mode === "live" && !lp.open){ const v = $("#note-read.live"); if (v) v.innerHTML = liveHTML(N.text); }
  });
  return libsLoading;
}
const IMG_EXT = /\.(png|jpe?g|gif|webp|bmp)$/i;
const CALLOUT_ICON = {note:"✎", info:"i", todo:"☐", tip:"★", hint:"★", important:"★", success:"✓", check:"✓", done:"✓", question:"?", help:"?", faq:"?",
  warning:"⚠", caution:"⚠", attention:"⚠", failure:"✗", fail:"✗", missing:"✗", danger:"⚡", error:"⚡", bug:"⚑", example:"▸", quote:"❝", cite:"❝", abstract:"≡", summary:"≡", tldr:"≡"};
const CALLOUT_KIND = {note:"blue", info:"blue", todo:"blue", tip:"green", hint:"green", important:"green", success:"green", check:"green", done:"green",
  question:"orange", help:"orange", faq:"orange", warning:"orange", caution:"orange", attention:"orange", failure:"pink", fail:"pink", missing:"pink",
  danger:"pink", error:"pink", bug:"pink", example:"lilac", abstract:"lilac", summary:"lilac", tldr:"lilac", quote:"grey", cite:"grey"};
const ATTACH_EXT = /\.(pdf|docx?|pptx?|xlsx?|od[tps]|rtf|pages|key|numbers|zip|txt|csv|py|mp3|m4a|wav|webm|ogg|oga|mp4|mov)$/i;
const isAttachment = name => ATTACH_EXT.test(String(name || "").split("#")[0].split("|")[0].trim());
const attUrl = name => "/attachments/" + encodeURIComponent(name);
async function uploadFile(f, name){
  const r = await fetch("/api/upload?name=" + encodeURIComponent(name || f.name), {method:"POST", headers:{"Content-Type":"application/octet-stream"}, body:f});
  const data = await r.json().catch(() => ({}));
  if (!r.ok){ const err = new Error(data.error || r.statusText); err.status = r.status; throw err; }
  return data.file;
}
function fileCardHTML(name, label){
  const kind = (name.match(/\.(\w+)$/) || [, "file"])[1].toUpperCase(), pdf = /\.pdf$/i.test(name);
  return `<span class="file-card" data-file="${esc(name)}"><span class="file-kind" aria-hidden="true">${esc(kind)}</span><span class="file-name">${esc(label || name)}</span>${
    pdf ? `<button type="button" class="btn small" data-act="pdf-open" data-file="${esc(name)}">Read beside the note</button>` : ""}<button type="button" class="btn small" data-act="att-open" data-file="${esc(name)}">Open${pdf ? " in its own app" : ""}</button><button type="button" class="btn small" data-act="att-reveal" data-file="${esc(name)}">Show in folder</button></span>`;
}
function attachmentHTML(raw){
  const [file, label] = raw.split("|").map(x => x.trim()), name = file.split("#")[0].split("/").pop();
  if (/\.(mp3|m4a|wav|webm|ogg|oga)$/i.test(name)) return `<span class="file-name">${esc(label || name)}</span><audio controls preload="metadata" src="${attUrl(name)}"></audio>`;
  if (/\.(mp4|mov)$/i.test(name)) return `<video controls preload="metadata" src="${attUrl(name)}"></video>`;
  return fileCardHTML(name, label);
}
async function openAttachment(name, head){
  name = String(name).split("/").pop();
  const page = (String(head || "").match(/page=(\d+)/) || [])[1];
  if (/\.pdf$/i.test(name)) return pdfOpen(name, page);
  try { await api("POST", "/api/open-attachment", {name}); } catch { toast(`Could not open “${name}”. Is it still in notes/attachments?`); }
}
function revealAttachment(name){ api("POST", "/api/reveal-attachment", {name}).catch(() => toast("Could not show the file.")); }
/* The PDF reader: a pane on the right, beside whatever note is open. */
function pdfOpen(name, page){
  const pane = $("#pdf-pane"); if (!pane) return;
  state.pdf = {name, page:Math.max(1, +page || 1)};
  pane.hidden = false; document.body.classList.add("pdf-open"); $("#pdf-name").textContent = name; $("#pdf-page").value = state.pdf.page;
  $("#pdf-frame").src = `${attUrl(name)}?v=${Date.now()}#page=${state.pdf.page}`;
  if (prefs.pdfWidth) pane.style.setProperty("--pdfw", prefs.pdfWidth + "px");
}
function pdfClose(){ const pane = $("#pdf-pane"); pane.hidden = true; document.body.classList.remove("pdf-open"); $("#pdf-frame").src = "about:blank"; state.pdf = null; }
function insertIntoNote(snippet){
  const N = curNote(); if (!N){ toast("Open a note first."); return false; }
  const ta = $("#lp-edit") || (noteMode(N) !== "read" && $("#note-text"));
  if (ta){ ta.focus(); document.execCommand("insertText", false, snippet); return true; }
  N.text = N.text.replace(/\s*$/, "") + (N.text.trim() ? "\n\n" : "") + snippet + "\n"; queueNoteSave(N);
  delete $("#sheet").dataset.key; render(); return true;
}
const ICON_OUTLINE = `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M4 6h16M8 12h12M12 18h8"/></svg>`;

/* [[Note#Heading|shown text]] */
function splitLink(raw){
  raw = raw.replace(/\\\|/g, "|");      // [[Note\|alias]], as written inside a table
  const bar = raw.indexOf("|"), main = bar >= 0 ? raw.slice(0, bar) : raw, alias = bar >= 0 ? raw.slice(bar + 1).trim() : "";
  const hash = main.indexOf("#");
  const name = (hash >= 0 ? main.slice(0, hash) : main).trim(), head = hash >= 0 ? main.slice(hash + 1).trim() : "";
  const pg = head.match(/^page=(\d+)$/);
  return {target:main.trim(), name, head, label:alias || (pg ? `${name}, page ${pg[1]}` : head ? (name ? `${name} › ${head}` : head) : name)};
}
const linkLabel = raw => splitLink(raw).label;
const headKey = t => String(t).replace(/[*_`=~\[\]$]/g, "").replace(/\s+/g, " ").trim().toLowerCase();
function findNamed(name){
  const k = name.trim().toLowerCase().replace(/\\/g, "/").replace(/\.md$/, ""), base = k.split("/").pop();
  let N = k.includes("/") ? state.notes.find(n => n.file.replace(/\.md$/i, "").toLowerCase() === k) : null;
  // [[Name]] finds the note wherever it is; if two folders have one, the shallower one wins
  N ||= state.notes.filter(n => stem(n.file).toLowerCase() === base).sort((a, b) => a.file.split("/").length - b.file.split("/").length || a.file.localeCompare(b.file))[0];
  return N ? {N} : {L:state.lists.find(l => l.doc.title.toLowerCase() === k || stem(l.file).toLowerCase() === k)};
}
function tex(src, display){
  if (window.katex){ try { return katex.renderToString(src, {displayMode:display, throwOnError:false, output:"htmlAndMathml"}); } catch {} }
  return `<code class="tex">${esc(src)}</code>`;
}
function imgTag(file, size){
  const w = parseInt(size, 10);
  return `<img class="md-img" src="/attachments/${encodeURIComponent(file)}" alt="${esc(file.replace(IMG_EXT, ""))}" loading="lazy"${w > 0 ? ` style="width:${Math.min(w, 2000)}px"` : ""}>`;
}
function mdInline(text){
  const keep = [];
  const put = html => `\u0001${keep.push(html) - 1}\u0001`;
  let s = String(text);
  s = s.replace(/`([^`\n]+)`/g, (_, c) => put(`<code>${esc(c)}</code>`));
  s = s.replace(/\$\$([^$\n]+?)\$\$/g, (_, t) => put(tex(t, true)));
  s = s.replace(/(^|[^\\$\w])\$(?=\S)([^$\n]*?\S)\$(?![\d$])/g, (_, pre, t) => pre + put(tex(t, false)));
  s = s.replace(/!\[\[([^\[\]\n]+)\]\]/g, (_, raw) => {
    const [file, size] = raw.split("|");
    if (IMG_EXT.test(file.trim())) return put(imgTag(file.trim(), size));
    if (isAttachment(file)) return put(attachmentHTML(raw));
    const l = splitLink(raw);
    return put(`<button type="button" class="wlink" data-link="${esc(l.target)}">${esc(l.label)}</button>`);
  });
  s = s.replace(/!\[([^\]\n]*)\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g, (m, alt, src) => {
    if (/^https?:\/\//i.test(src)) return put(`<a href="${esc(src)}" target="_blank" rel="noopener">${esc(alt || "Image")} (web image)</a>`);
    let file = src.split(/[\\/]/).pop(); try { file = decodeURIComponent(file); } catch {}
    return IMG_EXT.test(file) ? put(imgTag(file)) : m;
  });
  s = s.replace(/\[(@[^\[\]\n]+)\]/g, (m, inner) => { const h = citeHTML(inner); return h ? put(h) : m; });
  s = s.replace(/%%[^\n]*?%%/g, "");
  s = s.replace(/\[\^([^\]\s]+)\](?!:)/g, (_, k) => put(fnRef(k)));
  s = s.replace(/\^\[([^\]\n]+)\]/g, (_, t) => put(fnRef("inline:" + t)));
  s = s.replace(/(^|\s)\^([A-Za-z0-9-]+)\s*$/, (_, pre, id) => pre + put(`<span class="blk-id" data-block-id="${esc(id)}">^${esc(id)}</span>`));
  s = fmt(s);
  s = s.replace(/==([^=\n]+?)==/g, "<mark>$1</mark>").replace(/~~([^~\n]+?)~~/g, "<del>$1</del>");
  return s.replace(/\u0001(\d+)\u0001/g, (_, n) => keep[n]);
}
function codeBlock(code, lang){
  let body = esc(code);
  if (window.hljs && lang && hljs.getLanguage(lang)){ try { body = hljs.highlight(code, {language:lang, ignoreIllegals:true}).value; } catch {} }
  const runnable = settings.codeRun && lang && RUN_LANGS.has(lang.toLowerCase());
  const key = runnable ? "r" + fnv(lang.toLowerCase() + "\n" + code) : "";
  const running = runnable && runJobs.get(key) && !runJobs.get(key).done;
  return `<div class="code-wrap"${runnable ? ` data-run-key="${key}" data-run-lang="${esc(lang)}"` : ""}>${lang ? `<span class="code-lang">${esc(lang)}</span>` : ""}`
    + (runnable ? `<button type="button" class="code-run" data-act="run-code" title="Run this code on this computer">${running ? "■ Stop" : "▶ Run"}</button>` : "")
    + `<button type="button" class="code-copy" data-act="copy-code">Copy</button><pre><code class="hljs">${body}</code></pre>${runnable ? runOutputs.get(key) || "" : ""}</div>`;
}
function tableRow(line){
  const r = line.trim().replace(/^\|/, "").replace(/\|$/, ""), out = [];
  let cell = "", depth = 0;
  for (let k = 0; k < r.length; k++){
    const c = r[k];
    if (c === "\\" && r[k + 1] === "|"){ cell += "|"; k++; continue; }
    if (c === "[" && r[k + 1] === "["){ depth++; cell += "[["; k++; continue; }
    if (c === "]" && r[k + 1] === "]" && depth){ depth--; cell += "]]"; k++; continue; }
    if (c === "|" && !depth){ out.push(cell.trim()); cell = ""; continue; }
    cell += c;
  }
  out.push(cell.trim());
  return out;
}
function propsHTML(lines){
  const rows = []; let last = null, m;
  for (const l of lines){
    if ((m = l.match(/^([\w][\w -]*):\s*(.*)$/))){ last = {k:m[1].trim(), v:m[2].trim() ? [m[2].trim()] : []}; rows.push(last); }
    else if ((m = l.match(/^\s*-\s+(.*)$/)) && last) last.v.push(m[1].trim());
  }
  if (!rows.length) return "";
  const val = r => {
    let v = r.v;
    if (v.length === 1 && /^\[.*\]$/.test(v[0])) v = v[0].slice(1, -1).split(",").map(x => x.trim()).filter(Boolean);
    return v.map(x => x.replace(/^["']|["']$/g, "")).map(x => /^tags?$/i.test(r.k) ? mdInline("#" + x.replace(/^#/, "")) : mdInline(x)).join(", ");
  };
  return `<dl class="md-props" aria-label="Properties">${rows.map(r => `<div><dt>${esc(r.k)}</dt><dd>${val(r)}</dd></div>`).join("")}</dl>`;
}
function headingsOf(text){
  const out = []; let fence = false;
  String(text).split("\n").forEach((l, i) => {
    if (/^\s*(```|~~~)/.test(l)){ fence = !fence; return; }
    const m = !fence && l.match(/^(#{1,6})\s+(.*?)\s*#*\s*$/);
    if (m) out.push({lvl:m[1].length, text:m[2], line:i});
  });
  return out;
}
function sectionOf(text, head){
  const lines = String(text).split("\n"), hs = headingsOf(text), key = headKey(head);
  const i = hs.findIndex(h => headKey(h.text) === key); if (i < 0) return null;
  const end = hs.slice(i + 1).find(h => h.lvl <= hs[i].lvl);
  return lines.slice(hs[i].line, end ? end.line : lines.length).join("\n");
}
const stripProps = t => String(t).replace(/^---[ \t]*\n[\s\S]*?\n---[ \t]*(?:\n|$)/, "");
function listEmbedHTML(L, link){
  const {done, total} = counts(L.doc);
  const rows = L.doc.sections.map(s => `${s.title ? `<p class="embed-sec"><b>${mdInline(s.title)}</b></p>` : ""}<ul class="md-ul">${itemsOf(s).map(e => {
    const label = plainText(e.text) || "Empty item";
    return `<li class="md-task${e.checked ? " on" : ""}" style="margin-left:${e.indent * 26}px"><button class="md-box" data-list-file="${esc(L.file)}" data-list-id="${e.id}" role="checkbox" aria-checked="${e.checked}" aria-label="${esc(label)}${e.skip ? " (not needed)" : ""}">${e.checked ? TICK : e.skip ? DASH : ""}</button><span>${e.skip ? "<del>" : ""}${mdInline(e.text)}${e.skip ? "</del> (not needed)" : ""}</span></li>`;
  }).join("")}</ul>`).join("");
  return `<div class="embed embed-list"><div class="embed-title">Checklist: ${link} · <b>${done}</b> of ${total} done</div>${rows || `<p class="md-empty">No items yet.</p>`}</div>`;
}
function embedHTML(raw, depth){
  const l = splitLink(raw), link = `<button type="button" class="wlink" data-link="${esc(l.target)}">${esc(l.label)}</button>`;
  const f = l.name ? findNamed(l.name) : {N:curNote()};
  if ((!f.N && !f.L) || depth >= 2) return `<p>${link}</p>`;
  if (f.L && !l.head) return listEmbedHTML(f.L, link);
  let text = stripProps(f.N ? f.N.text : f.L.text);
  if (l.head) text = partOf(text, l.head) ?? "";
  return `<div class="embed"><div class="embed-title">Embedded: ${link}</div>${mdHTML(text, {depth:depth + 1, embed:true, inner:true}) || `<p class="md-empty">Nothing here yet.</p>`}</div>`;
}
function quoteHTML(body, o){
  const m = (body[0] || "").match(/^\[!([\w-]+)\]([+-]?)\s*(.*)$/);
  if (!m) return `<blockquote>${mdHTML(body.join("\n"), {...o, inner:true})}</blockquote>`;
  const type = m[1].toLowerCase(), title = m[3].trim() || type[0].toUpperCase() + type.slice(1);
  const inner = mdHTML(body.slice(1).join("\n"), {...o, offset:o.offset + 1, inner:true});
  const head = `<span class="callout-icon" aria-hidden="true">${CALLOUT_ICON[type] || "✎"}</span><b>${mdInline(title)}</b>`;
  const kind = CALLOUT_KIND[type] || "blue";
  if (m[2]) return `<details class="callout" data-kind="${kind}"${m[2] === "+" ? " open" : ""}><summary class="callout-title">${head}</summary>${inner ? `<div class="callout-body">${inner}</div>` : ""}</details>`;
  return `<div class="callout" data-kind="${kind}" role="note"><div class="callout-title">${head}</div>${inner ? `<div class="callout-body">${inner}</div>` : ""}</div>`;
}
/* A Markdown reader close to what Obsidian shows. o.offset: line number of the first line (for tick boxes);
   o.depth: how deep in embeds; o.embed: boxes can't be ticked here; o.inner: part of a bigger note. */
function mdHTML(text, o = {}){
  const off = o.offset || 0, depth = o.depth || 0, embed = !!o.embed;
  const lines = String(text).replace(/\r\n?/g, "\n").split("\n");
  let html = "", list = null, para = [], i = 0, m;
  const flushP = () => { if (para.length){ html += `<p>${para.map(l => cardLineHTML(l) ?? mdInline(l)).join("<br>")}</p>`; para = []; } };
  const closeL = () => { if (list){ html += list === "task" ? "</ul>" : `</${list}>`; list = null; } };
  const openL = t => { if (list !== t){ closeL(); html += t === "task" ? `<ul class="md-ul">` : `<${t}>`; list = t; } };
  const block = () => { flushP(); closeL(); };
  const top = !o.inner && !depth; if (top) fnCtx = footnotesOf(text);
  if (!o.inner && /^---\s*$/.test(lines[0] || "")){
    const end = lines.findIndex((l, k) => k > 0 && /^---\s*$/.test(l));
    if (end > 0){ html += propsHTML(lines.slice(1, end)); i = end + 1; }
  }
  while (i < lines.length){
    const ln = lines[i];
    if (/^\s*%%/.test(ln)){
      block();
      if (!(/^\s*%%.*%%\s*$/.test(ln) && ln.trim().length > 3)){ i++; while (i < lines.length && !lines[i].includes("%%")) i++; }
      i++; if (o.live) html += `<p class="md-comment">%% Hidden comment %%</p>`; continue;
    }
    if ((m = ln.match(/^\[\^([^\]\s]+)\]:\s?(.*)$/))){
      block(); i++; let t = m[2]; while (i < lines.length && /^\s{2,}\S/.test(lines[i])) t += " " + lines[i++].trim();
      if (o.live){ const f = fnCtx?.get(m[1]); html += `<p class="fn-def" data-fn="${esc(m[1])}"><sup>${f ? f.n : "?"}</sup>${mdInline(t)}</p>`; }
      continue;
    }
    if ((m = ln.match(/^\s*(`{3,}|~{3,})\s*([\w+#.-]*)/))){
      block(); const fence = m[1], body = [], at = i; i++;
      while (i < lines.length && !lines[i].trim().startsWith(fence)) body.push(lines[i++]);
      i++; const lang = m[2].toLowerCase(), src = body.join("\n");
      html += lang === "mermaid" ? mermaidHTML(src) : lang === "query" ? (depth > 1 ? "" : queryBlockHTML(src, off + at)) : lang === "base" ? (depth > 1 ? "" : baseHTML(src, off + at)) : codeBlock(src, lang); continue;
    }
    if ((m = ln.match(/^\s*\$\$(.*)$/))){
      block(); let src; const one = m[1].match(/^(.*)\$\$\s*$/);
      if (one){ src = one[1]; i++; }
      else {
        const body = [m[1]]; i++;
        while (i < lines.length && !/\$\$\s*$/.test(lines[i])) body.push(lines[i++]);
        if (i < lines.length) body.push(lines[i++].replace(/\$\$\s*$/, ""));
        src = body.join("\n");
      }
      html += `<div class="math-block">${tex(src.trim(), true)}</div>`; continue;
    }
    if ((m = ln.match(/^(#{1,6})\s+(.*?)\s*#*\s*$/))){
      block(); const lvl = m[1].length, h = Math.min(lvl + 2, 6);
      html += `<h${h} class="md-h md-h${lvl}" data-h="${esc(headKey(m[2]))}">${mdInline(m[2])}</h${h}>`; i++; continue;
    }
    if (/^\s*([-*_])(?:\s*\1){2,}\s*$/.test(ln)){ block(); html += "<hr>"; i++; continue; }
    if (ln.includes("|") && /^\s*\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?\s*$/.test(lines[i + 1] || "") && tableRow(ln).length === tableRow(lines[i + 1]).length){
      block();
      const head = tableRow(ln), aligns = tableRow(lines[i + 1]).map(c => /^:-+:$/.test(c) ? "center" : /-:$/.test(c) ? "right" : "");
      i += 2; const rows = [];
      while (i < lines.length && lines[i].includes("|") && lines[i].trim()) rows.push(tableRow(lines[i++]));
      const cell = (tag, c, k) => `<${tag}${aligns[k] ? ` style="text-align:${aligns[k]}"` : ""}>${mdInline(c)}</${tag}>`;
      html += `<div class="md-table"><table><thead><tr>${head.map((c, k) => cell("th", c, k)).join("")}</tr></thead><tbody>${rows.map(r => `<tr>${head.map((_, k) => cell("td", r[k] || "", k)).join("")}</tr>`).join("")}</tbody></table></div>`;
      continue;
    }
    if ((m = ln.match(/^\s*!\[\[([^\[\]\n]+)\]\]\s*$/)) && !IMG_EXT.test(m[1].split("|")[0].trim()) && !isAttachment(m[1])){ block(); html += embedHTML(m[1], depth); i++; continue; }
    if (/^\s*>/.test(ln)){
      block(); const start = i, body = [];
      while (i < lines.length && /^\s*>/.test(lines[i])) body.push(lines[i++].replace(/^\s*>\s?/, ""));
      html += quoteHTML(body, {offset:off + start, depth, embed}); continue;
    }
    if ((m = ln.match(/^(\s*)[-*+]\s+\[([ xX])\]\s*(.*)$/))){
      flushP(); openL("task"); const on = m[2] !== " ", pad = Math.floor(m[1].replace(/\t/g, "  ").length / 2) * 26;
      const box = embed ? `<span class="md-box" aria-hidden="true">${on ? TICK : ""}</span><span class="sr">${on ? "Done: " : "To do: "}</span>`
        : `<button class="md-box" data-line="${off + i}" role="checkbox" aria-checked="${on}" aria-label="${esc(m[3] || "Item")}">${on ? TICK : ""}</button>`;
      html += `<li class="md-task${on ? " on" : ""}" style="margin-left:${pad}px">${box}<span>${mdInline(m[3])}</span></li>`; i++; continue;
    }
    if ((m = ln.match(/^(\s*)[-*+]\s+(.*)$/))){ flushP(); openL("ul"); html += `<li style="margin-left:${Math.floor(m[1].replace(/\t/g, "  ").length / 2) * 22}px">${cardLineHTML(m[2]) ?? mdInline(m[2])}</li>`; i++; continue; }
    if ((m = ln.match(/^\s*(\d+)[.)]\s+(.*)$/))){ flushP(); openL("ol"); html += `<li value="${+m[1]}">${mdInline(m[2])}</li>`; i++; continue; }
    if (!ln.trim()){ block(); i++; continue; }
    closeL(); para.push(ln); i++;
  }
  block();
  if (top) html += fnListHTML([...fnCtx.keys()]);
  if (!o.inner && !depth) html += refsHTML(text);
  return html || (o.inner || depth ? "" : `<p class="md-empty">This note is empty. Press Edit to write in it.</p>`);
}

/* ================= notes: modes, outline, mentions ================= */
function noteMode(N){ const m = prefs.noteMode?.[N.file]; return m || (prefs.noteRead?.[N.file] ? "read" : prefs.lastEditMode || "live"); }
function setNoteMode(N, mode){
  if (!N) return;
  prefs.noteMode ||= {}; prefs.noteMode[N.file] = mode;
  if (prefs.noteRead) delete prefs.noteRead[N.file];
  if (mode !== "read") prefs.lastEditMode = mode;
  if (lp.open) lpClose(false);
  savePrefs(); flushNote(N); render();
  if (mode !== "read") $("#note-text")?.focus({preventScroll:true});
}
function toggleRead(){ const N = curNote(); if (!N) return; setNoteMode(N, noteMode(N) === "read" ? (prefs.lastEditMode || "live") : "read"); }
function moveNotePrefs(oldFile, newFile){
  if (prefs.starred) prefs.starred = prefs.starred.map(f => f === oldFile ? newFile : f);
  bmRename(oldFile, newFile);
  if (prefs.tabs) prefs.tabs = prefs.tabs.map(f => f === oldFile ? newFile : f);
  if (prefs.pane2?.file === oldFile) prefs.pane2.file = newFile;
  for (const k of ["noteMode", "noteRead", "cvView"]) if (prefs[k] && oldFile in prefs[k]){ prefs[k][newFile] = prefs[k][oldFile]; delete prefs[k][oldFile]; }
  savePrefs();
}
let previewTimer = null;
function queuePreview(ms = 120){
  clearTimeout(previewTimer);
  previewTimer = setTimeout(() => { const N = curNote(), el = $("#note-read"); if (N && el && noteMode(N) === "split") el.innerHTML = mdHTML(N.text); }, ms);
}
function outlineMenu(anchor){
  const N = curNote(); if (!N) return;
  const hs = headingsOf(N.text);
  if (!hs.length){ toast("No headings yet. Start a line with # to make one."); return; }
  const min = Math.min(...hs.map(h => h.lvl));
  openMenu(anchor, hs.map(h => ({label:" ".repeat(h.lvl - min) + plainText(h.text), run:() => jumpToHeading(h.text)})));
}
function caretXY(ta, pos){
  const cs = getComputedStyle(ta), div = document.createElement("div");
  for (const p of ["fontFamily", "fontSize", "fontWeight", "fontStyle", "lineHeight", "letterSpacing", "paddingTop", "paddingRight", "paddingBottom", "paddingLeft",
    "borderTopWidth", "borderRightWidth", "borderBottomWidth", "borderLeftWidth", "boxSizing", "tabSize", "textIndent", "wordSpacing"]) div.style[p] = cs[p];
  Object.assign(div.style, {position:"absolute", left:"0", top:"0", visibility:"hidden", whiteSpace:"pre-wrap", overflowWrap:"break-word", width:ta.getBoundingClientRect().width + "px"});
  div.textContent = ta.value.slice(0, pos);
  const span = document.createElement("span"); span.textContent = ta.value.slice(pos, pos + 1) || "."; div.append(span);
  document.body.append(div);
  const r = ta.getBoundingClientRect(), out = {x:r.left + span.offsetLeft - ta.scrollLeft, y:r.top + span.offsetTop - ta.scrollTop, h:parseFloat(cs.lineHeight) || 24};
  div.remove();
  return out;
}
function jumpToHeading(head){
  if (String(head).startsWith("^")){ jumpToBlock(String(head).slice(1)); return; }
  const N = curNote(); if (!N) return;
  if (prefs.folds?.[N.file]){ delete prefs.folds[N.file]; savePrefs(); applyFolds(); }
  const key = headKey(head), mode = noteMode(N);
  const el = [...document.querySelectorAll("#note-read .md-h")].find(h => h.dataset.h === key);
  if (el && mode !== "edit"){ el.scrollIntoView({block:"start"}); el.classList.add("flash"); setTimeout(() => el.classList.remove("flash"), 1600); return; }
  const ta = $("#note-text"), h = headingsOf(N.text).find(x => headKey(x.text) === key);
  if (!ta || !h) return;
  const pos = N.text.split("\n").slice(0, h.line).reduce((n, l) => n + l.length + 1, 0);
  ta.focus({preventScroll:true}); ta.setSelectionRange(pos, pos);
  const main = $("#main"); main.scrollTop += caretXY(ta, pos).y - main.getBoundingClientRect().top - 90;
}
const maskLinks = l => l.replace(/!?\[\[[^\[\]\n]*\]\]|`[^`\n]*`|\]\([^)\n]*\)|https?:\/\/\S+/g, s => " ".repeat(s.length));
const mentionRe = name => new RegExp(`(^|[^\\p{L}\\p{N}])(${reEsc(name)})(?![\\p{L}\\p{N}])`, "iu");
const tidyCtx = l => l.replace(/^\s*(?:[-*+]\s+(?:\[[ xX-]\]\s+)?|\d+[.)]\s+|>\s*|#{1,6}\s+)/, "");
function mentionsHTML(N){
  const name = stem(N.file), key = name.toLowerCase(), back = linksTo(name);
  const isLink = t => [...t.matchAll(/\[\[([^\[\]\n]+)\]\]/g)].some(m => splitLink(m[1]).name.toLowerCase() === key);
  const linked = back.map(b => b.N
    ? `<li><button class="origin" data-open-note="${esc(b.N.file)}">Note: ${esc(stem(b.N.file))}</button>${b.N.text.split("\n").filter(isLink).slice(0, 3).map(l => `<div class="ctx">${mdInline(tidyCtx(l))}</div>`).join("")}</li>`
    : `<li><button class="origin" data-open-item="${esc(b.L.file)}|${b.e.id}">List: ${esc(b.L.doc.title)}</button><div class="ctx">${mdInline(b.e.text)}</div></li>`);
  const unlinked = [];
  if (name.length >= 3){
    const re = mentionRe(name);
    for (const M of state.notes){
      if (M === N) continue;
      M.text.split("\n").forEach((l, i) => { if (unlinked.length < 20 && re.test(maskLinks(l))) unlinked.push({M, i, l}); });
    }
  }
  const heads = [...headLinkCounts(N)].map(([k, v]) => {
    const h = headingsOf(N.text).find(x => headKey(x.text) === k);
    return `<li><b>${esc(h ? plainText(h.text) : k)}</b>: ${[...v.from].map(f => `<button class="origin" data-open-note="${esc(f)}">Note: ${esc(stem(f))}</button>`).join(" ")}</li>`;
  });
  return `<section class="mentions" aria-label="Mentions of this note">
    ${heads.length ? `<details open id="head-mentions"><summary><b>Links to headings in this note</b> (${heads.length})</summary><ul>${heads.join("")}</ul></details>` : ""}
    <details${linked.length ? " open" : ""}><summary><b>Linked mentions</b> (${linked.length})</summary>${linked.length ? `<ul>${linked.join("")}</ul>`
      : `<p class="md-empty">Nothing links here yet. Type [[${esc(name)}]] in another note or list.</p>`}</details>
    <details><summary><b>Unlinked mentions</b> (${unlinked.length})</summary>${unlinked.length ? `<ul>${unlinked.map(u => `<li><button class="origin" data-open-note="${esc(u.M.file)}">Note: ${esc(stem(u.M.file))}</button>
      <button class="btn small" data-act="link-mention" data-file="${esc(u.M.file)}" data-line="${u.i}">Link it</button><div class="ctx">${mdInline(tidyCtx(u.l))}</div></li>`).join("")}</ul>`
      : `<p class="md-empty">No other note mentions “${esc(name)}” without linking it.</p>`}</details>
  </section>`;
}
function linkMention(file, i){
  const N = curNote(), M = noteByFile(file); if (!N || !M) return;
  const name = stem(N.file), lines = M.text.split("\n"), l = lines[i] ?? "";
  const m = mentionRe(name).exec(maskLinks(l)); if (!m) return;
  const at = m.index + m[1].length, found = l.slice(at, at + name.length);
  lines[i] = l.slice(0, at) + (found === name ? `[[${name}]]` : `[[${name}|${found}]]`) + l.slice(at + name.length);
  M.text = lines.join("\n"); queueNoteSave(M);
  delete $("#sheet").dataset.key; render(); toast(`Linked it in “${stem(M.file)}”.`);
}
/* After a rename, point every [[Old name]] (and ![[Old name#…|…]]) at the new name. */
function relinkText(text, oldName, newName){
  const re = new RegExp(`\\[\\[\\s*((?:[^\\[\\]\\n|#]*/)?)${reEsc(oldName)}\\s*((?:#[^\\[\\]\\n|]*)?(?:\\\\?\\|[^\\[\\]\\n]*)?)\\]\\]`, "gi");
  return text.replace(re, (_, dir, rest) => `[[${dir}${newName}${rest}]]`);
}
function updateLinks(oldName, newName){
  let count = 0;
  for (const M of state.notes){ const t = relinkText(M.text, oldName, newName); if (t !== M.text){ M.text = t; queueNoteSave(M); count++; } }
  for (const L of state.lists){
    const t = relinkText(L.text, oldName, newName);
    if (t !== L.text){ L.undo.push(L.text); L.text = t; L.doc = parse(t, stem(L.file)); queueSave(L); count++; }
  }
  if (count) toast(`Updated links in ${count} file${count === 1 ? "" : "s"}.`);
}

/* ================= notes: writing helpers ================= */
function rank(items, q){
  q = q.toLowerCase().trim();
  const seen = new Set(), out = [];
  const subseq = l => { let i = 0; for (const c of l) if (c === q[i]) i++; return i === q.length; };
  for (const x of items){
    const l = x.label.toLowerCase(); if (!l || seen.has(x.kind + "|" + l)) continue; seen.add(x.kind + "|" + l);
    const s = !q ? 3 : l === q ? 0 : l.startsWith(q) ? 1 : l.split(/[\s\-_.()]+/).some(w => w.startsWith(q)) ? 2 : l.includes(q) ? 3 : subseq(l) ? 4 : -1;
    if (s >= 0) out.push({...x, s});
  }
  return out.sort((a, b) => a.s - b.s || a.label.localeCompare(b.label, "en-GB", {sensitivity:"base"}));
}
const linkTargets = () => [...state.notes.map(n => ({label:stem(n.file), kind:"Note"})), ...state.lists.map(l => ({label:l.doc.title, kind:"List"}))];
const ac = {open:false, items:[], sel:0, from:0, ta:null};
function acCheck(ta){
  const p = ta.selectionStart;
  if (p !== ta.selectionEnd){ acClose(); return; }
  const before = ta.value.slice(Math.max(0, p - 200), p);
  let m, items;
  if ((m = before.match(/\[\[([^\[\]\n|#]*)#\^([^\[\]\n|]*)$/))){
    const T = m[1].trim() ? findNamed(m[1]).N : curNote(), q = m[2].toLowerCase();
    items = T ? blockChoices(T).filter(b => !q || (b.id || "").toLowerCase().startsWith(q) || b.text.toLowerCase().includes(q)).slice(0, 12)
      .map(b => ({label:b.text.slice(0, 70) || "(empty)", kind:b.id ? "^" + b.id : "Block", pick:() => ensureBlockId(T, b.i, b.id)})) : [];
    ac.from = p - m[2].length;
  } else if ((m = before.match(/\[\[([^\[\]\n|#]*)#([^\[\]\n|]*)$/))){
    const target = m[1].trim() ? findNamed(m[1]).N : curNote(), q = m[2].toLowerCase();
    items = target ? headingsOf(target.text).map(h => plainText(h.text)).filter(t => t.toLowerCase().includes(q)).slice(0, 12).map(t => ({label:t, kind:"Heading"})) : [];
    ac.from = p - m[2].length;
  } else if ((m = before.match(/\[\[([^\[\]\n|#]*)$/))){
    const q = m[1].trim();
    items = rank(linkTargets(), q).slice(0, 10);
    if (q && !items.some(x => x.label.toLowerCase() === q.toLowerCase())) items.push({label:q, kind:"New note"});
    ac.from = p - m[1].length;
  } else if ((m = before.match(/\[@([^\[\]\n;,\s]*)$/)) || (m = before.match(/\[@[^\[\]\n]*;\s*@([^\[\]\n;,\s]*)$/))){
    const q = m[1].toLowerCase(); loadBib();
    items = bibSearch(q).slice(0, 12).map(e => ({label:`${citeShort(e)}: ${String(e.title || "").slice(0, 60)}`, kind:"@" + e.key, insert:e.key, close:"]"}));
    if (!items.length && !state.bibFiles?.length) items = [{label:"No sources yet", kind:"Add your Zotero library in Preferences > Bibliography", none:true}];
    items.push({label:"Pick in Zotero…", kind:"Zotero's own picker (Better BibTeX)", pick:() => { acClose(); zoteroPick(ta, ac.from - 2); return ""; }, zotero:true});
    ac.from = p - m[1].length;
  } else if ((m = before.match(/(?:^|[\s(])\/(\w[\w ]{0,24})?$/)) && !/ {2}$/.test(m[1] || "")){
    const q = (m[1] || "").toLowerCase();
    items = slashItems().filter(x => !q || x.label.toLowerCase().includes(q)).slice(0, 14);
    ac.from = p - (m[1] || "").length - 1;
  } else { acClose(); return; }
  if (!items.length){ acClose(); return; }
  Object.assign(ac, {items, sel:0, open:true, ta});
  const box = $("#ac");
  box.innerHTML = items.map((x, i) => `<div class="ac-row" role="option" id="ac-${i}" data-i="${i}" aria-selected="${i === 0}"><span>${esc(x.label)}</span><small>${x.kind}</small></div>`).join("");
  box.hidden = false;
  const xy = caretXY(ta, p), w = box.offsetWidth, h = box.offsetHeight;
  box.style.left = Math.max(8, Math.min(xy.x, innerWidth - w - 8)) + "px";
  box.style.top = (xy.y + xy.h + h + 8 > innerHeight ? Math.max(8, xy.y - h - 4) : xy.y + xy.h) + "px";
  ta.setAttribute("aria-activedescendant", "ac-0");
}
function acMove(d){
  ac.sel = (ac.sel + d + ac.items.length) % ac.items.length;
  $("#ac").querySelectorAll(".ac-row").forEach((r, i) => r.setAttribute("aria-selected", i === ac.sel));
  $(`#ac-${ac.sel}`)?.scrollIntoView({block:"nearest"});
  ac.ta?.setAttribute("aria-activedescendant", `ac-${ac.sel}`);
}
function acAccept(){
  const ta = ac.ta, x = ac.items[ac.sel]; if (!ta || !x) return acClose();
  let p = ta.selectionStart;
  if (x.snippet !== undefined) return slashAccept(ta, x, p);
  if (x.none) return acClose();
  if (x.zotero){ x.pick(); return; }
  if (x.pick){ x.insert = x.pick(); const np = ta.selectionStart; ac.from += np - p; p = np; }
  const close = x.close ?? "]]", closed = ta.value.slice(p).startsWith(close);
  ta.focus(); ta.setSelectionRange(ac.from, p);
  document.execCommand("insertText", false, (x.insert ?? x.label) + (closed ? "" : close));
  if (closed){ const q = ta.selectionStart + close.length; ta.setSelectionRange(q, q); }
  acClose();
}
function acClose(){ ac.open = false; const b = $("#ac"); if (b) b.hidden = true; ac.ta?.removeAttribute("aria-activedescendant"); }
function wrapSel(ta, a, b = a){
  const s = ta.selectionStart, e = ta.selectionEnd, sel = ta.value.slice(s, e);
  if (sel.length >= a.length + b.length && sel.startsWith(a) && sel.endsWith(b)){ document.execCommand("insertText", false, sel.slice(a.length, sel.length - b.length)); ta.setSelectionRange(s, e - a.length - b.length); return; }
  document.execCommand("insertText", false, a + sel + b);
  ta.setSelectionRange(s + a.length, s + a.length + sel.length);
}
function indentLines(ta, out){
  const v = ta.value, s = ta.selectionStart, e = ta.selectionEnd;
  const ls = v.lastIndexOf("\n", s - 1) + 1, le0 = v.indexOf("\n", e > s && v[e - 1] === "\n" ? e - 1 : e), le = le0 < 0 ? v.length : le0;
  const block = v.slice(ls, le);
  if (s === e && !out && !/^\s*([-*+]|\d+[.)])\s/.test(block)){ document.execCommand("insertText", false, "  "); return; }
  const next = block.split("\n").map(l => out ? l.replace(/^(?: {1,2}|\t)/, "") : "  " + l).join("\n");
  if (next === block) return;
  ta.setSelectionRange(ls, le); document.execCommand("insertText", false, next);
  if (s === e){ const c = Math.max(ls, s + next.length - block.length); ta.setSelectionRange(c, c); }
  else ta.setSelectionRange(ls, ls + next.length);
}
function continueList(e, ta){
  const v = ta.value, p = ta.selectionStart; if (p !== ta.selectionEnd) return;
  const ls = v.lastIndexOf("\n", p - 1) + 1, line = v.slice(ls, p);
  const m = line.match(/^(\s*)(?:([-*+])( \[[ xX]\])?|(\d+)([.)])|(>))\s/); if (!m) return;
  e.preventDefault();
  if (line.trim() === m[0].trim()){ ta.setSelectionRange(ls, p); document.execCommand("delete"); return; }   // an empty item ends the list
  const marker = m[6] ? "> " : m[4] ? `${+m[4] + 1}${m[5]} ` : `${m[2]}${m[3] ? " [ ]" : ""} `;
  document.execCommand("insertText", false, "\n" + m[1] + marker);
}
function noteKeys(e, ta){
  if (ac.open){
    if (e.key === "ArrowDown" || e.key === "ArrowUp"){ e.preventDefault(); acMove(e.key === "ArrowDown" ? 1 : -1); return; }
    if (e.key === "Enter" || e.key === "Tab"){ e.preventDefault(); acAccept(); return; }
    if (e.key === "Escape"){ e.preventDefault(); e.stopPropagation(); acClose(); return; }
  }
  if ((ta.id === "note-text" || ta.id === "lp-edit") && mcKeys(e, ta)) return;
  const mod = e.ctrlKey || e.metaKey;
  if (mod && !e.shiftKey && !e.altKey){
    const k = e.key.toLowerCase();
    if (k === "b" || k === "i"){ e.preventDefault(); wrapSel(ta, k === "b" ? "**" : "*"); return; }
    if (k === "k"){ e.preventDefault(); wrapSel(ta, "[[", "]]"); acCheck(ta); return; }
    if (k === "e"){ e.preventDefault(); toggleRead(); return; }
  }
  if (e.key === "Tab" && !mod && !e.altKey){ e.preventDefault(); indentLines(ta, e.shiftKey); return; }
  if (e.key === "Enter" && !e.shiftKey && !mod && !e.altKey) continueList(e, ta);
}
async function insertImages(files, ta){
  const out = [];
  for (const f of files){
    const ext = ((f.name.match(/\.(png|jpe?g|gif|webp|bmp)$/i) || [])[1] || {"image/jpeg":"jpg", "image/png":"png", "image/gif":"gif", "image/webp":"webp", "image/bmp":"bmp"}[f.type] || "").toLowerCase();
    const other = !ext && isAttachment(f.name);
    if (!ext && !other){ toast(`“${f.name}” can't go in a note. Images, PDFs, Office files, audio and video can.`); continue; }
    if (f.size > 400e6){ toast(`“${f.name}” is too big (over 400 MB).`); continue; }
    const stamp = `${todayIso()} ${new Date().toTimeString().slice(0, 8).replace(/:/g, "")}`;
    const base = f.name && !/^image\.\w+$/i.test(f.name) ? f.name.replace(/\.[^.]+$/, "") : `Pasted image ${stamp}`;
    if (f.size > 20e6) toast(`Copying “${f.name}” into the notes folder…`);
    try { out.push(`![[${await uploadFile(f, other ? f.name : `${base}.${ext}`)}]]`); }
    catch (err){ toast(err?.status === 400 ? err.message : `Could not save “${f.name}”.`); }
  }
  if (!out.length) return;
  if (!ta?.isConnected) ta = $("#note-text") || $("#lp-edit");
  if (!ta && $("#note-read.live")){ lpEnd(); ta = $("#lp-edit"); }
  if (!ta) return;
  if (document.activeElement !== ta){ ta.focus(); ta.setSelectionRange(ta.value.length, ta.value.length); }
  const v = ta.value, p = ta.selectionStart;
  document.execCommand("insertText", false, (p && v[p - 1] !== "\n" ? "\n" : "") + out.join("\n") + "\n");
}

/* ================= notes: hover preview, quick switcher, daily note ================= */
let hoverTimer = null;
function hideHover(){ clearTimeout(hoverTimer); const p = $("#hover-pop"); if (p) p.hidden = true; }
function showHover(wl){
  if (!wl.isConnected || document.querySelector("dialog[open]")) return;
  const l = splitLink(wl.dataset.link || ""), f = l.name ? findNamed(l.name) : {N:curNote()};
  if (!f.N && !f.L) return;
  let text = stripProps(f.N ? f.N.text : f.L.text);
  if (l.head) text = partOf(text, l.head) ?? text;
  const pop = $("#hover-pop");
  pop.innerHTML = `<div class="hp-title">${f.N ? "Note" : "Checklist"}: ${esc(f.N ? stem(f.N.file) : f.L.doc.title)}</div>${mdHTML(text.split("\n").slice(0, 80).join("\n"), {depth:1, embed:true, inner:true}) || `<p class="md-empty">Empty.</p>`}`;
  pop.hidden = false; pop.scrollTop = 0;
  const r = wl.getBoundingClientRect(), w = pop.offsetWidth, h = pop.offsetHeight;
  pop.style.left = Math.max(8, Math.min(r.left, innerWidth - w - 8)) + "px";
  pop.style.top = (r.bottom + h + 10 > innerHeight ? Math.max(8, r.top - h - 6) : r.bottom + 6) + "px";
}
async function createNote(name, text = "", folder = ""){
  const r = await api("POST", "/api/notes", {title:name, text, folder});
  state.notes.push({file:r.file, mtime:r.mtime, text, timer:null, saving:null, again:false});
  if (folder && !(state.noteFolders || []).includes(folder)) state.noteFolders = [...(state.noteFolders || []), folder];
  if (lp.open) lpClose(false);
  setView("notes"); state.note = prefs.note = r.file; savePrefs(); delete $("#sheet").dataset.key; render();
  focusNoteEnd();
  return r.file;
}
function focusNoteEnd(){
  const ta = $("#note-text");
  if (ta){ ta.focus(); ta.setSelectionRange(ta.value.length, ta.value.length); }
  else if ($("#note-read.live")) lpEnd();
}
function openNote(file){ setView("notes"); state.note = prefs.note = file; savePrefs(); delete $("#sheet").dataset.key; render(); $("#main").scrollTop = 0; }
async function dailyNote(){
  const name = todayIso(), N = state.notes.find(n => stem(n.file) === name);
  if (N) return openNote(N.file);
  const tpl = (await loadNoteTemplates()).find(t => /^daily( note)?$/i.test(t.name));
  try { await createNote(name, tpl ? fillTemplate(tpl.text, name) : `# ${longDate(name)} ${name.slice(0, 4)}\n\n`, "Daily"); } catch { toast("Could not make today's note."); }
}
function openSwitcher(){
  if (MODE || document.body.classList.contains("mini") || document.querySelector("dialog[open]")) return;
  hideHover(); closeMenu();
  state.switchNewTab = false;
  const input = $("#switch-input"), listEl = $("#switch-list"); let sel = 0, items = [];
  const all = () => [...state.notes.map(n => ({kind:"Note", label:stem(n.file), file:n.file, hint:noteFolder(n.file).replace(/\//g, " / ")})), ...(state.canvases || []).map(c => ({kind:"Canvas", label:stem(c.file), file:c.file, hint:noteFolder(c.file).replace(/\//g, " / ")})), ...state.lists.map(l => ({kind:"List", label:l.doc.title, file:l.file}))];
  const draw = () => {
    const q = input.value.trim();
    items = rank(all(), q).slice(0, 40);
    if (q && !items.some(x => x.kind === "Note" && x.label.toLowerCase() === q.toLowerCase())) items.push({kind:"New note", label:q});
    sel = Math.max(0, Math.min(sel, items.length - 1));
    listEl.innerHTML = items.map((x, i) => `<li role="option" data-i="${i}" aria-selected="${i === sel}"><span>${x.kind === "New note" ? "+ Make a note called “" + esc(x.label) + "”" : markIn(esc(x.label), q.toLowerCase())}</span><small>${x.hint ? esc(x.hint) + " · " : ""}${x.kind}</small></li>`).join("")
      || `<li class="none" aria-disabled="true">No notes or lists yet. Type a name to make a note.</li>`;
    listEl.querySelector('[aria-selected="true"]')?.scrollIntoView({block:"nearest"});
  };
  const go = async x => {
    if (!x) return;
    $("#dlg-switch").close();
    const nt = state.switchNewTab; state.switchNewTab = false;
    if (x.kind === "New note"){ state.newTab = nt; try { await createNote(x.label); } catch { toast("Could not make the note."); } }
    else if (x.kind === "Note" || x.kind === "Canvas"){ if (nt) openInNewTab(x.file); else openNote(x.file); }
    else { setView("list", x.file); render(); $("#main").scrollTop = 0; }
  };
  input.oninput = () => { sel = 0; draw(); };
  input.onkeydown = e => {
    if ((e.key === "ArrowDown" || e.key === "ArrowUp") && items.length){ e.preventDefault(); sel = (sel + (e.key === "ArrowDown" ? 1 : -1) + items.length) % items.length; draw(); }
    if (e.key === "Enter"){ e.preventDefault(); const q = input.value.trim(); go(e.shiftKey && q ? {kind:"New note", label:q} : items[sel]); }
  };
  listEl.onclick = e => { const li = e.target.closest("li[data-i]"); if (li) go(items[+li.dataset.i]); };
  dialog("#dlg-switch", () => { input.value = ""; sel = 0; draw(); }, () => {});
  input.focus();
}
