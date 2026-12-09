"use strict";
// The native window, the mini note and the page's events.
// One of the page's scripts: they load in order (see index.html) and share one set of names.

/* ================= window (native when opened through pywebview) ================= */
const shell = {
  native:false, maxed:false, full:false,
  call(name, ...args){ const a = window.pywebview?.api; return a && a[name] ? a[name](...args) : Promise.resolve(null); },
};
const ICON_MAX = `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round" aria-hidden="true"><rect x="5" y="5" width="14" height="14" rx="1"/></svg>`;
const ICON_RESTORE = `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round" aria-hidden="true"><rect x="4" y="8" width="12" height="12" rx="1"/><path d="M8 8V4h12v12h-4"/></svg>`;
window.shellState = s => {
  if (!s) return;
  shell.maxed = !!s.maximized; shell.full = !!s.fullscreen;
  document.body.classList.toggle("maxed", shell.maxed);
  document.body.classList.toggle("fulled", shell.full);
  $("#topbar").classList.toggle("pywebview-drag-region", !shell.maxed && !shell.full);
  const m = $("#wb-max"); m.innerHTML = shell.maxed ? ICON_RESTORE : ICON_MAX;
  m.title = m.ariaLabel = shell.maxed ? "Restore" : "Maximise";
  $("#wb-full").classList.toggle("on", shell.full);
  $("#wb-full").title = shell.full ? "Leave full screen (F11)" : "Full screen (F11)";
};
async function shellReady(){
  if (MODE || shell.native || typeof window.pywebview?.api?.state !== "function") return;   // the Mac app has the Mac's own title bar
  shell.native = true; document.body.classList.add("native");
  shellState(await shell.call("state"));
  if (document.body.classList.contains("mini")) shellState(await shell.call("set_mini", true));
}
addEventListener("pywebviewready", shellReady);

async function toggleFullscreen(){
  if (shell.native){ shellState(await shell.call("toggle_fullscreen")); return; }
  try { document.fullscreenElement ? await document.exitFullscreen() : await document.documentElement.requestFullscreen(); } catch {}
}
document.addEventListener("fullscreenchange", () => { if (!shell.native) shellState({fullscreen:!!document.fullscreenElement}); });

window.toggleMini = async function(on){
  on = on ?? !document.body.classList.contains("mini");
  closeMenu();
  if (document.fullscreenElement) try { await document.exitFullscreen(); } catch {}
  document.body.classList.toggle("mini", on);
  if (settings.lastMini !== on){ settings.lastMini = on; saveSettings(false); }
  if (shell.native) shellState(await shell.call("set_mini", on));
  render();
  if (on) $("#mini-add-input").blur();
};

$("#wb-prefs").onclick = openPrefs;
$("#wb-mini").onclick = () => toggleMini(true);
$("#wb-full").onclick = toggleFullscreen;
$("#wb-min").onclick = () => shell.call("minimize");
$("#wb-max").onclick = async () => shellState(await shell.call("toggle_maximize"));
$("#wb-close").onclick = () => shell.call("close");
$("#topbar").addEventListener("dblclick", async e => { if (shell.native && !e.target.closest("button")) shellState(await shell.call("toggle_maximize")); });

/* Folded corner: drag to resize the frameless window. */
$("#grip").addEventListener("pointerdown", e => {
  if (!shell.native || shell.maxed || shell.full) return;
  e.preventDefault();
  const grip = e.currentTarget; grip.setPointerCapture(e.pointerId);
  const sx = e.screenX, sy = e.screenY, w = outerWidth, h = outerHeight;
  let nw = w, nh = h, frame = 0;
  const move = ev => {
    nw = Math.round(w + ev.screenX - sx); nh = Math.round(h + ev.screenY - sy);
    if (!frame) frame = requestAnimationFrame(() => { frame = 0; shell.call("resize", nw, nh); });
  };
  const up = () => { grip.removeEventListener("pointermove", move); grip.removeEventListener("pointerup", up); grip.removeEventListener("pointercancel", up); };
  grip.addEventListener("pointermove", move); grip.addEventListener("pointerup", up); grip.addEventListener("pointercancel", up);
});

/* ================= mini note ================= */
function miniList(){ return settings.miniSource !== "today" ? listByFile(settings.miniSource) || null : null; }
function miniTarget(){ return miniList() || cur() || state.lists[0] || null; }
function renderMini(){
  const L = miniList(), today = todayIso();
  let rows;
  if (L){
    rows = [];
    for (const s of L.doc.sections) for (const e of itemsOf(s)) if (!e.skip && (!e.checked || e.doneOn === today)) rows.push({L, s, e});
  } else rows = todayItems();
  const left = rows.filter(r => !r.e.checked).length;
  $("#mini-src").innerHTML = `${esc(L ? L.doc.title : "Today")} <span aria-hidden="true">▾</span>`;
  $("#mini-count").textContent = rows.length ? (left ? `${left} left` : "All done") : "";
  $("#mini-date").textContent = new Date().toLocaleDateString("en-GB", {weekday:"short", day:"numeric", month:"short"});
  let html = "", lastSec = null;
  for (const {L: from, s, e} of rows){
    if (L && s !== lastSec && s.title){ html += `<li class="mh">${esc(s.title)}</li>`; lastSec = s; }
    html += `<li class="m-item${e.checked ? " checked" : ""}${state.just === e.id ? " just" : ""}" data-id="${e.id}" data-file="${esc(from.file)}">
      <button class="mbox" role="checkbox" aria-checked="${e.checked}" aria-label="${esc(e.text)}">${e.checked ? TICK : ""}</button>
      <span class="mtext" title="Double-click to open in the full view. Right-click to snooze.">${fmt(e.text, e.checked)}</span></li>`;
  }
  $("#mini-list").innerHTML = html || `<li class="mempty">${L ? "Nothing left on this list." : "Nothing due this week and nothing pinned."}<br>Add something below.</li>`;
  const target = miniTarget();
  const input = $("#mini-add-input");
  input.disabled = !target;
  input.placeholder = !target ? "Make a list first" : L ? "+ Add an item" : "+ Add to Today";
  input.title = target ? `Goes into “${target.doc.title}”${L ? "" : ", pinned to Today"}` : "";
  state.just = null;
}
$("#mini-list").addEventListener("click", e => {
  const box = e.target.closest(".mbox"); if (!box) return;
  const li = box.closest(".m-item"); const L = listByFile(li.dataset.file);
  if (L){ const f = findEntry(L.doc, li.dataset.id); if (f && !f.e.checked) state.just = li.dataset.id; toggle(li.dataset.id, L); }
});
$("#mini-list").addEventListener("dblclick", async e => {
  const li = e.target.closest(".m-item"); if (!li) return;
  const L = listByFile(li.dataset.file), id = li.dataset.id;
  await toggleMini(false); if (L) jumpTo(L, id);
});
$("#mini-list").addEventListener("contextmenu", e => {
  const li = e.target.closest(".m-item"); if (!li) return;
  e.preventDefault();
  const L = listByFile(li.dataset.file), id = li.dataset.id, f = L && findEntry(L.doc, id); if (!f) return;
  openMenu(li.querySelector(".mtext"), [
    ...(f.e.checked ? [] : [{label:"Snooze 1 hour", run:() => snooze(L, id, "1h")}, {label:"Snooze to tomorrow", run:() => snooze(L, id, "tomorrow")}, {label:"Snooze to next week", run:() => snooze(L, id, "nextweek")}, "-"]),
    {label:"Open in the full view", run:async () => { await toggleMini(false); jumpTo(L, id); }},
  ]);
});
$("#mini-add").addEventListener("submit", e => {
  e.preventDefault();
  const input = $("#mini-add-input"), text = natural(oneLine(input.value)), L = miniTarget();
  if (!text || !L) return;
  const pin = !miniList();
  mutate(d => {
    let s = d.sections[0];
    if (!s){ s = newSection("To do"); d.sections.push(s); }
    const item = newItem(text); item.pin = pin; s.entries.push(item);
  }, L);
  input.value = "";
});
$("#mini-src").onclick = e => openMenu(e.currentTarget, [
  {label:"Show on the note"},
  {label:(settings.miniSource === "today" ? "✓ " : "") + "Today", run:() => { settings.miniSource = "today"; saveSettings(false); renderMini(); }},
  ...state.lists.slice().sort((a, b) => a.doc.title.localeCompare(b.doc.title)).map(L => ({
    label:(settings.miniSource === L.file ? "✓ " : "") + L.doc.title,
    run:() => { settings.miniSource = L.file; saveSettings(false); renderMini(); }})),
]);
$("#mini-full").onclick = () => toggleMini(false);
$("#mini-close").onclick = () => shell.call("close");

/* ================= events ================= */
let listDrag = null;
$("#cards").addEventListener("dragstart", e => {
  const c = e.target.closest?.(".card[data-file]"); if (!c){ e.preventDefault(); return; }
  const L = listByFile(c.dataset.file); if (!L){ e.preventDefault(); return; }
  listDrag = L.file; e.dataTransfer.effectAllowed = "copyMove";
  e.dataTransfer.setData("text/plain", `![[${L.doc.title}]]`);
});
$("#cards").addEventListener("dragover", e => {
  if (!listDrag) return;
  const g = e.target.closest(".grp"); clearDrop();
  if (g){ e.preventDefault(); g.classList.add("drop-into"); }
});
$("#cards").addEventListener("drop", e => {
  if (!listDrag) return;
  const g = e.target.closest(".grp"), L = listByFile(listDrag); clearDrop(); listDrag = null;
  if (!g || !L) return;
  e.preventDefault();
  const folder = g.dataset.listFolder || "";
  if (folder !== noteFolder(L.file)) moveList(L, folder);
});
addEventListener("dragend", () => { listDrag = null; clearDrop(); });
$("#cards").addEventListener("click", e => {
  const g = e.target.closest(".grp");
  if (g && e.target.closest(".grp-menu")){ listFolderMenu(g, g.dataset.listFolder); return; }
  if (g){ prefs.groups[g.dataset.group] = !prefs.groups[g.dataset.group]; savePrefs(); renderSide(); return; }
  const c = e.target.closest(".card"); if (!c) return;
  if (c.dataset.view === "archive") loadArchive().then(render);
  if (c.dataset.view) setView(c.dataset.view); else setView("list", c.dataset.file);
  render(); $("#main").scrollTop = 0;
});
$("#new-btn").onclick = () => newList();
$("#pdf-close").onclick = pdfClose;
$("#pdf-go").onclick = () => state.pdf && pdfOpen(state.pdf.name, $("#pdf-page").value);
$("#pdf-page").addEventListener("keydown", e => { if (e.key === "Enter"){ e.preventDefault(); $("#pdf-go").click(); } });
$("#pdf-ext").onclick = () => state.pdf && api("POST", "/api/open-attachment", {name:state.pdf.name}).catch(() => toast("Could not open it."));
$("#pdf-link").onclick = () => {
  if (!state.pdf) return;
  const p = Math.max(1, +$("#pdf-page").value || 1);
  if (insertIntoNote(`[[${state.pdf.name}#page=${p}]]`)) toast(`Linked page ${p}. Clicking the link opens the PDF at that page.`);
};
$("#pdf-grip").addEventListener("pointerdown", e => {
  e.preventDefault(); const pane = $("#pdf-pane"), x0 = e.clientX, w0 = pane.getBoundingClientRect().width;
  $("#pdf-frame").style.pointerEvents = "none";
  const mv = ev => { const w = Math.max(320, Math.min(innerWidth * .75, w0 + x0 - ev.clientX)); pane.style.setProperty("--pdfw", w + "px"); prefs.pdfWidth = Math.round(w); };
  const up = () => { removeEventListener("pointermove", mv); removeEventListener("pointerup", up); $("#pdf-frame").style.pointerEvents = ""; savePrefs(); };
  addEventListener("pointermove", mv); addEventListener("pointerup", up);
});
$("#import-btn").onclick = () => $("#file-input").click();
$("#file-input").onchange = e => { importFiles([...e.target.files]); e.target.value = ""; };
$("#folder-btn").onclick = openFolder;
$("#add-md-btn").onclick = openImport;
$("#more-btn").onclick = e => moreMenu(e.currentTarget);
$("#import-file-btn").onclick = () => $("#import-file").click();
$("#import-file").onchange = async e => { const f = e.target.files[0]; if (f) $("#import-text").value = await f.text(); e.target.value = ""; };
$("#hide-btn").onclick = () => { const L = cur(); prefs.hide[L.file] = !prefs.hide[L.file]; savePrefs(); render(); };
$("#due-btn").onclick = () => { state.dueOnly = !state.dueOnly; render(); };
$("#collapse-btn").onclick = () => { const L = cur(); prefs.collapsed[L.file] = L.doc.sections.map(collapseKey); savePrefs(); render(); };
$("#expand-btn").onclick = () => { const L = cur(); prefs.collapsed[L.file] = []; savePrefs(); render(); };
$("#search").addEventListener("input", e => { state.searchRaw = e.target.value; state.search = e.target.value.trim().toLowerCase(); render(); });

document.addEventListener("click", e => {
  const tag = e.target.closest(".tag");
  if (tag && !e.target.closest("[contenteditable], #mini")){
    e.preventDefault();
    const t = tag.dataset.tag;
    if (state.view === "notes" || state.view === "graph" || tag.closest("#hover-pop")){ hideHover(); $("#search").value = "#" + t; state.search = "#" + t; goSearch(); return; }
    state.tags.has(t) ? state.tags.delete(t) : state.tags.add(t); render(); return;
  }
  if (e.target.id === "clear-tags"){ state.tags.clear(); render(); }
  const wl = e.target.closest(".wlink");
  if (wl && !e.target.closest("[contenteditable]")){ e.preventDefault(); openLink(wl.dataset.link, e); }
});
$("#search").addEventListener("keydown", e => { if (e.key === "Enter" && state.search){ e.preventDefault(); goSearch(); } });
$("#search-all").onclick = () => goSearch();
async function goSearch(){ await loadArchive(); setView("search", null, true); render(); $("#main").scrollTop = 0; }
$("#tpl-folder").onclick = () => api("POST", "/api/open-folder", {kind:"templates"}).catch(() => toast("Could not open the folder."));
$("#terms-folder").onclick = () => api("POST", "/api/open-folder", {kind:"calendars"}).catch(() => toast("Could not open the folder."));
$("#feed-copy").onclick = async () => { try { await navigator.clipboard.writeText($("#feed-url").value); $("#feed-copy").textContent = "✓ Copied"; } catch { $("#feed-url").select(); document.execCommand("copy"); $("#feed-copy").textContent = "✓ Copied"; } };
$("#feed-download").onclick = async () => { try { const t = await (await fetch("/calendar.ics")).text(); download("Whetnotes.ics", t, "text/calendar;charset=utf-8"); } catch { toast("Could not make the file."); } };
$("#date-input").addEventListener("input", () => { const d = $("#date-input").value, evs = validIso(d) ? eventsOn(d) : []; $("#date-warn").textContent = evs.length ? "⚠ That day is in: " + evs.map(e => e.title).join(", ") : ""; });

$("#sheet").addEventListener("click", e => {
  if (e.target.closest("a, .tag, .wlink, [contenteditable], .note-editor")) return;
  const go = e.target.closest("[data-open-note], [data-open-list], [data-open-item], [data-open-archive], [data-arch-show], [data-arch-restore], [data-arch-delete], button.md-box");
  if (go){
    const ds = go.dataset;
    if (go.classList.contains("md-box") && ds.listFile){
      const L = listByFile(ds.listFile); if (!L) return;
      delete $("#sheet").dataset.key; const y = $("#main").scrollTop;
      toggle(ds.listId, L); $("#main").scrollTop = y; if (cv.C) cvDraw(); return;
    }
    if (go.classList.contains("md-box")){ if (go.closest(".cv-node")) return; toggleNoteLine(+ds.line); return; }
    if (ds.openNote){ const N = curNote(); if (N) flushNote(N); openNote(ds.openNote); return; }
    if (ds.openList){ setView("list", ds.openList); render(); $("#main").scrollTop = 0; return; }
    if (ds.openItem){ const [file, id] = ds.openItem.split("|"); const L = listByFile(file); if (L) jumpTo(L, id); return; }
    if (ds.openArchive){ setView("archive"); state.openArch.add(ds.openArchive); render(); return; }
    if (ds.archShow){ state.openArch.has(ds.archShow) ? state.openArch.delete(ds.archShow) : state.openArch.add(ds.archShow); render(); return; }
    if (ds.archRestore){ restoreArchived(ds.archRestore); return; }
    if (ds.archDelete){
      confirmBox("Delete this archived list?", "It goes to checklists\\_archive\\_bin, so it can be got back from File Explorer.", "Delete").then(async ok => {
        if (!ok) return;
        try { await api("POST", "/api/delete", {kind:"archive", file:ds.archDelete}); } catch { toast("Could not delete it."); return; }
        await loadArchive(); render();
      });
      return;
    }
  }
  if (cv.justDragged && e.target.closest("#cv-wrap")) return;
  const tab = e.target.closest(".ntab[data-note], .tn[data-note]");
  if (tab && (e.ctrlKey || e.metaKey) && !tab.classList.contains("ntab")){ openInNewTab(tab.dataset.note); return; }
  if (tab){ const N = curNote() || curCanvas(); if (N) flushNote(N); if (lp.open) lpClose(false); state.note = prefs.note = tab.dataset.note; savePrefs(); render(); return; }
  const blk = e.target.closest(".lp-block");
  if (blk && !e.target.closest("[data-act], button, summary, a, input, select, .base-block, .query-block") && getSelection().isCollapsed){ lpClickBlock(blk, e); return; }
  const act = e.target.closest("[data-act]");
  if (!act){ if (e.target.closest("#title")) editTitle(); else if (e.target.closest("#note-title")) editNoteTitle(); return; }
  const li = act.closest(".item");
  const L = li ? listByFile(li.dataset.file) : cur();
  const id = li?.dataset.id, sid = act.closest(".sec")?.dataset.sid;
  switch (act.dataset.act){
    case "check": toggle(id, L); break;
    case "edit": startEdit(id); break;
    case "jump": case "open-list": jumpTo(L, id); break;
    case "item-menu": itemMenu(act, L, id); break;
    case "note-toggle": state.openNotes.has(id) ? state.openNotes.delete(id) : state.openNotes.add(id); render(); break;
    case "note-edit": startNote(L, id); break;
    case "add-item": addItem(sid); break;
    case "add-section": addSection(); break;
    case "sec-menu": sectionMenu(act, sid); break;
    case "new": newList(); break;
    case "new-note": newNote(); break;
    case "new-folder": newFolder(curNote() ? noteFolder(curNote().file) : ""); break;
    case "folder-menu": folderMenu(act); break;
    case "folder-toggle": {
      const p = act.closest(".tf").dataset.folder, closed = new Set(prefs.closedFolders || []);
      closed.has(p) ? closed.delete(p) : closed.add(p); prefs.closedFolders = [...closed]; savePrefs(); render(); break;
    }
    case "lp-end": lpEnd(); break;
    case "fold": toggleFold(act); break;
    case "head-links": { const m = $("#head-mentions"); if (m){ m.open = true; m.scrollIntoView({block:"center"}); } break; }
    case "pdf-open": pdfOpen(act.dataset.file); break;
    case "att-open": openAttachment(act.dataset.file); break;
    case "att-reveal": revealAttachment(act.dataset.file); break;
    case "note-star": toggleStar(curNote().file); break;
    case "cv-star": toggleStar(curCanvas().file); break;
    case "new-canvas": newCanvas(); break;
    case "flashcards": reviewCards(); break;
    case "tag-filter": { const t = "#" + act.dataset.tag; state.search = state.search === t ? "" : t; $("#search").value = state.search; render(); break; }
    case "tag-clear": state.search = ""; $("#search").value = ""; render(); break;
    case "tags-toggle": prefs.tagsOpen = !act.closest("details").open; savePrefs(); break;
    case "cv-add": cvAdd(act.dataset.kind); break;
    case "cv-zoom": { const w = $("#cv-wrap"); cvZoomAt(w.clientWidth / 2, w.clientHeight / 2, +act.dataset.z); break; }
    case "cv-fit": cvFit(); break;
    case "cv-snap": cvToggleSnap(); break;
    case "cv-group": cvGroupPicked(); break;
    case "cv-open": { const C = curCanvas(); if (C) flushNote(C); openNote(act.dataset.file); break; }
    case "cv-menu": canvasMenu(act); break;
    case "cv-colour": case "cv-del": case "cv-edit": case "cv-label": case "cv-arrows": cvBarAct(act.dataset.act, act); break;
    case "note-mode": toggleRead(); break;
    case "note-view": setNoteMode(curNote(), act.dataset.mode); break;
    case "note-outline": toggleOutline(); break;
    case "daily-note": dailyNote(); break;
    case "graph": openGraph(); break;
    case "graph-back": setView("notes"); render(); $("#main").scrollTop = 0; break;
    case "link-mention": linkMention(act.dataset.file, +act.dataset.line); break;
    case "run-code": runCode(act.closest(".code-wrap")); break;
    case "run-clear": clearRun(act.closest(".code-wrap")); break;
    case "copy-code": {
      const code = act.closest(".code-wrap")?.querySelector("code")?.textContent || "";
      navigator.clipboard.writeText(code).then(() => { act.textContent = "✓ Copied"; setTimeout(() => act.isConnected && (act.textContent = "Copy"), 1500); }, () => toast("Could not copy."));
      break;
    }
    case "cal-mode": prefs.calMode = act.dataset.mode; savePrefs(); if (prefs.calMode === "week") state.calMonth = (state.calDay || todayIso()).slice(0, 7); render(); break;
    case "terms": openTerms(); break;
    case "outlook": openOutlook(); break;
    case "rev-prev": state.revWeek = addDays(state.revWeek || mondayIso(), -7); render(); break;
    case "rev-next": state.revWeek = addDays(state.revWeek || mondayIso(), 7); render(); break;
    case "rev-this": state.revWeek = mondayIso(); render(); break;
    case "rev-export": exportReview(); break;
    case "note-menu": noteMenu(act); break;
    case "cal-prev": calMove(-1); break;
    case "cal-next": calMove(1); break;
    case "cal-this": state.calMonth = todayIso().slice(0, 7); state.calDay = todayIso(); render(); break;
    case "cal-day": state.calDay = act.closest(".cal-day").dataset.day; render(); break;
    case "cal-open": {
      state.calDay = act.closest(".cal-day").dataset.day; render();
      const row = document.querySelector(`.cal-agenda .item[data-id="${act.dataset.id}"]`);
      if (row){ row.scrollIntoView({block:"center"}); row.classList.add("flash"); }
      break;
    }
    case "import": $("#file-input").click(); break;
    case "toggle-sec": {
      const s = L.doc.sections.find(x => x.id === sid);
      const on = !isCollapsed(L, s); setCollapsed(L, s, on);
      const el = act.closest(".sec"); el.classList.toggle("collapsed", on); act.setAttribute("aria-expanded", !on);
      break;
    }
  }
});
$("#sheet").addEventListener("submit", e => { if (e.target.id === "cal-add"){ e.preventDefault(); calAdd(); } });
$("#sheet").addEventListener("input", e => {
  if (e.target.id === "cv-edit"){ cvEditInput(e.target); acCheck(e.target); return; }
  if (e.target.id === "lp-edit"){ lpInput(e.target); acCheck(e.target); return; }
  if (e.target.id !== "note-text") return;
  const N = curNote(); if (!N) return;
  N.text = e.target.value; queueNoteSave(N); autosize(e.target); noteMeta(N);
  if (!$("#findbar").hidden){ clearTimeout(fb.timer); fb.timer = setTimeout(() => fbRun(true), 200); }
  if (noteMode(N) === "split") queuePreview();
  acCheck(e.target);
});
$("#sheet").addEventListener("change", e => {
  if (e.target.id === "graph-lists"){ prefs.graphLists = e.target.checked; savePrefs(); render(); }
  if (e.target.id === "graph-orphans"){ prefs.graphOrphans = e.target.checked; savePrefs(); render(); }
});
$("#sheet").addEventListener("paste", e => {
  if (e.target.id !== "note-text" && e.target.id !== "lp-edit") return;
  const files = [...(e.clipboardData?.files || [])].filter(f => /^image\//.test(f.type) || isAttachment(f.name));
  if (files.length){ e.preventDefault(); insertImages(files, e.target); return; }
  const ta = e.target, t = (e.clipboardData?.getData("text/plain") || "").trim(), sel = ta.value.slice(ta.selectionStart, ta.selectionEnd);
  if (sel.trim() && !sel.includes("\n") && /^(https?:\/\/|mailto:)\S+$/i.test(t) && !/^\s*(https?:\/\/|\[)/i.test(sel) && !mc.extra.length){ e.preventDefault(); document.execCommand("insertText", false, `[${sel}](${t})`); }
});
$("#sheet").addEventListener("focusout", e => {
  if (e.target.id === "note-text") setTimeout(() => { if (document.activeElement !== e.target) acClose(); }, 100);
  // leaving a block in live preview shows it formatted again (unless another block has opened meanwhile)
  if (e.target.id === "lp-edit") setTimeout(() => { if (document.activeElement !== e.target && $("#lp-edit") === e.target && document.hasFocus()) lpClose(true); }, 150);
  if (e.target.id === "cv-edit") setTimeout(() => { if (document.activeElement !== e.target && document.hasFocus() && cv.editing) cvEndEdit(); }, 120);
});
$("#sheet").addEventListener("pointerup", e => { if (["note-text", "lp-edit", "cv-edit"].includes(e.target.id) && ac.open) acCheck(e.target); });
$("#sheet").addEventListener("pointerdown", e => { if (e.target.closest("#cv-wrap")) cvDown(e); });
$("#sheet").addEventListener("focusin", e => { if (e.target.classList?.contains("cv-node") && cv.C && cv.sel?.id !== e.target.dataset.id){ cv.sel = {kind:"node", id:e.target.dataset.id}; cvSelClasses(); } });
$("#ac").addEventListener("pointerdown", e => { e.preventDefault(); const r = e.target.closest(".ac-row"); if (r){ ac.sel = +r.dataset.i; acAccept(); } });
const hoverPop = $("#hover-pop");
document.addEventListener("mouseover", e => {
  const wl = e.target.closest?.(".wlink");
  if (!wl || MODE || wl.closest("#hover-pop") || !wl.closest("#sheet")) return;
  clearTimeout(hoverTimer); hoverTimer = setTimeout(() => showHover(wl), 450);
});
document.addEventListener("mouseout", e => { if (e.target.closest?.(".wlink") && !e.target.closest("#hover-pop")){ clearTimeout(hoverTimer); hoverTimer = setTimeout(hideHover, 300); } });
hoverPop.addEventListener("mouseenter", () => clearTimeout(hoverTimer));
hoverPop.addEventListener("mouseleave", () => { hoverTimer = setTimeout(hideHover, 200); });
$("#main").addEventListener("scroll", () => { if (!hoverPop.hidden) hideHover(); if (ac.open) acClose(); }, {passive:true});
$("#sheet").addEventListener("keydown", e => {
  if (e.target.id === "note-text"){ noteKeys(e, e.target); return; }
  if (e.target.id === "lp-edit"){ lpKeys(e, e.target); return; }
  if (e.target.id === "cv-edit"){ if (e.key === "Escape" && !ac.open){ e.preventDefault(); e.stopPropagation(); e.target.blur(); return; } noteKeys(e, e.target); return; }
  if (e.target.closest?.("#cv-wrap") && !e.target.closest(".cv-bar, button, a, summary")){ cvKeys(e); return; }
  if (e.target.classList?.contains("lp-block") && e.key === "Enter"){ e.preventDefault(); lpClickBlock(e.target, null); return; }
  if (e.target.matches?.(".sec-toggle[data-act]") && (e.key === "Enter" || e.key === " ")){ e.preventDefault(); e.target.click(); }
});
$("#sheet").addEventListener("dblclick", e => {
  if (e.target.closest("#cv-wrap")){ cvDbl(e); return; } const t = e.target.closest(".tape[data-sid]"); if (t && !t.isContentEditable && state.view === "list"){ e.preventDefault(); editSectionTitle(t.dataset.sid); } });

/* drag and drop to reorder */
let drag = null;
const sheetEl = $("#sheet");
let calDrag = null, noteDrag = null;
const dropFolder = el => el.closest(".tf") || el.closest(".tf-kids")?.previousElementSibling || el.closest(".tree-root");
sheetEl.addEventListener("dragstart", e => {
  const tn = e.target.closest?.(".tn[data-note]");
  if (tn){ noteDrag = tn.dataset.note; tn.classList.add("dragging"); e.dataTransfer.effectAllowed = "move"; e.dataTransfer.setData("text/plain", tn.textContent); return; }
  const chip = e.target.closest?.(".cal-chip");
  if (chip){ calDrag = {file:chip.dataset.file, id:chip.dataset.id}; e.dataTransfer.effectAllowed = "move"; e.dataTransfer.setData("text/plain", chip.textContent); return; }
  const li = e.target.closest?.(".item"); if (!li || editingNow() || state.view !== "list"){ e.preventDefault(); return; }
  drag = li.dataset.id; li.classList.add("dragging");
  e.dataTransfer.effectAllowed = "move"; e.dataTransfer.setData("text/plain", li.querySelector(".text").textContent);
});
function clearDrop(){ document.querySelectorAll(".drop-before,.drop-after,.drop-into").forEach(x => x.classList.remove("drop-before", "drop-after", "drop-into")); }
sheetEl.addEventListener("dragover", e => {
  if (listDrag){
    clearDrop();
    if (e.target.closest("textarea")) return;               // the text box takes ![[List]] itself
    const r = e.target.closest("#cv-wrap") || (curNote() && e.target.closest("#note-read"));
    if (r){ e.preventDefault(); if (r.id === "note-read") r.classList.add("drop-into"); }
    return;
  }
  if (noteDrag && e.target.closest("#cv-wrap")){ clearDrop(); if (noteDrag.endsWith(".md")) e.preventDefault(); return; }
  if (noteDrag){ const f = dropFolder(e.target); clearDrop(); if (f){ e.preventDefault(); f.classList.add("drop-into"); } return; }
  if (calDrag){ const day = e.target.closest(".cal-day"); clearDrop(); if (day){ e.preventDefault(); day.classList.add("drop-into"); } return; }
  if (!drag) return;
  const li = e.target.closest(".item"), head = e.target.closest(".sec-head, .add");
  if (!li && !head) return;
  e.preventDefault(); clearDrop();
  if (li){ const r = li.getBoundingClientRect(); li.classList.add(e.clientY < r.top + r.height / 2 ? "drop-before" : "drop-after"); }
  else head.closest(".sec")?.querySelector(".sec-head")?.classList.add("drop-into");
});
sheetEl.addEventListener("drop", e => {
  if (listDrag){
    const L = listByFile(listDrag); listDrag = null; clearDrop();
    if (!L || e.target.closest("textarea")) return;
    if (e.target.closest("#cv-wrap") && cv.C){ e.preventDefault(); const p = cvPoint(e); cvAddNode({type:"text", text:`![[${L.doc.title}]]`, x:p.x - 180, y:p.y - 40, width:360, height:320}); return; }
    if (curNote() && e.target.closest("#note-read")){ e.preventDefault(); insertIntoNote(`![[${L.doc.title}]]`); toast(`Put “${L.doc.title}” in the note. Its boxes can be ticked here.`); }
    return;
  }
  if (noteDrag && e.target.closest("#cv-wrap") && cv.C){
    e.preventDefault(); clearDrop();
    const p = cvPoint(e), file = noteDrag; noteDrag = null;
    if (file.endsWith(".md")) cvAddNode({type:"file", file, x:p.x - 200, y:p.y - 30, width:400, height:400});
    return;
  }
  if (noteDrag){
    e.preventDefault(); clearDrop();
    const f = dropFolder(e.target), file = noteDrag; noteDrag = null;
    if (f) moveNote(file, f.dataset.folder || "");
    return;
  }
  if (calDrag){
    e.preventDefault(); clearDrop();
    const day = e.target.closest(".cal-day")?.dataset.day, L = listByFile(calDrag.file), f = L && findEntry(L.doc, calDrag.id);
    calDrag = null;
    if (day && f && dueOf(f.e.text) !== day){ state.calDay = day; mutate(() => f.e.text = withDue(f.e.text, day, timeOf(f.e.text)), L); toast(`Moved to ${longDate(day)}.`, "Undo", undo); }
    return;
  }
  if (!drag) return; e.preventDefault();
  const li = e.target.closest(".item"), sec = e.target.closest(".sec");
  const before = li?.classList.contains("drop-before");
  const target = li?.dataset.id, sid = sec?.dataset.sid, from = drag;
  clearDrop(); drag = null;
  if (!sid || target === from){ render(); return; }
  mutate(doc => {
    const f = findEntry(doc, from); if (!f) return;
    const end = blockEnd(f.s.entries, f.i);
    const block = f.s.entries.slice(f.i, end);
    if (target && block.some(b => b.id === target)) return;     // can't drop into itself
    f.s.entries.splice(f.i, block.length);
    const s = doc.sections.find(x => x.id === sid);
    let at = s.entries.length, indent = 0;
    if (target){
      const t = s.entries.findIndex(x => x.id === target);
      const te = s.entries[t];
      at = before ? t : (te.type === "item" ? blockEnd(s.entries, t) : t + 1);
      indent = te.type === "item" ? te.indent : 0;
    }
    const delta = indent - block[0].indent;
    block.forEach(b => b.indent = Math.max(0, b.indent + delta));
    s.entries.splice(at, 0, ...block);
    if (isCollapsed(cur(), s)) setCollapsed(cur(), s, false);
  });
});
sheetEl.addEventListener("dragend", () => { clearDrop(); drag = null; calDrag = null; noteDrag = null; document.querySelectorAll(".dragging").forEach(x => x.classList.remove("dragging")); });

/* dropping .md files from Explorer */
let dragDepth = 0;
const hasFiles = e => [...(e.dataTransfer?.types || [])].includes("Files");
addEventListener("dragenter", e => {
  if (!hasFiles(e)) return;
  dragDepth++;
  $("#dropzone div").textContent = state.view === "notes" ? "Drop .md files to add them as notes (onto a folder to put them there), or pictures, PDFs, Office files, audio and video to put them in the note" : state.view === "list" ? "Drop .md files to add them as checklists, or drop a file onto an item to attach it" : "Drop .md files to add them as checklists";
  $("#dropzone").classList.add("show");
});
addEventListener("dragleave", e => { if (hasFiles(e) && --dragDepth <= 0){ dragDepth = 0; $("#dropzone").classList.remove("show"); } });
const hasLink = e => !hasFiles(e) && [...(e.dataTransfer?.types || [])].includes("text/uri-list");
addEventListener("dragover", e => { if (hasFiles(e) || hasLink(e) && state.view === "notes" && !e.target.closest?.("textarea, input, #cv-wrap")) e.preventDefault(); });
addEventListener("drop", e => {
  if (!hasFiles(e)){
    if (!hasLink(e) || state.view !== "notes" || e.target.closest?.("textarea, input, #cv-wrap") || document.querySelector("dialog[open]")) return;
    const url = (e.dataTransfer.getData("text/uri-list") || "").split(/\r?\n/).find(l => /^https?:\/\//i.test(l.trim()));
    if (url){ e.preventDefault(); openClip(url.trim()); }
    return;
  }
  e.preventDefault(); dragDepth = 0; $("#dropzone").classList.remove("show");
  const files = [...e.dataTransfer.files];
  if ($("#dlg-import").open && files[0]){ files[0].text().then(t => $("#import-text").value = t); return; }
  if (document.querySelector("dialog[open]")) return;
  const {notes, folder} = dropTarget(e);
  const isNoteFile = f => /\.(md|markdown|canvas)$/i.test(f.name);
  const mds = files.filter(isNoteFile), atts = files.filter(f => !isNoteFile(f) && (/^image\//.test(f.type) || IMG_EXT.test(f.name) || isAttachment(f.name)));
  const other = files.filter(f => !mds.includes(f) && !atts.includes(f));
  if (other.length) toast(`“${other[0].name}” can't be added. Notes take Markdown, pictures, PDFs, Office files, audio and video.`);
  if (notes){
    if (mds.length) importNotes(mds, folder ?? (state.note ? noteFolder(state.note) : ""));
    if (!atts.length) return;
    if (cv.C && curCanvas() && folder === null){
      const r = $("#cv-wrap")?.getBoundingClientRect();
      cvAddImages(atts, r && e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom ? cvPoint(e) : cvCentre()); return;
    }
    if (curNote() && folder === null){ if (noteMode(curNote()) === "read") setNoteMode(curNote(), prefs.lastEditMode || "live"); insertImages(atts, $("#lp-edit") || $("#note-text")); return; }
    dropToNewNote(atts, folder || ""); return;
  }
  if (mds.length) importFiles(mds);
  if (atts.length){
    const li = e.target.closest?.(".item[data-id]"), L = li ? (listByFile(li.dataset.file) || cur()) : null;
    if (L && state.view === "list") attachToItem(atts, L, li.dataset.id);
    else toast("Drop pictures and files onto a list item to attach them, or onto a note.");
  }
});

addEventListener("keydown", e => {
  const typing = e.target.closest?.("input, textarea, [contenteditable]");
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "z" && !typing && !document.querySelector("dialog[open]")){ e.preventDefault(); cv.C && curCanvas() ? cvUndo() : undo(); }
  if (e.key === "F11"){ e.preventDefault(); toggleFullscreen(); }
  if (e.key === "Escape" && !$("#findbar").hidden && !document.querySelector("dialog[open]") && !menu.classList.contains("open") && !e.target.closest?.("textarea, #cv-wrap")){ closeFind(); return; }
  runShortcut(e);
  if (e.key === "Escape" && shell.native && shell.full && !typing && !document.querySelector("dialog[open]") && !menu.classList.contains("open")) toggleFullscreen();
});

/* On a Mac, the menu bar's menus run these commands: tell it which can be used right now, so it greys out the rest
   (Version History with no note open, say). Sent only when that changes. */
let macMenuState = "";
setInterval(() => {
  const api = window.pywebview?.api;
  if (!IS_MAC || !api?.menu_state) return;
  let ids;
  try { ids = ACTIONS.filter(a => !a.when || a.when()).map(a => a.id).join(","); } catch { return; }
  if (ids !== macMenuState){ macMenuState = ids; api.menu_state(ids.split(",")); }
}, 700);
