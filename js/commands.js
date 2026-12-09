"use strict";
// Commands, keyboard shortcuts, the command palette, find and replace, folding headings.
// One of the page's scripts: they load in order (see index.html) and share one set of names.

/* ================= commands, keyboard shortcuts and the command palette ================= */
const inNote = () => state.view === "notes" && !!curNote();
const inCanvas = () => state.view === "notes" && !!curCanvas();
const ACTIONS = [
  {id:"palette", group:"General", name:"Command palette", key:"Mod+P", run:() => openPalette()},
  {id:"switcher", group:"General", name:"Jump to a note or list", key:"Mod+O", run:() => openSwitcher()},
  {id:"search", group:"General", name:"Search everything", key:"/", run:() => $("#search").focus()},
  {id:"shortcuts", group:"General", name:"Keyboard shortcuts", key:"Mod+/", run:() => openKeys()},
  {id:"guide", group:"General", name:"User guide (how to use Whetnotes)", key:"F1", run:() => openGuide()},
  {id:"sync-setup", group:"App", name:"Set up syncing with Git", key:"", run:() => openGitSetup()},
  {id:"data-folder", group:"App", name:"Choose where your notes are kept", key:"", run:() => chooseDataFolder()},
  {id:"prefs", group:"General", name:"Preferences", key:"Mod+,", run:() => openPrefs()},
  {id:"today", group:"Go to", name:"Today", key:"Alt+1", run:() => openView("today")},
  {id:"calendar", group:"Go to", name:"Calendar", key:"Alt+2", run:() => openView("calendar")},
  {id:"notes", group:"Go to", name:"Notes", key:"Alt+3", run:() => openView("notes")},
  {id:"review", group:"Go to", name:"Weekly review", key:"Alt+4", run:() => openView("review")},
  {id:"archive", group:"Go to", name:"Archive", key:"", run:() => openView("archive")},
  {id:"graph", group:"Go to", name:"Graph of links", key:"Mod+G", run:() => openGraph()},
  {id:"daily", group:"Go to", name:"Today's note", key:"Alt+D", run:() => dailyNote()},
  {id:"newList", group:"Make", name:"New list", key:"Alt+L", run:() => newList()},
  {id:"newListFolder", group:"Make", name:"New folder for lists", key:"", run:() => newListFolder()},
  {id:"newNote", group:"Make", name:"New note", key:"Alt+N", run:() => newNote()},
  {id:"newCanvas", group:"Make", name:"New canvas", key:"", run:() => newCanvas()},
  {id:"newFolder", group:"Make", name:"New folder for notes", key:"", run:() => newFolder(curNote() ? noteFolder(curNote().file) : "")},
  {id:"find", group:"Notes", name:"Find in this note", key:"Mod+F", run:() => openFind(false)},
  {id:"replace", group:"Notes", name:"Find and replace", key:"Mod+H", run:() => openFind(false, true)},
  {id:"findAll", group:"Notes", name:"Find in all notes", key:"Mod+Shift+F", run:() => openFind(true)},
  {id:"toggleRead", group:"Notes", name:"Switch between reading and writing", key:"Mod+E", when:inNote, run:() => toggleRead()},
  {id:"modeLive", group:"Notes", name:"Show the note as Live", key:"", when:inNote, run:() => setNoteMode(curNote(), "live")},
  {id:"modeEdit", group:"Notes", name:"Show the note as Markdown", key:"", when:inNote, run:() => setNoteMode(curNote(), "edit")},
  {id:"modeSplit", group:"Notes", name:"Show the note side by side", key:"", when:inNote, run:() => setNoteMode(curNote(), "split")},
  {id:"foldAll", group:"Notes", name:"Fold all headings", key:"", when:inNote, run:() => foldAll(true)},
  {id:"unfoldAll", group:"Notes", name:"Unfold all headings", key:"", when:inNote, run:() => foldAll(false)},
  {id:"outline", group:"Notes", name:"Outline: jump to a heading", key:"", when:inNote, run:() => outlineMenu($("#note-title"))},
  {id:"star", group:"Notes", name:"Bookmark this note (or remove the bookmark)", key:"", when:inNote, run:() => toggleStar(curNote().file)},
  {id:"history", group:"Notes", name:"Version history of this note", key:"", when:inNote, run:() => openHistory(curNote())},
  {id:"zotero", group:"Notes", name:"Insert a citation from Zotero (Better BibTeX)…", key:"", when:inNote, run:() => zoteroPick()},
  {id:"print", group:"Notes", name:"Print or save as PDF", key:"", when:() => inNote() || state.view === "list" && !!cur(), run:() => inNote() ? printNote(curNote()) : openPrint()},
  {id:"flashcards", group:"Notes", name:"Review flashcards", key:"", run:() => reviewCards()},
  {id:"attach", group:"Notes", name:"Attach a file to this note", key:"", when:inNote, run:() => pickAttachment()},
  {id:"pdfClose", group:"Notes", name:"Close the PDF reader", key:"", when:() => !!state.pdf, run:() => pdfClose()},
  {id:"outlinePanel", group:"Notes", name:"Outline panel (drag headings to move sections)", key:"Mod+Shift+O", when:inNote, run:() => toggleOutline()},
  {id:"addProp", group:"Notes", name:"Add a property", key:"", when:inNote, run:() => addPropertyAsk()},
  {id:"extract", group:"Notes", name:"Move the selected text to a new note", key:"", when:inNote, run:() => extractSelection()},
  {id:"merge", group:"Notes", name:"Merge this note into another…", key:"", when:inNote, run:() => mergeNote()},
  {id:"present", group:"Notes", name:"Present this note as slides", key:"", when:inNote, run:() => startSlides()},
  {id:"record", group:"Notes", name:"Record audio into this note", key:"", when:inNote, run:() => startRecording()},
  {id:"localGraph", group:"Notes", name:"Local graph of this note", key:"", when:inNote, run:() => { prefs.graphLocal = true; savePrefs(); openGraph(); }},
  {id:"random", group:"Go to", name:"Random note", key:"", run:() => randomNote()},
  {id:"unique", group:"Make", name:"New unique note (named by the date and time)", key:"", run:() => uniqueNote()},
  {id:"uniqueFolder", group:"Make", name:"Folder for unique notes…", key:"", run:() => uniqueFolderAsk()},
  {id:"newBase", group:"Make", name:"New base (a table of notes)", key:"", run:() => newBase()},
  {id:"clip", group:"Make", name:"Clip a web page…", key:"", run:() => openClip()},
  {id:"tabClose", group:"Tabs and panes", name:"Close this tab", key:"Alt+W", when:() => state.view === "notes" && (prefs.tabs || []).includes(state.note), run:() => closeTab((prefs.tabs || []).indexOf(state.note))},
  {id:"tabNext", group:"Tabs and panes", name:"Next tab", key:"Mod+Tab", when:() => state.view === "notes", run:() => stepTab(1)},
  {id:"tabPrev", group:"Tabs and panes", name:"Previous tab", key:"Mod+Shift+Tab", when:() => state.view === "notes", run:() => stepTab(-1)},
  {id:"tabNew", group:"Tabs and panes", name:"Open a note in a new tab", key:"", run:() => { openSwitcher(); state.switchNewTab = true; }},
  {id:"paneOpen", group:"Tabs and panes", name:"Show this note in the right pane too", key:"", when:inNote, run:() => p2Open(curNote().file)},
  {id:"paneClose", group:"Tabs and panes", name:"Close the right pane", key:"", when:() => !!prefs.pane2?.file, run:() => p2Close()},
  {id:"window", group:"Tabs and panes", name:"Open this note in its own window", key:"", when:() => inNote() || inCanvas(), run:() => openNoteWindow(state.note)},
  {id:"layoutSave", group:"Tabs and panes", name:"Save this layout…", key:"", run:() => saveLayout()},
  {id:"layoutLoad", group:"Tabs and panes", name:"Load a layout…", key:"", run:() => loadLayout()},
  {id:"layoutDelete", group:"Tabs and panes", name:"Delete a layout…", key:"", run:() => deleteLayout()},
  {id:"bmGroup", group:"Bookmarks", name:"New bookmark group…", key:"", run:() => newBookmarkGroup()},
  {id:"bmSearch", group:"Bookmarks", name:"Bookmark the current search", key:"", when:() => !!state.search, run:() => bmAdd({type:"search", query:searchQ()})},
  {id:"vault", group:"Vaults", name:"Switch vault…", key:"", run:() => { setView("notes"); render(); vaultMenu($("#note-tree .vault-btn") || $("#search")); }},
  {id:"vaultNew", group:"Vaults", name:"New vault…", key:"", run:() => vaultNew()},
  {id:"themeMake", group:"Look", name:"Theme designer (make or change a theme)…", key:"", run:() => openThemeDesigner(customTheme(themeKey()) ? undefined : null)},
  {id:"quit", group:"App", name:"Quit Whetnotes (stop it running)", key:"", when:() => !window.pywebview && !MODE, run:() => quitApp()},
  {id:"themeImport", group:"Look", name:"Import a theme…", key:"", run:() => importTheme()},
  {id:"cvSnap", group:"Canvas", name:"Snap to grid on or off", key:"", when:inCanvas, run:() => cvToggleSnap()},
  {id:"cvFit", group:"Canvas", name:"Fit everything in view", key:"", when:inCanvas, run:() => cvFit()},
  {id:"exportNotes", group:"Export and sync", name:"Export all notes (.zip)", key:"", run:() => exportZip("notes")},
  {id:"exportLists", group:"Export and sync", name:"Export all checklists (.zip)", key:"", run:() => exportZip("lists")},
  {id:"sync", group:"Export and sync", name:"Sync now with Git (save, get the other computer's changes, send)", key:"", run:() => syncNow()},
];
const actionKey = a => prefs.keys && a.id in prefs.keys ? prefs.keys[a.id] : a.key;
const keyLabel = k => k ? k.split("+").map(p => p === "Mod" ? MOD : p === "Alt" && IS_MAC ? "Option" : p).join("+") : "";
function openGuide(){
  if (window.pywebview) api("POST", "/api/open-browser", {path:"/guide"}).then(() => toast("Opened the guide in your browser."), () => toast("Could not open the browser."));
  else window.open("/guide", "_blank");
}
function comboOf(e){
  let k = /^Key[A-Z]$/.test(e.code) ? e.code.slice(3) : /^Digit\d$/.test(e.code) ? e.code.slice(5) : e.key.length === 1 ? e.key.toUpperCase() : e.key;
  if (["Control", "Meta", "Alt", "Shift"].includes(k)) return "";
  const mod = IS_MAC ? e.metaKey : e.ctrlKey, sh = e.shiftKey && (k.length > 1 || /^[A-Z0-9]$/.test(k));
  return [mod && "Mod", e.altKey && "Alt", sh && "Shift", k].filter(Boolean).join("+");
}
function runShortcut(e){
  if (MODE || document.body.classList.contains("mini") || document.querySelector("dialog[open]") || e.defaultPrevented) return false;
  const combo = comboOf(e); if (!combo) return false;
  const typing = e.target.closest?.("input, textarea, select, [contenteditable]");
  if (typing && !/^(Mod|Alt)\+|^F\d/.test(combo)) return false;
  const a = ACTIONS.find(x => actionKey(x) === combo && (!x.when || x.when()));
  if (!a) return false;
  e.preventDefault(); closeMenu(); a.run(); return true;
}
function openPalette(){
  if (MODE || document.body.classList.contains("mini") || document.querySelector("dialog[open]")) return;
  hideHover(); closeMenu();
  const input = $("#pal-input"), listEl = $("#pal-list"); let sel = 0, items = [];
  $("#pal-switch-hint").textContent = `${MOD}+O jumps to a note or list`;
  const all = () => [...ACTIONS.filter(a => a.id !== "palette" && (!a.when || a.when())).map(a => ({kind:a.group, label:a.name, a})),
    ...Object.keys(prefs.layouts || {}).map(n => ({kind:"Layout", label:"Load layout: " + n, a:{run:() => loadLayout(n)}}))];
  const draw = () => {
    const q = input.value.trim();
    items = rank(all(), q).slice(0, 60);
    sel = Math.max(0, Math.min(sel, items.length - 1));
    listEl.innerHTML = items.map((x, i) => `<li role="option" data-i="${i}" aria-selected="${i === sel}"><span>${markIn(esc(x.label), q.toLowerCase())}</span><small>${esc(x.kind)}${actionKey(x.a) ? ` · <kbd>${esc(keyLabel(actionKey(x.a)))}</kbd>` : ""}</small></li>`).join("")
      || `<li class="none" aria-disabled="true">Nothing matches.</li>`;
    listEl.querySelector('[aria-selected="true"]')?.scrollIntoView({block:"nearest"});
  };
  const go = x => { if (!x) return; $("#dlg-palette").close(); setTimeout(() => x.a.run(), 0); };
  input.oninput = () => { sel = 0; draw(); };
  input.onkeydown = e => {
    if ((e.key === "ArrowDown" || e.key === "ArrowUp") && items.length){ e.preventDefault(); sel = (sel + (e.key === "ArrowDown" ? 1 : -1) + items.length) % items.length; draw(); }
    if (e.key === "Enter"){ e.preventDefault(); go(items[sel]); }
  };
  listEl.onclick = e => { const li = e.target.closest("li[data-i]"); if (li) go(items[+li.dataset.i]); };
  dialog("#dlg-palette", () => { input.value = ""; sel = 0; draw(); }, () => {});
  input.focus();
}
function openKeys(){
  if (document.querySelector("dialog[open]")) return;
  let waiting = null;
  const draw = () => {
    let html = `<table class="keys-table"><tbody>`, last = "";
    for (const a of ACTIONS){
      if (a.group !== last){ html += `<tr class="grp"><td colspan="3">${esc(a.group)}</td></tr>`; last = a.group; }
      const k = actionKey(a), clash = k && ACTIONS.some(b => b !== a && actionKey(b) === k);
      html += `<tr><td>${esc(a.name)}</td><td>${waiting === a.id ? "<b>Press the new keys…</b>" : k ? `<kbd>${esc(keyLabel(k))}</kbd>${clash ? " <b>⚠ used twice</b>" : ""}` : "<span>none</span>"}</td>
        <td><button type="button" class="btn small" data-key="${a.id}">${waiting === a.id ? "Cancel" : "Change"}</button></td></tr>`;
    }
    $("#keys-wrap").innerHTML = html + `</tbody></table><p>Fixed: Ctrl+Z undo, Ctrl+D adds the next match as another cursor, Ctrl+Shift+L puts a cursor on every match, Alt+click or Alt+Shift+Up/Down adds a cursor, F11 full screen, Esc closes things, Enter and arrow keys in lists and on the canvas. Plain keys (like /) only work when you are not typing.</p>`.replace(/Ctrl\+/g, MOD + "+");
  };
  $("#keys-wrap").onclick = e => { const b = e.target.closest("[data-key]"); if (!b) return; waiting = waiting === b.dataset.key ? null : b.dataset.key; draw(); };
  const onKey = e => {
    if (!waiting) return;
    e.preventDefault(); e.stopPropagation();
    if (e.key === "Escape"){ waiting = null; draw(); return; }
    prefs.keys ||= {};
    if (e.key === "Backspace" || e.key === "Delete"){ prefs.keys[waiting] = ""; }
    else { const c = comboOf(e); if (!c) return; prefs.keys[waiting] = c; }
    savePrefs(); waiting = null; draw();
  };
  $("#keys-reset").onclick = () => { prefs.keys = {}; savePrefs(); waiting = null; draw(); };
  const d = $("#dlg-keys");
  d.addEventListener("keydown", onKey, true);
  dialog("#dlg-keys", () => draw(), () => d.removeEventListener("keydown", onKey, true));
}
async function syncNow(){
  toast("Syncing…");
  try { const r = await api("POST", "/api/git-commit", {push:true}); toast(r.ok === false ? "Sync: " + r.message : r.message || "Done."); refresh(true); }
  catch { toast("Could not sync."); }
}
function pickAttachment(){
  const N = curNote(); if (N && noteMode(N) === "read") setNoteMode(N, prefs.lastEditMode || "live");
  const inp = document.createElement("input"); inp.type = "file"; inp.multiple = true;
  inp.onchange = () => { const files = [...inp.files]; if (files.length) insertImages(files, $("#lp-edit") || $("#note-text")); };
  inp.click();
}

/* ================= find and replace (Ctrl+F in a note, Ctrl+Shift+F in every note) ================= */
const fb = {i:0, hits:[], src:[], mode:"", timer:0};
const fbOn = id => $(id).getAttribute("aria-pressed") === "true";
function fbRegex(){
  const q = $("#fb-q").value; if (!q) return null;
  let src = reEsc(q);
  if (fbOn("#fb-word")) src = `(?<![\\p{L}\\p{N}_])${src}(?![\\p{L}\\p{N}_])`;
  try { return new RegExp(src, "gu" + (fbOn("#fb-case") ? "" : "i")); } catch { return null; }
}
function openFind(all, replace){
  if (MODE || document.body.classList.contains("mini")) return;
  const bar = $("#findbar");
  if (!all && !(state.view === "notes" && curNote())){ if (state.view === "notes" && curCanvas()){ all = true; } else { $("#search").focus(); $("#search").select(); return; } }
  if (all && state.view !== "notes" && state.notes.length){ setView("notes"); render(); }
  const sel = (document.activeElement?.tagName === "TEXTAREA" ? document.activeElement.value.slice(document.activeElement.selectionStart, document.activeElement.selectionEnd) : String(getSelection() || "")).trim();
  bar.hidden = false;
  $("#fb-all").setAttribute("aria-pressed", String(!!all));
  if (sel && !sel.includes("\n") && sel.length < 120) $("#fb-q").value = sel;
  (replace && $("#fb-q").value ? $("#fb-r") : $("#fb-q")).focus(); if (!replace) $("#fb-q").select();
  fbRun(true);
}
function closeFind(){
  $("#findbar").hidden = true; fbClear();
  const ta = $("#lp-edit") || $("#note-text"); if (ta && state.view === "notes") ta.focus({preventScroll:true});
}
function fbClear(){
  if (window.CSS?.highlights){ CSS.highlights.delete("fb-hit"); CSS.highlights.delete("fb-cur"); }
  document.querySelectorAll("mark.fb-hit").forEach(m => m.replaceWith(...m.childNodes));
  document.querySelectorAll(".fb-mirror").forEach(m => m.remove());
  fb.hits = []; fb.src = [];
}
/* Matches in the note's own text (used for replacing, and for highlighting in Markdown mode). */
function fbSource(N, re){ const out = []; if (!re || !N) return out; for (const m of N.text.matchAll(re)) if (m[0]) out.push({at:m.index, len:m[0].length}); return out; }
function fbRun(keep){
  if ($("#findbar").hidden) return;
  const re = fbRegex(), N = state.view === "notes" ? curNote() : null, mode = N ? noteMode(N) : "";
  const prevI = fb.i;
  fbObserve(false); fbClear();
  fb.src = fbSource(N, re); fb.mode = mode;
  if (re && N){
    if (mode === "edit"){ fb.hits = fb.src.map(h => ({...h, kind:"ta"})); fbMirror(); }
    else fb.hits = fbDomHits(re);
  }
  fb.i = keep ? Math.min(prevI, Math.max(0, fb.hits.length - 1)) : 0;
  fbPaint();
  fbResults(re);
  const n = fb.hits.length;
  $("#fb-count").textContent = !re ? "" : !N ? "" : n ? `${fb.i + 1} of ${n}` : "No matches";
  fbObserve(true);
}
function fbDomHits(re){
  const root = $("#note-read"); if (!root) return [];
  const out = [], walk = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {acceptNode:n => n.parentElement.closest(".katex-mathml, script, style, textarea, .fold-btn, .head-links, .lp-end, .md-empty") ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT});
  for (let t = walk.nextNode(); t; t = walk.nextNode()){
    re.lastIndex = 0;
    for (const m of t.nodeValue.matchAll(re)){ if (!m[0]) continue; const r = document.createRange(); r.setStart(t, m.index); r.setEnd(t, m.index + m[0].length); out.push({kind:"dom", r}); }
  }
  return out;
}
function fbPaint(){
  const cur = fb.hits[fb.i];
  if (fb.mode === "edit"){ fbMirror(); return; }
  const doms = fb.hits.filter(h => h.kind === "dom");
  if (window.CSS?.highlights && window.Highlight){
    CSS.highlights.set("fb-hit", new Highlight(...doms.map(h => h.r)));
    CSS.highlights.set("fb-cur", cur ? new Highlight(cur.r) : new Highlight());
  } else {
    fbObserve(false);
    [...doms].reverse().forEach((h, k) => { try { const m = document.createElement("mark"); m.className = "fb-hit" + (h === cur ? " cur" : ""); h.r.surroundContents(m); } catch {} });
    fbObserve(true);
  }
}
/* In Markdown mode the text box can't colour words, so a see-through copy of it sits on top with the matches marked. */
function fbMirror(){
  document.querySelectorAll(".fb-mirror").forEach(m => m.remove());
  const ta = $("#note-text"), main = $("#main"); if (!ta || !fb.hits.length) return;
  const cs = getComputedStyle(ta), div = document.createElement("div");
  for (const p of ["fontFamily", "fontSize", "fontWeight", "fontStyle", "lineHeight", "letterSpacing", "paddingTop", "paddingRight", "paddingBottom", "paddingLeft",
    "borderTopWidth", "borderRightWidth", "borderBottomWidth", "borderLeftWidth", "borderStyle", "boxSizing", "tabSize", "textIndent", "wordSpacing", "textTransform"]) div.style[p] = cs[p];
  let x = 0, y = 0, el = ta;
  while (el && el !== main){ x += el.offsetLeft; y += el.offsetTop; el = el.offsetParent; }
  Object.assign(div.style, {left:x + "px", top:y + "px", width:ta.offsetWidth + "px", height:ta.offsetHeight + "px"});
  div.className = "fb-mirror"; div.setAttribute("aria-hidden", "true");
  const v = ta.value; let html = "", last = 0;
  fb.hits.forEach((h, k) => { html += esc(v.slice(last, h.at)) + `<mark${k === fb.i ? ' class="cur"' : ""}>${esc(v.slice(h.at, h.at + h.len))}</mark>`; last = h.at + h.len; });
  div.innerHTML = html + esc(v.slice(last)) + "\n";
  main.append(div);
}
function fbGo(d){
  const n = fb.hits.length; if (!n) return;
  fb.i = (fb.i + d + n) % n;
  fbPaint();
  $("#fb-count").textContent = `${fb.i + 1} of ${n}`;
  const h = fb.hits[fb.i], main = $("#main"), mr = main.getBoundingClientRect();
  let top;
  if (h.kind === "dom"){
    let node = h.r.startContainer.parentElement;
    if (node?.closest(".folded-away")){ clearFolds(); fbRun(true); return; }
    const r = h.r.getBoundingClientRect(); top = r.top;
    if (!r.height && node) top = node.getBoundingClientRect().top;
  } else { const ta = $("#note-text"); if (!ta) return; top = caretXY(ta, h.at).y; }
  if (top < mr.top + 60 || top > mr.bottom - 80) main.scrollTop += top - mr.top - mr.height / 3;
}
function fbReplaceText(text, re, rep, only){
  let k = -1;
  return text.replace(re, m => { k++; return only === undefined || k === only ? rep : m; });
}
function fbReplace(all){
  const re = fbRegex(); if (!re) return;
  const rep = $("#fb-r").value;
  if (all && fbOn("#fb-all")){
    const before = new Map(); let count = 0;
    for (const N of state.notes){ const n = fbSource(N, re).length; if (!n) continue; before.set(N, N.text); N.text = fbReplaceText(N.text, re, rep); count += n; queueNoteSave(N); }
    if (lp.open) lpClose(false);
    delete $("#sheet").dataset.key; render(); fbRun(true);
    toast(count ? `Replaced ${count} in ${before.size} note${before.size === 1 ? "" : "s"}.` : "Nothing to replace.", count ? "Undo" : null, () => { for (const [N, t] of before){ N.text = t; queueNoteSave(N); } delete $("#sheet").dataset.key; render(); fbRun(true); });
    return;
  }
  const N = curNote(); if (!N || !fb.src.length) return;
  const old = N.text, idx = Math.min(fb.i, fb.src.length - 1);
  if (lp.open) lpClose(false);
  N.text = fbReplaceText(N.text, re, rep, all ? undefined : idx);
  queueNoteSave(N); delete $("#sheet").dataset.key; render(); fbRun(true);
  if (all) toast(`Replaced ${fb.src.length || "all"}.`, "Undo", () => { N.text = old; queueNoteSave(N); delete $("#sheet").dataset.key; render(); fbRun(true); });
}
function fbResults(re){
  const box = $("#fb-results");
  if (!fbOn("#fb-all") || !re){ box.hidden = true; box.innerHTML = ""; return; }
  let html = "", total = 0, files = 0;
  for (const N of state.notes.slice().sort(byNoteName)){
    const lines = N.text.split("\n"), rows = [];
    lines.forEach((l, i) => { re.lastIndex = 0; const hits = [...l.matchAll(re)].filter(m => m[0]).length; if (hits){ total += hits; if (rows.length < 8) rows.push({i, l}); } });
    if (!rows.length) continue;
    files++;
    if (files > 60) continue;
    html += `<div class="fb-file">${esc(stem(N.file))}${noteFolder(N.file) ? ` <small>(${esc(noteFolder(N.file))})</small>` : ""}</div>` + rows.map(r => {
      const t = r.l.trim().slice(0, 160); re.lastIndex = 0;
      return `<button type="button" data-fb-file="${esc(N.file)}" data-fb-line="${r.i}">${esc(t).replace(new RegExp(re.source, re.flags), m => `<mark>${m}</mark>`)}</button>`;
    }).join("");
  }
  box.innerHTML = html || `<p class="md-empty">No note has that.</p>`;
  box.hidden = false;
  $("#fb-count").textContent = total ? `${total} in ${files} note${files === 1 ? "" : "s"}` : "No matches";
}
function fbOpenResult(file, line){
  const N = curNote(); if (N && N.file !== file) flushNote(N);
  openNote(file);
  setTimeout(() => {
    fbRun(false);
    const T = noteByFile(file); if (!T) return;
    const at = T.text.split("\n").slice(0, line).reduce((n, l) => n + l.length + 1, 0);
    const k = fb.src.findIndex(h => h.at >= at);
    if (k > 0){ fb.i = k - 1; fbGo(1); } else if (k === 0){ fb.i = fb.hits.length - 1; fbGo(1); }
  }, 30);
}
let fbObs = null;
function fbObserve(on){
  if (!fbObs) fbObs = new MutationObserver(() => { clearTimeout(fb.timer); fb.timer = setTimeout(() => { if (!$("#findbar").hidden) fbRun(true); }, 160); });
  if (on && !$("#findbar").hidden) fbObs.observe($("#sheet"), {childList:true, subtree:true}); else fbObs.disconnect();
}
$("#fb-q").addEventListener("input", () => fbRun(false));
$("#fb-q").addEventListener("keydown", e => {
  if (e.key === "Enter"){ e.preventDefault(); if (fbOn("#fb-all") && !curNote()) return; fbGo(e.shiftKey ? -1 : 1); }
  if (e.key === "Escape"){ e.preventDefault(); e.stopPropagation(); closeFind(); }
});
$("#fb-r").addEventListener("keydown", e => {
  if (e.key === "Enter"){ e.preventDefault(); fbReplace(e.ctrlKey || e.metaKey); }
  if (e.key === "Escape"){ e.preventDefault(); e.stopPropagation(); closeFind(); }
});
$("#fb-next").onclick = () => fbGo(1);
$("#fb-prev").onclick = () => fbGo(-1);
$("#fb-close").onclick = closeFind;
$("#fb-one").onclick = () => fbReplace(false);
$("#fb-every").onclick = () => fbReplace(true);
for (const id of ["#fb-case", "#fb-word", "#fb-all"]) $(id).onclick = () => { $(id).setAttribute("aria-pressed", String(!fbOn(id))); fbRun(false); };
$("#fb-results").addEventListener("click", e => { const b = e.target.closest("[data-fb-file]"); if (b) fbOpenResult(b.dataset.fbFile, +b.dataset.fbLine); });
addEventListener("resize", () => { if (!$("#findbar").hidden && fb.mode === "edit") fbMirror(); });

/* ================= folding headings, and links to headings ================= */
function headLinkCounts(N){
  const key = stem(N.file).toLowerCase(), out = new Map();
  for (const M of state.notes) for (const m of M.text.matchAll(/\[\[([^\[\]\n]+)\]\]/g)){
    const l = splitLink(m[1]); if (!l.head || /^page=/.test(l.head) || l.head.startsWith("^")) continue;
    const self = l.name ? l.name.toLowerCase().split("/").pop() === key : M === N;
    if (!self) continue;
    const k = headKey(l.head), v = out.get(k) || {n:0, from:new Set()};
    v.n++; v.from.add(M.file); out.set(k, v);
  }
  return out;
}
function clearFolds(){ const N = curNote(); if (N && prefs.folds?.[N.file]){ delete prefs.folds[N.file]; savePrefs(); applyFolds(); } }
function applyFolds(){
  const N = curNote(), root = $("#note-read"); if (!N || !root || state.view !== "notes") return;
  const folded = new Set(prefs.folds?.[N.file] || []), links = headLinkCounts(N);
  let hideBelow = null;
  for (const el of root.children){
    const h = el.matches(".md-h") ? el : el.querySelector(":scope > .md-h");
    const lvl = h ? +(h.className.match(/md-h(\d)/) || [])[1] : 0;
    if (h && hideBelow !== null && lvl <= hideBelow) hideBelow = null;
    const hide = hideBelow !== null;
    if (el.classList.contains("folded-away") !== hide) el.classList.toggle("folded-away", hide);
    if (!h) continue;
    const key = h.dataset.h, isF = folded.has(key);
    let btn = h.querySelector(":scope > .fold-btn");
    if (!btn){ btn = document.createElement("button"); btn.type = "button"; btn.className = "fold-btn"; btn.dataset.act = "fold"; h.prepend(btn); }
    const label = isF ? "▸" : "▾";
    if (btn.textContent !== label){ btn.textContent = label; }
    btn.setAttribute("aria-expanded", String(!isF)); btn.setAttribute("aria-label", (isF ? "Unfold" : "Fold") + " this heading"); btn.title = isF ? "Show what is under this heading" : "Hide what is under this heading";
    if (h.classList.contains("folded") !== isF) h.classList.toggle("folded", isF);
    const ln = links.get(key), badge = h.querySelector(":scope > .head-links");
    if (ln && !badge){ const b = document.createElement("button"); b.type = "button"; b.className = "head-links"; b.dataset.act = "head-links"; h.append(b); }
    if (ln){ const b = h.querySelector(":scope > .head-links"), t = `← ${ln.n}`; if (b.textContent !== t) b.textContent = t; b.title = `Linked to from ${[...ln.from].map(stem).join(", ")}`; b.setAttribute("aria-label", `${ln.n} link${ln.n === 1 ? "" : "s"} to this heading`); }
    else if (badge) badge.remove();
    if (isF && hideBelow === null) hideBelow = lvl;
  }
}
function toggleFold(btn){
  const N = curNote(), h = btn.closest(".md-h"); if (!N || !h) return;
  prefs.folds ||= {}; const set = new Set(prefs.folds[N.file] || []);
  set.has(h.dataset.h) ? set.delete(h.dataset.h) : set.add(h.dataset.h);
  if (set.size) prefs.folds[N.file] = [...set]; else delete prefs.folds[N.file];
  savePrefs(); applyFolds();
}
function foldAll(on){
  const N = curNote(); if (!N) return;
  prefs.folds ||= {};
  if (on) prefs.folds[N.file] = headingsOf(N.text).map(h => headKey(h.text)); else delete prefs.folds[N.file];
  savePrefs(); applyFolds();
}
new MutationObserver(() => requestAnimationFrame(applyFolds)).observe($("#sheet"), {childList:true, subtree:true});
