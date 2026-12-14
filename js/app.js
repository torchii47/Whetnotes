"use strict";
// Snooze, templates, the archive, search, the weekly review, pop-ups, editing lists, menus and dialogs, right-click menus.
// One of the page's scripts: they load in order (see index.html) and share one set of names.

/* ================= snooze, and actions from reminder pop-ups and quick add ================= */
function snoozeTo(text, how){
  const today = todayIso(), t = timeOf(text);
  if (how === "1h"){ const d = new Date(Date.now() + 3600e3); d.setMinutes(Math.ceil(d.getMinutes() / 5) * 5, 0, 0); return withDue(text, iso(d), `${pad(d.getHours())}:${pad(d.getMinutes())}`); }
  if (how === "tomorrow") return withDue(text, addDays(today, 1), t);
  if (how === "nextweek") return withDue(text, nextWeekday(today, 1, false), t);
  return text;
}
function snooze(L, id, how){
  const f = findEntry(L.doc, id); if (!f) return;
  mutate(() => f.e.text = snoozeTo(f.e.text, how), L);
  const d = dueOf(f.e.text), t = timeOf(f.e.text);
  toast(`Snoozed to ${d === todayIso() ? "today" : shortDate(d)}${t ? " " + t : ""}.`, "Undo", undo);
}
window.remoteAction = function(a){
  const L = listByFile(a.file); if (!L) return {ok:false, message:"That list has gone."};
  let found = null;
  for (const s of L.doc.sections) for (const e of itemsOf(s)) if (!found && !e.checked && e.text === a.text) found = e;
  if (!found) return {ok:false, message:"That item has changed since the reminder."};
  if (a.action === "done") toggle(found.id, L);
  else if (a.action === "open"){ (document.body.classList.contains("mini") ? toggleMini(false) : Promise.resolve()).then(() => jumpTo(L, found.id)); }
  else snooze(L, found.id, a.action);
  return {ok:true};
};
function captureTarget(text, file){
  let L = file ? listByFile(file) : null, rest = text, named = false;
  const m = text.match(/(?:^|\s)>\s*([^>@#]+?)\s*$/);
  if (m){
    const name = m[1].toLowerCase();
    const hit = state.lists.find(l => l.doc.title.toLowerCase() === name) || state.lists.find(l => l.doc.title.toLowerCase().startsWith(name))
      || state.lists.find(l => l.doc.title.toLowerCase().includes(name));
    if (hit){ L = hit; rest = text.slice(0, m.index).trim(); named = true; }
  }
  return {L, text:rest, named};
}
window.captureItem = function(c){
  const raw = oneLine(c.text || ""); if (!raw) return {ok:false, message:"Type something first."};
  let {L, text} = captureTarget(raw, c.file);
  L ||= cur() || state.lists[0];
  if (!L) return {ok:false, message:"Make a checklist first."};
  text = natural(text);
  if (!text) return {ok:false, message:"Type something first."};
  mutate(d => {
    let s = d.sections[0]; if (!s){ s = newSection("To do"); d.sections.push(s); }
    const it = newItem(text); if (!dueOf(text)) it.pin = true; s.entries.push(it);
  }, L);
  prefs.captureList = L.file; savePrefs();
  return {ok:true, message:`Added to “${L.doc.title}”${dueOf(text) ? "" : ", pinned to Today"}.`};
};

/* ================= templates and archive ================= */
async function loadTemplates(){ try { state.templates = (await api("GET", "api/files/templates")).files; } catch {} }
function saveTemplate(L){
  dialog("#dlg-template", () => { $("#tpl-name").value = L.doc.title; $("#tpl-dates").checked = false; }, async v => {
    const name = oneLine($("#tpl-name").value); if (v !== "ok" || !name) return;
    await flush(L);
    const d = parse(L.text, L.doc.title); d.title = name;
    for (const s of d.sections) for (const e of itemsOf(s)){
      setChecked(e, false); e.skip = false; e.pin = false; e.extra = e.extra.filter(x => !/^last /.test(x));
      if (!$("#tpl-dates").checked) e.text = withDue(e.text, null);
    }
    try { await api("POST", "api/files/templates", {title:name, text:serialize(d), kind:"templates"}); await loadTemplates(); toast(`Saved the template “${name}”. Choose it under + New list.`); }
    catch { toast("Could not save the template."); }
  });
}
async function loadArchive(){
  try { state.archive = (await api("GET", "api/files/archive")).files.map(f => ({...f, doc:parse(f.text, stem(f.file))})); } catch {}
}
async function archiveList(L){
  await flush(L);
  try {
    const r = await api("POST", "api/archive", {file:L.file});
    state.lists = state.lists.filter(l => l !== L);
    if (state.current === L.file) state.current = state.lists[0]?.file || null;
    await loadArchive(); render();
    toast(`Archived “${L.doc.title}”. It no longer shows in Today, the calendar or reminders.`, "Undo", () => restoreArchived(r.file));
  } catch { toast("Could not archive the list."); }
}
async function restoreArchived(file){
  try {
    const r = await api("POST", "api/unarchive", {file});
    await loadArchive(); await refresh(true);
    setView("list", r.file); render(); toast("Restored.");
  } catch { toast("Could not restore the list."); }
}
function renderArchive(){
  document.title = "Archive – Whetnotes";
  $("#bar").style.visibility = ""; $("#tagbar").innerHTML = "";
  const q = state.search;
  const rows = state.archive.filter(a => !q || a.text.toLowerCase().includes(q)).sort((a, b) => b.mtime.localeCompare(a.mtime));
  let html = `<div class="holes"></div><header class="sheet-head"><h2 class="title static"><u>Archive</u></h2>
    <div class="headmeta"><span>Finished lists. They stay as files in checklists\\_archive and don't show in Today, the calendar or reminders.</span></div></header>`;
  if (!rows.length) html += `<div class="welcome"><h2>Nothing archived</h2><p>When a list is finished, choose <b>More › Archive this list</b> to move it here.</p></div>`;
  for (const a of rows){
    const {done, total} = counts(a.doc), open = state.openArch.has(a.file);
    const c = colour(a.doc.colour) || hashColour(a.doc.title);
    const when = new Date(Number(BigInt(a.mtime) / 1000000n)).toLocaleDateString("en-GB", {day:"numeric", month:"short", year:"numeric"});
    html += `<div class="arch" style="${cssVars(c)}"><h3>${esc(a.doc.title)}</h3>
      <div class="row"><span>${done} of ${total} done</span><span>Archived ${when}</span><span class="grow" style="flex:1"></span>
        <button class="btn" data-arch-show="${esc(a.file)}" aria-expanded="${open}">${open ? "Hide items" : "Show items"}</button>
        <button class="btn primary" data-arch-restore="${esc(a.file)}">Restore</button>
        <button class="btn" data-arch-delete="${esc(a.file)}">Delete…</button></div>
      ${open ? `<ul>${a.doc.sections.map(s => (s.title ? `<li><b>${esc(s.title)}</b></li>` : "") + itemsOf(s).map(e => `<li style="margin-left:${e.indent * 22 + 10}px">${e.checked ? "✓" : e.skip ? "–" : "☐"} ${fmt(e.text, e.checked || e.skip)}</li>`).join("")).join("")}</ul>` : ""}</div>`;
  }
  $("#sheet").innerHTML = html;
}

/* ================= search everywhere ================= */
const tidyLine = l => l.trim().replace(/^#{1,6}\s+/, "").replace(/^[-*+]\s+\[([ xX])\]\s*/, (m, c) => c === " " ? "☐ " : "✓ ").replace(/^[-*+]\s+/, "– ");
const reEsc = s => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const markIn = (html, q) => q ? html.replace(new RegExp(`(${reEsc(esc(q))})(?![^<]*>)`, "gi"), "<mark>$1</mark>") : html;
function renderSearch(){
  document.title = "Search – Whetnotes";
  $("#bar").style.visibility = ""; $("#tagbar").innerHTML = "";
  const q = state.search;
  let html = `<div class="holes"></div><header class="sheet-head"><h2 class="title static"><u>Search</u></h2>
    <div class="headmeta"><span>${q ? `Everything that mentions “<b>${esc(q)}</b>” in your lists, notes and the archive.` : "Type in the search box above."}</span><span class="q-help">${Q_HELP}</span>${q ? `<button type="button" class="btn small" data-act="bm-search">★ Bookmark this search</button>` : ""}</div></header>`;
  let total = 0;
  if (q){
    const adv = qAdvanced(searchQ()) ? qParse(searchQ()) : null;
    const byTitle = (a, b) => a.doc.title.localeCompare(b.doc.title, "en-GB", {sensitivity:"base"});
    for (const L of state.lists.slice().sort(byTitle)){
      const rows = [];
      for (const s of L.doc.sections) for (const e of itemsOf(s)) if (adv ? qMatch(adv, listItemCtx(L, e)) : (e.text + " " + e.note.join(" ") + " " + s.title).toLowerCase().includes(q)) rows.push({s, e});
      const titleHit = !adv && L.doc.title.toLowerCase().includes(q);
      if (!rows.length && !titleHit) continue;
      total += rows.length || 1;
      html += `<section class="sec" style="${cssVars(colour(L.doc.colour) || hashColour(L.doc.title))}"><div class="sec-head"><div class="sec-toggle static">
        <button class="tape" data-open-list="${esc(L.file)}" style="border:none;cursor:pointer" title="Open this list">${markIn(esc(L.doc.title), q)}</button><span class="count">${rows.length ? `${rows.length} item${rows.length > 1 ? "s" : ""}` : "list title"}</span></div></div>
        <div class="sec-body"><div class="sec-inner"><ul class="items">${rows.map(r => itemHTML(L, r.s, r.e, {today:true})).join("")}</ul></div></div></section>`;
    }
    for (const N of state.notes){
      let lines, titleHit;
      if (adv){ const c = qCtx(N); if (!qMatch(adv, c)) continue; lines = qLines(adv, c).map(i => c.lines[i]); titleHit = !lines.length; }
      else { lines = N.text.split("\n").filter(l => l.toLowerCase().includes(q)); titleHit = stem(N.file).toLowerCase().includes(q); }
      if (!lines.length && !titleHit) continue;
      total += lines.length || 1;
      html += `<section class="sec" style="${cssVars(hashColour(stem(N.file)))}"><div class="sec-head"><div class="sec-toggle static">
        <button class="tape" data-open-note="${esc(N.file)}" style="border:none;cursor:pointer" title="Open this note">Note: ${markIn(esc(stem(N.file)), q)}</button><span class="count">${lines.length} line${lines.length === 1 ? "" : "s"}</span></div></div>
        <ul class="hits">${lines.slice(0, 8).map(l => `<li data-open-note="${esc(N.file)}">${markIn(esc(tidyLine(l)), q)}</li>`).join("")}${lines.length > 8 ? `<li data-open-note="${esc(N.file)}">…and ${lines.length - 8} more</li>` : ""}</ul></section>`;
    }
    for (const a of adv ? [] : state.archive){
      const lines = a.text.split("\n").filter(l => l.toLowerCase().includes(q) && !/^#\s/.test(l)).map(l => l.replace(/<!--.*?-->/g, "").replace(/^\s*[-*+]\s+\[([ xX-])\]\s*/, (m, c) => c === " " ? "☐ " : c === "-" ? "– " : "✓ ").trim());
      if (!lines.length && !a.doc.title.toLowerCase().includes(q)) continue;
      total += lines.length || 1;
      html += `<section class="sec" style="${cssVars(colour("stone"))}"><div class="sec-head"><div class="sec-toggle static">
        <button class="tape" data-open-archive="${esc(a.file)}" style="border:none;cursor:pointer">Archived: ${markIn(esc(a.doc.title), q)}</button><span class="count">${lines.length} line${lines.length === 1 ? "" : "s"}</span></div></div>
        <ul class="hits">${lines.slice(0, 8).map(l => `<li data-open-archive="${esc(a.file)}">${markIn(esc(l), q)}<span class="ro">(archived, read only)</span></li>`).join("")}</ul></section>`;
    }
    if (!total) html += `<p class="empty-filter">Nothing found for “${esc(q)}”.</p>`;
  }
  $("#sheet").innerHTML = html;
}

/* ================= weekly review ================= */
function tickedBetween(a, b){
  const out = [];
  for (const L of [...state.lists, ...state.archive]) for (const s of L.doc.sections) for (const e of itemsOf(s)){
    const d = e.checked ? e.doneOn : lastDone(e);
    if (d && d >= a && d <= b) out.push({L, s, e, d, archived:!L.file || !state.lists.includes(L)});
  }
  return out;
}
const weekTicked = () => { const m = mondayIso(); return tickedBetween(m, addDays(m, 6)).length; };
function reviewData(){
  const mon = state.revWeek || mondayIso(), sun = addDays(mon, 6), today = todayIso();
  const nmon = addDays(mon, 7), nsun = addDays(mon, 13);
  const ticked = tickedBetween(mon, sun), over = [], next = [];
  for (const L of state.lists) for (const s of L.doc.sections) for (const e of itemsOf(s)){
    if (e.checked || e.skip) continue;
    const d = dueOf(e.text); if (!d) continue;
    if (d < today) over.push({L, s, e, d});
    else if (d >= nmon && d <= nsun) next.push({L, s, e, d});
  }
  const ms = d => new Date(d + "T00:00:00").getTime();
  const notes = state.notes.filter(n => { const t = Number(BigInt(n.mtime) / 1000000n); return t >= ms(mon) && t < ms(addDays(sun, 1)); });
  const by = (a, b) => (a.d + (timeOf(a.e.text) || "")).localeCompare(b.d + (timeOf(b.e.text) || ""));
  return {mon, sun, nmon, nsun, ticked:ticked.sort(by), over:over.sort(by), next:next.sort(by), notes};
}
function renderReview(){
  document.title = "Weekly review – Whetnotes";
  $("#bar").style.visibility = ""; $("#tagbar").innerHTML = "";
  const r = reviewData(), thisWeek = r.mon === mondayIso();
  const range = `${shortDate(r.mon, false)} – ${parseIso(r.sun).toLocaleDateString("en-GB", {day:"numeric", month:"short", year:"numeric"})}`;
  let html = `<div class="holes"></div><header class="sheet-head cal-head"><h2 class="title static"><u>Weekly review</u></h2>
    <div class="cal-nav"><button class="btn" data-act="rev-prev">‹ Previous</button><button class="btn" data-act="rev-this">This week</button><button class="btn" data-act="rev-next">Next ›</button></div>
    <div class="headmeta"><span><b>${range}</b>${thisWeek ? " (this week)" : ""}</span><button class="btn" data-act="rev-export" style="padding:2px 10px;font-size:13px">Export as .md</button></div>
    <div class="stats"><div class="stat"><b>${r.ticked.length}</b>ticked</div><div class="stat"><b>${r.over.length}</b>overdue now</div><div class="stat"><b>${r.next.length}</b>due the week after</div><div class="stat"><b>${r.notes.length}</b>notes written</div></div></header>`;
  const block = (title, col, rows, empty) => `<section class="sec" style="${cssVars(colour(col))}"><div class="sec-head"><div class="sec-toggle static"><span class="tape">${title}</span><span class="count">${rows.length}</span></div></div>
    <div class="sec-body"><div class="sec-inner"><ul class="items">${rows.length ? rows.map(x => x.archived
      ? `<li class="note">✓ ${fmt(x.e.text, true)} <span class="ro">(${esc(x.L.doc.title)}, archived)</span></li>` : itemHTML(x.L, x.s, x.e, {today:true})).join("") : `<li class="all-done-row">${empty}</li>`}</ul></div></div></section>`;
  html += block(`Ticked ${thisWeek ? "this week" : "that week"}`, "mint", r.ticked, "Nothing ticked yet.");
  html += block("Overdue now", "peach", r.over, "Nothing overdue.");
  html += block(`Due ${shortDate(r.nmon, false)} – ${shortDate(r.nsun, false)}`, "blue", r.next, "Nothing due that week.");
  html += `<section class="sec" style="${cssVars(colour("lilac"))}"><div class="sec-head"><div class="sec-toggle static"><span class="tape">Notes written or changed</span><span class="count">${r.notes.length}</span></div></div>
    <ul class="hits">${r.notes.length ? r.notes.map(n => `<li data-open-note="${esc(n.file)}">${esc(stem(n.file))}</li>`).join("") : `<li style="cursor:default">None.</li>`}</ul></section>`;
  $("#sheet").innerHTML = html;
}
function exportReview(){
  const r = reviewData();
  const line = x => `- ${x.e.checked || x.archived ? "[x]" : "[ ]"} ${withDue(x.e.text, null)} (${x.L.doc.title}${x.d ? ", " + shortDate(x.d, false) : ""})`;
  const md = [`# Weekly review ${r.mon} to ${r.sun}`, "", `## Ticked (${r.ticked.length})`, ...r.ticked.map(line), "", `## Overdue (${r.over.length})`, ...r.over.map(line),
    "", `## Due ${r.nmon} to ${r.nsun} (${r.next.length})`, ...r.next.map(line), "", `## Notes written or changed (${r.notes.length})`, ...r.notes.map(n => `- ${stem(n.file)}`), ""].join("\n");
  download(`Weekly review ${r.mon}.md`, md);
}

/* ================= pop-up windows (quick add, reminders) ================= */
async function initPopup(){
  document.body.classList.add("popup", "popup-" + MODE);
  $("#pop-close").onclick = () => MODE === "capture" ? api("POST", "api/capture-hide", {}).catch(() => {}) : remindAct("close");
  addEventListener("keydown", e => { if (e.key === "Escape") $("#pop-close").click(); });
  if (MODE === "capture") initCapture(); else initRemind();
}
let capLists = [];
async function capLoad(){
  try { capLists = (await api("GET", "api/lists")).lists.map(f => ({file:f.file, doc:parse(f.text, stem(f.file))})); } catch { capLists = []; }
  const keep = JSON.parse(localStorage.getItem("whetnotes-prefs") || localStorage.getItem("checklists-prefs") || "{}").captureList;
  $("#cap-list").innerHTML = capLists.slice().sort((a, b) => a.doc.title.localeCompare(b.doc.title)).map(l => `<option value="${esc(l.file)}"${l.file === keep ? " selected" : ""}>${esc(l.doc.title)}</option>`).join("");
  capPreview();
}
function capPreview(){
  const raw = oneLine($("#cap-input").value);
  const saved = state.lists; state.lists = capLists;
  const t = captureTarget(raw, $("#cap-list").value); state.lists = saved;
  const text = natural(t.text), d = dueOf(text), tm = timeOf(text), L = t.L;
  $("#cap-preview").innerHTML = !raw ? "" : `Goes into <b>${esc(L ? L.doc.title : "?")}</b>${t.named ? " (from &gt;)" : ""} · ${d ? `due <b>${shortDate(d)}${tm ? " " + tm : ""}</b>` : "no date, so it's pinned to Today"}`;
}
function initCapture(){
  $("#pop-title").textContent = "Quick add";
  $("#pop-body").innerHTML = `<form id="cap-form" autocomplete="off">
    <label for="cap-input" class="sr">New item</label><input id="cap-input" maxlength="300" placeholder="e.g. Chase Year 13 drafts @fri 9am #marking &gt; Admin">
    <div class="cap-row" style="margin-top:8px"><label for="cap-list">List</label><select id="cap-list"></select><span id="cap-preview" aria-live="polite"></span></div></form>
    <p class="cap-hint">Enter adds it · Esc closes · @tomorrow, @fri 9am, @12/1, #tag, &gt; list name</p>`;
  $("#cap-input").addEventListener("input", capPreview);
  $("#cap-list").addEventListener("change", capPreview);
  $("#cap-form").addEventListener("submit", async e => {
    e.preventDefault();
    const text = $("#cap-input").value; if (!text.trim()) return;
    try {
      const r = await api("POST", "api/capture", {text, file:$("#cap-list").value});
      if (r.ok){ $("#cap-input").value = ""; capPreview(); }
      else $("#cap-preview").textContent = r.message || "Could not add it.";
    } catch { $("#cap-preview").textContent = "Whetnotes isn't responding."; }
  });
  capLoad(); popupFocus();
}
window.popupReset = () => { if (MODE !== "capture") return; $("#cap-input").value = ""; capLoad(); };
window.popupFocus = () => { const i = $("#cap-input"); if (i){ i.focus(); i.select(); } };
let remindId = null;
async function remindAct(action){
  try { await api("POST", "api/remind-action", {id:remindId, action}); } catch {}
}
async function initRemind(){
  remindId = new URLSearchParams(location.search).get("id");
  let r = null;
  try { r = await api("GET", "api/reminder?id=" + encodeURIComponent(remindId)); } catch {}
  if (!r){ $("#pop-title").textContent = "Reminder"; $("#pop-body").innerHTML = `<p class="rem-text">This reminder has gone.</p>`; return; }
  $("#pop-title").textContent = `${r.title}${r.at ? " · " + r.at : ""}`;
  $("#pop-body").innerHTML = `<p class="rem-text">${fmt(r.text)}</p><p class="rem-list">${esc(r.list)}</p>
    <div class="rem-btns"><button class="btn primary" data-a="done">✓ Done</button><button class="btn" data-a="1h">Snooze 1 hour</button><button class="btn" data-a="tomorrow">Tomorrow</button><button class="btn" data-a="nextweek">Next week</button><button class="btn ghost" data-a="open">Open</button></div>`;
  $("#pop-body").addEventListener("click", e => { const b = e.target.closest("[data-a]"); if (b) remindAct(b.dataset.a); });
}

async function newNote(folder){
  const N = curNote() || curCanvas(), tpls = await loadNoteTemplates();
  const v = await ask({title:"New note", text:"", textLabel:"Title", folder:folder ?? (N ? noteFolder(N.file) : ""), ok:"Create",
    note:"Notes are plain Markdown files in the notes folder, next to the checklists folder.",
    choice:tpls.length ? {label:"Start from", options:[["", "A blank note"], ...tpls.map(t => [t.name, "Template: " + t.name])], value:""} : null});
  if (!v?.text) return;
  const t = tpls.find(x => x.name === v.choice);
  try { await createNote(v.text, t ? fillTemplate(t.text, v.text) : "", v.folder); } catch { toast("Could not create the note."); }
}
function editNoteTitle(){
  const N = curNote() || curCanvas(), el = $("#note-title"); if (!N || !el) return;
  el.textContent = stem(N.file); editable(el); caretEnd(el);
  let done = false;
  const finish = async keep => {
    if (done) return; done = true;
    const t = oneLine(el.textContent);
    if (keep && t && t !== stem(N.file)){
      await flushNote(N);
      const oldFile = N.file;
      try {
        const r = await api("POST", "api/rename", {kind:"notes", file:N.file, title:t});
        if (state.note === N.file) state.note = prefs.note = r.file;
        N.file = r.file; N.mtime = r.mtime; savePrefs();
        if (r.file !== oldFile){ moveNotePrefs(oldFile, r.file); if (!oldFile.endsWith(".canvas")){ updateLinks(stem(oldFile), stem(r.file)); cvRelink(oldFile, r.file); } }
      } catch { toast("Could not rename the note."); }
    }
    delete $("#sheet").dataset.key; render();
  };
  el.addEventListener("keydown", e => { if (e.key === "Enter"){ e.preventDefault(); finish(true); } if (e.key === "Escape"){ e.preventDefault(); finish(false); } });
  el.addEventListener("blur", () => finish(true), {once:true});
}
function noteMenu(anchor, extra = []){
  const N = curNote(); if (!N) return;
  openMenu(anchor, [...extra,
    {label:"Rename", run:editNoteTitle},
    {label:"Open in a new tab", run:() => openInNewTab(N.file)},
    {label:"Show in the right pane", run:() => p2Open(N.file)},
    {label:"Open in its own window", run:() => openNoteWindow(N.file)},
    {label:"Add a property…", run:addPropertyAsk},
    noteSel?.file === N.file && {label:"Move the selected text to a new note…", run:extractSelection},
    {label:"Merge into another note…", run:mergeNote},
    {label:"Present as slides", run:startSlides},
    {label:"Record audio into it", run:startRecording},
    {label:"Local graph", run:() => { prefs.graphLocal = true; savePrefs(); openGraph(); }},
    {label:"Move to folder…", run:async () => {
      const v = await ask({title:`Move “${stem(N.file)}”`, folder:noteFolder(N.file), folderLabel:"Move to", ok:"Move"});
      if (v) moveNote(N.file, v.folder);
    }},
    {label:isStarred(N.file) ? "Remove the bookmark" : "Bookmark (keep at the top of the list)", run:() => toggleStar(N.file)},
    {label:"Version history…", run:() => openHistory(N)},
    {label:"Word goal…", run:() => setWordGoal(N)},
    {label:"Review this note's flashcards", run:() => reviewCards(N.file)},
    {label:"Print or save as PDF…", run:() => printNote(N)},
    {label:"Edit note templates (opens the folder)", run:() => api("POST", "api/open-folder", {kind:"note-templates"}).catch(() => toast("Could not open the folder."))},
    {label:"Make a checklist from this note", run:async () => {
      const text = /^#\s/m.test(N.text) ? N.text : `# ${stem(N.file)}\n\n${N.text}`;
      await flushNote(N);
      try { await createList(stem(N.file), text.replace(/^(\s*)[-*+]\s+(?!\[[ xX-]\])/gm, "$1- [ ] ")); toast("Made a checklist from the note. The note is unchanged."); }
      catch { toast("Could not make the checklist."); }
    }},
    {label:"Export as .md", run:() => download(stem(N.file) + ".md", N.text)},
    {label:"Export all notes (.zip)", run:() => exportZip("notes")},
    {label:"Show in folder", run:() => api("POST", "api/open-folder", {kind:"notes"}).catch(() => toast("Could not open the folder."))},
    "-",
    {label:"Delete note…", run:async () => {
      if (!await confirmBox("Delete this note?", `“${stem(N.file)}” goes to notes\\_bin, so it can be got back from File Explorer.`, "Delete")) return;
      await flushNote(N);
      try { await api("POST", "api/delete", {kind:"notes", file:N.file}); } catch { toast("Could not delete the note."); return; }
      state.notes = state.notes.filter(n => n !== N); state.note = null; render();
    }},
  ]);
}

/* ================= reminders shown by the page (when there is no tray icon) ================= */
async function pollNotifications(){
  let r;
  try { r = await api("GET", "api/notifications"); } catch { return; }
  for (const n of r.notifications || []){
    if ("Notification" in window && Notification.permission === "granted"){ try { new Notification(n.title, {body:n.message}); continue; } catch {} }
    toast(`${n.title} – ${n.message.split("\n")[0]}`);
  }
}

/* ================= editing ================= */
function caretEnd(el){ el.focus(); const r = document.createRange(); r.selectNodeContents(el); r.collapse(false); const s = getSelection(); s.removeAllRanges(); s.addRange(r); }
function editable(el){
  try { el.contentEditable = "plaintext-only"; } catch { el.contentEditable = "true"; }
  el.spellcheck = true;
}

function startEdit(id){
  const L = cur(); const f = L && findEntry(L.doc, id); if (!f) return;
  const li = document.querySelector(`.item[data-id="${id}"]`); if (!li) return;
  li.removeAttribute("draggable");
  const el = li.querySelector(".text");
  el.textContent = f.e.text; editable(el); caretEnd(el);
  state.editing = {id, el, done:false};
  el.addEventListener("keydown", editKeys);
  el.addEventListener("blur", () => finishEdit("blur"), {once:true});
  el.addEventListener("paste", ev => { ev.preventDefault(); document.execCommand("insertText", false, ev.clipboardData.getData("text/plain").replace(/\s+/g, " ")); });
}

function editKeys(ev){
  const ed = state.editing; if (!ed) return;
  if (ev.key === "Enter"){ ev.preventDefault(); finishEdit("enter"); }
  else if (ev.key === "Escape"){ ev.preventDefault(); finishEdit("cancel"); }
  else if (ev.key === "Tab"){ ev.preventDefault(); finishEdit(ev.shiftKey ? "outdent" : "indent"); }
  else if (ev.key === "Backspace" && !ed.el.textContent){ ev.preventDefault(); finishEdit("backspace"); }
  else if ((ev.key === "ArrowUp" || ev.key === "ArrowDown") && ev.altKey){ ev.preventDefault(); finishEdit(ev.key === "ArrowUp" ? "up" : "down"); }
}

function finishEdit(how){
  const ed = state.editing; if (!ed || ed.done) return;
  ed.done = true; state.editing = null;
  const L = cur(); const f = findEntry(L.doc, ed.id);
  if (!f){ render(); return; }
  const text = natural(oneLine(ed.el.textContent));
  if (how === "cancel"){ if (!f.e.text) mutate(() => f.s.entries.splice(f.i, 1)); else render(); return; }
  let next = null;
  const changed = text !== f.e.text;
  if (!text && how !== "indent" && how !== "outdent"){
    // empty items are removed; Backspace moves to the item above
    const prev = f.s.entries.slice(0, f.i).reverse().find(e => e.type === "item");
    mutate(() => f.s.entries.splice(f.i, 1));
    if (how === "backspace" && prev) startEdit(prev.id);
    return;
  }
  const work = () => {
    f.e.text = text;
    if (how === "enter"){
      const hasKids = blockEnd(f.s.entries, f.i) > f.i + 1;
      const item = newItem("", f.e.indent + (hasKids ? 1 : 0));
      f.s.entries.splice(f.i + 1, 0, item); next = item.id;
    } else if (how === "indent" || how === "outdent"){
      const prev = f.s.entries[f.i - 1];
      const max = prev && prev.type === "item" ? prev.indent + 1 : 0;
      const end = blockEnd(f.s.entries, f.i);
      const delta = how === "indent" ? Math.min(f.e.indent + 1, max) - f.e.indent : (f.e.indent ? -1 : 0);
      for (let k = f.i; k < end; k++) f.s.entries[k].indent += delta;
      next = f.e.id;
    } else if (how === "up" || how === "down"){
      moveWithin(f.s, f.i, how === "up" ? -1 : 1); next = f.e.id;
    }
  };
  if (changed || how !== "blur") mutate(work); else render();
  if (next) startEdit(next);
}

function moveWithin(s, i, dir){
  const end = blockEnd(s.entries, i);
  const block = s.entries.slice(i, end);
  if (dir < 0){
    let j = i - 1;
    while (j > 0 && s.entries[j].type === "item" && s.entries[j].indent > block[0].indent) j--;
    if (j < 0) return;
    s.entries.splice(i, block.length); s.entries.splice(j, 0, ...block);
  } else {
    if (end >= s.entries.length) return;
    const after = s.entries[end].type === "item" ? blockEnd(s.entries, end) : end + 1;
    s.entries.splice(i, block.length); s.entries.splice(after - block.length, 0, ...block);
  }
}

/* Item notes: indented lines under the item in the file. */
function startNote(L, id){
  const f = findEntry(L.doc, id); if (!f) return;
  state.openNotes.add(id); render();
  const li = document.querySelector(`.item[data-id="${id}"][data-file="${CSS.escape(L.file)}"]`); if (!li) return;
  li.removeAttribute("draggable");
  li.querySelector(".inote")?.remove();
  const ta = document.createElement("textarea");
  ta.className = "note-editor"; ta.setAttribute("aria-label", "Note"); ta.placeholder = "Write a note. Ctrl+Enter or click away to save, Esc to cancel.";
  ta.value = f.e.note.join("\n");
  li.querySelector(".ibody").append(ta);
  const fit = () => { ta.style.height = "auto"; ta.style.height = Math.max(70, ta.scrollHeight + 4) + "px"; };
  fit(); ta.addEventListener("input", fit);
  ta.focus(); ta.setSelectionRange(ta.value.length, ta.value.length);
  state.editing = {id, el:ta, done:false};
  let done = false;
  const finish = keep => {
    if (done) return; done = true; state.editing = null;
    const lines = ta.value.split("\n").map(l => l.trim().replace(/^([-*+]\s+)\[/, "$1\\[")).filter(Boolean);
    if (!lines.length) state.openNotes.delete(id);
    if (!keep || lines.join("\n") === f.e.note.join("\n")){ render(); return; }
    mutate(() => f.e.note = lines, L);
  };
  ta.addEventListener("keydown", e => {
    if (e.key === "Escape"){ e.preventDefault(); finish(false); }
    if (e.key === "Enter" && (e.ctrlKey || e.metaKey)){ e.preventDefault(); finish(true); }
  });
  ta.addEventListener("blur", () => finish(true), {once:true});
}

function editTitle(){
  const L = cur(); const el = $("#title"); if (!L || !el) return;
  el.textContent = L.doc.title; editable(el); caretEnd(el);
  state.editing = {id:"title"};
  let done = false;
  const finish = async keep => {
    if (done) return; done = true; state.editing = null;
    const t = oneLine(el.textContent);
    if (!keep || !t || t === L.doc.title){ render(); return; }
    mutate(d => d.title = t, L);
    await renameFile(L, t);
  };
  el.addEventListener("keydown", e => { if (e.key === "Enter"){ e.preventDefault(); finish(true); } if (e.key === "Escape"){ e.preventDefault(); finish(false); } });
  el.addEventListener("blur", () => finish(true), {once:true});
}

async function renameFile(L, title){
  await flush(L);
  try {
    const r = await api("POST", "api/rename", {file:L.file, title});
    if (r.file !== L.file){
      for (const p of [prefs.collapsed, prefs.hide]) if (L.file in p){ p[r.file] = p[L.file]; delete p[L.file]; }
      if (state.current === L.file) state.current = r.file;
      if (state.lastEdited === L.file) state.lastEdited = r.file;
      L.file = r.file; L.mtime = r.mtime;
      prefs.current = state.current; savePrefs(); render();
    }
  } catch (e){ toast("Could not rename the file: " + e.message); }
}

function editSectionTitle(sid){
  const L = cur(); const s = L.doc.sections.find(x => x.id === sid);
  const el = document.querySelector(`.tape[data-sid="${sid}"]`); if (!s || !el) return;
  el.textContent = s.title; editable(el); caretEnd(el);
  state.editing = {id:sid};
  let done = false;
  el.addEventListener("click", e => e.stopPropagation());
  const finish = keep => {
    if (done) return; done = true; state.editing = null;
    const t = oneLine(el.textContent);
    if (!keep || t === s.title){ render(); return; }
    const was = isCollapsed(L, s); setCollapsed(L, s, false);
    mutate(() => s.title = t, L); if (was) setCollapsed(L, s, true);
    render();
  };
  el.addEventListener("keydown", e => { if (e.key === " ") e.stopPropagation(); if (e.key === "Enter"){ e.preventDefault(); finish(true); } if (e.key === "Escape"){ e.preventDefault(); finish(false); } });
  el.addEventListener("blur", () => finish(true), {once:true});
}

function addItem(sid){
  const item = newItem();
  const L = cur(); const s = L.doc.sections.find(x => x.id === sid);
  setCollapsed(L, s, false);
  s.entries.push(item);            // not saved until it has text
  render(); startEdit(item.id);
}

function addSection(){
  const L = cur();
  const s = newSection("New section");
  mutate(d => d.sections.push(s), L);
  editSectionTitle(s.id);
  document.querySelector(`.sec[data-sid="${s.id}"]`)?.scrollIntoView({block:"center"});
}

function setChecked(e, on){ e.checked = on; if (on) e.skip = false; e.doneOn = on ? todayIso() : null; }

function toggle(id, L = cur()){
  const f = findEntry(L.doc, id); if (!f) return;
  if (f.e.skip){ mutate(() => { f.e.skip = false; }, L); return; }     // a not-needed item goes back to open
  const on = !f.e.checked;
  const rule = on && repeatOf(f.e.text);
  if (rule){
    const next = nextOccurrence(rule, dueOf(f.e.text));
    if (next){
      state.just = id;
      mutate(() => {
        f.e.text = withDue(f.e.text, next, timeOf(f.e.text));
        f.e.extra = [...f.e.extra.filter(x => !/^last \d{4}-\d{2}-\d{2}$/.test(x)), "last " + todayIso()];
        const end = blockEnd(f.s.entries, f.i); for (let k = f.i + 1; k < end; k++) setChecked(f.s.entries[k], false);
      }, L);
      toast(`Done. It repeats ${rule}, so the next one is ${shortDate(next)}.`, "Undo", undo);
      return;
    }
  }
  if (on) state.just = id;
  mutate(() => {
    setChecked(f.e, on);
    if (on){ const end = blockEnd(f.s.entries, f.i); for (let k = f.i + 1; k < end; k++) if (!f.s.entries[k].checked && !f.s.entries[k].skip) setChecked(f.s.entries[k], true); }
  }, L);
  const {done, total} = counts(L.doc);
  if (on && total && done === total && !L.isNote) toast(`Every item on “${L.doc.title}” is done.`, "Archive it", () => archiveList(L));
}

function setSkip(L, id, on){
  const f = findEntry(L.doc, id); if (!f) return;
  mutate(() => {
    const end = blockEnd(f.s.entries, f.i);
    for (let k = f.i; k < end; k++){ const e = f.s.entries[k]; e.skip = on; if (on){ e.checked = false; e.doneOn = null; } }
  }, L);
}

function deleteItem(id, L = cur()){
  const f = findEntry(L.doc, id); if (!f) return;
  const end = blockEnd(f.s.entries, f.i), n = end - f.i;
  mutate(() => f.s.entries.splice(f.i, n), L);
  toast(n > 1 ? `Deleted the item and ${n - 1} below it.` : "Item deleted.", "Undo", undo);
}

function undo(){
  if (String(state.lastEdited || "").startsWith("note:")){
    const N = noteByFile(state.lastEdited.slice(5));
    if (N?.taskUndo?.length){ N.text = N.taskUndo.pop(); queueNoteSave(N); delete $("#sheet").dataset.key; render(); return; }
  }
  const L = listByFile(state.lastEdited) || cur();
  if (!L || !L.undo.length){ toast("Nothing to undo."); return; }
  L.text = L.undo.pop(); L.doc = parse(L.text, stem(L.file));
  render(); queueSave(L);
}

function jumpTo(L, id){
  if (L.isNote){
    const line = findEntry(L.doc, id)?.e.line;
    const N = curNote(); if (N && N.file !== L.note.file) flushNote(N);
    if (document.body.classList.contains("mini")) toggleMini(false);
    openNote(L.note.file);
    requestAnimationFrame(() => { const b = document.querySelector(`#note-read [data-line="${line}"]`)?.closest("li"); if (b){ b.scrollIntoView({block:"center"}); b.classList.add("flash"); } });
    return;
  }
  setView("list", L.file);
  const f = findEntry(L.doc, id);
  if (f) setCollapsed(L, f.s, false);
  render();
  const li = document.querySelector(`.item[data-id="${id}"]`);
  if (li){ li.scrollIntoView({block:"center"}); li.classList.add("flash"); }
}

/* ================= menus & dialogs ================= */
const menu = $("#menu");
let menuAnchor = null;
function openMenu(anchor, items){
  if (IS_MAC) items = items.map(x => x && typeof x === "object" && typeof x.label === "string" ? {...x, label:x.label.replace(/\bCtrl\+/g, "Cmd+")} : x);
  menu.innerHTML = "";
  for (const it of items.filter(Boolean)){
    if (it === "-"){ menu.append(document.createElement("hr")); continue; }
    if (it.label && !it.run){ const d = document.createElement("div"); d.className = "lbl"; d.textContent = it.label; menu.append(d); continue; }
    if (it.swatches){
      const g = document.createElement("div"); g.className = "swatches";
      for (const c of [{key:null, name:"Automatic", tape:"repeating-linear-gradient(45deg,#ddd 0 3px,#fff 3px 6px)"}, ...COLOURS]){
        const b = document.createElement("button"); b.type = "button"; b.className = "sw" + (it.value === c.key ? " on" : "");
        b.style.cssText = `--c-tape:${c.tape}`; b.setAttribute("role", "menuitemradio"); b.setAttribute("aria-checked", it.value === c.key);
        b.innerHTML = `<i></i>${it.value === c.key ? "✓ " : ""}${c.name}`;
        b.onclick = () => { closeMenu(); it.swatches(c.key); };
        g.append(b);
      }
      menu.append(g); continue;
    }
    const b = document.createElement("button"); b.type = "button"; b.className = "mi" + (it.danger ? " danger" : "");
    b.setAttribute("role", "menuitem"); b.textContent = it.label;
    b.onclick = () => { closeMenu(); it.run(); };
    menu.append(b);
  }
  menu.classList.add("open");
  const m = menu.getBoundingClientRect();
  if (anchor instanceof Element){
    const r = anchor.getBoundingClientRect();
    menu.style.left = Math.max(8, Math.min(r.right - m.width, innerWidth - m.width - 8)) + "px";
    menu.style.top = (r.bottom + m.height + 8 > innerHeight ? Math.max(8, r.top - m.height - 6) : r.bottom + 6) + "px";
    menuAnchor = anchor;
  } else {                                     // right-click: open where the pointer is
    menu.style.left = Math.max(8, Math.min(anchor.x, innerWidth - m.width - 8)) + "px";
    menu.style.top = (anchor.y + m.height + 8 > innerHeight ? Math.max(8, anchor.y - m.height) : anchor.y + 2) + "px";
    menuAnchor = anchor.el || null;
  }
  menu.querySelector("button")?.focus();
}
function closeMenu(){ if (!menu.classList.contains("open")) return; menu.classList.remove("open"); if (menuAnchor?.isConnected) menuAnchor.focus(); menuAnchor = null; }
document.addEventListener("pointerdown", e => { if (!menu.contains(e.target) && e.target.closest("[aria-haspopup]") !== menuAnchor) closeMenu(); });
menu.addEventListener("keydown", e => {
  const btns = [...menu.querySelectorAll("button")]; const i = btns.indexOf(document.activeElement);
  if (e.key === "Escape") closeMenu();
  else if (e.key === "ArrowDown"){ e.preventDefault(); btns[(i + 1) % btns.length].focus(); }
  else if (e.key === "ArrowUp"){ e.preventDefault(); btns[(i - 1 + btns.length) % btns.length].focus(); }
});

function itemMenu(anchor, L, id){
  const f = findEntry(L.doc, id); if (!f) return;
  const e = f.e, inList = state.view === "list";
  if (L.isNote){
    openMenu(anchor, [
      {label:`Open the note “${L.doc.title}”`, run:() => jumpTo(L, id)},
      {label:dueOf(e.text) ? "Change due date or time…" : "Add due date or time…", run:() => openDate(L, id)},
      ...(e.checked || e.skip ? [] : ["-", {label:"Snooze"},
        {label:"Snooze 1 hour", run:() => snooze(L, id, "1h")},
        {label:"Snooze to tomorrow", run:() => snooze(L, id, "tomorrow")},
        {label:"Snooze to next week", run:() => snooze(L, id, "nextweek")}]),
      "-",
      {label:"Delete this task from the note", danger:true, run:() => deleteItem(id, L)},
    ]);
    return;
  }
  openMenu(anchor, [
    inList ? {label:"Edit text", run:() => startEdit(id)} : {label:"Open in its list", run:() => jumpTo(L, id)},
    {label:dueOf(e.text) ? "Change due date or time…" : "Add due date or time…", run:() => openDate(L, id)},
    {label:e.note.length ? "Edit note" : "Add note", run:() => startNote(L, id)},
    {label:e.pin ? "Unpin from Today" : "Pin to Today", run:() => mutate(() => e.pin = !e.pin, L)},
    ...(inList ? [canMove(L, id, -1) && {label:"Move up", run:() => moveItemBy(L, id, -1)}, canMove(L, id, 1) && {label:"Move down", run:() => moveItemBy(L, id, 1)}].filter(Boolean) : []),
    ...(e.checked || e.skip ? [] : ["-", {label:"Snooze"},
      {label:"Snooze 1 hour", run:() => snooze(L, id, "1h")},
      {label:"Snooze to tomorrow", run:() => snooze(L, id, "tomorrow")},
      {label:"Snooze to next week", run:() => snooze(L, id, "nextweek")}, "-"]),
    linkIn(e.text) ? {label:`Open the note “${linkIn(e.text)}”`, run:() => openLink(linkIn(e.text))} : {label:"Write a linked note page…", run:() => linkedNote(L, id)},
    {label:e.skip ? "Mark as needed" : "Mark not needed", run:() => setSkip(L, id, !e.skip)},
    {label:"Move to a note…", run:() => itemToNote(L, id)},
    {label:"Put on a canvas…", run:() => itemToCanvas(L, id)},
    "-",
    {label:"Delete item", danger:true, run:() => deleteItem(id, L)},
  ]);
}

/* Move an item (with the items under it) past the next or previous item at the same level: for touch screens, where
   dragging is awkward, and for the keyboard. */
function moveTarget(ents, i, dir){
  const base = ents[i].indent, end = blockEnd(ents, i);
  if (dir < 0){
    let j = i - 1;
    while (j >= 0 && ents[j].type === "item" && ents[j].indent > base) j--;
    return j >= 0 && ents[j].type === "item" && ents[j].indent === base ? j : -1;
  }
  return end < ents.length && ents[end].type === "item" && ents[end].indent === base ? end : -1;
}
function canMove(L, id, dir){ const f = findEntry(L.doc, id); return !!f && moveTarget(f.s.entries, f.i, dir) >= 0; }
function moveItemBy(L, id, dir){
  mutate(doc => {
    const f = findEntry(doc, id); if (!f) return;
    const ents = f.s.entries, i = f.i, j = moveTarget(ents, i, dir); if (j < 0) return;
    const block = ents.splice(i, blockEnd(ents, i) - i);
    if (dir < 0) ents.splice(j, 0, ...block);
    else ents.splice(blockEnd(ents, j - block.length), 0, ...block);     // the next item now starts block.length earlier
  }, L);
}

async function pickFile(title, files, ok){
  if (!files.length) return null;
  const v = await ask({title, choice:{label:"Which one", options:files.slice().sort(byNoteName).map(n => [n.file, n.file.replace(/\.(md|canvas)$/, "").replace(/\//g, " / ")])}, ok});
  return v?.choice || null;
}
async function itemToNote(L, id){
  const f = findEntry(L.doc, id); if (!f) return;
  const file = await pickFile(`Move “${plainText(f.e.text).slice(0, 40)}” to a note`, state.notes, "Move");
  const N = file && noteByFile(file); if (!N) { if (!state.notes.length) toast("No notes yet."); return; }
  const end = blockEnd(f.s.entries, f.i), lines = f.s.entries.slice(f.i, end).filter(x => x.type === "item")
    .map(x => `${"  ".repeat(Math.max(0, x.indent - f.e.indent))}- [${x.checked ? "x" : " "}] ${x.text}`);
  N.text = N.text.replace(/\s*$/, "") + "\n\n" + lines.join("\n") + ` (from [[${L.doc.title}]])\n`;
  queueNoteSave(N);
  mutate(() => f.s.entries.splice(f.i, end - f.i), L);
  toast(`Moved to “${stem(N.file)}”. It still shows on Today and the calendar.`, "Open the note", () => openNote(N.file));
}
async function itemToCanvas(L, id){
  const f = findEntry(L.doc, id); if (!f) return;
  const file = await pickFile("Put the item on which canvas?", state.canvases || [], "Put it there");
  const C = file && canvasByFile(file); if (!C){ if (!(state.canvases || []).length) toast("No canvases yet."); return; }
  const d = cvData(C); if (C.bad){ toast("That canvas file could not be read."); return; }
  const x1 = d.nodes.length ? Math.max(...d.nodes.map(n => n.x + n.width)) + 40 : 0, y0 = d.nodes.length ? Math.min(...d.nodes.map(n => n.y)) : 0;
  d.nodes.push({id:cvId(), type:"text", text:`${f.e.checked ? "✓ " : ""}${f.e.text}\n\nFrom the checklist [[${L.doc.title}]]`, x:Math.round(x1), y:Math.round(y0), width:280, height:140});
  C.text = JSON.stringify(d, null, "\t"); C.parsedFrom = C.text; queueNoteSave(C);
  toast(`Put on “${stem(C.file)}”.`, "Open the canvas", () => openNote(C.file));
}

function sectionMenu(anchor, sid){
  const L = cur(); const idx = L.doc.sections.findIndex(s => s.id === sid); const s = L.doc.sections[idx];
  const sc = secCounts(s);
  openMenu(anchor, [
    {label:"Rename", run:() => editSectionTitle(sid)},
    {label:"Add item", run:() => addItem(sid)},
    "-",
    {label:"Tick every item", run:() => mutate(() => itemsOf(s).forEach(e => { if (!e.checked && !e.skip) setChecked(e, true); }))},
    {label:"Untick every item", run:() => mutate(() => itemsOf(s).forEach(e => setChecked(e, false)))},
    sc.total ? {label:"Mark section not needed", run:() => mutate(() => itemsOf(s).forEach(e => { e.skip = true; e.checked = false; e.doneOn = null; }))}
             : sc.skip ? {label:"Mark section as needed", run:() => mutate(() => itemsOf(s).forEach(e => e.skip = false))} : null,
    "-",
    idx > 0 && {label:"Move section up", run:() => mutate(d => d.sections.splice(idx - 1, 0, ...d.sections.splice(idx, 1)))},
    idx < L.doc.sections.length - 1 && {label:"Move section down", run:() => mutate(d => d.sections.splice(idx + 1, 0, ...d.sections.splice(idx, 1)))},
    {label:"Tape colour"}, {swatches:c => mutate(() => s.colour = c), value:s.colour}, "-",
    {label:"Delete section", danger:true, run:async () => {
      const n = itemsOf(s).length;
      if (n && !await confirmBox("Delete this section?", `“${s.title || "Untitled"}” and its ${n} item${n === 1 ? "" : "s"} will be removed. You can undo straight afterwards.`, "Delete section")) return;
      mutate(d => d.sections.splice(idx, 1)); toast("Section deleted.", "Undo", undo);
    }},
  ]);
}

function moreMenu(anchor){
  const L = cur(); if (!L) return;
  openMenu(anchor, [
    {label:"Edit as Markdown", run:openRaw},
    {label:"Rename", run:editTitle},
    {label:noteFolder(L.file) ? `Move to folder… (now ${noteFolder(L.file)})` : "Move to folder…", run:() => moveListAsk(L)},
    {label:L.doc.group ? `Move to group… (now ${L.doc.group})` : "Move to group…", run:openGroup},
    {label:"Untick everything", run:async () => {
      if (await confirmBox("Untick everything?", "Every item on this list will be unticked. Items marked not needed stay that way. You can undo straight afterwards.", "Untick all"))
        mutate(d => d.sections.forEach(s => itemsOf(s).forEach(e => setChecked(e, false))));
    }},
    {label:"Undo   (Ctrl+Z)", run:undo},
    "-",
    {label:"Print A4 tick sheet…", run:openPrint},
    {label:"Export as .md", run:() => download(stem(L.file) + ".md", L.text)},
    {label:"Export all checklists (.zip)", run:() => exportZip("lists")},
    {label:"Export as plain .md (for other apps)", run:() => download(`${stem(L.file)} (plain).md`, plainExport(L.text))},
    {label:"Show in folder", run:openFolder},
    {label:"Save as a template…", run:() => saveTemplate(L)},
    {label:"Archive this list", run:() => archiveList(L)},
    "-", {label:"List colour"}, {swatches:c => mutate(d => d.colour = c), value:L.doc.colour}, "-",
    {label:"Delete checklist", danger:true, run:async () => {
      if (!await confirmBox("Delete this checklist?", `“${L.doc.title}” will be moved to the _bin folder inside the checklists folder. Move it back out to restore it.`, "Delete")) return;
      await flush(L);
      try { await api("POST", "api/delete", {file:L.file}); } catch (e){ toast("Could not delete: " + e.message); return; }
      state.lists = state.lists.filter(l => l !== L); state.current = state.lists[0]?.file || null; render(); toast("Moved to the bin.");
    }},
  ]);
}


/* ================= right-click menus ================= */
function cvContext(t, e){
  const C = cv.C, nodeEl = t.closest(".cv-node"), edgeEl = t.closest(".cv-edge");
  if (!C || C.bad) return [{label:"Fit everything in view", run:cvFit}];
  const colours = it => [{label:"Colour"}, ...CV_COLOURS.map(([v, name]) => ({label:(it.color === v ? "✓ " : "") + name, run:() => cvMutate(() => it.color = v)})),
    {label:(!it.color ? "✓ " : "") + "No colour", run:() => cvMutate(() => delete it.color)}];
  if (nodeEl && cv.multi.size > 1 && cv.multi.has(nodeEl.dataset.id)){
    const ns = cvPicked();
    return [{label:`${ns.length} cards picked`},
      {label:"Put them in a group", run:cvGroupPicked},
      {label:"Copy   (Ctrl+C)", run:() => cvCopy(false)},
      {label:"Duplicate   (Ctrl+D)", run:() => { const keep = cv.clip; cvCopy(false); cvPaste(); cv.clip = keep; }},
      "-", {label:"Colour"}, ...CV_COLOURS.map(([v, name]) => ({label:name, run:() => cvMutate(() => ns.forEach(m => m.color = v))})), {label:"No colour", run:() => cvMutate(() => ns.forEach(m => delete m.color))},
      "-", {label:`Delete ${ns.length} cards`, danger:true, run:cvDeletePicked}];
  }
  if (nodeEl){
    const n = cvNode(nodeEl.dataset.id); if (!n) return null;
    cv.multi.clear(); cv.sel = {kind:"node", id:n.id}; cvSelClasses();
    const isNote = n.type === "file" && !IMG_EXT.test(n.file || "");
    return [
      n.type === "text" && {label:"Edit text", run:() => cvEditNode(n.id)},
      isNote && noteByFile(n.file) && {label:`Open “${stem(n.file)}”`, run:() => openNote(n.file)},
      n.type === "group" && {label:"Rename group…", run:cvLabel},
      {label:"Duplicate", run:() => { const copy = structuredClone(n); delete copy.id; cvAddNode({...copy, x:n.x + 30, y:n.y + 30}); }},
      {label:"Bring to front", run:() => cvMutate(d => { d.nodes = [...d.nodes.filter(x => x !== n), n]; })},
      {label:"Send to back", run:() => cvMutate(d => { d.nodes = [n, ...d.nodes.filter(x => x !== n)]; })},
      "-", ...colours(n), "-",
      {label:"Delete card", danger:true, run:cvDelete},
    ];
  }
  if (edgeEl){
    const ed = cvData(C).edges.find(x => x.id === edgeEl.dataset.edge); if (!ed) return null;
    cv.sel = {kind:"edge", id:ed.id}; cvSelClasses();
    const way = ed.fromEnd === "arrow" ? "both" : (ed.toEnd ?? "arrow") === "none" ? "none" : "one";
    const setWay = w => cvMutate(() => { delete ed.fromEnd; delete ed.toEnd; if (w === "both"){ ed.fromEnd = "arrow"; ed.toEnd = "arrow"; } else if (w === "none") ed.toEnd = "none"; });
    return [
      {label:ed.label ? "Change label…" : "Add a label…", run:cvLabel},
      {label:(way === "one" ? "✓ " : "") + "Arrow one way", run:() => setWay("one")},
      {label:(way === "both" ? "✓ " : "") + "Arrows both ways", run:() => setWay("both")},
      {label:(way === "none" ? "✓ " : "") + "No arrows", run:() => setWay("none")},
      {label:"Reverse direction", run:() => cvMutate(() => { [ed.fromNode, ed.toNode] = [ed.toNode, ed.fromNode]; [ed.fromSide, ed.toSide] = [ed.toSide, ed.fromSide]; for (const k of ["fromSide", "toSide"]) if (ed[k] === undefined) delete ed[k]; })},
      "-", ...colours(ed), "-",
      {label:"Delete line", danger:true, run:cvDelete},
    ];
  }
  const p = e.clientX || e.clientY ? cvPoint(e) : cvCentre();
  cv.sel = null; cvSelClasses();
  return [
    {label:"Add a text card here", run:() => cvAddNode({type:"text", text:"", x:p.x - 130, y:p.y - 30, width:260, height:120}, true)},
    {label:"Add a note here…", run:() => cvAdd("file", {x:p.x + 200, y:p.y + 170})},
    {label:"Add a group here", run:() => { const id = cvId(); cvMutate(d => d.nodes.unshift({id, type:"group", label:"Group", x:Math.round(p.x), y:Math.round(p.y), width:500, height:340})); cv.sel = {kind:"node", id}; cvSelClasses(); cvLabel(); }},
    "-",
    cv.clip && {label:"Paste   (Ctrl+V)", run:cvPaste},
    {label:"Select all cards   (Ctrl+A)", run:() => cvSetMulti(cvData(C).nodes.map(x => x.id))},
    {label:(prefs.cvSnap ? "✓ " : "") + "Snap to grid", run:cvToggleSnap},
    {label:"Fit everything in view", run:cvFit},
    {label:"Zoom in", run:() => { const w = $("#cv-wrap"); cvZoomAt(w.clientWidth / 2, w.clientHeight / 2, 1.25); }},
    {label:"Zoom out", run:() => { const w = $("#cv-wrap"); cvZoomAt(w.clientWidth / 2, w.clientHeight / 2, .8); }},
    cv.undo.length && {label:"Undo   (Ctrl+Z)", run:cvUndo},
    "-",
    {label:"Rename canvas", run:editNoteTitle},
  ];
}
const VIEW_LABELS = [["live", "Live"], ["edit", "Markdown"], ["split", "Side by side"], ["read", "Read"]];
function generalMenu(){
  return [
    {label:"+ New list", run:() => newList()},
    {label:"+ New folder for lists", run:newListFolder},
    {label:"+ New note", run:() => newNote()},
    {label:"+ New canvas", run:() => newCanvas()},
    {label:"Today's note", run:dailyNote},
    "-",
    {label:"Commands…   (" + keyLabel(actionKey(ACTIONS[0])) + ")", run:() => openPalette()},
    {label:"Jump to a note or list…   (Ctrl+O)", run:openSwitcher},
    {label:"Find in all notes…", run:() => openFind(true)},
    {label:"Keyboard shortcuts…", run:() => openKeys()},
    {label:"Search   ( / )", run:() => $("#search").focus()},
    {label:"Graph of links   (Ctrl+G)", run:openGraph},
    {label:"Flashcards", run:() => reviewCards()},
    "-",
    {label:"Export all notes (.zip)", run:() => exportZip("notes")},
    {label:"Preferences", run:openPrefs},
  ];
}
/* Work out what was right-clicked and return the menu for it (null: let Windows show its own menu). */
function contextItems(t, e){
  const sel = getSelection(), text = sel && !sel.isCollapsed ? sel.toString().trim() : "";
  if (text && sel.anchorNode && t.contains(sel.anchorNode) || text && sel.containsNode?.(t, true)){
    const short = text.replace(/\s+/g, " ").slice(0, 40);
    return [
      {label:"Copy", run:() => navigator.clipboard.writeText(text).then(() => toast("Copied."), () => document.execCommand("copy"))},
      {label:`Search everywhere for “${short}${text.length > 40 ? "…" : ""}”`, run:() => { state.search = text.toLowerCase(); $("#search").value = text; goSearch(); }},
      text.length <= 80 && !/[\\/:*?"<>|\n]/.test(text) && {label:`Make a note called “${short}”`, run:() => createNote(text).catch(() => toast("Could not make the note."))},
    ];
  }
  if (t.closest("#cv-wrap")) return t.closest(".cv-bar") ? [] : cvContext(t, e);
  const wl = t.closest(".wlink");
  if (wl){
    const l = splitLink(wl.dataset.link || ""), f = l.name ? findNamed(l.name) : {N:curNote()};
    return [
      {label:f.N || f.L ? `Open “${l.label}”` : `Make the note “${l.name}”`, run:() => openLink(wl.dataset.link)},
      f.N && {label:"Open in a new tab", run:() => openLink(wl.dataset.link, {ctrlKey:true})},
      f.N && {label:"Open in the right pane", run:() => p2Open(f.N.file, l.head)},
      f.N && {label:"Open in its own window", run:() => openNoteWindow(f.N.file)},
      (f.N || f.L) && {label:"Preview", run:() => showHover(wl)},
      {label:"Copy the link", run:() => navigator.clipboard.writeText(`[[${wl.dataset.link}]]`).then(() => toast("Copied."))},
    ];
  }
  if (t.closest("#pane2")){ const P = prefs.pane2; return [{label:"Open it in the main pane", run:() => P?.file && openNote(P.file)}, {label:"Close the right pane", run:p2Close}]; }
  const bmEl = t.closest("[data-bm]");
  if (bmEl){ bmMenu(e.__at, bmEl.dataset.bm); return []; }
  const tag = t.closest(".tag[data-tag], .tag-pick[data-tag]");
  if (tag){
    const tg = tag.dataset.tag;
    return [
      state.view === "list" && {label:`Show only #${tg} on this list`, run:() => { state.tags.add(tg); render(); }},
      {label:`Show notes tagged #${tg}`, run:() => { setView("notes"); state.search = "#" + tg.toLowerCase(); $("#search").value = state.search; render(); }},
      {label:`Search everywhere for #${tg}`, run:() => { state.search = "#" + tg.toLowerCase(); $("#search").value = state.search; goSearch(); }},
    ];
  }
  const img = t.closest("img.md-img");
  if (img){
    const name = decodeURIComponent(img.getAttribute("src").split("/").pop());
    return [{label:"Copy ![[" + name + "]]", run:() => navigator.clipboard.writeText(`![[${name}]]`).then(() => toast("Copied."))},
      {label:"Show in the notes folder (attachments)", run:() => api("POST", "api/open-folder", {kind:"notes"}).catch(() => toast("Could not open the folder."))}];
  }
  const fc = t.closest(".file-card[data-file]");
  if (fc){
    const n = fc.dataset.file;
    return [/\.pdf$/i.test(n) && {label:"Read beside the note", run:() => pdfOpen(n)}, {label:"Open in its own app", run:() => api("POST", "api/open-attachment", {name:n}).catch(() => toast("Could not open it."))},
      {label:"Show in folder", run:() => revealAttachment(n)}, {label:`Copy ![[${n}]]`, run:() => navigator.clipboard.writeText(`![[${n}]]`).then(() => toast("Copied."))}];
  }
  const code = t.closest(".code-wrap");
  if (code){
    const src = code.querySelector("code")?.textContent || "", lang = code.querySelector(".code-lang")?.textContent || "";
    return [{label:"Copy code", run:() => navigator.clipboard.writeText(src).then(() => toast("Copied."))},
      {label:"Copy as Markdown", run:() => navigator.clipboard.writeText("```" + lang + "\n" + src + "\n```").then(() => toast("Copied."))}];
  }
  const box = t.closest("button.md-box");
  if (box) return [{label:box.getAttribute("aria-checked") === "true" ? "Untick" : "Tick", run:() => box.click()}];
  const chip = t.closest(".cal-chip[data-file]");
  if (chip){ const L = listByFile(chip.dataset.file); if (L){ itemMenu(e.__at, L, chip.dataset.id); return []; } }
  const li = t.closest(".item[data-id]");
  if (li && t.closest("#sheet")){ const L = listByFile(li.dataset.file) || cur(); if (L){ itemMenu(e.__at, L, li.dataset.id); return []; } }
  const head = t.closest(".sec-head[data-sid]");
  if (head && state.view === "list" && cur()){ sectionMenu(e.__at, head.dataset.sid); return []; }
  const day = t.closest(".cal-day[data-day]");
  if (day){
    const d = day.dataset.day;
    return [{label:`Add an item on ${longDate(d)}`, run:() => { state.calDay = d; render(); setTimeout(() => $("#cal-add-text")?.focus(), 0); }},
      {label:"Show this day's items", run:() => { state.calDay = d; render(); }}];
  }
  const lf = t.closest("#side .grp[data-list-folder]");
  if (lf){ listFolderMenu(e.__at, lf.dataset.listFolder); return []; }
  if (t.closest("#side .grp")) return [{label:"+ New list", run:() => newList("")}, {label:"+ New folder for lists", run:newListFolder}, {label:"Export all checklists (.zip)", run:() => exportZip("lists")}];
  const card = t.closest("#side .card[data-file]");
  if (card){
    if (state.view !== "list" || state.current !== card.dataset.file){ setView("list", card.dataset.file); render(); }
    moreMenu(e.__at); return [];
  }
  const sideView = t.closest("#side .card[data-view]");
  if (sideView){
    const v = sideView.dataset.view;
    return [{label:"Open", run:() => sideView.click()},
      ...(v === "notes" ? [{label:"+ New note", run:() => newNote()}, {label:"+ New canvas", run:() => newCanvas()}, {label:"Today's note", run:dailyNote}, {label:"Flashcards", run:() => reviewCards()}]
        : v === "calendar" ? [{label:"Term dates…", run:openTerms}, {label:"Show in Outlook…", run:openOutlook}] : [])];
  }
  const tn = t.closest(".tn[data-note]");
  if (tn){
    const f = tn.dataset.note, open = state.note === f && state.view === "notes";
    const cur0 = curNote() || curCanvas(); if (cur0 && !open) flushNote(cur0);
    if (!open){ if (lp.open) lpClose(false); setView("notes"); state.note = prefs.note = f; savePrefs(); render(); }
    const at = {x:e.__at.x, y:e.__at.y, el:$(`#note-tree .tn[data-note="${CSS.escape(f)}"]`)};
    f.endsWith(".canvas") ? canvasMenu(at) : noteMenu(at);
    return [];
  }
  const tf = t.closest(".tf[data-folder]");
  if (tf){ folderMenu(e.__at, tf.dataset.folder); return []; }
  if (t.closest("#note-tree")) return [{label:"+ New note", run:() => newNote("")}, {label:"+ New folder", run:() => newFolder("")}, {label:"+ New canvas", run:() => newCanvas("")}, {label:"Today's note", run:dailyNote}, "-", {label:"Export all notes (.zip)", run:() => exportZip("notes")}, {label:"Find in all notes…", run:() => openFind(true)}];
  if (t.closest("#note-tree"))
    return [{label:"+ New note", run:() => newNote("")}, {label:"+ New folder", run:() => newFolder("")}, {label:"+ New canvas", run:() => newCanvas("")}, {label:"Today's note", run:dailyNote}];
  if (state.view === "notes" && curCanvas() && t.closest("#sheet")){ canvasMenu(e.__at); return []; }
  if (state.view === "notes" && curNote() && t.closest("#sheet")){
    const N = curNote(), mode = noteMode(N), blk = t.closest(".lp-block"), hd = t.closest(".md-h");
    const hText = hd && (headingsOf(N.text).find(h => headKey(h.text) === hd.dataset.h)?.text || hd.textContent.trim());
    const extra = [
      blk && {label:"Edit this part", run:() => lpClickBlock(blk, null)},
      hd && {label:"Bookmark this heading", run:() => bmAdd({type:"file", path:N.file, subpath:"#" + hText})},
      hd && {label:"Copy a link to this heading", run:() => navigator.clipboard.writeText(`[[${stem(N.file)}#${hText}]]`).then(() => toast("Copied."))},
      blk && !hd && {label:"Copy a link to this block", run:() => { const id = ensureBlockId(N, lpLine(+blk.dataset.to)); rerenderNote(); navigator.clipboard.writeText(`[[${stem(N.file)}#^${id}]]`).then(() => toast(`Copied [[${stem(N.file)}#^${id}]].`)); }},
      ...VIEW_LABELS.filter(([m]) => m !== mode).map(([m, l]) => ({label:`Show as ${l}`, run:() => setNoteMode(N, m)})),
      {label:"Outline: jump to a heading…", run:() => outlineMenu(e.__at.el || $("#note-title"))},
      ...(mode !== "edit" && mode !== "split" ? [{label:"Fold all headings", run:() => foldAll(true)}, {label:"Unfold all headings", run:() => foldAll(false)}] : []),
      {label:"Find in this note…   (Ctrl+F)", run:() => openFind(false)},
      "-",
    ];
    noteMenu(e.__at, extra); return [];
  }
  if (state.view === "list" && cur() && t.closest("#sheet")){
    const L = cur();
    return [
      {label:"Add an item", run:() => addItem(L.doc.sections[L.doc.sections.length - 1]?.id)},
      {label:"Add a section", run:addSection},
      "-",
      {label:"List options…", run:() => moreMenu(e.__at)},
    ];
  }
  return generalMenu();
}
document.addEventListener("contextmenu", e => {
  if (e.defaultPrevented || MODE || document.body.classList.contains("mini")) return;
  const t = e.target;
  if (!(t instanceof Element)) return;
  if (t.closest("input, textarea, select, [contenteditable=true], [contenteditable=plaintext-only], dialog")) return;   // Windows' own menu: spelling, cut, copy, paste
  if (t.closest("#menu")){ e.preventDefault(); return; }
  const keyboard = e.clientX === 0 && e.clientY === 0;
  const r = t.getBoundingClientRect();
  e.__at = keyboard ? {x:r.left + 12, y:Math.min(r.bottom, innerHeight - 20), el:t} : {x:e.clientX, y:e.clientY, el:t.closest("button, [tabindex], a") || null};
  const items = contextItems(t, e);
  if (!items) return;
  e.preventDefault(); hideHover();
  if (items.filter(Boolean).length) openMenu(e.__at, items);
});

function dialog(id, setup, done){
  const d = $(id); d.returnValue = ""; setup?.(d); d.showModal();
  d.addEventListener("close", () => done(d.returnValue, d), {once:true});
}
function confirmBox(title, text, ok){
  return new Promise(res => dialog("#dlg-confirm", () => {
    $("#confirm-title").textContent = title; $("#confirm-text").textContent = text; $("#confirm-ok").textContent = ok || "OK";
  }, v => res(v === "ok")));
}

function openDate(L, id){
  const f = findEntry(L.doc, id); if (!f) return;
  const today = todayIso();
  const nextMon = addDays(today, ((8 - new Date().getDay()) % 7) || 7);
  const d = new Date(); const monthEnd = iso(new Date(d.getFullYear(), d.getMonth() + 1, 0));
  const quick = [["Today", today], ["Tomorrow", addDays(today, 1)], ["Next Monday", nextMon], ["In a week", addDays(today, 7)], ["End of month", monthEnd]];
  dialog("#dlg-date", () => {
    $("#date-item").textContent = withDue(f.e.text, null) || "Empty item";
    $("#date-input").value = dueOf(f.e.text) || "";
    $("#time-input").value = timeOf(f.e.text) || "";
    $("#date-clear").hidden = !dueOf(f.e.text);
    $("#date-warn").textContent = ""; setTimeout(() => $("#date-input").dispatchEvent(new Event("input")));
    $("#date-quick").innerHTML = quick.map(([n, v]) => `<button type="button" class="btn" data-date="${v}">${n}</button>`).join("");
  }, v => {
    const val = $("#date-input").value;
    if (v === "clear") mutate(() => f.e.text = withDue(f.e.text, null), L);
    else if (v === "ok" && validIso(val)) mutate(() => f.e.text = withDue(f.e.text, val, hhmm($("#time-input").value)), L);
  });
}
$("#date-quick").addEventListener("click", e => { const b = e.target.closest("[data-date]"); if (b){ $("#date-input").value = b.dataset.date; $("#date-input").dispatchEvent(new Event("input")); } });

function openGroup(){
  const L = cur();
  dialog("#dlg-group", () => { $("#group-input").value = L.doc.group || ""; }, v => {
    if (v !== "ok") return;
    const g = cleanGroup($("#group-input").value);
    if (g !== L.doc.group) mutate(d => d.group = g, L);
  });
}

function openRaw(){
  const L = cur();
  dialog("#dlg-raw", () => { $("#raw-text").value = L.text; }, v => {
    if (v !== "ok") return;
    const t = $("#raw-text").value.replace(/\r\n?/g, "\n");
    if (t === L.text) return;
    const oldTitle = L.doc.title;
    L.undo.push(L.text); state.lastEdited = L.file; L.text = t; L.doc = parse(t, stem(L.file));
    render(); queueSave(L);
    if (L.doc.title !== oldTitle) renameFile(L, L.doc.title);
  });
}

/* ---------- A4 tick sheet ---------- */
const printOpts = () => ({ticked:$("#pr-ticked").checked, blank:$("#pr-blank").checked, skip:$("#pr-skip").checked, notes:$("#pr-notes").checked, cols:$("#pr-cols").checked});
function buildPrint(L, o){
  const {done, total} = counts(L.doc);
  const printed = new Date().toLocaleDateString("en-GB", {day:"numeric", month:"long", year:"numeric"});
  let h = `<header class="p-head"><h1>${esc(L.doc.title)}</h1><div class="p-sub">${o.blank ? "" : `${done} of ${total} done · `}Printed ${printed}</div></header><div class="p-body${o.cols ? " two" : ""}">`;
  for (const s of L.doc.sections){
    const keep = s.entries.filter(e => e.type === "note" || ((o.ticked || o.blank || !e.checked) && (o.skip || !e.skip)));
    if (!keep.some(e => e.type === "item")) continue;
    h += `<section class="p-sec"><h2>${esc(s.title || L.doc.title)}</h2>`;
    for (const e of keep){
      if (e.type === "note"){ h += `<p class="p-snote">${plain(e.text)}</p>`; continue; }
      const mark = o.blank ? "" : e.checked ? P_TICK : e.skip ? "–" : "";
      h += `<div class="p-item${!o.blank && (e.checked || e.skip) ? " p-done" : ""}" style="margin-left:${e.indent * 6}mm"><span class="p-box">${mark}</span>
        <div><span class="p-text">${plain(e.text)}</span>${e.skip && !o.blank ? " <i>(not needed)</i>" : ""}${o.notes && e.note.length ? `<div class="p-note">${e.note.map(plain).join("<br>")}</div>` : ""}</div></div>`;
    }
    h += `</section>`;
  }
  $("#print-area").innerHTML = h + "</div>";
}
function openPrint(){
  if (inMacApp() && cur()){ api("POST", "api/open-browser", {path:"/?print=list&file=" + encodeURIComponent(cur().file)}).then(() => toast("Opened in your browser to print."), () => toast("Could not open the browser.")); return; }
  const L = cur();
  dialog("#dlg-print", null, v => {
    if (v !== "ok") return;
    buildPrint(L, printOpts());
    document.body.classList.add("printing");
    setTimeout(() => print(), 50);
  });
}
addEventListener("beforeprint", () => {          // Ctrl+P prints the tick sheet too
  if (document.body.classList.contains("printing")) return;
  if (state.view === "list" && cur()) buildPrint(cur(), {ticked:true, blank:false, skip:false, notes:true, cols:true});
  else if (state.view === "notes" && curNote()) $("#print-area").innerHTML = `<article class="note-print"><h1>${esc(stem(curNote().file))}</h1><div class="note-read">${mdHTML(curNote().text)}</div></article>`;
  else $("#print-area").innerHTML = `<p>Open a checklist to print it.</p>`;
});
addEventListener("afterprint", () => document.body.classList.remove("printing"));

async function exportZip(what, folder = ""){
  await Promise.all([...state.notes.map(flushNote), ...(state.canvases || []).map(flushNote), ...state.lists.map(flush)]);
  toast("Making the zip…");
  try {
    const r = await api("POST", "api/export", {what, folder});
    toast(`Saved “${r.name}” in your Downloads folder (${r.count} file${r.count === 1 ? "" : "s"}${what === "lists" ? "" : ", plus the pictures and files they use"}).`);
  } catch (e){ toast("Could not export: " + e.message); }
}
/* Files are saved by the app itself, so they land in Downloads in every window (the Mac app can't take browser downloads). */
async function download(name, text, type = "text/markdown;charset=utf-8"){
  try { const r = await api("POST", "api/download", {name, text, reveal:false}); toast(`Saved “${r.name}” in your Downloads folder.`); return; } catch {}
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([text], {type}));
  a.download = name; document.body.append(a); a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 2000);
  toast(`Exported “${name}” to your Downloads folder.`);
}

async function createList(title, text, folder = ""){
  const r = await api("POST", "api/lists", {title, text, folder});
  state.lists.push(load({file:r.file, mtime:r.mtime, text}));
  setView("list", r.file);
  render();
  return cur();
}

function newList(inFolder){
  const folder = typeof inFolder === "string" ? inFolder : state.view === "list" && cur() ? noteFolder(cur().file) : "";
  loadTemplates().then(() => {
    const sel = $("#new-template");
    sel.innerHTML = `<option value="">A blank list</option>` + state.templates.map(t => `<option value="${esc(t.file)}">Template: ${esc(parse(t.text, stem(t.file)).title)}</option>`).join("");
  });
  dialog("#dlg-new", () => { $("#new-title").value = ""; $("#new-template").innerHTML = `<option value="">A blank list</option>`; $("#new-group").value = (state.view === "list" && cur()?.doc.group) || ""; }, async v => {
    const t = oneLine($("#new-title").value);
    if (v !== "ok" || !t) return;
    const g = cleanGroup($("#new-group").value);
    const tpl = state.templates.find(x => x.file === $("#new-template").value);
    try {
      if (tpl){
        const d = parse(fillListTemplate(tpl.text, t), t); d.title = t; if (g) d.group = g;
        await createList(t, serialize(d), folder);
        toast(`Started from the template “${stem(tpl.file)}”.`);
      } else {
        const L = await createList(t, `# ${t}${g ? ` <!-- group: ${g} -->` : ""}\n\n## To do\n`, folder);
        addItem(L.doc.sections[0].id);
      }
    } catch (e){ toast("Could not create the list: " + e.message); }
  });
}

async function importFiles(files){
  let n = 0;
  for (const file of files){
    if (!/\.(md|markdown|txt)$/i.test(file.name)) continue;
    let text = normalise(await file.text(), true);
    const name = file.name.replace(/\.(md|markdown|txt)$/i, "");
    if (!/^#\s+\S/.test(text.split("\n").find(l => l.trim()) || "")) text = `# ${name}\n\n` + text;
    const doc = parse(text, name);
    try { await createList(doc.title, serialize(doc)); n++; } catch (e){ toast(`Could not import ${file.name}: ${e.message}`); }
  }
  if (n) toast(n === 1 ? "Imported 1 checklist." : `Imported ${n} checklists.`);
}

function merge(doc, add){
  let added = 0;
  for (const s of add.sections){
    let target = doc.sections.find(x => x.title.toLowerCase() === (s.title || "").toLowerCase());
    if (!target && !s.title) target = doc.sections.find(x => x.title.toLowerCase() === "added");
    if (!target){ target = newSection(s.title || "Added"); target.colour = s.colour; doc.sections.push(target); }
    const have = new Set(target.entries.map(e => e.text.toLowerCase()));
    for (const e of s.entries){ if (e.type === "item" && have.has(e.text.toLowerCase())) continue; target.entries.push(e); if (e.type === "item") added++; }
  }
  return added;
}

function openImport(){
  dialog("#dlg-import", d => {
    $("#import-text").value = "";
    d.querySelector('[value="here"]').disabled = !cur();
    d.querySelector(cur() ? '[value="here"]' : '[value="new"]').checked = true;
  }, async (v, d) => {
    const raw = $("#import-text").value;
    if (v !== "ok" || !raw.trim()) return;
    const text = normalise(raw, $("#import-bullets").checked);
    if (d.querySelector('[name="import-where"]:checked').value === "new"){
      const firstLine = text.split("\n").find(l => l.trim()) || "";
      const doc = parse(/^#\s/.test(firstLine) ? text : `# New checklist\n\n${text}`);
      try { await createList(doc.title, serialize(doc)); toast(`Made “${doc.title}”.`); } catch (e){ toast("Could not create the list: " + e.message); }
    } else {
      const add = parse(/^#\s/.test(text.trimStart()) ? text : "# x\n" + text);
      let n = 0; mutate(doc => n = merge(doc, add));
      toast(n === 1 ? "Added 1 item." : `Added ${n} items.`, "Undo", undo);
    }
  });
}

async function openFolder(){ try { await api("POST", "api/open-folder", {}); } catch { toast("Could not open the folder."); } }

let toastTimer;
function toast(msg, act, fn){
  $("#toast-msg").textContent = msg;
  const b = $("#toast-act"); b.hidden = !act; b.textContent = act || ""; b.onclick = () => { $("#toast").classList.remove("show"); fn(); };
  $("#toast").classList.add("show"); clearTimeout(toastTimer);
  toastTimer = setTimeout(() => $("#toast").classList.remove("show"), act ? 7000 : 4000);
}
