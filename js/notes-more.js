"use strict";
// Notes: folders, live preview, properties, templates, the slash menu, citations, flashcards, version history, printing.
// One of the page's scripts: they load in order (see index.html) and share one set of names.

/* ================= notes: folders ================= */
const noteFolder = f => f.includes("/") ? f.slice(0, f.lastIndexOf("/")) : "";
const byNoteName = (a, b) => stem(a.file).localeCompare(stem(b.file), "en-GB", {sensitivity:"base"});
function treeHTML(N){
  const q = state.search, closed = new Set(prefs.closedFolders || []), tagQ = /^#[\w\/-]+$/.test(q) ? q.slice(1) : null;
  const adv = q && qAdvanced(searchQ()) ? qParse(searchQ()) : null;
  const match = n => !q || n.file === state.note || (adv ? qMatch(adv, qCtx(n)) : tagQ ? !n.file.endsWith(".canvas") && noteTags(n.text).has(tagQ) : (n.file + " " + n.text).toLowerCase().includes(q));
  const root = {path:"", name:"", kids:new Map(), notes:[]};
  const dir = path => {
    let node = root, acc = "";
    if (path) for (const seg of path.split("/")){
      acc = acc ? acc + "/" + seg : seg;
      if (!node.kids.has(seg)) node.kids.set(seg, {path:acc, name:seg, kids:new Map(), notes:[]});
      node = node.kids.get(seg);
    }
    return node;
  };
  for (const f of state.noteFolders || []) dir(f);
  for (const n of [...state.notes, ...(state.canvases || [])]) if (match(n)) dir(noteFolder(n.file)).notes.push(n);
  const count = node => node.notes.length + [...node.kids.values()].reduce((a, k) => a + count(k), 0);
  const row = (n, drag = true) => {
    const isCv = n.file.endsWith(".canvas"), on = n.file === state.note;
    return `<button class="tn${on ? " on" : ""}${isCv ? " cv" : ""}" data-note="${esc(n.file)}"${drag ? ` draggable="true"` : ""} aria-current="${on}" title="${esc(n.file.replace(/\.(md|canvas)$/i, ""))}">`
      + `${isCv ? `<span class="tn-kind" aria-hidden="true">▦ </span><span class="sr">Canvas: </span>` : ""}${isStarred(n.file) && drag ? `<span class="sr">Starred: </span>` : ""}${esc(stem(n.file))}</button>`;
  };
  const draw = node => {
    let h = "";
    for (const k of [...node.kids.values()].sort((a, b) => a.name.localeCompare(b.name, "en-GB", {sensitivity:"base"}))){
      const c = count(k); if (q && !c) continue;
      const open = !!q || !closed.has(k.path);
      h += `<div class="tf" data-folder="${esc(k.path)}"><button class="tf-btn" data-act="folder-toggle" aria-expanded="${open}" title="${esc(k.path)}"><span aria-hidden="true">${open ? "▾" : "▸"}</span> ${esc(k.name)} <span class="tf-count">${c}</span></button>`
        + `<button class="tf-menu" data-act="folder-menu" aria-haspopup="menu" aria-label="Options for the folder ${esc(k.name)}">${DOTS}</button></div>`
        + (open ? `<div class="tf-kids">${draw(k)}</div>` : "");
    }
    for (const n of node.notes.sort(byNoteName)) h += row(n);
    return h;
  };
  const stars = (prefs.starred || []).map(f => noteByFile(f) || canvasByFile(f)).filter(Boolean);
  const counts = new Map();
  for (const n of state.notes) for (const t of noteTags(n.text)) counts.set(t, (counts.get(t) || 0) + 1);
  const tagList = [...counts].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], "en-GB"));
  const dueN = state.cardData ? new Set(allCards().filter(cardDue).map(c => c.id)).size : 0;
  return `<button type="button" class="vault-btn" data-act="vault-menu" aria-haspopup="menu" title="Switch between notes folders (vaults)">Vault: <b>${esc(state.vault || "Notes")}</b> ▾</button><div class="tree-actions"><button class="btn" data-act="new-note">+ Note</button><button class="btn" data-act="new-folder">+ Folder</button>`
    + `<button class="btn" data-act="new-canvas" title="A board for laying out notes and ideas">+ Canvas</button>`
    + `<button class="btn" data-act="daily-note" title="Open or start the note for today (${todayIso()}), kept in the Daily folder">Today</button>`
    + `<button class="btn" data-act="graph" title="See how your notes link together (Ctrl+G)">Graph</button>`
    + `<button class="btn" data-act="flashcards" title="Review the Question :: Answer lines in your notes">Flashcards${dueN ? ` · <b>${dueN}</b> due` : ""}</button></div>`
    + (tagQ ? `<p class="tree-filter">Notes tagged <b>#${esc(tagQ)}</b> <button class="btn small" data-act="tag-clear">Show all</button></p>` : "")
    + (!q ? bookmarksHTML() : "")
    + `<div class="tree-root" data-folder="">${draw(root) || `<p class="md-empty">${q ? "No notes match the search." : "No notes yet."}</p>`}</div>`
    + (tagList.length ? `<details class="tree-tags"${prefs.tagsOpen ? " open" : ""}><summary data-act="tags-toggle">Tags (${tagList.length})</summary><div class="tag-cloud">`
      + tagList.map(([t, c]) => `<button class="tag-pick" data-act="tag-filter" data-tag="${esc(t)}" aria-pressed="${tagQ === t}">#${esc(t)} <small>${c}</small></button>`).join("") + `</div></details>` : "")
    + `<p class="tree-hint">Drag a note onto a folder to move it.</p>`;
}
function folderOptions(sel){
  const all = [...new Set([...(state.noteFolders || []), ...state.notes.map(n => noteFolder(n.file)).filter(Boolean)])].sort((a, b) => a.localeCompare(b, "en-GB", {sensitivity:"base"}));
  return `<option value="">(Top level)</option>` + all.map(f => `<option value="${esc(f)}"${f === sel ? " selected" : ""}>${esc(f.replace(/\//g, " / "))}</option>`).join("");
}
/* A small dialog for a name and/or a folder. Resolves to {text, folder} or null. */
function ask({title, text = null, textLabel = "Name", folder = null, folderLabel = "Folder", ok = "OK", note = "", choice = null, optional = false}){
  return new Promise(res => dialog("#dlg-ask", () => {
    $("#ask-title").textContent = title; $("#ask-ok").textContent = ok; $("#ask-note").textContent = note;
    const ti = $("#ask-text"), fs = $("#ask-folder");
    $("#ask-text-label").textContent = textLabel; $("#ask-folder-label").textContent = folderLabel;
    for (const el of [ti, $("#ask-text-label")]) el.hidden = text === null;
    for (const el of [fs, $("#ask-folder-label")]) el.hidden = folder === null;
    ti.required = text !== null && !optional; ti.value = text ?? "";
    fs.innerHTML = folderOptions(folder ?? "");
    const cs = $("#ask-choice");
    for (const el of [cs, $("#ask-choice-label")]) el.hidden = !choice;
    if (choice){ $("#ask-choice-label").textContent = choice.label; cs.innerHTML = choice.options.map(([v, l]) => `<option value="${esc(v)}"${v === choice.value ? " selected" : ""}>${esc(l)}</option>`).join(""); }
    setTimeout(() => (text !== null ? ti : folder !== null ? fs : cs).focus(), 0);
  }, v => res(v === "ok" ? {text:oneLine($("#ask-text").value), folder:$("#ask-folder").value, choice:$("#ask-choice").value} : null)));
}
async function newFolder(parent = ""){
  const v = await ask({title:"New folder", text:"", textLabel:"Folder name", folder:parent, folderLabel:"Inside", ok:"Make the folder"});
  if (!v?.text) return;
  try {
    const r = await api("POST", "/api/note-folder", {action:"create", folder:v.folder, name:v.text});
    state.noteFolders = [...new Set([...(state.noteFolders || []), r.folder])];
    prefs.closedFolders = (prefs.closedFolders || []).filter(f => f !== v.folder); savePrefs();
    delete $("#sheet").dataset.key; render();
  } catch (e){ toast(e.status === 409 || e.status === 400 ? e.message : "Could not make the folder."); }
}
async function moveNote(file, folder){
  const N = noteByFile(file) || canvasByFile(file); if (!N || noteFolder(N.file) === folder) return;
  if (lp.open) lpClose(false);
  await flushNote(N);
  try {
    const r = await api("POST", "/api/note-move", {file:N.file, folder});
    const old = N.file; N.file = r.file; N.mtime = r.mtime;
    moveNotePrefs(old, r.file); if (old.endsWith(".md")) cvRelink(old, r.file);
    if (state.note === old){ state.note = prefs.note = r.file; savePrefs(); }
    delete $("#sheet").dataset.key; render(); toast(`Moved to ${folder ? folder.replace(/\//g, " / ") : "the top level"}.`);
  } catch { toast("Could not move the note."); }
}
function folderMenu(anchor, path){
  path ||= anchor.closest?.(".tf")?.dataset.folder; if (!path) return;
  const name = path.split("/").pop();
  openMenu(anchor, [
    {label:"New note here", run:() => newNote(path)},
    {label:"New folder inside", run:() => newFolder(path)},
    {label:"Bookmark this folder", run:() => bmAdd({type:"folder", path})},
    {label:"Rename folder", run:async () => {
      const v = await ask({title:`Rename “${name}”`, text:name, textLabel:"Folder name", ok:"Rename"});
      if (!v?.text || v.text === name) return;
      const inside = [...state.notes, ...(state.canvases || [])].filter(n => n.file.startsWith(path + "/"));
      if (lp.open) lpClose(false);
      await Promise.all(inside.map(flushNote));
      try {
        const r = await api("POST", "/api/note-folder", {action:"rename", folder:path, name:v.text});
        for (const n of inside){
          const old = n.file; n.file = r.folder + old.slice(path.length); moveNotePrefs(old, n.file); if (old.endsWith(".md")) cvRelink(old, n.file);
          if (state.note === old){ state.note = prefs.note = n.file; }
        }
        state.noteFolders = (state.noteFolders || []).map(f => f === path || f.startsWith(path + "/") ? r.folder + f.slice(path.length) : f);
        savePrefs(); delete $("#sheet").dataset.key; render(); refresh(true);
      } catch (e){ toast(e.status === 409 || e.status === 400 ? e.message : "Could not rename the folder."); }
    }},
    "-",
    {label:"Delete folder…", danger:true, run:async () => {
      if (!await confirmBox(`Delete the folder “${name}”?`, "Only an empty folder can be deleted. Move its notes out first.", "Delete")) return;
      try {
        await api("POST", "/api/note-folder", {action:"delete", folder:path});
        state.noteFolders = (state.noteFolders || []).filter(f => f !== path && !f.startsWith(path + "/"));
        delete $("#sheet").dataset.key; render();
      } catch (e){ toast(e.status === 409 ? e.message : "Could not delete the folder."); }
    }},
  ]);
}

/* ================= notes: live preview =================
   The note shows formatted. Clicking a block (a paragraph, list, table, code block...) turns just that
   block back into Markdown to edit; leaving it shows it formatted again. Arrow keys move between blocks. */
const lp = {open:false, from:0, to:0, origTo:0, file:null, hold:false};
function lpBlocks(lines){
  const out = []; let i = 0, m;
  const isList = l => /^\s*([-*+]|\d+[.)])\s/.test(l), isHead = l => /^#{1,6}\s/.test(l), isHr = l => /^\s*([-*_])(?:\s*\1){2,}\s*$/.test(l);
  const isQuote = l => /^\s*>/.test(l), isMath = l => /^\s*\$\$/.test(l), isEmbed = l => /^\s*!\[\[[^\[\]\n]+\]\]\s*$/.test(l), isFence = l => /^\s*(`{3,}|~{3,})/.test(l);
  const isTable = k => lines[k].includes("|") && /^\s*\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?\s*$/.test(lines[k + 1] || "") && tableRow(lines[k]).length === tableRow(lines[k + 1]).length;
  const isComment = l => /^\s*%%/.test(l), isFnDef = l => /^\[\^[^\]\s]+\]:/.test(l);
  const starts = k => isComment(lines[k]) || isFnDef(lines[k]) || isFence(lines[k]) || isHead(lines[k]) || isHr(lines[k]) || isQuote(lines[k]) || isMath(lines[k]) || isList(lines[k]) || isEmbed(lines[k]) || isTable(k);
  if (/^---\s*$/.test(lines[0] || "")){
    const end = lines.findIndex((l, k) => k > 0 && /^---\s*$/.test(l));
    if (end > 0){ out.push({from:0, to:end, kind:"props"}); i = end + 1; }
  }
  while (i < lines.length){
    const l = lines[i], from = i;
    if (!l.trim()){ i++; continue; }
    if ((m = l.match(/^\s*(`{3,}|~{3,})/))){ i++; while (i < lines.length && !lines[i].trim().startsWith(m[1])) i++; out.push({from, to:Math.min(i, lines.length - 1)}); i++; continue; }
    if (isMath(l)){
      if (!/^\s*\$\$.*\$\$\s*$/.test(l)){ i++; while (i < lines.length && !/\$\$\s*$/.test(lines[i])) i++; }
      out.push({from, to:Math.min(i, lines.length - 1)}); i++; continue;
    }
    if (isComment(l)){ if (!(/^\s*%%.*%%\s*$/.test(l) && l.trim().length > 3)){ i++; while (i < lines.length && !lines[i].includes("%%")) i++; } out.push({from, to:Math.min(i, lines.length - 1)}); i++; continue; }
    if (isFnDef(l)){ i++; while (i < lines.length && /^\s{2,}\S/.test(lines[i])) i++; out.push({from, to:i - 1}); continue; }
    if (isHead(l) || isHr(l) || isEmbed(l)){ out.push({from, to:i}); i++; continue; }
    if (isTable(i)){ i += 2; while (i < lines.length && lines[i].includes("|") && lines[i].trim()) i++; out.push({from, to:i - 1}); continue; }
    if (isQuote(l)){ while (i < lines.length && isQuote(lines[i])) i++; out.push({from, to:i - 1}); continue; }
    if (isList(l)){ i++; while (i < lines.length && lines[i].trim() && (isList(lines[i]) || /^\s{2,}\S/.test(lines[i]))) i++; out.push({from, to:i - 1}); continue; }
    i++; while (i < lines.length && lines[i].trim() && !starts(i)) i++;
    out.push({from, to:i - 1});
  }
  return out;
}
function liveHTML(text){
  lp.shown = text;
  fnCtx = footnotesOf(text);
  const lines = String(text).split("\n"), blocks = lpBlocks(lines);
  return blocks.map(b => {
    if (b.kind === "props") return propsEditorHTML(text, b.from, b.to);
    const raw = lines.slice(b.from, b.to + 1).join("\n");
    const html = mdHTML(raw, {offset:b.from, inner:true, live:true});
    return `<div class="lp-block" tabindex="0" data-from="${b.from}" data-to="${b.to}">${html || `<p class="md-empty">${esc(raw)}</p>`}</div>`;
  }).join("") + fnListHTML([...fnCtx.keys()].filter(k => k.startsWith("inline:"))) + refsHTML(text) + `<button type="button" class="lp-end" data-act="lp-end">${blocks.length ? "Click here to add to the end" : "This note is empty. Click here to start writing: [[ links, # headings, $x^2$ maths."}</button>`;
}
const lpLine = n => lp.open && n > lp.origTo ? n + (lp.to - lp.origTo) : n;
const lineStart = (lines, k) => lines.slice(0, k).reduce((n, l) => n + l.length + 1, 0);
function lpSize(ta){ const y = $("#main").scrollTop; ta.style.height = "auto"; ta.style.height = ta.scrollHeight + 2 + "px"; $("#main").scrollTop = y; }
function lpOpen(from, to, caret = Infinity){
  const N = curNote(), view = $("#note-read.live"); if (!N || !view) return;
  const raw = N.text.split("\n").slice(from, to + 1).join("\n");
  const ta = document.createElement("textarea");
  ta.id = "lp-edit"; ta.className = "lp-edit"; ta.spellcheck = true; ta.rows = 1; ta.value = raw;
  ta.classList.toggle("mono", /^\s*(`{3,}|~{3,})/.test(raw) || /^\s*\|/.test(raw));
  ta.setAttribute("aria-label", "Writing in this part of the note. Esc to finish, arrow keys to move to the next part.");
  ta.setAttribute("aria-autocomplete", "list"); ta.setAttribute("aria-controls", "ac");
  const el = view.querySelector(`.lp-block[data-from="${from}"]`);
  if (el) el.replaceWith(ta); else view.insertBefore(ta, view.querySelector(".lp-end"));
  Object.assign(lp, {open:true, from, to, origTo:to, file:N.file, hold:false});
  lpSize(ta);
  ta.focus({preventScroll:true});
  const c = Math.max(0, Math.min(caret, raw.length)); ta.setSelectionRange(c, c);
  const r = ta.getBoundingClientRect(), main = $("#main").getBoundingClientRect();
  if (r.top < main.top + 40 || r.top > main.bottom - 60) ta.scrollIntoView({block:"center"});
}
function lpInput(ta){
  const N = curNote(); if (!N || !lp.open || lp.file !== N.file) return;
  const lines = N.text.split("\n"), next = ta.value.split("\n");
  N.text = [...lines.slice(0, lp.from), ...next, ...lines.slice(lp.to + 1)].join("\n");
  lp.to = lp.from + next.length - 1;
  queueNoteSave(N); lpSize(ta); noteMeta(N);
}
function lpClose(rerender = true){
  mcClear();
  if (!lp.open) return;
  lp.open = false; lp.hold = false; acClose();
  const N = curNote(); if (!N || lp.file !== N.file) return;
  const tidy = N.text.replace(/\n\n+$/, "\n");
  if (tidy !== N.text){ N.text = tidy; queueNoteSave(N); }
  const view = $("#note-read.live");
  if (rerender && view) view.innerHTML = liveHTML(N.text);
}
function lpEnd(){
  const N = curNote(); if (!N) return;
  lpClose(false);
  const text = N.text.replace(/\s+$/, "");
  N.text = text ? text + "\n\n" : "";
  queueNoteSave(N);
  const view = $("#note-read.live"); if (view) view.innerHTML = liveHTML(N.text);
  const at = text ? N.text.split("\n").length - 1 : 0;
  lpOpen(at, at, 0);
}
/* Where in the Markdown the click landed, by matching the text around the clicked point. */
function caretFromPoint(e, blk, raw){
  let node = null, off = 0;
  if (document.caretPositionFromPoint){ const p = document.caretPositionFromPoint(e.clientX, e.clientY); node = p?.offsetNode; off = p?.offset || 0; }
  else if (document.caretRangeFromPoint){ const r = document.caretRangeFromPoint(e.clientX, e.clientY); node = r?.startContainer; off = r?.startOffset || 0; }
  if (!node || node.nodeType !== 3 || !blk.contains(node)) return raw.length;
  const t = node.textContent, before = t.slice(Math.max(0, off - 14), off), after = t.slice(off, off + 14);
  let k = before && after ? raw.indexOf(before + after) : -1;
  if (k >= 0) return k + before.length;
  if (before.length >= 3 && (k = raw.indexOf(before)) >= 0) return k + before.length;
  if (after.length >= 3 && (k = raw.indexOf(after)) >= 0) return k;
  return raw.length;
}
function lpClickBlock(blk, e){
  const N = curNote(); if (!N) return;
  const lines = N.text.split("\n"), from = lpLine(+blk.dataset.from), to = lpLine(+blk.dataset.to);
  const raw = lines.slice(from, to + 1).join("\n");
  const abs = lineStart(lines, from) + (e ? caretFromPoint(e, blk, raw) : raw.length);
  lpClose(true);
  const now = N.text.split("\n"), blocks = lpBlocks(now);
  const b = blocks.find(x => x.from <= from && x.to >= from) || blocks.find(x => x.from >= from);
  if (!b) return lpEnd();
  lpOpen(b.from, b.to, abs - lineStart(now, b.from));
}
function lpStep(dir){
  const N = curNote(); if (!N || !lp.open) return false;
  const at = dir < 0 ? lp.from : lp.to, blocks = lpBlocks(N.text.split("\n"));
  const b = dir < 0 ? [...blocks].reverse().find(x => x.to < at) : blocks.find(x => x.from > at);
  if (!b) return false;
  lpClose(true);
  const nb = lpBlocks(N.text.split("\n")).find(x => x.from <= b.from && x.to >= b.from) || b;
  lpOpen(nb.from, nb.to, dir < 0 ? Infinity : 0);
  return true;
}
function lpKeys(e, ta){
  if (mc.extra.length && e.key === "Escape"){ e.preventDefault(); e.stopPropagation(); mcClear(); return; }
  if (!ac.open && !e.shiftKey && !e.ctrlKey && !e.altKey && !e.metaKey){
    const p = ta.selectionStart, flat = p === ta.selectionEnd;
    if (e.key === "ArrowUp" && flat && !ta.value.slice(0, p).includes("\n") && lpStep(-1)){ e.preventDefault(); return; }
    if (e.key === "ArrowDown" && flat && !ta.value.slice(p).includes("\n") && lpStep(1)){ e.preventDefault(); return; }
    if (e.key === "Escape"){ e.preventDefault(); e.stopPropagation(); lpClose(true); return; }
  }
  noteKeys(e, ta);
}

/* ================= notes: properties, tags, stars, word goals ================= */
function propsOf(text){
  const m = String(text).match(/^---[ \t]*\n([\s\S]*?)\n---[ \t]*(?:\n|$)/), out = {};
  if (!m) return out;
  let last = null, k;
  for (const l of m[1].split("\n")){
    if ((k = l.match(/^([\w][\w -]*):\s*(.*)$/))){ last = k[1].trim().toLowerCase(); out[last] = k[2].trim(); }
    else if ((k = l.match(/^\s*-\s+(.*)$/)) && last) out[last] = (out[last] ? out[last] + ", " : "") + k[1].trim();
  }
  return out;
}
/* Add, change or (value null) remove one property in the --- block at the top. */
function setProp(text, key, value){
  const m = String(text).match(/^---[ \t]*\n([\s\S]*?)\n---[ \t]*(?:\n|$)/), line = value === null ? null : `${key}: ${value}`;
  if (!m) return line ? `---\n${line}\n---\n${text}` : text;
  const lines = m[1].split("\n"), i = lines.findIndex(l => l.toLowerCase().startsWith(key.toLowerCase() + ":"));
  if (i >= 0){ let n = 1; while (i + n < lines.length && /^\s*-\s/.test(lines[i + n])) n++; if (line === null) lines.splice(i, n); else lines.splice(i, n, line); } else if (line) lines.push(line);
  const body = text.slice(m[0].length);
  return lines.some(l => l.trim()) ? `---\n${lines.join("\n")}\n---\n${body}` : body;
}
const tagMemo = new Map();
function noteTags(text){
  const hit = tagMemo.get(text); if (hit) return hit;
  const v = noteTagsOf(text); tagMemo.set(text, v);
  if (tagMemo.size > 1500) tagMemo.delete(tagMemo.keys().next().value);
  return v;
}
function noteTagsOf(text){
  const out = new Set(), p = propsOf(text);
  for (const t of String(p.tags || p.tag || "").replace(/^\[|\]$/g, "").split(",")){ const v = t.trim().replace(/^["'#]+|["']+$/g, "").toLowerCase(); if (v) out.add(v); }
  const body = stripProps(text).replace(/```[\s\S]*?```/g, "").replace(/`[^`\n]*`/g, "");
  for (const m of body.matchAll(/(^|[\s(])#([A-Za-z][\w\/-]*)/g)) out.add(m[2].toLowerCase());
  return out;
}
const isStarred = f => state.bookmarks ? bmHasFile(f) : (prefs.starred || []).includes(f);
function toggleStar(file){
  if (!state.bookmarks) state.bookmarks = (prefs.starred || []).map(f => ({type:"file", path:f}));
  bmToggleFile(file); delete $("#sheet").dataset.key; render();
}
const wordsIn = t => (stripProps(t).replace(/```[\s\S]*?```/g, " ").match(/\S+/g) || []).filter(w => /[\p{L}\p{N}]/u.test(w)).length;
function goalHTML(N, words){
  const goal = parseInt(propsOf(N.text)["word-goal"], 10);
  if (!(goal > 0)) return `<span><b>${words.toLocaleString("en-GB")}</b> word${words === 1 ? "" : "s"}</span>`;
  const pc = Math.round(words / goal * 100);
  return `<span class="goal"><b>${words.toLocaleString("en-GB")}</b> of ${goal.toLocaleString("en-GB")} words · ${pc}%${pc >= 100 ? " ✓ goal reached" : ""}
    <span class="goal-bar" role="progressbar" aria-valuemin="0" aria-valuemax="${goal}" aria-valuenow="${words}" aria-label="Word goal"><i style="width:${Math.min(100, pc)}%"></i></span></span>`;
}
async function setWordGoal(N){
  const now = propsOf(N.text)["word-goal"] || "";
  const v = await ask({title:"Word goal", text:now, textLabel:"Number of words (leave empty for no goal)", ok:"Save", optional:true,
    note:"Shows your progress under the title. Saved in the note as a property (word-goal), so it travels with the file."});
  if (!v) return;
  const n = parseInt(v.text.replace(/[,\s]/g, ""), 10);
  if (v.text && !(n > 0)){ toast("Type a number of words, e.g. 2000."); return; }
  N.text = setProp(N.text, "word-goal", n > 0 ? String(n) : null); queueNoteSave(N);
  if (lp.open) lpClose(false);
  delete $("#sheet").dataset.key; render();
}

/* ================= notes: templates ================= */
async function loadNoteTemplates(){
  try { state.noteTemplates = (await api("GET", "/api/note-templates")).templates; } catch { state.noteTemplates ||= []; }
  return state.noteTemplates;
}
function fillTemplate(text, title){
  const now = new Date();
  return String(text).replace(/\{\{\s*title\s*\}\}/gi, title || "").replace(/\{\{\s*date\s*\}\}/gi, todayIso())
    .replace(/\{\{\s*time\s*\}\}/gi, now.toTimeString().slice(0, 5)).replace(/\{\{\s*long date\s*\}\}/gi, longDate(todayIso()) + " " + todayIso().slice(0, 4));
}

/* ================= notes: slash menu ================= */
function slashItems(){
  const t = new Date().toTimeString().slice(0, 5);
  return [
    ["Heading 1", "# ‸"], ["Heading 2", "## ‸"], ["Heading 3", "### ‸"], ["Bullet list", "- ‸"], ["Numbered list", "1. ‸"], ["Tick box", "- [ ] ‸"],
    ["Table", "| ‸Column 1 | Column 2 |\n| --- | --- |\n|  |  |"], ["Callout", "> [!note] ‸\n> "], ["Warning callout", "> [!warning] ‸\n> "],
    ["Code block", "```python\n‸\n```"], ["Maths block", "$$\n‸\n$$"], ["Inline maths", "$‸$"], ["Quote", "> ‸"], ["Divider", "---\n‸"],
    ["Link to a note", "[[‸"], ["Embed a note", "![[‸"], ["Flashcard", "‸ :: answer"], ["Citation", "[@‸"], ["Highlight", "==‸=="],
    ["Footnote", "[^‸]"], ["Inline footnote", "^[‸]"], ["Hidden comment", "%% ‸ %%"], ["Link to a block", "[[#^‸"],
    ["Diagram (Mermaid)", "```mermaid\nflowchart LR\n  A[Start] --> B[Finish]‸\n```"], ["Search results (query)", "```query\n‸\n```"],
    ["Base (table of notes)", "```base\nfilter: ‸\nview: table\ncolumns: file, folder, tags, modified\nsort: modified desc\n```"],
    ["Today's date", todayIso() + "‸"], ["Time", t + "‸"],
    ...(state.noteTemplates || []).map(x => ["Template: " + x.name, null, x]),
  ].map(([label, snippet, tpl]) => ({label, kind:tpl ? "Template" : "Insert", snippet, tpl}));
}
function slashAccept(ta, x, p){
  let snip = x.snippet;
  if (x.tpl){ const body = fillTemplate(x.tpl.text, stem(state.note || "")); snip = ((ta.value.slice(0, ac.from) + ta.value.slice(p)).trim() ? stripProps(body) : body) + "‸"; }
  const at = snip.indexOf("‸"); snip = snip.replace("‸", "");
  ta.focus(); ta.setSelectionRange(ac.from, p);
  document.execCommand("insertText", false, snip);
  if (at >= 0){ const c = ac.from + at; ta.setSelectionRange(c, c); }
  acClose();
  if (/\[\[$|\[@$/.test(ta.value.slice(0, ta.selectionStart))) acCheck(ta);
}

/* ================= notes: citations from a .bib file ================= */
let bibLoaded = 0;
async function loadBib(force){
  if (!force && Date.now() - bibLoaded < 30000) return;
  bibLoaded = Date.now();
  try {
    const r = await api("GET", "/api/bib"); const before = JSON.stringify(state.bib || {});
    state.bib = Object.fromEntries(r.entries.map(e => [e.key, e])); state.bibFiles = r.files; state.bibSources = r.sources || [];
    if (JSON.stringify(state.bib) !== before && state.view === "notes" && !lp.open && !document.activeElement?.matches?.("textarea")){ delete $("#sheet").dataset.key; render(); }
  } catch {}
}
/* Sources matching what's typed after [@: every word has to appear in the key, authors, title or year. */
function bibSearch(q){
  const words = String(q || "").toLowerCase().split(/\s+/).filter(Boolean), all = Object.values(state.bib || {});
  const hay = e => [e.key, e.author, e.editor, e.title, bibYear(e), e.journal, e.booktitle].join(" ").toLowerCase();
  const hits = words.length ? all.filter(e => { const h = hay(e); return words.every(w => h.includes(w)); }) : all;
  const first = e => (bibAuthors(e).map(surname)[0] || e.title || e.key).toLowerCase();
  return hits.sort((a, b) => (words.length ? +!a.key.toLowerCase().startsWith(words[0]) - +!b.key.toLowerCase().startsWith(words[0]) : 0)
    || first(a).localeCompare(first(b)) || bibYear(a).localeCompare(bibYear(b)));
}
/* Zotero's own citation picker, through Better BibTeX. Puts [@key; @key] into the note where you were typing. */
async function zoteroPick(ta = $("#note-text"), at){
  if (!ta){ toast("Open a note first."); return; }
  const from = at ?? ta.selectionStart;
  let to = at !== undefined ? ta.selectionStart : ta.selectionEnd;
  if (at !== undefined && ta.value[to] === "]") to++;          // the [ was closed for you: replace that ] too
  toast("Zotero's picker is open: choose your sources there, then press Enter.");
  let r;
  try {
    r = await api("POST", "/api/zotero", {action:"pick"});
    while (r.running){ await new Promise(res => setTimeout(res, 500)); r = await api("POST", "/api/zotero", {action:"status"}); }
  } catch { toast("Couldn't reach Zotero."); return; }
  const res = r.result || {};
  if (!res.ok){ toast(res.message || "Couldn't reach Zotero."); return; }
  if (!res.text){ toast("Nothing chosen."); return; }
  if (!ta.isConnected){ toast("The note was closed. Citation: " + res.text); return; }
  ta.focus(); ta.setSelectionRange(from, to);
  document.execCommand("insertText", false, res.text);
  loadBib(true);
}
const surname = a => { a = a.trim(); return a.includes(",") ? a.split(",")[0].trim() : a.split(/\s+/).pop(); };
const bibAuthors = e => String(e.author || e.editor || "").split(/\s+and\s+/i).map(x => x.trim()).filter(Boolean);
const bibYear = e => (String(e.year || e.date || "").match(/\d{4}/) || ["n.d."])[0];
function citeShort(e){
  const a = bibAuthors(e).map(surname);
  const who = !a.length ? (e.title || e.key) : a.length === 1 ? a[0] : a.length === 2 ? `${a[0]} and ${a[1]}` : `${a[0]} et al.`;
  return `${who}, ${bibYear(e)}`;
}
function citeHTML(inner){
  const parts = inner.split(";").map(p => p.trim()).filter(p => p.startsWith("@"));
  if (!parts.length) return null;
  const bits = parts.map(p => {
    const m = p.match(/^@([^\s,;\]]+)\s*,?\s*(.*)$/); const e = state.bib?.[m[1]];
    return e ? {txt:citeShort(e) + (m[2] ? ", " + m[2] : ""), title:refText(e), ok:true} : {txt:m[1] + (m[2] ? ", " + m[2] : "") + " ⚠", title:state.bib ? "Not found in your .bib file" : "No .bib file loaded", ok:false};
  });
  return `<cite class="cite${bits.every(b => b.ok) ? "" : " missing"}" title="${esc(bits.map(b => b.title).join("\n"))}">(${esc(bits.map(b => b.txt).join("; "))})</cite>`;
}
function refText(e){
  const a = bibAuthors(e).map(x => { const s = surname(x), first = x.includes(",") ? x.split(",")[1] : x.split(/\s+/).slice(0, -1).join(" ");
    const ini = String(first || "").trim().split(/[\s.-]+/).filter(Boolean).map(w => w[0].toUpperCase() + ".").join(" "); return ini ? `${s}, ${ini}` : s; });
  const who = a.length > 1 ? a.slice(0, -1).join(", ") + " and " + a[a.length - 1] : a[0] || "";
  const where = e.journal || e.journaltitle || e.booktitle || "";
  const vol = e.volume ? `, ${e.volume}${e.number ? `(${e.number})` : ""}` : "", pages = e.pages ? `, pp. ${e.pages.replace(/--?/, "–")}` : "";
  const pub = !where && e.publisher ? ` ${e.address ? e.address + ": " : ""}${e.publisher}.` : "";
  const link = e.doi ? ` doi:${e.doi}` : e.url ? ` Available at: ${e.url}` : "";
  return `${who ? who + " " : ""}(${bibYear(e)}) ${e.title || e.key}.${where ? ` ${where}${vol}${pages}.` : ""}${pub}${link}`;
}
function refsHTML(text){
  if (!state.bib) return "";
  const keys = [...new Set([...String(text).matchAll(/\[(@[^\[\]\n]+)\]/g)].flatMap(m => m[1].split(";").map(p => (p.trim().match(/^@([^\s,;\]]+)/) || [])[1]).filter(Boolean)))];
  const found = keys.map(k => state.bib[k]).filter(Boolean);
  if (!found.length) return "";
  found.sort((a, b) => (bibAuthors(a).map(surname)[0] || a.title || "").localeCompare(bibAuthors(b).map(surname)[0] || b.title || "", "en-GB") || bibYear(a).localeCompare(bibYear(b)));
  return `<section class="md-refs" aria-label="Reference list"><h4>Reference list</h4>${found.map(e => {
    const r = esc(refText(e)), t = esc(e.title || e.key);
    return `<p>${(e.journal || e.booktitle) ? r.replace(esc(e.journal || e.booktitle), `<i>${esc(e.journal || e.booktitle)}</i>`) : r.replace(t, `<i>${t}</i>`)}</p>`;
  }).join("")}</section>`;
}

/* ================= notes: flashcards (Question :: Answer) ================= */
const CARD_LINE = /^\s*(?:[-*+]\s+)?(?!\s)(.+?)\s+::\s+(.+?)\s*$/;
const fnv = s => { let h = 0x811c9dc5; for (const c of s) h = Math.imul(h ^ c.codePointAt(0), 0x01000193) >>> 0; return h.toString(36); };
const cardMemo = new Map();
function cardsOf(N){
  const hit = cardMemo.get(N.file); if (hit && hit.text === N.text) return hit.v;
  const v = cardsIn(N); cardMemo.set(N.file, {text:N.text, v}); return v;
}
function cardsIn(N){
  const out = []; let fence = false;
  stripProps(N.text).split("\n").forEach(l => {
    if (/^\s*(```|~~~)/.test(l)){ fence = !fence; return; }
    const m = !fence && !/^\s*\|/.test(l) && l.match(CARD_LINE);
    if (m) out.push({id:fnv(m[1].trim().toLowerCase()), q:m[1].trim(), a:m[2].trim(), file:N.file});
  });
  return out;
}
const allCards = () => state.notes.flatMap(cardsOf);
async function loadCards(){
  if (state.cardData) return state.cardData;
  try { state.cardData = (await api("GET", "/api/flashcards")).cards || {}; } catch { state.cardData = {}; }
  return state.cardData;
}
let cardSaveTimer;
function saveCards(){ clearTimeout(cardSaveTimer); cardSaveTimer = setTimeout(() => api("PUT", "/api/flashcards", {cards:state.cardData}).catch(() => toast("Could not save flashcard progress.")), 400); }
const cardDue = c => { const d = state.cardData?.[c.id]; return !d || d.due <= todayIso(); };
function schedule(d, grade){                      // FSRS (js/fsrs.js): how long until this card is due again
  const keep = [.8, .85, .9, .95].includes(+settings.cardRetention) ? +settings.cardRetention : .9;
  return FSRS.review(d, grade, todayIso(), keep);
}
const ivlText = n => n === 0 ? "again today" : n === 1 ? "1 day" : n < 31 ? `${n} days` : n < 365 ? `${Math.round(n / 30)} months` : `${(n / 365).toFixed(1)} years`;
async function reviewCards(file){
  await loadCards();
  const pool = (file ? cardsOf(noteByFile(file) || {text:""}) : allCards());
  const seen = new Set(), due = pool.filter(c => !seen.has(c.id) && seen.add(c.id) && cardDue(c));
  const fresh = due.filter(c => !state.cardData[c.id]).slice(0, 20), old = due.filter(c => state.cardData[c.id]);
  const queue = [...old, ...fresh];
  let cur = null, shown = false, done = 0;
  const title = file ? `Flashcards: ${stem(file)}` : "Flashcards";
  const draw = () => {
    $("#fc-title").textContent = title;
    if (!pool.length){
      $("#fc-count").textContent = "";
      $("#fc-card").innerHTML = `<p>No flashcards yet. Write a line like this in any note:</p><p class="fc-eg"><code>What does SQL stand for? :: Structured Query Language</code></p><p>Each line with <b>::</b> becomes a card. Type <b>/</b> and choose Flashcard to add one.</p>`;
      $("#fc-btns").innerHTML = ""; return;
    }
    if (!cur){
      const next = pool.map(c => state.cardData[c.id]?.due).filter(Boolean).sort()[0];
      $("#fc-count").textContent = done ? `${done} reviewed.` : "";
      $("#fc-card").innerHTML = `<p class="fc-done">✓ Nothing more to review${file ? " in this note" : ""} today.</p>${next ? `<p>Next card due ${next === todayIso() ? "today" : longDate(next)}.</p>` : ""}<p>${pool.length} card${pool.length === 1 ? "" : "s"} in ${file ? "this note" : "your notes"}.</p>`;
      $("#fc-btns").innerHTML = ""; return;
    }
    const d = state.cardData[cur.id];
    $("#fc-count").textContent = `${queue.length + 1} to go${d ? "" : " · new card"} · from ${stem(cur.file)}`;
    $("#fc-card").innerHTML = `<div class="fc-q">${mdInline(cur.q)}</div>${shown ? `<div class="fc-a"><span class="sr">Answer: </span>${mdInline(cur.a)}</div>` : ""}`;
    $("#fc-btns").innerHTML = !shown ? `<button type="button" class="btn primary" data-fc="show">Show answer <small>(Space)</small></button>`
      : ["Again", "Hard", "Good", "Easy"].map((t, g) => `<button type="button" class="btn${g === 2 ? " primary" : ""}" data-fc="${g}"><b>${g + 1}</b> ${t}<small>${ivlText(schedule(d, g).ivl)}</small></button>`).join("");
    ($("#fc-btns [data-fc='2']") || $("#fc-btns button"))?.focus();
  };
  const next = () => { cur = queue.shift() || null; shown = false; draw(); };
  const grade = g => {
    if (!cur || !shown) return;
    state.cardData[cur.id] = schedule(state.cardData[cur.id], g); saveCards(); done++;
    if (g === 0) queue.push(cur);
    next();
  };
  const dlg = $("#dlg-cards");
  dlg.onclick = e => { const b = e.target.closest("[data-fc]"); if (!b) return; if (b.dataset.fc === "show"){ shown = true; draw(); } else grade(+b.dataset.fc); };
  dlg.onkeydown = e => {
    if (e.target.matches("input, textarea, select")) return;
    if ((e.key === " " || e.key === "Enter") && cur && !shown){ e.preventDefault(); shown = true; draw(); }
    else if (/^[1-4]$/.test(e.key) && shown){ e.preventDefault(); grade(+e.key - 1); }
  };
  $("#fc-anki").onclick = () => exportAnki(pool);
  $("#fc-import").onclick = () => importAnki();
  const keep = $("#fc-keep");
  keep.value = String([.8, .85, .9, .95].includes(+settings.cardRetention) ? +settings.cardRetention : .9);
  keep.onchange = () => { settings.cardRetention = +keep.value; saveSettings(); draw(); };
  dialog("#dlg-cards", () => {}, () => { dlg.onkeydown = null; if (state.view === "notes"){ delete $("#sheet").dataset.key; render(); } });
  next();
}
/* Anki decks in: an .apkg (or .colpkg) export, or Anki's "Notes in Plain Text". Each deck becomes a note of
   "question :: answer" lines in the Anki folder of your notes (the work is done by whet/anki.py). */
function importAnki(){
  const inp = document.createElement("input");
  inp.type = "file"; inp.accept = ".apkg,.colpkg,.txt,.tsv,.csv";
  inp.onchange = async () => {
    const f = inp.files[0]; if (!f) return;
    toast("Importing " + f.name + "…");
    let r;
    try {
      const res = await fetch("/api/anki-import?name=" + encodeURIComponent(f.name), {method:"POST", headers:{"Content-Type":"application/octet-stream"}, body:f});
      r = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(r.error || "Couldn't import that file.");
    } catch (e){ toast(e.message || "Couldn't import that file."); return; }
    await refreshNotes();
    toast(`Imported ${r.cards} card${r.cards === 1 ? "" : "s"} into ${r.notes.length === 1 ? `“${stem(r.notes[0])}”` : `${r.notes.length} notes in the Anki folder`}.` + (r.skipped ? ` ${r.skipped} skipped (no question or answer).` : ""));
    $("#dlg-cards").close(); reviewCards();
  };
  inp.click();
}
function exportAnki(cards){
  if (!cards.length){ toast("No flashcards to export."); return; }
  const clean = s => s.replace(/\t/g, " ").replace(/\n/g, " ");
  const tagOf = f => stem(f).replace(/\s+/g, "_");
  download("Flashcards for Anki.txt", "#separator:tab\n#html:false\n#tags column:3\n" + cards.map(c => `${clean(c.q)}\t${clean(c.a)}\t${tagOf(c.file)}`).join("\n") + "\n", "text/plain;charset=utf-8");
  toast("Saved. In Anki: File > Import, then choose the file.");
}
function cardLineHTML(l){
  const m = l.match(CARD_LINE); if (!m) return null;
  return `<span class="fc-line"><span class="fc-tag" aria-hidden="true">Card</span> ${mdInline(m[1])} <span class="fc-sep" aria-label="answer">→</span> ${mdInline(m[2])}</span>`;
}

/* ================= running code blocks (Preferences > Running code; the work is done by whet/runner.py) ================= */
const RUN_LANGS = new Set(["python", "py", "python3", "java", "lisp", "common-lisp", "commonlisp", "cl", "sbcl", "javascript", "js", "node",
  "nodejs", "c", "cpp", "c++", "cxx", "cc", "bash", "sh", "shell", "zsh", "powershell", "ps1", "pwsh", "ps"]);
const runJobs = new Map();      // block key -> {id, done}
const runOutputs = new Map();   // block key -> its output panel's HTML, so it survives the note being drawn again
const runWrap = key => document.querySelector(`.code-wrap[data-run-key="${key}"]`);
function runStatus(r){
  const t = `${r.seconds < 10 ? r.seconds.toFixed(1) : Math.round(r.seconds)} s`;
  return {running:`Running… ${t}`, finished:`Finished in ${t}`, failed:r.exit === null ? "Didn't run" : `Finished with exit code ${r.exit} (${t})`,
    stopped:`Stopped after ${t}`, timeout:`Stopped: it reached the time limit (${t}). Change the limit in Preferences.`, missing:"Not installed"}[r.status] || r.status;
}
function runPanel(r){
  const parts = r.output.map(o => o.stream === "err" ? `<div class="o-err"><span class="o-tag">error output</span>${esc(o.text)}</div>`
    : o.stream === "info" ? `<div class="o-info">${esc(o.text)}</div>` : `<span class="o-out">${esc(o.text)}</span>`).join("");
  return `<div class="code-out" role="status" aria-live="polite"><div class="code-out-head"><b>Output</b> <span class="code-out-status">${esc(runStatus(r))}</span>`
    + `<button type="button" class="code-out-clear" data-act="run-clear">Clear</button></div><pre class="code-out-text">${parts || (r.done ? "<i>(no output)</i>" : "")}</pre></div>`;
}
function showRun(key, r){
  runOutputs.set(key, runPanel(r));
  const w = runWrap(key); if (!w) return;
  w.querySelector(".code-out")?.remove();
  w.insertAdjacentHTML("beforeend", runOutputs.get(key));
  const b = w.querySelector(".code-run"); if (b) b.textContent = r.done ? "▶ Run" : "■ Stop";
  const pre = w.querySelector(".code-out-text"); if (pre) pre.scrollTop = pre.scrollHeight;
}
async function runCode(wrap){
  const key = wrap.dataset.runKey, job = runJobs.get(key);
  if (job && !job.done){ api("POST", "/api/run", {action:"stop", id:job.id}).catch(() => {}); return; }
  const code = wrap.querySelector("code")?.textContent || "";
  let r;
  try { r = await api("POST", "/api/run", {action:"start", lang:wrap.dataset.runLang, code}); }
  catch (e){ toast(e.message || "Couldn't run it."); return; }
  const me = {id:r.id, done:false}; runJobs.set(key, me);
  showRun(key, r);
  while (!r.done){
    await new Promise(res => setTimeout(res, 250));
    try { r = await api("POST", "/api/run", {action:"poll", id:me.id}); } catch { break; }
    showRun(key, r);
  }
  me.done = true; showRun(key, {...r, done:true});
}
function clearRun(wrap){
  const key = wrap.dataset.runKey; runOutputs.delete(key); wrap.querySelector(".code-out")?.remove();
}

/* ================= notes: version history ================= */
function lineDiff(a, b){
  if (a.length * b.length > 2500000) return null;
  const n = a.length, m = b.length, w = m + 1, L = new Uint16Array((n + 1) * w);
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) L[i * w + j] = a[i] === b[j] ? L[(i + 1) * w + j + 1] + 1 : Math.max(L[(i + 1) * w + j], L[i * w + j + 1]);
  const out = []; let i = 0, j = 0;
  while (i < n && j < m){ if (a[i] === b[j]){ out.push([" ", a[i]]); i++; j++; } else if (L[(i + 1) * w + j] >= L[i * w + j + 1]) out.push(["-", a[i++]]); else out.push(["+", b[j++]]); }
  while (i < n) out.push(["-", a[i++]]); while (j < m) out.push(["+", b[j++]]);
  return out;
}
function diffHTML(oldText, newText){
  const d = lineDiff(oldText.split("\n"), newText.split("\n"));
  if (!d) return `<p>Too long to compare line by line. Use Whole version.</p>`;
  if (!d.some(x => x[0] !== " ")) return `<p class="hist-same">✓ Same as the note now.</p>`;
  let html = "", gap = 0;
  d.forEach((x, k) => {
    const near = d.slice(Math.max(0, k - 2), k + 3).some(y => y[0] !== " ");
    if (x[0] === " " && !near){ gap++; return; }
    if (gap){ html += `<div class="df-gap">… ${gap} line${gap === 1 ? "" : "s"} the same …</div>`; gap = 0; }
    const cls = x[0] === "-" ? "df-old" : x[0] === "+" ? "df-new" : "df-same", sign = x[0] === "-" ? "−" : x[0] === "+" ? "+" : " ";
    html += `<div class="${cls}"><span class="df-sign" aria-hidden="true">${sign}</span><span class="sr">${x[0] === "-" ? "Only in this version: " : x[0] === "+" ? "Only in the note now: " : ""}</span>${esc(x[1]) || " "}</div>`;
  });
  if (gap) html += `<div class="df-gap">… ${gap} line${gap === 1 ? "" : "s"} the same …</div>`;
  return `<p class="df-key"><b>−</b> only in this version (restoring brings it back) · <b>+</b> only in the note now (restoring removes it)</p>` + html;
}
async function openHistory(N){
  await flushNote(N);
  let list = [], sel = null, text = "", whole = false;
  const body = $("#hist-body"), ul = $("#hist-list"), restore = $("#hist-restore");
  const show = async () => {
    restore.disabled = !sel;
    $("#hist-diff").setAttribute("aria-pressed", !whole); $("#hist-whole").setAttribute("aria-pressed", whole);
    if (!sel){ body.innerHTML = `<p>${list.length ? "Choose a version on the left." : "No earlier versions yet. A copy is kept each day you change the note."}</p>`; return; }
    body.innerHTML = whole ? `<div class="note-read">${mdHTML(text)}</div>` : diffHTML(text, N.text);
  };
  ul.onclick = async e => {
    const li = e.target.closest("[data-v]"); if (!li) return;
    sel = li.dataset.v; ul.querySelectorAll("[data-v]").forEach(x => x.setAttribute("aria-selected", x === li));
    body.innerHTML = "<p>Loading…</p>";
    try { text = (await api("GET", `/api/note-version?file=${encodeURIComponent(N.file)}&v=${encodeURIComponent(sel)}`)).text; } catch { body.innerHTML = "<p>Could not load that version.</p>"; return; }
    show();
  };
  $("#hist-diff").onclick = () => { whole = false; show(); };
  $("#hist-whole").onclick = () => { whole = true; show(); };
  restore.onclick = async () => {
    if (!sel || !await confirmBox("Restore this version?", "The note goes back to this version. What it says now is kept in the history first, so you can undo this.", "Restore")) return;
    try {
      const r = await api("POST", "/api/note-restore", {file:N.file, version:sel});
      N.text = r.text; N.mtime = r.mtime; $("#dlg-history").close();
      if (lp.open) lpClose(false);
      delete $("#sheet").dataset.key; render(); toast("Restored. The version it replaced is in the history.");
    } catch { toast("Could not restore that version."); }
  };
  dialog("#dlg-history", () => { $("#hist-title").textContent = `Version history: ${stem(N.file)}`; ul.innerHTML = "<li>Loading…</li>"; body.innerHTML = ""; restore.disabled = true; }, () => {});
  try { list = (await api("GET", "/api/note-history?file=" + encodeURIComponent(N.file))).versions; } catch { list = []; }
  ul.innerHTML = list.map(v => `<li role="option" tabindex="0" data-v="${esc(v.id)}" aria-selected="false"><b>${esc(v.when.length > 10 ? longDate(v.when.slice(0, 10)) + " " + v.when.slice(11) : longDate(v.when))}</b><small>${esc(v.source)}</small></li>`).join("") || "<li>None yet.</li>";
  ul.onkeydown = e => { if ((e.key === "Enter" || e.key === " ") && e.target.dataset.v){ e.preventDefault(); e.target.click(); } };
  show();
}

/* ================= notes: print or save as PDF ================= */
async function printNote(N){
  if (inMacApp()){ api("POST", "/api/open-browser", {path:"/?print=note&file=" + encodeURIComponent(N.file)}).then(() => toast("Opened in your browser to print."), () => toast("Could not open the browser.")); return; }
  await loadLibs();
  $("#print-area").innerHTML = `<article class="note-print"><h1>${esc(stem(N.file))}</h1><div class="note-read">${mdHTML(N.text)}</div></article>`;
  await Promise.all([...$("#print-area").querySelectorAll("img")].map(i => i.decode().catch(() => {})));
  document.body.classList.add("printing");
  setTimeout(() => print(), 50);
}
