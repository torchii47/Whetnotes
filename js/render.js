"use strict";
// Drawing lists and the calendar.
// One of the page's scripts: they load in order (see index.html) and share one set of names.

/* ================= rendering ================= */
const $ = s => document.querySelector(s);
const IS_MAC = /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);
window.runAction = id => {                               // the Mac menu bar runs Whetnotes' commands through here
  if (id === "updates"){ openPrefs(); setTimeout(() => $("#pref-upd-check")?.click(), 300); return; }
  const a = ACTIONS.find(x => x.id === id);
  if (!a) return;
  if (a.when && !a.when()){ toast(`“${a.name}” works when a note is open.`); return; }
  a.run();
};
const inMacApp = () => IS_MAC && !!window.pywebview;   // WKWebView: printing and downloads go through the browser / the app
if (IS_MAC){                                             // the Mac window has no title bar: leave room for its buttons
  const macWindow = () => window.pywebview && document.body.classList.add("mac-window");
  macWindow(); addEventListener("pywebviewready", macWindow);
}
const MOD = IS_MAC ? "Cmd" : "Ctrl";
const TICK = `<svg viewBox="0 0 44 44" aria-hidden="true"><path d="M9 24c3 2 6 5 8 9c4-9 10-18 21-27"/></svg>`;
const DASH = `<svg viewBox="0 0 28 28" aria-hidden="true"><path d="M7 14.5c5-.8 10-.6 14-.2"/></svg>`;
const P_TICK = `<svg viewBox="0 0 44 44" aria-hidden="true"><path d="M9 24c3 2 6 5 8 9c4-9 10-18 21-27"/></svg>`;
const CARET = `<svg class="caret" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 9c3 3 5 5 7 7c2-2 4-5 7-7"/></svg>`;
const DOTS = `<svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><circle cx="5" cy="12" r="2"/><circle cx="12" cy="12" r="2"/><circle cx="19" cy="12" r="2"/></svg>`;
const ICON_CAL = `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="4" y="5" width="16" height="15" rx="1.5"/><path d="M4 10h16M9 3v4M15 3v4"/></svg>`;
const ICON_NOTE = `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 3h9l4 4v14H6z"/><path d="M9 11h7M9 15h7"/></svg>`;
const ICON_REVIEW = `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 19h16M7 16V10M12 16V5M17 16v-8"/></svg>`;
const ICON_ARCHIVE = `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="4" width="18" height="5" rx="1"/><path d="M5 9v10h14V9M10 13h4"/></svg>`;
const PIN = `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 4h6l-1 6l4 3v2H6v-2l4-3z"/><path d="M12 15v6"/></svg>`;

function ring(done, total){
  const r = 15, c = 2 * Math.PI * r, p = total ? done / total : 0;
  return `<svg class="ring" width="40" height="40" viewBox="0 0 40 40" aria-hidden="true"><circle cx="20" cy="20" r="${r}" fill="none" stroke="var(--track)" stroke-width="5"/>
    <circle cx="20" cy="20" r="${r}" fill="none" stroke="var(--line)" stroke-width="5" stroke-dasharray="${c * p} ${c}" transform="rotate(-90 20 20)" stroke-linecap="round"/>
    ${total && done === total ? `<path d="M13 21l5 5l9-11" fill="none" stroke="var(--line)" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/>` : `<text x="20" y="24" text-anchor="middle" font-size="10" font-family="Segoe UI" font-weight="700" fill="var(--ink)">${Math.round(p * 100)}%</text>`}</svg>`;
}

function allGroups(){ return [...new Set(state.lists.map(l => l.doc.group).filter(Boolean))].sort((a, b) => a.localeCompare(b, "en-GB", {sensitivity:"base"})); }

function renderSide(){
  const t = todayItems().filter(x => x.group !== "done" && x.group !== "ntask");
  const over = t.filter(x => x.group === "over").length, due = t.filter(x => x.group === "today" || x.group === "week").length, pin = t.filter(x => x.group === "pin").length;
  const bits = [over && `${over} overdue`, due && `${due} due soon`, pin && `${pin} pinned`].filter(Boolean);
  let html = `<button class="card today-card${state.view === "today" ? " current" : ""}" data-view="today" style="--c-tape:var(--line)" aria-current="${state.view === "today"}">
    <span class="t">Today</span><span class="badge${over ? " over" : ""}" aria-hidden="true">${t.length}</span>
    <span class="sub">${bits.join(" · ") || "Nothing due this week"}</span></button>`;
  const month = todayIso().slice(0, 7);
  const dueMonth = taskSources().reduce((n, L) => n + L.doc.sections.reduce((m, s) => m + itemsOf(s).filter(e => !e.checked && !e.skip && (dueOf(e.text) || "").startsWith(month)).length, 0), 0);
  const side = (view, name, sub, icon) => `<button class="card${state.view === view ? " current" : ""}" data-view="${view}" style="--c-tape:var(--line)" aria-current="${state.view === view}">
    <span class="t">${icon}${name}</span><span class="sub">${sub}</span></button>`;
  const plural = (n, w) => `${n} ${w}${n === 1 ? "" : "s"}`;
  html += `<div class="side-pair">${side("calendar", "Calendar", dueMonth ? `${dueMonth} due this month` : "Nothing due this month", ICON_CAL)}${side("notes", "Notes", plural(state.notes.length, "note"), ICON_NOTE)}
    ${side("review", "Review", `${weekTicked()} ticked this week`, ICON_REVIEW)}${side("archive", "Archive", plural(state.archive.length, "list"), ICON_ARCHIVE)}</div>`;
  const byTitle = (a, b) => a.doc.title.localeCompare(b.doc.title, "en-GB", {sensitivity:"base"});
  const groups = allGroups(), folders = state.listFolders || [];
  const card = L => {
    const {done, total} = counts(L.doc);
    const c = colour(L.doc.colour) || hashColour(L.doc.title);
    const on = state.view === "list" && L.file === state.current;
    return `<button class="card${on ? " current" : ""}" data-file="${esc(L.file)}" draggable="true" style="${cssVars(c)}" aria-current="${on}">
      <span class="t">${esc(L.doc.title)}</span>${ring(done, total)}
      <span class="sub">${total ? `${done} of ${total} done` : "No items yet"}</span></button>`;
  };
  // folders of lists first (real sub-folders of the checklists folder), then groups (<!-- group: X --> in the file)
  const keyOf = L => noteFolder(L.file) ? "f:" + noteFolder(L.file) : L.doc.group ? "g:" + L.doc.group : "";
  const keys = [...folders.map(f => "f:" + f), ...groups.filter(g => state.lists.some(l => keyOf(l) === "g:" + g)).map(g => "g:" + g)];
  if (!keys.length) html += state.lists.slice().sort(byTitle).map(card).join("");
  else for (const k of [...keys, ""]){
    const lists = state.lists.filter(l => keyOf(l) === k).sort(byTitle);
    const isFolder = k.startsWith("f:"), name = k.slice(2);
    if (!lists.length && !isFolder) continue;
    const pk = isFolder ? k : name || "-", closed = !!prefs.groups[pk];
    html += `<button class="grp${closed ? " closed" : ""}" data-group="${esc(pk)}"${isFolder ? ` data-list-folder="${esc(name)}"` : ""} aria-expanded="${!closed}" title="${isFolder ? "A folder inside the checklists folder" : name ? "A group" : ""}">${CARET}${isFolder ? ICON_FOLDER_S : ""}${esc(isFolder ? name.replace(/\//g, " / ") : name || "Other lists")} <span class="n">${lists.length}</span></button>`;
    if (!closed) html += lists.map(card).join("");
  }
  if (!state.lists.length) html += `<p class="side-foot">No checklists yet.</p>`;
  $("#cards").innerHTML = html;
  $("#group-list").innerHTML = groups.map(g => `<option value="${esc(g)}">`).join("");
}

const ICON_FOLDER_S = `<svg class="list-folder-ic" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linejoin="round" aria-hidden="true"><path d="M3 6h6l2 2h10v11H3z"/></svg>`;
async function moveList(L, folder, create){
  await flush(L);
  try {
    const r = await api("POST", "/api/list-move", {file:L.file, folder, create:!!create});
    if (r.file !== L.file){
      for (const p of [prefs.collapsed, prefs.hide]) if (L.file in p){ p[r.file] = p[L.file]; delete p[L.file]; }
      if (state.current === L.file) state.current = prefs.current = r.file;
      if (state.lastEdited === L.file) state.lastEdited = r.file;
      L.file = r.file; L.mtime = r.mtime; savePrefs();
    }
    await refresh(true);
    toast(folder ? `Moved to the folder “${folder.replace(/\//g, " / ")}”.` : "Moved out of its folder.");
  } catch (e){ toast("Could not move the list: " + e.message); }
}
async function moveListAsk(L){
  const folders = state.listFolders || [];
  const v = await ask({title:`Move “${L.doc.title}” to a folder`, text:"", textLabel:"Or make a new folder (inside the one chosen above)", optional:true,
    choice:{label:"Folder", options:[["", "Not in a folder"], ...folders.map(f => [f, f.replace(/\//g, " / ")])], value:noteFolder(L.file)}, ok:"Move",
    note:"Folders are real folders inside the checklists folder, so they show in File Explorer and Finder too."});
  if (!v) return;
  const extra = v.text.replace(/[\\/:*?"<>|]/g, "").trim();
  const folder = extra ? (v.choice ? v.choice + "/" : "") + extra : v.choice;
  if (folder === noteFolder(L.file)) return;
  moveList(L, folder, !!extra);
}
async function listFolderMenu(anchor, path){
  openMenu(anchor, [
    {label:"+ New list in this folder", run:() => newList(path)},
    {label:"+ New folder inside…", run:async () => {
      const v = await ask({title:"New folder", text:"", textLabel:"Name", ok:"Create"}); if (!v?.text) return;
      try { await api("POST", "/api/list-folder", {action:"create", folder:path, name:v.text}); await refresh(true); } catch (e){ toast("Could not make the folder: " + e.message); }
    }},
    {label:"Rename folder…", run:async () => {
      const v = await ask({title:"Rename folder", text:path.split("/").pop(), textLabel:"Name", ok:"Rename"}); if (!v?.text) return;
      try {
        await Promise.all(state.lists.map(flush));
        const r = await api("POST", "/api/list-folder", {action:"rename", folder:path, name:v.text});
        for (const L of state.lists) if (L.file.startsWith(path + "/")){ const nf = r.folder + L.file.slice(path.length); if (state.current === L.file) state.current = prefs.current = nf; L.file = nf; }
        savePrefs(); await refresh(true);
      } catch (e){ toast("Could not rename the folder: " + e.message); }
    }},
    {label:"Export this folder (.zip)", run:() => exportZip("lists", path)},
    "-",
    {label:"Delete folder (only if empty)", danger:true, run:async () => {
      try { await api("POST", "/api/list-folder", {action:"delete", folder:path}); await refresh(true); toast("Folder deleted."); } catch (e){ toast(e.message); }
    }},
  ]);
}
async function newListFolder(){
  const v = await ask({title:"New folder for checklists", text:"", textLabel:"Name", ok:"Create"}); if (!v?.text) return;
  try { await api("POST", "/api/list-folder", {action:"create", folder:"", name:v.text}); await refresh(true); toast("Folder made. Drag lists onto it, or use Move to folder."); }
  catch (e){ toast("Could not make the folder: " + e.message); }
}
/* {{date}}, {{date+7}}, {{time}} and {{title}} in list templates */
function fillListTemplate(text, title){
  const now = new Date();
  return String(text).replace(/\{\{\s*date\s*([+-]\s*\d+)?\s*\}\}/gi, (_, n) => n ? addDays(todayIso(), parseInt(n.replace(/\s/g, ""), 10)) : todayIso())
    .replace(/\{\{\s*time\s*\}\}/gi, `${pad(now.getHours())}:${pad(now.getMinutes())}`).replace(/\{\{\s*title\s*\}\}/gi, title);
}

function visible(e, hide){
  if (e.type === "note") return !state.search && !state.tags.size && !state.dueOnly;
  if (hide && (e.checked || e.skip)) return false;
  if (state.search && !(e.text + " " + e.note.join(" ")).toLowerCase().includes(state.search)) return false;
  if (state.tags.size){ const t = tagsOf(e.text); if (![...state.tags].every(x => t.includes(x))) return false; }
  if (state.dueOnly){ const d = dueOf(e.text); if (!d || e.checked || e.skip || daysUntil(d) > 7) return false; }
  return true;
}

function renderTagbar(lists){
  const tally = new Map();
  for (const L of lists) for (const s of L.doc.sections) for (const e of itemsOf(s)) for (const t of new Set(tagsOf(e.text))) tally.set(t, (tally.get(t) || 0) + 1);
  for (const t of state.tags) if (!tally.has(t)) state.tags.delete(t);
  const tags = [...tally].sort((a, b) => a[0].localeCompare(b[0]));
  $("#tagbar").innerHTML = tags.length ? `<span style="font-size:13px;color:var(--desk-soft);align-self:center;margin-right:4px">Tags:</span>` +
    tags.map(([t, n]) => `<button type="button" class="tag${state.tags.has(t) ? " on" : ""}" data-tag="${t}" style="${cssVars(hashColour(t))}" aria-pressed="${state.tags.has(t)}">${state.tags.has(t) ? "✓ " : ""}#${t}<span class="n">${n}</span></button>`).join("") +
    (state.tags.size ? `<button class="btn ghost" id="clear-tags" style="padding:2px 10px;font-size:13px">Clear filter</button>` : "") : "";
}

function itemHTML(L, s, e, o = {}){
  const finished = e.checked || e.skip;
  const cls = ["item", e.checked && "checked", e.skip && "skip", state.just === e.id && "just"].filter(Boolean).join(" ");
  const meta = [];
  if (e.checked && e.doneOn) meta.push(`<span class="ilbl">✓ Ticked ${shortDate(e.doneOn, false)}</span>`);
  if (e.skip) meta.push(`<span class="ilbl"><b>– Not needed</b></span>`);
  if (e.pin) meta.push(`<span class="ilbl">${PIN} Pinned</span>`);
  if (lastDone(e) && !e.checked) meta.push(`<span class="ilbl">↻ Last done ${shortDate(lastDone(e), false)}</span>`);
  const open = state.openNotes.has(e.id);
  if (e.note.length) meta.push(`<button class="notebtn" data-act="note-toggle" aria-expanded="${open}">${open ? "▾" : "▸"} Note${e.note.length > 1 ? ` · ${e.note.length} lines` : ""}</button>`);
  if (o.today) meta.push(`<button class="origin" data-act="open-list" title="${L.isNote ? "Open the note" : "Open this item in its list"}">${L.isNote ? "Note: " : ""}${esc(L.doc.title)}${s.title ? ` › ${esc(s.title)}` : ""}</button>`);
  const label = `${e.text || "Empty item"}${e.skip ? " (not needed)" : ""}`;
  return `<li class="${cls}" data-id="${e.id}" data-file="${esc(L.file)}" style="margin-left:${o.today ? 0 : e.indent * 42}px"${o.drag ? ' draggable="true"' : ""}>
    <span class="handle" title="${o.drag ? "Drag to move" : ""}" aria-hidden="true">${o.drag ? "⋮⋮" : ""}</span>
    <button class="box" role="checkbox" aria-checked="${e.checked}" data-act="check" aria-label="${esc(label)}">${e.checked ? TICK : e.skip ? DASH : ""}</button>
    <div class="ibody"><div class="text" data-act="${o.today ? "jump" : "edit"}">${fmt(e.text, finished)}</div>
      ${meta.length ? `<div class="imeta">${meta.join("")}</div>` : ""}
      ${e.note.length && open ? `<div class="inote" data-act="note-edit" title="Click to edit the note">${e.note.map(n => `<p>${fmt(n)}</p>`).join("")}</div>` : ""}
    </div>
    <button class="icon-btn imenu" data-act="item-menu" aria-label="Options for this item" aria-haspopup="menu">${DOTS}</button></li>`;
}

function render(){
  queueMicrotask(outlineSync);
  if (state.editing?.el && !state.editing.el.isConnected) state.editing = null;
  if (document.body.classList.contains("mini")){ renderMini(); return; }
  if (state.view === "list" && !cur()) state.view = state.lists.length ? "list" : "today";
  if (state.view === "list" && !cur() && !state.lists.length) state.view = "list";
  renderSide();
  $("#bar").classList.toggle("today", state.view !== "list");
  if (state.view !== "notes") delete $("#sheet").dataset.key;
  if (state.view !== "notes" && state.view !== "graph") $("#sheet").classList.remove("wide");
  if (state.view !== "notes") $("#sheet").classList.remove("notes-wide");
  hideHover(); acClose();
  if (state.view === "today") return renderToday();
  $("#search-all").hidden = !state.search || state.view === "search";
  if (state.view === "calendar") return renderCalendar();
  if (state.view === "notes") return renderNotes();
  if (state.view === "graph") return renderGraph();
  if (state.view === "search") return renderSearch();
  if (state.view === "review") return renderReview();
  if (state.view === "archive") return renderArchive();
  const L = cur();
  renderTagbar(L ? [L] : []);
  const sheet = $("#sheet");
  document.title = L ? `${L.doc.title} – Whetnotes` : "Whetnotes";
  $("#bar").style.visibility = L ? "" : "hidden";
  if (!L){
    sheet.innerHTML = `<div class="holes"></div><div class="welcome"><h2>No checklists yet</h2>
      <p>Start a new list, or bring in a Markdown file with <code>- [ ]</code> items.</p>
      <p><button class="btn primary" data-act="new">+ New list</button> <button class="btn" data-act="import">Import .md</button></p></div>`;
    return;
  }
  const hide = !!prefs.hide[L.file];
  for (const [id, on, offText, onText] of [["#hide-btn", hide, "Hide ticked", "✓ Hiding ticked"], ["#due-btn", state.dueOnly, "Due soon", "✓ Due soon"]]){
    $(id).classList.toggle("on", on); $(id).setAttribute("aria-pressed", on); $(id).textContent = on ? onText : offText;
  }
  const {done, total, skip, week} = counts(L.doc);
  const filtering = !!(state.search || state.tags.size || state.dueOnly);
  const docC = colour(L.doc.colour) || hashColour(L.doc.title);
  const metaBits = [L.doc.group && `Group: <b>${esc(L.doc.group)}</b>`, week && `<span><b>${week}</b> ticked this week</span>`, skip && `<span>${skip} not needed</span>`].filter(Boolean);
  let html = `<div class="holes"></div>
    <header class="sheet-head" style="${cssVars(docC)}">
      <h2 class="title" id="title" title="Click to rename"><u>${esc(L.doc.title)}</u></h2>
      <div class="overall"><b>${done}</b> / ${total} done</div>
      <div class="bigbar" role="progressbar" aria-label="Overall progress" aria-valuenow="${done}" aria-valuemax="${total}"><span style="width:${total ? done / total * 100 : 0}%"></span></div>
      ${metaBits.length ? `<div class="headmeta">${metaBits.join("")}</div>` : ""}
    </header>`;
  if (L.doc.intro.length) html += `<div class="intro">${L.doc.intro.map(l => `<p>${fmt(l.replace(/^[-*+>]\s+/, "– "))}</p>`).join("")}</div>`;
  if (total && done === total) html += `<div class="stamp">COMPLETE<small>${new Date().toLocaleDateString("en-GB", {day:"numeric", month:"short", year:"numeric"})}</small></div>`;
  let shown = 0;
  L.doc.sections.forEach((s, idx) => {
    const c = colour(s.colour) || autoColour(idx);
    const sc = secCounts(s);
    const entries = s.entries.filter(e => visible(e, hide));
    shown += entries.length;
    if (filtering && !entries.length) return;
    const collapsed = isCollapsed(L, s) && !filtering;
    const secDone = sc.total && sc.done === sc.total;
    const allSkip = !sc.total && sc.skip;
    html += `<section class="sec${collapsed ? " collapsed" : ""}" data-sid="${s.id}" style="${cssVars(c)}">`;
    html += `<div class="sec-head" data-sid="${s.id}">
      <div class="sec-toggle" role="button" tabindex="0" data-act="toggle-sec" aria-expanded="${!collapsed}">${CARET}
        <span class="tape" data-sid="${s.id}">${esc(s.title || "Untitled")}</span>
        <span class="count">${sc.done} / ${sc.total}</span>
        <span class="minibar" aria-hidden="true"><span style="width:${sc.total ? sc.done / sc.total * 100 : 0}%"></span></span>
        ${secDone ? `<span class="done-label">✓ Done</span>` : ""}${allSkip ? `<span class="done-label">– Not needed</span>` : ""}
      </div>
      <button class="icon-btn" data-act="sec-menu" aria-label="Section options for ${esc(s.title || "Untitled")}" aria-haspopup="menu">${DOTS}</button></div>`;
    html += `<div class="sec-body"><div class="sec-inner"><ul class="items">`;
    for (const e of entries){
      if (e.type === "note"){ html += `<li class="note">${fmt(e.text.replace(/^[-*+>]\s+/, "– "))}</li>`; continue; }
      html += itemHTML(L, s, e, {drag:!filtering});
    }
    if (hide && !entries.length && (sc.total || sc.skip)) html += `<li class="all-done-row">✓ All ${sc.total + sc.skip} ticked or not needed</li>`;
    html += `</ul>${filtering ? "" : `<button class="add" data-act="add-item"><span class="plus" aria-hidden="true">+</span>Add item</button>`}</div></div></section>`;
  });
  if (filtering && !shown) html += `<p class="empty-filter">${state.dueOnly ? "Nothing due in the next 7 days." : "Nothing matches."}</p>`;
  if (!filtering) html += `<button class="add add-sec" data-act="add-section">+ Add a section</button>`;
  sheet.innerHTML = html;
  state.just = null;
}

function renderToday(){
  document.title = "Today – Whetnotes";
  $("#bar").style.visibility = "";
  renderTagbar(state.lists);
  let rows = todayItems();
  rows = rows.filter(r => (!state.search || (r.e.text + " " + r.e.note.join(" ")).toLowerCase().includes(state.search)) &&
    (!state.tags.size || [...state.tags].every(t => tagsOf(r.e.text).includes(t))));
  const open = rows.filter(r => r.group !== "done").length;
  const doneToday = rows.filter(r => r.group === "done").length;
  let html = `<div class="holes"></div>
    <header class="sheet-head" style="--c-soft:#fcf1c6">
      <h2 class="title static"><u>Today</u></h2>
      <div class="overall"><b>${open}</b> to do</div>
      <div class="headmeta"><span>${new Date().toLocaleDateString("en-GB", {weekday:"long", day:"numeric", month:"long", year:"numeric"})}</span>
        <span>Overdue, due in the next 7 days, and pinned items from every list, plus tasks written in notes</span></div>
    </header>`;
  for (const [g, name, col] of TODAY_GROUPS){
    const items = rows.filter(r => r.group === g);
    if (!items.length) continue;
    html += `<section class="sec" style="${cssVars(colour(col))}"><div class="sec-head"><div class="sec-toggle static">
      <span class="tape">${name}</span><span class="count">${items.length}</span></div></div>
      <div class="sec-body"><div class="sec-inner"><ul class="items">${items.map(r => itemHTML(r.L, r.s, r.e, {today:true})).join("")}</ul></div></div></section>`;
  }
  if (!rows.length) html += `<div class="welcome"><h2>All clear</h2><p>Nothing is overdue, due this week or pinned${doneToday ? "" : ""}.</p>
    <p>Give an item a date from its <b>…</b> menu (or type <code>@2026-12-29</code>), or pin it, and it shows here.</p></div>`;
  $("#sheet").innerHTML = html;
  state.just = null;
}

/* ================= calendar ================= */
function calItems(){
  const map = new Map();
  for (const L of taskSources()) for (const s of L.doc.sections) for (const e of itemsOf(s)){
    const d = !e.skip && dueOf(e.text); if (!d) continue;
    if (state.search && !(e.text + " " + e.note.join(" ")).toLowerCase().includes(state.search)) continue;
    if (state.tags.size && ![...state.tags].every(t => tagsOf(e.text).includes(t))) continue;
    if (!map.has(d)) map.set(d, []);
    map.get(d).push({L, s, e, time:timeOf(e.text)});
  }
  for (const v of map.values()) v.sort((a, b) => (a.e.checked - b.e.checked) || (a.time || "~").localeCompare(b.time || "~"));
  return map;
}
const plainText = t => withDue(t, null).replace(REPEAT_G, "$1").replace(/\[\[([^\[\]\n]+)\]\]/g, (_, t) => linkLabel(t)).replace(/\*\*(.+?)\*\*/g, "$1").replace(/`([^`]+)`/g, "$1").replace(/\[([^\]]+)\]\([^)]+\)/g, "$1").replace(/\s+/g, " ").trim();
function calChip(x, d){
  const c = colour(x.L.doc.colour) || hashColour(x.L.doc.title);
  if (x.ghost) return `<div class="cal-chip ghost" style="${cssVars(c)}" title="${esc(plainText(x.e.text))} repeats ${esc(x.rule)}. This date appears once the one before is ticked.">↻ ${x.time ? `<b>${x.time}</b> ` : ""}${esc(plainText(x.e.text) || "Empty item")}</div>`;
  const done = x.e.checked, over = !done && (d < todayIso() || (d === todayIso() && x.time && x.time < nowHm()));
  const label = plainText(x.e.text) || "Empty item";
  return `<button class="cal-chip${done ? " done" : ""}${over ? " over" : ""}" draggable="true" data-act="cal-open" data-file="${esc(x.L.file)}" data-id="${x.e.id}"
    style="${cssVars(c)}" title="${esc(label)}${x.time ? " at " + x.time : ""} (${esc(x.L.doc.title)})${done ? " – ticked" : over ? " – overdue" : ""}">${done ? "✓ " : over ? "⚠ " : ""}${x.time ? `<b>${x.time}</b> ` : ""}${esc(label)}</button>`;
}
function renderCalendar(){
  document.title = "Calendar – Whetnotes";
  $("#bar").style.visibility = "";
  renderTagbar(state.lists);
  const today = todayIso();
  state.calMonth ||= today.slice(0, 7); state.calDay ||= today;
  if (Date.now() - state.eventsAt > 60000) loadEvents().then(ok => ok && state.view === "calendar" && render());
  const week = prefs.calMode === "week";
  const [y, m] = state.calMonth.split("-").map(Number);
  const first = new Date(y, m - 1, 1), lead = (first.getDay() + 6) % 7, days = new Date(y, m, 0).getDate();
  const start = week ? mondayOf(state.calDay) : addDays(iso(first), -lead), weeks = week ? 1 : Math.ceil((lead + days) / 7);
  const end = addDays(start, weeks * 7 - 1);
  const items = calItems();
  addGhosts(items, start, end);
  const heading = week ? `Week of ${parseIso(start).toLocaleDateString("en-GB", {day:"numeric", month:"long", year:"numeric"})}` : first.toLocaleDateString("en-GB", {month:"long", year:"numeric"});
  let html = `<div class="holes"></div>
    <header class="sheet-head cal-head"><h2 class="title static"><u>${heading}</u></h2>
      <div class="cal-nav"><button class="btn" data-act="cal-prev">‹ Previous</button><button class="btn" data-act="cal-this">${week ? "This week" : "This month"}</button><button class="btn" data-act="cal-next">Next ›</button></div>
      <div class="cal-tools"><span class="segbtn" role="group" aria-label="Show"><button data-act="cal-mode" data-mode="month" aria-pressed="${!week}">Month</button><button data-act="cal-mode" data-mode="week" aria-pressed="${week}">Week</button></span>
        <span class="grow"></span><button class="btn" data-act="terms">Term dates…</button><button class="btn" data-act="outlook">Show in Outlook…</button></div>
      <div class="headmeta"><span>Items with a due date from every list. Click a day to see it below; drag an item to another day to change its date. ↻ marks the next dates of repeating items.</span></div></header>
    <div class="cal${week ? " week" : ""}">${["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].map(d => `<div class="cal-dow">${d}</div>`).join("")}`;
  for (let i = 0; i < weeks * 7; i++){
    const d = addDays(start, i), list = items.get(d) || [], evs = eventsOn(d);
    const cls = ["cal-day", !week && d.slice(0, 7) !== state.calMonth && "out", d === today && "is-today", d === state.calDay && "sel", evs.length && "has-ev"].filter(Boolean).join(" ");
    const shown = week ? list : list.slice(0, 3);
    html += `<div class="${cls}" data-day="${d}">
      <button class="cal-num" data-act="cal-day" aria-pressed="${d === state.calDay}" aria-label="${longDate(d)}${d === today ? ", today" : ""}${evs.length ? ", " + evs.map(e => e.title).join(", ") : ""}${list.length ? `, ${list.length} item${list.length > 1 ? "s" : ""}` : ""}">${week ? `${parseIso(d).toLocaleDateString("en-GB", {day:"numeric", month:"short"})}` : +d.slice(8)}${d === today ? `<span class="cal-today">TODAY</span>` : ""}</button>
      ${evs.map(e => `<div class="cal-ev" title="${esc(e.title)} (${esc(e.source)})">${esc(e.title)}</div>`).join("")}
      ${shown.map(x => calChip(x, d)).join("")}${list.length > shown.length ? `<button class="cal-more" data-act="cal-day">+${list.length - shown.length} more</button>` : ""}</div>`;
  }
  html += `</div>`;
  const sel = state.calDay, dayList = (items.get(sel) || []).filter(x => !x.ghost), selEvs = eventsOn(sel);
  const target = listByFile(prefs.calList) || cur() || state.lists[0];
  html += `<section class="sec cal-agenda" style="${cssVars(colour("yellow"))}"><div class="sec-head"><div class="sec-toggle static">
      <span class="tape">${longDate(sel)}${sel === today ? " · Today" : ""}</span><span class="count">${dayList.length ? `${dayList.length} item${dayList.length > 1 ? "s" : ""}` : "Nothing due"}</span></div></div>
    ${selEvs.length ? `<p class="cal-evs">On this day: ${selEvs.map(e => `<b>${esc(e.title)}</b>`).join(" · ")}</p>` : ""}
    <div class="sec-body"><div class="sec-inner"><ul class="items">${dayList.map(x => itemHTML(x.L, x.s, x.e, {today:true})).join("")}</ul>
    ${state.lists.length ? `<form class="cal-add" id="cal-add" autocomplete="off">
      <input id="cal-add-text" maxlength="300" placeholder="Add an item due on ${shortDate(sel)}" aria-label="New item due on ${longDate(sel)}">
      <input type="time" id="cal-add-time" aria-label="Time (optional)" title="Time (optional)">
      <select id="cal-add-list" aria-label="Add to which list">${state.lists.map(L => `<option value="${esc(L.file)}"${L === target ? " selected" : ""}>${esc(L.doc.title)}</option>`).join("")}</select>
      <button class="btn primary">Add</button></form>` : ""}</div></div></section>`;
  $("#sheet").innerHTML = html;
}
function calMove(n){
  if (prefs.calMode === "week"){ state.calDay = addDays(state.calDay || todayIso(), 7 * n); state.calMonth = state.calDay.slice(0, 7); render(); return; }
  const [y, m] = state.calMonth.split("-").map(Number); const d = new Date(y, m - 1 + n, 1); state.calMonth = iso(d).slice(0, 7); render();
}
/* Repeating items: show where the next few would land, faintly. */
function addGhosts(map, start, end){
  for (const L of taskSources()) for (const s of L.doc.sections) for (const e of itemsOf(s)){
    const rule = !e.checked && !e.skip && repeatOf(e.text), due = rule && dueOf(e.text);
    if (!due) continue;
    let d = stepRepeat(rule, due);
    for (let i = 0; d && d <= end && i < 120; i++, d = stepRepeat(rule, d)){
      if (d < start) continue;
      if (!map.has(d)) map.set(d, []);
      map.get(d).push({L, s, e, time:timeOf(e.text), ghost:true, rule});
    }
  }
}
async function loadEvents(){
  try { const r = await api("GET", "/api/events"); state.events = r.events || []; state.eventsAt = Date.now(); return true; } catch { return false; }
}
const eventsOn = d => state.events.filter(e => e.start <= d && d <= e.end);
const TERMS_START = "# Term dates\n\nOne line per holiday, closure or event. Dates are written YYYY-MM-DD.\nThey show on the Whetnotes calendar. .ics files saved in this folder show too.\n\n<!-- Examples: remove these comment marks and change the dates to your own.\n- 2026-12-21 to 2027-01-01 Christmas holiday\n- 2027-01-04 Staff training day\n-->\n";
async function openTerms(){
  let file = null, text = TERMS_START, mt = null;
  try {
    const r = await api("GET", "/api/files/calendars");
    const f = r.files.find(x => x.file.toLowerCase() === "term dates.md") || r.files[0];
    if (f){ file = f.file; text = f.text; mt = f.mtime; }
  } catch {}
  dialog("#dlg-terms", () => { $("#terms-text").value = text; }, async v => {
    if (v !== "ok") return;
    const t = $("#terms-text").value.replace(/\r\n?/g, "\n");
    try {
      if (file) await api("PUT", "/api/calendars/" + encodeURIComponent(file), {text:t, mtime:mt});
      else await api("POST", "/api/files/calendars", {title:"Term dates", text:t, kind:"calendars"});
      await loadEvents(); render(); toast("Term dates saved.");
    } catch (e){ toast(e.status === 409 ? "The file was changed in another program. Open it again to see the changes." : "Could not save the term dates."); }
  });
}
async function openOutlook(){
  let url = `${location.origin}/calendar.ics`;
  try { url = (await api("GET", "/api/shell")).feed || url; } catch {}
  dialog("#dlg-outlook", () => { $("#feed-url").value = url; }, () => {});
}
function calAdd(){
  const text = natural(oneLine($("#cal-add-text").value)), L = listByFile($("#cal-add-list").value);
  if (!text || !L) return;
  prefs.calList = L.file; savePrefs();
  const due = dueOf(text) ? text : withDue(text, state.calDay, hhmm($("#cal-add-time").value));
  mutate(d => { let s = d.sections[0]; if (!s){ s = newSection("To do"); d.sections.push(s); } s.entries.push(newItem(due)); }, L);
  $("#cal-add-text")?.focus();
}
