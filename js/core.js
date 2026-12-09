"use strict";
// Colours, dates, the Markdown model, saved state, tasks in notes and the Today view.
// One of the page's scripts: they load in order (see index.html) and share one set of names.

/* ================= colours ================= */
const COLOURS = [
  {key:"yellow", name:"Yellow", tape:"#f4d35e", soft:"#fcf1c6"},
  {key:"peach",  name:"Peach",  tape:"#f4ad78", soft:"#fde2cd"},
  {key:"pink",   name:"Pink",   tape:"#ef9fb4", soft:"#fbdce4"},
  {key:"lilac",  name:"Lilac",  tape:"#bea9e2", soft:"#ebe3f7"},
  {key:"blue",   name:"Blue",   tape:"#93bfe6", soft:"#dceaf8"},
  {key:"mint",   name:"Mint",   tape:"#9dd4b1", soft:"#ddf1e4"},
  {key:"sage",   name:"Sage",   tape:"#bcc79b", soft:"#ebefdc"},
  {key:"stone",  name:"Stone",  tape:"#c9c0b0", soft:"#eeeae1"},
];
const colour = key => COLOURS.find(c => c.key === key);
const autoColour = i => COLOURS[i % 6];
function hashColour(s){ let h = 0; for (const ch of s.toLowerCase()) h = (h * 31 + ch.charCodeAt(0)) >>> 0; return COLOURS[h % COLOURS.length]; }
const cssVars = c => `--c-tape:${c.tape};--c-soft:${c.soft}`;

/* ================= dates ================= */
const pad = n => String(n).padStart(2, "0");
const iso = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const todayIso = () => iso(new Date());
const parseIso = s => { const [y, m, d] = s.split("-").map(Number); return new Date(y, m - 1, d); };
const validIso = s => /^\d{4}-\d{2}-\d{2}$/.test(s) && iso(parseIso(s)) === s;
const addDays = (s, n) => { const d = parseIso(s); d.setDate(d.getDate() + n); return iso(d); };
const daysUntil = s => Math.round((parseIso(s) - parseIso(todayIso())) / 864e5);
const shortDate = (s, weekday = true) => parseIso(s).toLocaleDateString("en-GB", weekday ? {weekday:"short", day:"numeric", month:"short"} : {day:"numeric", month:"short"});
const mondayIso = () => { const d = new Date(); d.setDate(d.getDate() - (d.getDay() + 6) % 7); return iso(d); };
const DUE = /(^|\s)@(\d{4}-\d{2}-\d{2})(?:[ T](\d{1,2}:\d{2}))?(?![\w-])/;
const DUE_G = new RegExp(DUE.source, "g");
const hhmm = t => { if (!t) return null; const [h, m] = t.split(":").map(Number); return h < 24 && m < 60 ? `${pad(h)}:${pad(m)}` : null; };
const nowHm = () => { const d = new Date(); return `${pad(d.getHours())}:${pad(d.getMinutes())}`; };
const longDate = s => parseIso(s).toLocaleDateString("en-GB", {weekday:"long", day:"numeric", month:"long"});
function dueOf(text){ const m = text.match(DUE); return m && validIso(m[2]) ? m[2] : null; }
function timeOf(text){ const m = text.match(DUE); return m && validIso(m[2]) ? hhmm(m[3]) : null; }
function withDue(text, d, t){ const s = text.replace(DUE_G, "$1").replace(/\s+/g, " ").trim(); return d ? `${s} @${d}${t ? " " + t : ""}`.trim() : s; }
function dueInfo(d, finished, t){
  const n = daysUntil(d), at = t ? ` <span class="tm">${t}</span>` : "";
  if (finished) return {cls:"done", text:`Due ${shortDate(d)}${at}`};
  if (n < 0 || (n === 0 && t && t < nowHm())) return {cls:"over", text:n < 0 ? `⚠ Overdue · ${shortDate(d)}${at}` : `⚠ Was due today${at}`};
  if (n === 0) return {cls:"today", text:t ? `Due today${at}` : "Due today"};
  if (n === 1) return {cls:"soon", text:`Due tomorrow${at}`};
  if (n <= 7) return {cls:"soon", text:`Due ${shortDate(d)}${at} · ${n} days`};
  return {cls:"", text:`Due ${shortDate(d)}${at}`};
}

/* ================= natural dates and repeats ================= */
const MODE = new URLSearchParams(location.search).get("mode");
const SOLO_PAGE = new URLSearchParams(location.search).get("solo");
const WD_SRC = "(?:mon(?:day)?|tue(?:s|sday)?|wed(?:nesday)?|thu(?:r|rs|rsday)?|fri(?:day)?|sat(?:urday)?|sun(?:day)?)";
const WD_G = new RegExp(WD_SRC, "gi");
const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const wdIndex = w => ["sun", "mon", "tue", "wed", "thu", "fri", "sat"].indexOf(w.slice(0, 3).toLowerCase());
const nextWeekday = (from, wd, includeToday) => { let n = (wd - parseIso(from).getDay() + 7) % 7; if (!n && !includeToday) n = 7; return addDays(from, n); };
const mondayOf = s => addDays(s, -((parseIso(s).getDay() + 6) % 7));
function addMonths(s, n){
  const d = parseIso(s), t = new Date(d.getFullYear(), d.getMonth() + n, 1);
  t.setDate(Math.min(d.getDate(), new Date(t.getFullYear(), t.getMonth() + 1, 0).getDate())); return iso(t);
}
function clockOf(t){            // 9am, 2:30pm, 14:00
  const m = (t || "").toLowerCase().replace(/\s+/g, "").match(/^(\d{1,2})(?::(\d{2}))?(am|pm)?$/);
  if (!m || (!m[2] && !m[3])) return null;
  let h = +m[1]; const mi = +(m[2] || 0);
  if (m[3]){ if (h < 1 || h > 12) return null; h = h % 12 + (m[3] === "pm" ? 12 : 0); }
  return h < 24 && mi < 60 ? `${pad(h)}:${pad(mi)}` : null;
}
function wordDate(w, today = todayIso()){
  w = w.toLowerCase().replace(/\s+/g, " ").trim();
  let m;
  if (w === "today" || w === "tod") return today;
  if (w === "tomorrow" || w === "tmr" || w === "tom") return addDays(today, 1);
  if (w === "next week") return nextWeekday(today, 1, false);
  if (w === "weekend") return nextWeekday(today, 6, true);
  if (w === "next month"){ const d = parseIso(today); return iso(new Date(d.getFullYear(), d.getMonth() + 1, 1)); }
  if ((m = w.match(/^in (\d{1,3}) (day|week|month)s?$/))) return m[2] === "day" ? addDays(today, +m[1]) : m[2] === "week" ? addDays(today, 7 * m[1]) : addMonths(today, +m[1]);
  if ((m = w.match(new RegExp(`^(next )?(${WD_SRC})$`)))) return nextWeekday(today, wdIndex(m[2]), !m[1]);
  if ((m = w.match(/^(\d{1,2})(?:st|nd|rd|th)? ([a-z]{3,9})$/)) || (m = w.match(/^([a-z]{3,9}) (\d{1,2})(?:st|nd|rd|th)?$/))){
    const [dd, mm] = /^\d/.test(m[1]) ? [+m[1], m[2]] : [+m[2], m[1]];
    const mon = MONTHS.indexOf(mm.slice(0, 3)); if (mon < 0 || !MONTHS.some(x => mm.startsWith(x))) return null;
    const y = +today.slice(0, 4); let d = new Date(y, mon, dd);
    if (d.getMonth() !== mon) return null;
    if (iso(d) < today) d = new Date(y + 1, mon, dd);
    return iso(d);
  }
  if ((m = w.match(/^(\d{1,2})\/(\d{1,2})(?:\/(\d{2}|\d{4}))?$/))){     // UK order: day/month
    const y = m[3] ? (m[3].length === 2 ? 2000 + +m[3] : +m[3]) : +today.slice(0, 4);
    const d = new Date(y, m[2] - 1, +m[1]);
    if (d.getMonth() !== m[2] - 1) return null;
    if (!m[3] && iso(d) < today) d.setFullYear(y + 1);
    return iso(d);
  }
  return null;
}
const NAT = new RegExp(`(^|\\s)@(in \\d{1,3} (?:days?|weeks?|months?)|next (?:week|month|${WD_SRC})|today|tod|tomorrow|tmr|tom|weekend|${WD_SRC}|\\d{1,2}(?:st|nd|rd|th)? [a-z]{3,9}|[a-z]{3,9} \\d{1,2}(?:st|nd|rd|th)?|\\d{1,2}/\\d{1,2}(?:/\\d{2,4})?|\\d{4}-\\d{2}-\\d{2})(?: (\\d{1,2}(?::\\d{2})? ?(?:am|pm)|\\d{1,2}:\\d{2}))?(?=$|[\\s.,;!?)])`, "gi");
/* "@fri 9am" → "@2026-12-11 09:00". Anything it doesn't understand is left as typed. */
function natural(text){
  return text.replace(NAT, (m, pre, w, t) => {
    const d = /^\d{4}-/.test(w) ? (validIso(w) ? w : null) : wordDate(w);
    if (!d) return m;
    const tm = t ? clockOf(t) : null;
    if (t && !tm) return /^\d{4}-/.test(w) ? m : `${pre}@${d} ${t}`;
    return `${pre}@${d}${tm ? " " + tm : ""}`;
  });
}
const REPEAT_SRC = `(^|\\s)@(every\\s+(?:other\\s+)?(?:day|weekday|week|fortnight|month|year|\\d{1,3}\\s+(?:days|weeks|months)|${WD_SRC}(?:\\s*(?:,|and)\\s*${WD_SRC})*|\\d{1,2}(?:st|nd|rd|th))|daily|weekly|monthly|yearly|weekdays|fortnightly)(?![\\w-])`;
const REPEAT = new RegExp(REPEAT_SRC, "i"), REPEAT_G = new RegExp(REPEAT_SRC, "gi");
const REPEAT_ALIAS = {daily:"every day", weekly:"every week", monthly:"every month", yearly:"every year", weekdays:"every weekday", fortnightly:"every fortnight"};
function repeatOf(text){ const m = text.match(REPEAT); return m ? (REPEAT_ALIAS[m[2].toLowerCase()] || m[2].toLowerCase().replace(/\s+/g, " ")) : null; }
function stepRepeat(rule, from){
  const r = rule.replace(/^every /, ""); let m;
  if (r === "day") return addDays(from, 1);
  if (r === "other day") return addDays(from, 2);
  if (r === "weekday"){ let d = addDays(from, 1); while ([0, 6].includes(parseIso(d).getDay())) d = addDays(d, 1); return d; }
  if (r === "week") return addDays(from, 7);
  if (r === "fortnight" || r === "other week") return addDays(from, 14);
  if (r === "month") return addMonths(from, 1);
  if (r === "other month") return addMonths(from, 2);
  if (r === "year") return addMonths(from, 12);
  if ((m = r.match(/^(\d+) (day|week|month)s$/))) return m[2] === "day" ? addDays(from, +m[1]) : m[2] === "week" ? addDays(from, 7 * m[1]) : addMonths(from, +m[1]);
  if ((m = r.match(/^(\d{1,2})(?:st|nd|rd|th)$/))){
    const d = parseIso(from);
    for (let k = 0; k < 3; k++){
      const y = d.getFullYear(), mo = d.getMonth() + k, last = new Date(y, mo + 1, 0).getDate();
      const t = iso(new Date(y, mo, Math.min(+m[1], last)));
      if (t > from) return t;
    }
  }
  const days = (r.match(WD_G) || []).map(wdIndex);
  if (days.length){
    let d = addDays(from, 1);
    for (let i = 0; i < 7 && !days.includes(parseIso(d).getDay()); i++) d = addDays(d, 1);
    return r.startsWith("other ") ? addDays(d, 7) : d;
  }
  return null;
}
function nextOccurrence(rule, due){
  const today = todayIso();
  let d = stepRepeat(rule, due || today);
  for (let i = 0; d && d <= today && i < 800; i++) d = stepRepeat(rule, d);
  return d;
}
const lastDone = e => (e.extra.find(x => /^last \d{4}-\d{2}-\d{2}$/.test(x)) || "").slice(5) || null;

/* ================= Markdown model ================= */
let uid = 0;
const nid = p => p + (++uid);
const HEAD = /^(#{1,2})\s+(.*?)\s*(?:<!--\s*(.*?)\s*-->)?\s*$/;
const ITEM = /^([ \t]*)[-*+]\s+\[([ xX-])\](?:\s+(.*))?$/;
const COMMENT = /\s*<!--\s*(.*?)\s*-->\s*$/;
const TAG = /(^|[\s(])#([A-Za-z][\w-]*)/g;
const oneLine = s => String(s).replace(/\s+/g, " ").trim();
const cleanGroup = s => oneLine(s || "").replace(/[;<>]|--/g, "").slice(0, 40).trim() || null;

/* App data lives in an HTML comment at the end of a line: <!-- pink; group: Personal --> or <!-- done 2026-12-07; pin --> */
function readMeta(s){
  const m = {colour:null, group:null, done:null, pin:false, extra:[]};
  for (const raw of (s || "").split(";")){
    const t = raw.trim();
    if (!t) continue;
    if (colour(t)) m.colour = t;
    else if (/^group:/i.test(t)) m.group = cleanGroup(t.slice(6));
    else if (/^done \d{4}-\d{2}-\d{2}$/.test(t)) m.done = t.slice(5);
    else if (t === "pin") m.pin = true;
    else m.extra.push(t);
  }
  return m;
}
const writeMeta = parts => { const p = parts.filter(Boolean); return p.length ? ` <!-- ${p.join("; ")} -->` : ""; };
const newItem = (text = "", indent = 0) => ({id:nid("i"), type:"item", indent, checked:false, skip:false, text, doneOn:null, pin:false, note:[], extra:[]});
const newSection = title => ({id:nid("s"), title, colour:null, extra:[], entries:[]});

function parse(text, fallbackTitle){
  const doc = {title:"", colour:null, group:null, extra:[], intro:[], sections:[]};
  let sec = null, seenTitle = false, widths = [], lastWidth = -1;
  for (const line of text.replace(/\r\n?/g, "\n").split("\n")){
    const h = line.match(HEAD);
    if (h && h[1] === "#" && !seenTitle && !sec){
      const m = readMeta(h[3]);
      Object.assign(doc, {title:h[2], colour:m.colour, group:m.group, extra:m.extra});
      seenTitle = true; continue;
    }
    if (h && h[1] === "##"){
      const m = readMeta(h[3]);
      sec = newSection(h[2]); sec.colour = m.colour; sec.extra = [...m.extra, ...(m.group ? ["group: " + m.group] : [])];
      doc.sections.push(sec); lastWidth = -1; continue;
    }
    const it = line.match(ITEM);
    if (it){
      if (!sec){ sec = newSection(""); doc.sections.push(sec); }
      const prev = sec.entries[sec.entries.length - 1];
      if (!prev || prev.type !== "item") widths = [];
      const width = it[1].replace(/\t/g, "    ").length;   // as in Markdown: deeper than the item above = one level in
      while (widths.length && width < widths[widths.length - 1]) widths.pop();
      if (!widths.length || width > widths[widths.length - 1]) widths.push(width);
      let body = it[3] || "";
      const cm = body.match(COMMENT);
      const m = readMeta(cm ? cm[1] : "");
      if (cm) body = body.slice(0, cm.index);
      const e = newItem(body.trim(), widths.length - 1);
      e.checked = it[2] === "x" || it[2] === "X";
      e.skip = it[2] === "-";
      e.doneOn = e.checked ? m.done : null;
      e.pin = m.pin;
      e.extra = [...(m.colour ? [m.colour] : []), ...m.extra, ...(m.group ? ["group: " + m.group] : [])];
      sec.entries.push(e); lastWidth = width; continue;
    }
    if (!line.trim()) continue;
    const prev = sec && sec.entries[sec.entries.length - 1];
    const ind = line.match(/^[ \t]*/)[0].replace(/\t/g, "    ").length;
    if (prev && prev.type === "item" && ind > lastWidth){ prev.note.push(line.trim()); continue; }   // indented text under an item is its note
    if (!sec) doc.intro.push(line); else { sec.entries.push({id:nid("n"), type:"note", text:line}); lastWidth = -1; }
  }
  if (!doc.title) doc.title = fallbackTitle || "Checklist";
  return doc;
}

function serialize(doc){
  const out = ["# " + oneLine(doc.title) + writeMeta([doc.colour, doc.group ? "group: " + doc.group : null, ...doc.extra])];
  if (doc.intro.length) out.push("", ...doc.intro);
  doc.sections.forEach((s, i) => {
    out.push("");
    const meta = writeMeta([s.colour, ...s.extra]);
    if (s.title || i > 0 || meta) out.push("## " + (oneLine(s.title) || "Untitled") + meta);
    let prev = null;
    for (const e of s.entries){
      if (prev && prev !== e.type) out.push("");
      if (e.type === "item"){
        const mark = e.skip ? "-" : e.checked ? "x" : " ";
        out.push(("  ".repeat(e.indent) + `- [${mark}] ${oneLine(e.text)}`).trimEnd() +
          writeMeta([e.checked && e.doneOn ? "done " + e.doneOn : null, e.pin ? "pin" : null, ...e.extra]));
        for (const n of e.note) out.push("  ".repeat(e.indent + 1) + n);
      } else out.push(e.text);
      prev = e.type;
    }
  });
  return out.join("\n") + "\n";
}

/* Exported copy for other apps: no app comments, "not needed" items written as struck-through open items. */
function plainExport(text){
  return text.replace(/ ?<!--[\s\S]*?-->/g, "").replace(/^(\s*[-*+]\s+)\[-\]\s+(.*)$/gm, "$1[ ] ~~$2~~ (not needed)");
}

/* Make pasted or imported Markdown into checklist Markdown. */
function normalise(text, bullets){
  let lines = text.replace(/\r\n?/g, "\n").split("\n");
  if (bullets) lines = lines.map(l => {
    if (ITEM.test(l)) return l;
    const b = l.match(/^([ \t]*)(?:[-*+]|\d+[.)])\s+(.*)$/);
    return b ? `${b[1]}- [ ] ${b[2]}` : l;
  });
  return lines.map(l => l.replace(/^#{3,6}\s+/, "## ")).join("\n");
}

const itemsOf = s => s.entries.filter(e => e.type === "item");
function counts(doc){
  let total = 0, done = 0, skip = 0, week = 0;
  const monday = mondayIso();
  for (const s of doc.sections) for (const e of itemsOf(s)){
    if (e.skip){ skip++; continue; }
    total++;
    if (e.checked){ done++; if (e.doneOn && e.doneOn >= monday) week++; }
  }
  return {total, done, skip, week};
}
function secCounts(s){
  const items = itemsOf(s).filter(e => !e.skip);
  return {total:items.length, done:items.filter(e => e.checked).length, skip:itemsOf(s).length - items.length};
}
function blockEnd(entries, i){        // index after the item and its children
  const base = entries[i].indent;
  let j = i + 1;
  while (j < entries.length && entries[j].type === "item" && entries[j].indent > base) j++;
  return j;
}
function findEntry(doc, id){
  for (const s of doc.sections){ const i = s.entries.findIndex(e => e.id === id); if (i >= 0) return {s, i, e:s.entries[i]}; }
  return null;
}
function tagsOf(text){ const t = []; text.replace(TAG, (_, a, b) => t.push(b.toLowerCase())); return t; }

/* ================= inline formatting ================= */
const esc = s => String(s).replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
function fmt(text, finished){
  const keep = [];
  const stash = html => `\u0000${keep.push(html) - 1}\u0000`;
  let s = esc(text);
  s = s.replace(/`([^`]+)`/g, (_, c) => stash(`<code>${c}</code>`));
  s = s.replace(/\[\[([^\[\]\n]{1,160})\]\]/g, (_, t) => { const l = splitLink(t); return stash(`<button type="button" class="wlink" data-link="${l.target}" title="Open ${l.target}">${l.label}</button>`); });
  s = s.replace(REPEAT_G, (m, pre, r) => pre + stash(`<span class="rep" title="Repeats. Ticking it moves it on to the next date.">↻ ${esc(REPEAT_ALIAS[r.toLowerCase()] || r)}</span>`));
  s = s.replace(/\[([^\]]+)\]\(((?:https?:\/\/|mailto:)[^\s)]+)\)/g, (_, t, u) => stash(`<a href="${u}" target="_blank" rel="noopener">${t}</a>`));
  s = s.replace(/\bhttps?:\/\/[^\s<]+[^\s<.,;:!?)]/g, u => stash(`<a href="${u}" target="_blank" rel="noopener">${u}</a>`));
  s = s.replace(/\b[\w.+-]+@[\w-]+(?:\.[\w-]+)+\b/g, m => stash(`<a href="mailto:${m}">${m}</a>`));
  s = s.replace(DUE_G, (m, pre, d, t) => {
    if (!validIso(d)) return m;
    const tm = hhmm(t), info = dueInfo(d, finished, tm);
    return pre + stash(`<span class="due ${info.cls}" title="Due ${parseIso(d).toLocaleDateString("en-GB", {weekday:"long", day:"numeric", month:"long", year:"numeric"})}${tm ? " at " + tm : ""}">${info.text}</span>`);
  });
  s = s.replace(/\*\*(.+?)\*\*/g, "<b>$1</b>").replace(/(^|[\s(])\*(?!\s)(.+?)\*/g, "$1<i>$2</i>");
  s = s.replace(TAG, (_, pre, t) => `${pre}<button type="button" class="tag${state.tags.has(t.toLowerCase()) ? " on" : ""}" data-tag="${t.toLowerCase()}" style="${cssVars(hashColour(t))}" title="Show only #${t}">#${t}</button>`);
  return s.replace(/\u0000(\d+)\u0000/g, (_, n) => keep[n]);
}
function plain(text){     // for the printed sheet
  let s = esc(text).replace(/\[\[([^\[\]\n]+)\]\]/g, (_, t) => linkLabel(t)).replace(REPEAT_G, (m, pre, r) => `${pre}(${REPEAT_ALIAS[r.toLowerCase()] || r})`);
  s = s.replace(DUE_G, (m, pre, d, t) => validIso(d) ? `${pre}<span class="p-due">due ${shortDate(d)}${hhmm(t) ? " " + hhmm(t) : ""}</span>` : m);
  s = s.replace(/\[([^\]]+)\]\([^)]+\)/g, "$1").replace(/\*\*(.+?)\*\*/g, "<b>$1</b>").replace(/`([^`]+)`/g, "$1");
  return s.replace(TAG, (_, pre, t) => `${pre}<span class="p-tag">#${t}</span>`);
}

/* ================= state & storage ================= */
const state = {fails:0, lastError:"", lists:[], current:null, view:"list", tags:new Set(), search:"", dueOnly:false,
  editing:null, folder:"", just:null, openNotes:new Set(), lastEdited:null, notes:[], note:null, notesFolder:"", calMonth:null, calDay:null, archive:[], openArch:new Set(), templates:[], events:[], eventsAt:0, revWeek:null};
const prefs = JSON.parse(localStorage.getItem("whetnotes-prefs") || localStorage.getItem("checklists-prefs") || "{}");
prefs.collapsed ||= {}; prefs.hide ||= {}; prefs.groups ||= {};
const savePrefs = () => { if (!SOLO_PAGE) localStorage.setItem("whetnotes-prefs", JSON.stringify(prefs)); };
const cur = () => state.lists.find(l => l.file === state.current);
const listByFile = f => String(f || "").startsWith("note:") ? noteTaskLists().find(l => l.file === f) : state.lists.find(l => l.file === f);
const stem = f => f.replace(/\.(md|canvas)$/i, "").split("/").pop();   // a note in a sub-folder is named by its file name
const collapseKey = s => (s.title || "").toLowerCase();
const isCollapsed = (L, s) => (prefs.collapsed[L.file] || []).includes(collapseKey(s));
function setCollapsed(L, s, on){
  const set = new Set(prefs.collapsed[L.file] || []);
  on ? set.add(collapseKey(s)) : set.delete(collapseKey(s));
  prefs.collapsed[L.file] = [...set]; savePrefs();
}
function setView(view, file, keepSearch){
  state.view = view; prefs.view = view === "search" ? prefs.view : view;
  if (file){ state.current = file; prefs.current = file; }
  state.tags.clear(); state.dueOnly = false;
  if (!keepSearch){ state.search = ""; $("#search").value = ""; }
  savePrefs();
}
window.openView = async view => {
  if (document.body.classList.contains("mini")) await toggleMini(false);
  if (view === "archive") await loadArchive();
  setView(view); render();
};

async function api(method, url, body){
  const r = await fetch(url, {method, headers:body ? {"Content-Type":"application/json"} : {}, body:body ? JSON.stringify(body) : undefined});
  const data = await r.json().catch(() => ({}));
  if (!r.ok){ const err = new Error(data.error || r.statusText); err.status = r.status; throw err; }
  return data;
}
function load(f){ return {file:f.file, mtime:f.mtime, text:f.text, doc:parse(f.text, stem(f.file)), undo:[], timer:null, saving:null, again:false}; }

function setStatus(msg, bad){ const el = document.getElementById("status"); el.textContent = msg; el.classList.toggle("bad", !!bad); }

function mutate(fn, L = cur()){
  if (!L) return;
  if (L.isNote){ state.lastEdited = L.file; fn(L.doc); saveNoteTasks(L); render(); return; }
  L.undo.push(L.text); if (L.undo.length > 100) L.undo.shift();
  state.lastEdited = L.file;
  fn(L.doc);
  L.text = serialize(L.doc);
  render();
  queueSave(L);
}
function queueSave(L){ clearTimeout(L.timer); setStatus("Saving…"); L.timer = setTimeout(() => save(L), 450); }
function save(L){
  clearTimeout(L.timer); L.timer = null;
  if (L.saving){ L.again = true; return L.saving; }
  const text = L.text;
  L.saving = (async () => {
    try {
      const r = await api("PUT", "/api/lists/" + encodeURIComponent(L.file), {text, mtime:L.mtime});
      L.mtime = r.mtime; setStatus("Saved");
    } catch (e){
      if (e.status === 409){
        toast("This list was changed in another program, so it has been reloaded. Your last change was not saved.");
        await refresh(true, L.file);
      } else if (e.status === 404){
        toast("That file has gone from the folder."); await refresh(true);
      } else {
        setStatus("Not saved – retrying", true); L.timer = setTimeout(() => save(L), 3000);
      }
    } finally {
      L.saving = null;
      if (L.again){ L.again = false; save(L); }
    }
  })();
  return L.saving;
}
async function flush(L){ while (L.timer || L.saving){ if (L.timer) await save(L); else await L.saving; } }
const busy = () => state.lists.some(l => l.timer || l.saving) || state.notes.some(n => n.timer || n.saving);
const editingNow = () => !!(document.activeElement?.isContentEditable || document.activeElement?.classList.contains("note-editor"));

async function refresh(force, overwrite){
  if (!force && (editingNow() || busy() || document.querySelector("dialog[open]") || menu.classList.contains("open"))) return;
  let data;
  try { data = await api("GET", "/api/lists"); state.fails = 0; }
  catch (e){ state.lastError = String(e); if (++state.fails > 1) setStatus("App not running", true); return; }
  if (document.getElementById("status").classList.contains("bad") && !busy()) setStatus("");
  state.folder = data.folder; state.listFolders = data.folders || [];
  let changed = false;
  const seen = new Set();
  for (const f of data.lists){
    seen.add(f.file);
    const L = listByFile(f.file);
    if (!L){ state.lists.push(load(f)); changed = true; }
    else if (L.mtime !== f.mtime || f.file === overwrite){
      if (L.text !== f.text){ L.text = f.text; L.doc = parse(f.text, stem(f.file)); changed = true; }
      L.mtime = f.mtime;
    }
  }
  const before = state.lists.length;
  state.lists = state.lists.filter(l => seen.has(l.file) || l.timer || l.saving);
  if (state.lists.length !== before) changed = true;
  if (await refreshNotes()) changed = true;
  if (!cur()){ state.current = (state.lists[0] || {}).file || null; changed = true; }
  if (changed || force) render();
}

/* ================= tasks written in notes (- [ ] lines) show on Today, the calendar and in reminders ================= */
const noteTaskCache = new Map();
const NOTE_TASK = /^([ \t]*)([-*+])\s+\[([ xX-])\]\s+(.*)$/;
function noteTaskList(N){
  const hit = noteTaskCache.get(N.file);
  if (hit && hit.text === N.text) return hit.L;
  const entries = [], lines = N.text.split("\n");
  let i = 0, fence = false;
  if (/^---\s*$/.test(lines[0] || "")){ const end = lines.findIndex((l, k) => k > 0 && /^---\s*$/.test(l)); if (end > 0) i = end + 1; }
  for (; i < lines.length; i++){
    const l = lines[i];
    if (/^\s*(```|~~~)/.test(l)){ fence = !fence; continue; }
    const m = !fence && l.match(NOTE_TASK);
    if (!m || !m[4].trim()) continue;
    const e = newItem(m[4].trim());
    e.checked = /[xX]/.test(m[3]); e.skip = m[3] === "-"; e.line = i; e.lead = `${m[1]}${m[2]} `;
    entries.push(e);
  }
  const L = entries.length ? {file:"note:" + N.file, isNote:true, note:N, text:N.text, lines:entries.map(e => e.line), undo:[],
    doc:{title:stem(N.file), colour:null, group:null, intro:[], sections:[{id:nid("s"), title:"", colour:null, extra:[], entries}]}} : null;
  noteTaskCache.set(N.file, {text:N.text, L});
  return L;
}
const noteTaskLists = () => state.notes.map(noteTaskList).filter(Boolean);
const taskSources = () => [...state.lists, ...noteTaskLists()];
/* Write ticks, new dates and deletions back into the note's lines. */
function saveNoteTasks(L){
  const N = noteByFile(L.note.file); if (!N) return;
  const keep = new Map(L.doc.sections.flatMap(s => itemsOf(s)).map(e => [e.line, e])), was = new Set(L.lines), out = [];
  N.text.split("\n").forEach((l, k) => {
    if (!was.has(k)) return out.push(l);
    const e = keep.get(k); if (!e) return;
    out.push(`${e.lead}[${e.checked ? "x" : e.skip ? "-" : " "}] ${e.text}`);
  });
  (N.taskUndo ||= []).push(N.text); if (N.taskUndo.length > 50) N.taskUndo.shift();
  N.text = out.join("\n"); queueNoteSave(N);
}

/* ================= Today ================= */
function todayItems(){
  const out = [], today = todayIso();
  for (const L of taskSources()) for (const s of L.doc.sections) for (const e of itemsOf(s)){
    if (e.skip) continue;
    const due = dueOf(e.text), n = due ? daysUntil(due) : null;
    let group = null;
    if (e.checked){ if (e.doneOn === today && (e.pin || (n !== null && n <= 7))) group = "done"; }
    else if (n !== null && n < 0) group = "over";
    else if (n === 0) group = "today";
    else if (n !== null && n <= 7) group = "week";
    else if (e.pin) group = "pin";
    else if (L.isNote && !e.checked && !e.skip && n === null) group = "ntask";
    if (group) out.push({L, s, e, group, due, key:(due || "9999") + " " + (timeOf(e.text) || "~")});
  }
  return out.sort((a, b) => a.key.localeCompare(b.key) || a.L.doc.title.localeCompare(b.L.doc.title));
}
const TODAY_GROUPS = [["over", "Overdue", "peach"], ["today", "Due today", "yellow"], ["week", "Next 7 days", "blue"], ["pin", "Pinned", "lilac"], ["ntask", "Tasks in notes (no date)", "pink"], ["done", "Done today", "mint"]];
