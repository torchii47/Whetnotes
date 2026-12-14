"use strict";
// The web version's stand-in for the desktop server (whet/webserver.py): the same api/ calls, the same answers,
// worked out from the files in vfs.js. Runs in the service worker.

const LIST_DIR = "checklists", NOTES_DIR = "notes", TEMPLATE_DIR = "templates", CAL_DIR = "calendars";
const ARCHIVE_DIR = "checklists/_archive", ATTACH_DIR = "notes/attachments", NOTE_TPL_DIR = "notes/_templates";
const CARDS_FILE = "notes/_flashcards.json", BOOKMARKS_FILE = "notes/_bookmarks.json", SETTINGS_FILE = "settings.json";
const LOCAL_THEMES = "~local/themes", SYNCED_THEMES = "themes";
const FOLDERS = {lists:LIST_DIR, notes:NOTES_DIR, templates:TEMPLATE_DIR, calendars:CAL_DIR, archive:ARCHIVE_DIR};
const FALLBACK_NAMES = {lists:"Checklist", notes:"Note", templates:"Template", calendars:"Term dates", archive:"Checklist"};
const KEEP_BACKUPS = 20, MAX_UPLOAD = 400 * 1024 * 1024;
const NOTE_EXTS = [".md", ".canvas"];
const BAD = /[\\/:*?"<>|\x00-\x1f]/, BAD_G = /[\\/:*?"<>|\x00-\x1f]/g;
const IMAGE_TYPES = {".png":"image/png", ".jpg":"image/jpeg", ".jpeg":"image/jpeg", ".gif":"image/gif", ".webp":"image/webp", ".bmp":"image/bmp"};
const FILE_TYPES = {".pdf":"application/pdf", ".mp3":"audio/mpeg", ".m4a":"audio/mp4", ".wav":"audio/wav", ".mp4":"video/mp4", ".mov":"video/quicktime",
  ".webm":"audio/webm", ".ogg":"audio/ogg", ".oga":"audio/ogg", ".txt":"text/plain; charset=utf-8", ".csv":"text/csv; charset=utf-8",
  ".docx":"application/octet-stream", ".doc":"application/octet-stream", ".pptx":"application/octet-stream", ".ppt":"application/octet-stream",
  ".xlsx":"application/octet-stream", ".xls":"application/octet-stream", ".odt":"application/octet-stream", ".odp":"application/octet-stream",
  ".ods":"application/octet-stream", ".rtf":"application/octet-stream", ".pages":"application/octet-stream", ".key":"application/octet-stream",
  ".numbers":"application/octet-stream", ".zip":"application/octet-stream", ".py":"text/plain; charset=utf-8"};
const ATTACH_TYPES = {...IMAGE_TYPES, ...FILE_TYPES};
const LOCAL_KEYS = ["codeRun", "codeTimeout", "bibFiles", "window", "miniGeom", "startWithWindows", "captureKey", "lastMini", "closeToTray", "miniOnTop",
  "gitSync", "gitEvery", "gitPush", "notify", "notifySummary", "summaryTime", "notifyLead", "reminderPopup", "weeklyReview", "reviewDay", "reviewTime",
  "vaults", "vault", "localTheme", "dataFolder"];
const DEFAULT_SETTINGS = {theme:"paper", textSize:"normal", handwriting:false, miniColour:"yellow", miniOnTop:true, miniSource:"today", lastMini:false,
  closeToTray:true, startWithWindows:false, notify:true, notifySummary:true, summaryTime:"08:00", notifyLead:15, reminderPopup:true, weeklyReview:true,
  reviewDay:5, reviewTime:"15:00", captureKey:"ctrl+alt+space", gitSync:false, gitEvery:30, gitPush:false, updateCheck:true, cardRetention:0.9,
  codeRun:false, codeTimeout:30, bibFiles:[], propTypes:{}, uniqueFolder:"", clipFolder:"Clippings", localTheme:""};

/* ---------- answers ---------- */
const JSON_HEADERS = {"Content-Type":"application/json; charset=utf-8", "Cache-Control":"no-store"};
const send = (status, body) => new Response(JSON.stringify(body), {status, headers:JSON_HEADERS});
const notHere = what => send(400, {error:`${what} isn't available in the browser version. Use the desktop app for this.`});

/* One change at a time, like the desktop server's lock. */
let lockChain = Promise.resolve();
function locked(fn){ const run = lockChain.then(fn, fn); lockChain = run.catch(() => {}); return run; }

/* ---------- dates ---------- */
const pad2 = n => String(n).padStart(2, "0");
const isoDay = (d = new Date()) => `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
const stampNow = (d = new Date()) => `${isoDay(d)} ${pad2(d.getHours())}${pad2(d.getMinutes())}${pad2(d.getSeconds())}`;

/* ---------- names and paths (fileio.py, library.py) ---------- */
function safeName(name, folder = LIST_DIR){
  if (typeof name !== "string" || !name.toLowerCase().endsWith(".md")) return null;
  if (name.includes("/") || name.includes("\\") || name.startsWith(".") || BAD.test(name)) return null;
  return join(folder, name);
}
function nameFor(title, current = null, folder = LIST_DIR, fallback = "Checklist", ext = ".md"){
  const stem = String(title).replace(BAD_G, "").trim().replace(/^\.+|\.+$/g, "").slice(0, 80).trim() || fallback;
  let candidate = `${stem}${ext}`, n = 2;
  while (existsCI(join(folder, candidate)) && candidate.toLowerCase() !== String(current || "").toLowerCase()){ candidate = `${stem} (${n})${ext}`; n++; }
  return candidate;
}
function segmentsOk(rel){
  if (typeof rel !== "string" || !rel.trim()) return null;
  const parts = rel.replace(/\\/g, "/").split("/");
  for (const s of parts) if (!s || s !== s.trim() || s.endsWith(".") || s.startsWith(".") || s.startsWith("_") || BAD.test(s)) return null;
  return parts;
}
function listPath(rel, file = true){
  const parts = segmentsOk(rel);
  if (!parts || parts[parts.length - 1].toLowerCase().endsWith(".md") !== file) return null;
  return join(LIST_DIR, ...parts);
}
const listRel = p => p.slice(LIST_DIR.length + 1);
function notePath(rel, file = true){
  const parts = segmentsOk(rel);
  if (!parts || parts[0].toLowerCase() === "attachments") return null;
  const last = parts[parts.length - 1].toLowerCase();
  if (NOTE_EXTS.some(e => last.endsWith(e)) !== file) return null;
  return join(NOTES_DIR, ...parts);
}
const noteRel = p => p.slice(NOTES_DIR.length + 1);
function cleanFolderName(name){
  const n = String(name || "").replace(BAD_G, "").trim().replace(/^\.+|\.+$/g, "").replace(/^_+/, "").slice(0, 60).trim();
  return !n || n.toLowerCase() === "attachments" ? null : n;
}
function attachmentPath(name){
  if (!name || name.includes("/") || name.includes("\\") || name.startsWith(".") || BAD.test(name)) return null;
  if (!ATTACH_TYPES[suffix(name).toLowerCase()]) return null;
  return join(ATTACH_DIR, name);
}
function freeAttachmentName(name){
  const ext = suffix(String(name)).toLowerCase();
  const stem = stemOf(String(name)).replace(BAD_G, "").replace(/[\[\]#|]/g, "").replace(/^[ .]+|[ .]+$/g, "").slice(0, 60) || "Attachment";
  let candidate = `${stem}${ext}`, n = 2;
  while (existsCI(join(ATTACH_DIR, candidate))){ candidate = `${stem} (${n})${ext}`; n++; }
  return candidate;
}
const hiddenDir = d => d.startsWith(".") || d.startsWith("_");
function listFolders(){ return walkDirs(LIST_DIR, d => hiddenDir(d)).map(listRel); }
function walkDirs(root, skip){
  const out = [];
  (function go(dir){ for (const d of children(dir).dirs){ if (skip(d, dir)) continue; const p = join(dir, d); out.push(p); go(p); } })(root);
  return out;
}
async function backupToday(p){
  if (!isFile(p)) return;
  const folder = join(dirName(p), "_backups"), ext = suffix(p), stem = stemOf(p);
  const target = join(folder, `${stem} ${isoDay()}${ext}`);
  if (!isFile(target)){ const f = FS.files.get(p); await writeFile(target, typeof f.text === "string" ? f.text : f.blob); }
  const re = new RegExp("^" + escRe(stem) + " \\d{4}-\\d{2}-\\d{2}" + escRe(ext) + "$");
  const mine = children(folder).files.filter(n => re.test(n)).sort();
  for (const old of mine.slice(0, Math.max(0, mine.length - KEEP_BACKUPS))) await removeFile(join(folder, old));
}
const escRe = s => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/* ---------- reading folders ---------- */
const entry = (p, file) => ({file, text:readText(p) ?? "", mtime:mtimeOf(p)});
function allLists(folder = LIST_DIR){
  if (folder === LIST_DIR)
    return walk(LIST_DIR, d => hiddenDir(d)).filter(p => p.toLowerCase().endsWith(".md") && !baseName(p).startsWith(".")).map(p => entry(p, listRel(p)));
  return children(folder).files.filter(n => n.toLowerCase().endsWith(".md")).map(n => entry(join(folder, n), n));
}
function allNotes(){
  const notes = [], canvases = [], folders = walkDirs(NOTES_DIR, (d, parent) => hiddenDir(d) || (parent === NOTES_DIR && d.toLowerCase() === "attachments")).map(noteRel);
  for (const p of walk(NOTES_DIR, (d, parent) => hiddenDir(d) || (parent === NOTES_DIR && d.toLowerCase() === "attachments"))){
    const name = baseName(p).toLowerCase();
    if (name.startsWith(".") || !NOTE_EXTS.some(e => name.endsWith(e))) continue;
    (name.endsWith(".canvas") ? canvases : notes).push(entry(p, noteRel(p)));
  }
  return {notes, folders, canvases};
}
const DEFAULT_NOTE_TEMPLATES = {
  "Lecture notes.md":"---\ntags: [lecture]\nmodule: \ndate: {{date}}\n---\n# {{title}}\n\n## Key points\n- \n\n## Questions to follow up\n- [ ] \n\n## Flashcards\nQuestion :: Answer\n\n## Reading\n- \n",
  "Meeting.md":"---\ntags: [meeting]\ndate: {{date}}\n---\n# {{title}}\n\n**Who:** \n\n## Notes\n- \n\n## Actions\n- [ ] \n",
  "Assignment plan.md":"---\ntags: [assignment]\nword-goal: 2000\ndue: \n---\n# {{title}}\n\n## Brief\n\n## Plan\n1. \n\n## Draft\n\n## References\n",
};
async function noteTemplates(){
  if (!isDir(NOTE_TPL_DIR) && !children(NOTE_TPL_DIR).files.length){
    await makeDir(NOTE_TPL_DIR);
    for (const [n, t] of Object.entries(DEFAULT_NOTE_TEMPLATES)) await writeFile(join(NOTE_TPL_DIR, n), t);
  }
  return children(NOTE_TPL_DIR).files.filter(n => n.toLowerCase().endsWith(".md")).map(n => ({name:stemOf(n), text:readText(join(NOTE_TPL_DIR, n)) ?? ""}));
}
function readJson(p){ try { const d = JSON.parse(readText(p) ?? ""); return d && typeof d === "object" && !Array.isArray(d) ? d : {}; } catch { return {}; } }

/* ---------- settings (prefs.py): shared in settings.json, this device's own in IndexedDB ---------- */
async function localSettings(){ return (await metaGet("localSettings")) || {}; }
async function readSettings(){
  const local = await localSettings();
  return {...DEFAULT_SETTINGS, ...readJson(SETTINGS_FILE), ...local, codeRun:false};
}
async function writeSettings(settings){
  const shared = readJson(SETTINGS_FILE), local = await localSettings();
  for (const [k, v] of Object.entries(settings)) (LOCAL_KEYS.includes(k) ? local : shared)[k] = v;
  await writeFile(SETTINGS_FILE, JSON.stringify(shared, null, 1));
  await metaSet("localSettings", local);
}

/* ---------- themes (themes.py) ---------- */
function themeFile(name, synced){
  if (typeof name !== "string") return null;
  name = name.trim();
  if (!name || name.length > 60 || name.includes("/") || name.includes("\\") || name.startsWith(".") || BAD.test(name)) return null;
  return join(synced ? SYNCED_THEMES : LOCAL_THEMES, `${name}.json`);
}
function themeList(){
  const out = [];
  for (const [synced, folder] of [[false, LOCAL_THEMES], [true, SYNCED_THEMES]])
    for (const n of children(folder).files.filter(n => n.toLowerCase().endsWith(".json"))){
      const data = readJson(join(folder, n));
      if (data.format === "whetnotes-theme") out.push({name:stemOf(n), synced, theme:data});
    }
  return out;
}
async function themeSave(data){
  const theme = data.theme, synced = !!data.synced;
  const name = theme && typeof theme === "object" ? theme.name : null;
  const target = themeFile(name, synced);
  if (!target) return [400, {error:"Give the theme a name without \\ / : * ? \" < > |"}];
  const text = JSON.stringify({...theme, format:"whetnotes-theme", name:name.trim()}, null, 1);
  if (text.length > 200000) return [400, {error:"That theme is too big."}];
  await writeFile(target, text);
  const other = themeFile(name, !synced);
  if (other && isFile(other)) await removeFile(other);
  const old = data.oldName;
  if (typeof old === "string" && old.trim() && old.trim() !== name.trim())
    for (const flag of [false, true]){ const f = themeFile(old, flag); if (f && isFile(f)) await removeFile(f); }
  return [200, {name:stemOf(target), synced}];
}

/* ---------- calendars (calendar.py) ---------- */
function parseIcs(text){
  const lines = [];
  for (const raw of text.replace(/\r\n/g, "\n").split("\n")){
    if ((raw[0] === " " || raw[0] === "\t") && lines.length) lines[lines.length - 1] += raw.slice(1); else lines.push(raw);
  }
  const events = [], day = v => { v = v.split(":").pop().trim(); const d = new Date(+v.slice(0, 4), +v.slice(4, 6) - 1, +v.slice(6, 8)); if (isNaN(d)) throw new Error("bad"); return d; };
  let ev = null;
  for (const line of lines){
    if (line === "BEGIN:VEVENT") ev = {};
    else if (line === "END:VEVENT" && ev){
      try {
        const start = day(ev.DTSTART); let end = ev.DTEND ? day(ev.DTEND) : start;
        if ((ev.DTSTART_P || "").includes("VALUE=DATE") && end > start) end = new Date(end.getFullYear(), end.getMonth(), end.getDate() - 1);
        const title = (ev.SUMMARY || "Event").replace(/\\,/g, ",").replace(/\\;/g, ";").replace(/\\n/g, " ").trim();
        events.push({start:isoDay(start), end:isoDay(end > start ? end : start), title:title.slice(0, 80)});
      } catch {}
      ev = null;
    } else if (ev && line.includes(":")){
      const i = line.indexOf(":"), name = line.slice(0, i), value = line.slice(i + 1), key = name.split(";")[0].toUpperCase();
      if (["DTSTART", "DTEND", "SUMMARY"].includes(key) && !(key in ev)){ ev[key] = key === "SUMMARY" ? value : name + ":" + value; if (key === "DTSTART") ev.DTSTART_P = name; }
    }
  }
  return events;
}
const DATE_LINE = /^\s*[-*+]?\s*(\d{4}-\d{2}-\d{2})(?:\s*(?:to|-|–|until)\s*(\d{4}-\d{2}-\d{2}))?\s+(.+?)\s*$/;
const validDay = s => { const [y, m, d] = s.split("-").map(Number); const t = new Date(y, m - 1, d); return t.getMonth() === m - 1 && t.getDate() === d; };
function calendarEvents(){
  const out = [];
  for (const n of children(CAL_DIR).files){
    const text = readText(join(CAL_DIR, n));
    if (text == null) continue;
    let found = [];
    if (n.toLowerCase().endsWith(".ics")) found = parseIcs(text);
    else if (n.toLowerCase().endsWith(".md")){
      for (const line of text.replace(/<!--[\s\S]*?-->/g, "").split("\n")){
        const m = line.match(DATE_LINE);
        if (!m || !validDay(m[1]) || (m[2] && !validDay(m[2]))) continue;
        const a = m[1], b = m[2] || a;
        found.push({start:a < b ? a : b, end:a < b ? b : a, title:m[3].slice(0, 80)});
      }
    } else continue;
    for (const e of found) e.source = n;
    out.push(...found);
  }
  return out;
}

/* ---------- references (library.py bib_*) ---------- */
function bibValue(text, i){
  while (i < text.length && " \t\r\n".includes(text[i])) i++;
  if (text[i] === "{"){
    let depth = 0;
    for (let j = i; j < text.length; j++){
      if (text[j] === "{") depth++;
      else if (text[j] === "}" && --depth === 0) return [text.slice(i + 1, j), j + 1];
    }
    return [text.slice(i + 1), text.length];
  }
  if (text[i] === '"'){
    let j = i + 1;
    while (j < text.length && !(text[j] === '"' && text[j - 1] !== "\\")) j++;
    return [text.slice(i + 1, j), j + 1];
  }
  const m = text.slice(i).match(/^[^,}\s]+/);
  return [m ? m[0] : "", i + (m ? m[0].length : 0)];
}
function bibParse(text, name){
  const out = {}, re = /@(\w+)\s*\{\s*([^,\s]+)\s*,/g;
  let m;
  while ((m = re.exec(text))){
    const kind = m[1].toLowerCase(), key = m[2];
    if (["comment", "string", "preamble"].includes(kind)) continue;
    const fields = {type:kind, key, file:name};
    let i = m.index + m[0].length;
    while (i < text.length){
      const f = text.slice(i).match(/^\s*([A-Za-z][\w-]*)\s*=/);
      if (!f) break;
      const [value, next] = bibValue(text, i + f[0].length);
      i = next;
      fields[f[1].toLowerCase()] = value.replace(/[{}]/g, "").replace(/\s+/g, " ").trim();
      i += text.slice(i).match(/^\s*,?/)[0].length;
      if (text[i] === "}") break;
    }
    out[key] = fields;
  }
  return out;
}
function bibEntries(){
  const out = {}, sources = [];
  for (const n of children(NOTES_DIR).files.filter(n => n.toLowerCase().endsWith(".bib"))){
    const entries = bibParse(readText(join(NOTES_DIR, n)) || "", n);
    sources.push({name:n, path:join(NOTES_DIR, n), where:"notes", found:true, count:Object.keys(entries).length});
    Object.assign(out, entries);
  }
  return {entries:Object.values(out), files:sources.map(s => s.name), sources, folder:NOTES_DIR};
}

/* ---------- version history ---------- */
function historyOf(p){
  const out = [], folder = join(dirName(p), "_backups"), stem = stemOf(p), ext = suffix(p);
  const re = new RegExp("^" + escRe(stem) + " (\\d{4}-\\d{2}-\\d{2})(?: (\\d{6}))?" + escRe(ext) + "$");
  for (const n of children(folder).files){
    const m = n.match(re);
    if (m) out.push({id:"b:" + n, when:m[1] + (m[2] ? ` ${m[2].slice(0, 2)}:${m[2].slice(2, 4)}` : ""), source:m[2] ? "before restore" : "daily copy", size:(FS.files.get(join(folder, n)) || {}).size || 0});
  }
  return out;
}
async function versionText(p, vid){
  if (vid.startsWith("b:")){
    const n = vid.slice(2), q = join(dirName(p), "_backups", n);
    if (!n.includes("/") && isFile(q) && n.startsWith(stemOf(p) + " ")) return readText(q);
  } else if (/^g:[0-9a-f]{7,40}$/.test(vid)) return ghFileAt(p, vid.slice(2));
  return null;
}

/* ---------- zip (stored, not compressed: notes are small, and pictures are compressed already) ---------- */
const CRC_TABLE = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++){ let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
function crc32(b){ let c = 0xFFFFFFFF; for (let i = 0; i < b.length; i++) c = CRC_TABLE[(c ^ b[i]) & 0xFF] ^ (c >>> 8); return (c ^ 0xFFFFFFFF) >>> 0; }
function makeZip(files){        // [{name, bytes}]
  const parts = [], central = [], enc = new TextEncoder(), now = new Date();
  const dosTime = (now.getHours() << 11) | (now.getMinutes() << 5) | (now.getSeconds() >> 1);
  const dosDate = ((now.getFullYear() - 1980) << 9) | ((now.getMonth() + 1) << 5) | now.getDate();
  let offset = 0;
  for (const f of files){
    const name = enc.encode(f.name), crc = crc32(f.bytes), size = f.bytes.length;
    const head = new DataView(new ArrayBuffer(30));
    head.setUint32(0, 0x04034b50, true); head.setUint16(4, 20, true); head.setUint16(6, 0x0800, true); head.setUint16(8, 0, true);
    head.setUint16(10, dosTime, true); head.setUint16(12, dosDate, true); head.setUint32(14, crc, true);
    head.setUint32(18, size, true); head.setUint32(22, size, true); head.setUint16(26, name.length, true); head.setUint16(28, 0, true);
    parts.push(new Uint8Array(head.buffer), name, f.bytes);
    const c = new DataView(new ArrayBuffer(46));
    c.setUint32(0, 0x02014b50, true); c.setUint16(4, 20, true); c.setUint16(6, 20, true); c.setUint16(8, 0x0800, true); c.setUint16(10, 0, true);
    c.setUint16(12, dosTime, true); c.setUint16(14, dosDate, true); c.setUint32(16, crc, true); c.setUint32(20, size, true); c.setUint32(24, size, true);
    c.setUint16(28, name.length, true); c.setUint32(42, offset, true);
    central.push(new Uint8Array(c.buffer), name);
    offset += 30 + name.length + size;
  }
  const csize = central.reduce((n, b) => n + b.length, 0);
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true); end.setUint16(8, files.length, true); end.setUint16(10, files.length, true);
  end.setUint32(12, csize, true); end.setUint32(16, offset, true);
  return new Blob([...parts, ...central, new Uint8Array(end.buffer)], {type:"application/zip"});
}
async function exportZip(data){
  const what = data.what, sub = data.folder || "";
  let root, label;
  if (what === "lists"){ root = sub ? listPath(sub, false) : LIST_DIR; label = "Checklists" + (sub ? " - " + sub.replace(/\//g, " - ") : ""); }
  else { root = sub ? notePath(sub, false) : NOTES_DIR; label = "Notes" + (sub ? " - " + sub.replace(/\//g, " - ") : ""); }
  if (!root || !isDir(root)) return send(404, {error:"Not found"});
  const files = [], linked = new Set();
  for (const p of walk(root, (d, parent) => d.startsWith(".") || d.startsWith("_") || (parent === NOTES_DIR && d.toLowerCase() === "attachments"))){
    const n = baseName(p);
    if (n.startsWith(".") || ![".md", ".canvas", ".bib"].includes(suffix(n).toLowerCase())) continue;
    files.push({name:p.slice(root.length + 1), bytes:await readBytes(p)});
    if (what !== "lists"){
      const text = readText(p) || "";
      for (const m of text.matchAll(/\[\[([^\]|#]+)|\]\(attachments\/([^)]+)\)|"file":\s*"([^"]+)"/g)){
        try { linked.add(baseName(decodeURIComponent(m[1] || m[2] || m[3])).trim()); } catch {}
      }
    }
  }
  const count = files.length;
  for (const n of [...linked].sort()){ const a = attachmentPath(n); if (a && isFile(a)) files.push({name:"attachments/" + n, bytes:await readBytes(a)}); }
  const name = `${label} ${isoDay()}.zip`;
  return new Response(makeZip(files), {status:200, headers:{"Content-Type":"application/zip", "X-Whet-Name":encodeURIComponent(name), "X-Whet-Count":String(count), "Cache-Control":"no-store"}});
}

/* ---------- attachments: served with Range support (Safari won't play audio or video without it) ---------- */
function sendFile(p, req){
  const f = FS.files.get(p), kind = ATTACH_TYPES[suffix(p).toLowerCase()] || "application/octet-stream";
  const blob = typeof f.text === "string" ? new Blob([f.text]) : f.blob, size = blob.size;
  const headers = {"Content-Type":kind, "Accept-Ranges":"bytes", "Cache-Control":"no-cache"};
  if (kind === "application/octet-stream") headers["Content-Disposition"] = "attachment; filename*=UTF-8''" + encodeURIComponent(baseName(p));
  const m = (req.headers.get("Range") || "").trim().match(/^bytes=(\d*)-(\d*)$/);
  if (m && (m[1] || m[2])){
    let start, end;
    if (m[1]){ start = +m[1]; end = m[2] ? Math.min(+m[2], size - 1) : size - 1; } else { start = Math.max(0, size - +m[2]); end = size - 1; }
    if (start > end || start >= size) return new Response(null, {status:416, headers:{"Content-Range":`bytes */${size}`}});
    return new Response(blob.slice(start, end + 1), {status:206, headers:{...headers, "Content-Range":`bytes ${start}-${end}/${size}`, "Content-Length":String(end - start + 1)}});
  }
  return new Response(blob, {status:200, headers:{...headers, "Content-Length":String(size)}});
}

/* ---------- starter content for a new browser ---------- */
async function seedIfNew(){
  if (await metaGet("seeded")) return;
  if (!FS.files.size){
    const files = await (await fetch(new URL("web/starter.json", self.registration.scope))).json().catch(() => ({}));
    const shas = {};
    for (const [p, text] of Object.entries(files)){ await writeFile(p, text); shas[p] = await shaOf(p); }
    await metaSet("starter", shas);
  }
  await metaSet("seeded", true);
}

/* ---------- the router ---------- */
async function body(req){
  const type = (req.headers.get("Content-Type") || "").split(";")[0];
  if (type !== "application/json") throw new Error("JSON only");
  const data = JSON.parse(new TextDecoder().decode(req.raw || new ArrayBuffer(0)) || "null");
  if (!data || typeof data !== "object" || Array.isArray(data)) throw new Error("Expected an object");
  return data;
}

async function handle(request, rel){
  // Read the whole body first, whatever the answer will be: Chrome can fail the next request if one is left unread.
  const raw = ["GET", "HEAD"].includes(request.method) ? null : await request.arrayBuffer();
  const req = {method:request.method, headers:request.headers, url:request.url, raw};
  await fsReady();
  await locked(seedIfNew);
  const url = new URL(req.url);
  const path = "/" + decodeURIComponent(rel), q = url.searchParams;
  try {
    if (req.method === "GET" || req.method === "HEAD") return await locked(() => doGet(req, path, q));
    if (req.method === "PUT") return await locked(() => doPut(req, path));
    if (req.method === "POST"){
      if (["/api/git-commit", "/api/git-connect", "/api/git-signin"].includes(path)) return await gitPost(req, path);   // locks the files itself, in steps
      return await locked(() => doPost(req, path, q));
    }
    return send(405, {error:"Method not allowed"});
  } catch (err){
    swError(err);
    return send(500, {error:String(err && err.message || err)});
  }
}

async function doGet(req, path, q){
  if (path.startsWith("/attachments/")){
    const p = attachmentPath(path.slice(13));
    return p && isFile(p) ? sendFile(p, req) : send(404, {error:"Not found"});
  }
  switch (path){
    case "/api/ping": return send(200, {app:"whetnotes", web:true});
    case "/api/attachments": return send(200, {files:children(ATTACH_DIR).files.filter(n => ATTACH_TYPES[suffix(n).toLowerCase()])});
    case "/api/lists": return send(200, {lists:allLists(), folders:listFolders(), folder:LIST_DIR});
    case "/api/notes": { const n = allNotes(); return send(200, {...n, folder:NOTES_DIR}); }
    case "/api/note-templates": return send(200, {templates:await noteTemplates(), folder:NOTE_TPL_DIR});
    case "/api/note-history": case "/api/note-version": {
      const p = notePath(q.get("file") || "");
      if (!p || !isFile(p)) return send(404, {error:"Not found"});
      if (path === "/api/note-history"){
        const versions = historyOf(p).concat(await ghHistory(p));
        return send(200, {versions:versions.sort((a, b) => a.when < b.when ? 1 : a.when > b.when ? -1 : 0)});
      }
      const text = await versionText(p, q.get("v") || "");
      return text != null ? send(200, {text}) : send(404, {error:"Not found"});
    }
    case "/api/bookmarks": {
      if (!isFile(BOOKMARKS_FILE)) return send(200, {items:[], missing:true});
      const d = readJson(BOOKMARKS_FILE);
      return send(200, {items:Array.isArray(d.items) ? d.items : []});
    }
    case "/api/vaults": return send(200, {vaults:[{name:"Notes", main:true}], vault:"Notes"});
    case "/api/flashcards": { const d = readJson(CARDS_FILE); return send(200, {cards:d.cards && typeof d.cards === "object" ? d.cards : {}}); }
    case "/api/bib": return send(200, bibEntries());
    case "/api/git": return send(200, await gitInfo());
    case "/api/update": return send(200, {version:WEB_VERSION, web:true, available:false, message:"The web version updates itself when you reload the page."});
    case "/api/run-langs": return send(200, {enabled:false, languages:[]});
    case "/api/github-signin": return send(200, {step:"idle"});
    case "/api/data-folder": return send(200, {path:"This browser, on this device", fixed:true, chosen:false, web:true});
    case "/api/settings": return send(200, await readSettings());
    case "/api/themes": return send(200, {themes:themeList(), syncFolder:SYNCED_THEMES});
    case "/api/fonts": return send(200, {fonts:[]});
    case "/api/notifications": return send(200, {notifications:await checkReminders()});
    case "/api/events": return send(200, {events:calendarEvents(), folder:CAL_DIR});
    case "/calendar.ics": case "/api/calendar.ics":
      return new Response(calendarFeed(), {status:200, headers:{"Content-Type":"text/calendar; charset=utf-8", "Cache-Control":"no-store"}});
    case "/api/reminder": return send(404, {error:"Not found"});
    case "/api/shell": return send(200, {native:false, web:true, hotkey:null, feed:"", platform:"web", notesFolder:NOTES_DIR, listsFolder:LIST_DIR, stateFolder:""});
    case "/api/web-storage": return send(200, await storageInfo());
  }
  if (path.startsWith("/api/files/") && FOLDERS[path.slice(11)]){
    const folder = FOLDERS[path.slice(11)];
    return send(200, {files:allLists(folder), folder});
  }
  return send(404, {error:"Not found"});
}

async function doPut(req, path){
  if (path === "/api/settings"){
    let data; try { data = await body(req); } catch (e){ return send(400, {error:e.message}); }
    const s = await readSettings();
    for (const [k, v] of Object.entries(data)) if (k in DEFAULT_SETTINGS || k === "miniGeom" || k === "window") s[k] = v;
    await writeSettings(s);
    return send(200, s);
  }
  if (path === "/api/bookmarks"){
    const data = await body(req);
    if (!Array.isArray(data.items)) return send(400, {error:"items must be a list"});
    await writeFile(BOOKMARKS_FILE, JSON.stringify({items:data.items}, null, 1));
    return send(200, {ok:true});
  }
  if (path === "/api/flashcards"){
    let data; try { data = await body(req); } catch (e){ return send(400, {error:e.message}); }
    if (!data.cards || typeof data.cards !== "object") return send(400, {error:"cards must be an object"});
    await writeFile(CARDS_FILE, JSON.stringify({cards:data.cards}));
    return send(200, {ok:true});
  }
  const parts = path.split("/");           // ["", "api", kind, ...rest]
  const kind = parts[1] === "api" && parts.length >= 4 ? parts[2] : null, rest = parts.slice(3).join("/");
  let target = null;
  if (kind === "notes") target = notePath(rest);
  else if (kind === "lists") target = listPath(rest);
  else if (kind && FOLDERS[kind] && !rest.includes("/")) target = safeName(rest, FOLDERS[kind]);
  if (!target) return send(404, {error:"Not found"});
  let data; try { data = await body(req); if (typeof data.text !== "string") throw new Error("text must be a string"); } catch (e){ return send(400, {error:e.message}); }
  if (!isFile(target)) return send(404, {error:"That file is no longer in the folder."});
  if (data.mtime !== mtimeOf(target)) return send(409, {error:"Changed outside the app"});
  await backupToday(target);
  const mtime = await writeFile(target, data.text);
  return send(200, {file:kind === "notes" ? noteRel(target) : kind === "lists" ? listRel(target) : baseName(target), mtime});
}

async function doPost(req, path, q){
  if (path === "/api/upload"){
    if ((req.headers.get("Content-Type") || "").split(";")[0].trim() !== "application/octet-stream") return send(400, {error:"Send the file as application/octet-stream"});
    const name = q.get("name") || "";
    if (!ATTACH_TYPES[suffix(name).toLowerCase()]) return send(400, {error:"That kind of file can't be attached."});
    const blob = new Blob([req.raw || new ArrayBuffer(0)]);
    if (!blob.size || blob.size > MAX_UPLOAD) return send(400, {error:"The file is empty or too big (400 MB at most)."});
    const n = freeAttachmentName(name);
    await writeFile(join(ATTACH_DIR, n), blob);
    return send(200, {file:n, size:blob.size});
  }
  if (path === "/api/anki-import") return notHere("Importing Anki decks");
  let data; try { data = await body(req); } catch (e){ return send(400, {error:e.message}); }
  switch (path){
    case "/api/themes": { const [s, out] = await themeSave(data); return send(s, out); }
    case "/api/themes-delete": {
      let gone = 0;
      for (const flag of [false, true]){ const f = themeFile(data.name, flag); if (f && isFile(f)){ await removeFile(f); gone++; } }
      return gone ? send(200, {deleted:gone}) : send(404, {error:"No theme by that name"});
    }
    case "/api/clip": return notHere("The web clipper");
    case "/api/vaults": return notHere("Vaults");
    case "/api/quit": return send(409, {error:"Close the tab to stop Whetnotes."});
    case "/api/show": case "/api/show-view": return send(200, {ok:false});
    case "/api/capture": return send(409, {error:"No window"});
    case "/api/capture-hide": return send(200, {ok:true});
    case "/api/remind-action": return send(404, {error:"Not found"});
    case "/api/archive": case "/api/unarchive": {
      const toArchive = path === "/api/archive";
      const source = toArchive ? listPath(data.file) : safeName(data.file, ARCHIVE_DIR);
      if (!source || !isFile(source)) return send(404, {error:"Not found"});
      const dst = toArchive ? ARCHIVE_DIR : LIST_DIR, n = nameFor(stemOf(source), null, dst);
      await makeDir(dst);
      const mtime = await moveFile(source, join(dst, n));
      return send(200, {file:n, mtime});
    }
    case "/api/list-move": {
      const source = listPath(data.file);
      let dest = LIST_DIR;
      if (data.folder){ dest = listPath(data.folder, false); if (dest && data.create) await makeDir(dest); }
      if (!source || !dest || !isFile(source) || !isDir(dest) && dest !== LIST_DIR) return send(404, {error:"Not found"});
      let at = source, mtime = mtimeOf(source);
      if (dest !== dirName(source)){ at = join(dest, nameFor(stemOf(source), null, dest)); mtime = await moveFile(source, at); }
      return send(200, {file:listRel(at), mtime});
    }
    case "/api/list-folder": return folderAction(data, "lists");
    case "/api/note-folder": return folderAction(data, "notes");
    case "/api/open-browser": return send(400, {error:"Not in the browser version"});
    case "/api/open-attachment": case "/api/reveal-attachment": {
      const p = attachmentPath(String(data.name || ""));
      return p && isFile(p) ? send(200, {ok:false, url:"attachments/" + encodeURIComponent(baseName(p))}) : send(404, {error:"Not found"});
    }
    case "/api/download": return send(400, {error:"The page downloads files itself"});
    case "/api/export": return exportZip(data);
    case "/api/attachment": {
      const ext = suffix(String(data.name || "")).toLowerCase();
      if (!IMAGE_TYPES[ext] || typeof data.data !== "string") return send(400, {error:"Images only (png, jpg, gif, webp, bmp)"});
      let bytes; try { bytes = Uint8Array.from(atob(data.data), c => c.charCodeAt(0)); } catch { return send(400, {error:"Bad image data"}); }
      const n = freeAttachmentName(stemOf(String(data.name)).trim() ? data.name : "Pasted image" + ext);
      await writeFile(join(ATTACH_DIR, n), new Blob([bytes], {type:IMAGE_TYPES[ext]}));
      return send(200, {file:n});
    }
    case "/api/note-move": {
      const source = notePath(data.file), dest = data.folder ? notePath(data.folder, false) : NOTES_DIR;
      if (!source || !dest || !isFile(source) || (dest !== NOTES_DIR && !isDir(dest))) return send(404, {error:"Not found"});
      if (dest === dirName(source)) return send(200, {file:noteRel(source), mtime:mtimeOf(source)});
      const at = join(dest, nameFor(stemOf(source), null, dest, "Note", suffix(source)));
      const mtime = await moveFile(source, at);
      return send(200, {file:noteRel(at), mtime});
    }
    case "/api/note-restore": {
      const p = notePath(data.file);
      if (!p || !isFile(p)) return send(404, {error:"Not found"});
      const text = await versionText(p, String(data.version || ""));
      if (text == null) return send(404, {error:"That version has gone."});
      await writeFile(join(dirName(p), "_backups", `${stemOf(p)} ${stampNow()}${suffix(p)}`), readText(p) ?? "");
      const mtime = await writeFile(p, text);
      return send(200, {text, mtime});
    }
    case "/api/github-signin": return send(200, {step:"error", message:"Use a token: open “Use a token instead”."});
    case "/api/bib-files": return notHere("Adding .bib files from elsewhere on the computer");
    case "/api/zotero": return data.action === "probe" ? send(200, {ready:false}) : send(200, {running:false, done:true, error:"Zotero isn't available in the browser version."});
    case "/api/run": return send(403, {error:"Running code isn't available in the browser version."});
    case "/api/update": return send(400, {error:"The web version updates itself when you reload the page."});
    case "/api/data-folder": return notHere("Choosing a folder");
    case "/api/open-folder": return notHere("Opening folders");
    case "/api/notify-test": { const shown = await notify("Whetnotes", "Notifications are working. Reminders will look like this."); return send(200, {ok:true, native:false, shown}); }
    case "/api/web-reset": await wipeAll(); FS.ready = null; return send(200, {ok:true});
    case "/api/web-debug": return webDebug(data);
  }
  const kind = data.kind || "lists";
  if (!FOLDERS[kind]) return send(400, {error:"Unknown kind"});
  let folder = FOLDERS[kind], fallback = FALLBACK_NAMES[kind];
  const createKind = ["/api/lists", "/api/notes"].includes(path) ? path.slice(5) : path.startsWith("/api/files/") ? path.slice(11) : null;
  if (createKind && FOLDERS[createKind]){
    folder = FOLDERS[createKind]; fallback = FALLBACK_NAMES[createKind];
    const title = String(data.title || fallback), text = data.text;
    if (typeof text !== "string") return send(400, {error:"text must be a string"});
    if (createKind === "notes" && data.folder){ folder = notePath(data.folder, false); if (!folder) return send(400, {error:"Bad folder"}); }
    if (createKind === "lists" && data.folder){ folder = listPath(data.folder, false); if (!folder) return send(400, {error:"Bad folder"}); }
    await makeDir(folder);
    const ext = createKind === "notes" && data.ext === "canvas" ? ".canvas" : ".md";
    const target = join(folder, nameFor(title, null, folder, fallback, ext));
    const mtime = await writeFile(target, text);
    return send(200, {file:createKind === "notes" ? noteRel(target) : createKind === "lists" ? listRel(target) : baseName(target), mtime});
  }
  if (path === "/api/rename" && kind === "notes"){
    const source = notePath(data.file);
    if (!source || !isFile(source)) return send(404, {error:"Not found"});
    const n = nameFor(String(data.title || ""), baseName(source), dirName(source), fallback, suffix(source)), at = join(dirName(source), n);
    const mtime = at !== source ? await moveFile(source, at) : mtimeOf(source);
    return send(200, {file:noteRel(at), mtime});
  }
  if (path === "/api/delete" && kind === "notes"){
    const source = notePath(data.file);
    if (!source || !isFile(source)) return send(404, {error:"Not found"});
    const where = dirName(source) !== NOTES_DIR ? ` from ${noteRel(dirName(source)).replace(/\//g, " - ")}` : "";
    await moveFile(source, join(NOTES_DIR, "_bin", `${stemOf(source)}${where} (deleted ${stampNow()})${suffix(source)}`));
    return send(200, {ok:true});
  }
  if (path === "/api/rename"){
    const source = kind === "lists" ? listPath(data.file) : safeName(data.file, folder);
    if (!source || !isFile(source)) return send(404, {error:"Not found"});
    const where = dirName(source), n = nameFor(String(data.title || ""), baseName(source), where, fallback), at = join(where, n);
    const mtime = at !== source ? await moveFile(source, at) : mtimeOf(source);
    return send(200, {file:kind === "lists" ? listRel(at) : n, mtime});
  }
  if (path === "/api/delete"){
    const source = kind === "lists" ? listPath(data.file) : safeName(data.file, folder);
    if (!source || !isFile(source)) return send(404, {error:"Not found"});
    await moveFile(source, join(folder, "_bin", `${stemOf(source)} (deleted ${stampNow()}).md`));
    return send(200, {ok:true});
  }
  if (path === "/api/open-folder") return notHere("Opening folders");
  return send(404, {error:"Not found"});
}

/* Make, rename or delete a folder of checklists or notes. */
async function folderAction(data, kind){
  const top = kind === "lists" ? LIST_DIR : NOTES_DIR, pathOf = kind === "lists" ? listPath : notePath, rel = kind === "lists" ? listRel : noteRel;
  const exts = kind === "lists" ? [".md"] : NOTE_EXTS;
  if (data.action === "create"){
    const name = cleanFolderName(data.name), parent = data.folder ? pathOf(data.folder, false) : top;
    if (!parent || !name) return send(400, {error:"That name can't be used for a folder."});
    const target = join(parent, name);
    if (kind === "notes" && existsCI(target)) return send(409, {error:"There is already a folder with that name."});
    await makeDir(target);
    return send(200, {folder:rel(target)});
  }
  const folder = pathOf(data.folder, false);
  if (!folder || !isDir(folder)) return send(404, {error:"Not found"});
  if (data.action === "rename"){
    const name = cleanFolderName(data.name);
    if (!name) return send(kind === "lists" ? 409 : 400, {error:kind === "lists" ? "That name can't be used, or is taken." : "That name can't be used for a folder."});
    const target = join(dirName(folder), name);
    if (existsCI(target) && target.toLowerCase() !== folder.toLowerCase())
      return send(409, {error:kind === "lists" ? "That name can't be used, or is taken." : "There is already a folder with that name."});
    await moveDir(folder, target);
    return send(200, {folder:rel(target)});
  }
  if (data.action === "delete"){
    const inside = [...FS.files.keys()].filter(p => p.startsWith(folder + "/"));
    if (inside.some(p => exts.includes(suffix(p).toLowerCase()) && !p.split("/").includes("_backups") && !p.split("/").includes("_bin")))
      return send(409, {error:kind === "lists" ? "The folder still has checklists in it. Move them out first." : "The folder still has notes in it. Move or delete them first."});
    if (kind === "notes")
      for (const p of inside.filter(p => p.split("/").includes("_backups"))){ const t = join(NOTES_DIR, "_backups", baseName(p)); if (!isFile(t)) await moveFile(p, t); }
    await removeDir(folder);
    return send(200, {ok:true});
  }
  return send(400, {error:"Unknown action"});
}

async function storageInfo(){
  let usage = null, quota = null, persisted = null;
  try { const e = await navigator.storage.estimate(); usage = e.usage; quota = e.quota; } catch {}
  try { persisted = await navigator.storage.persisted(); } catch {}
  const files = [...FS.files.keys()].filter(p => !p.startsWith("~")).length;
  return {usage, quota, persisted, files, version:WEB_VERSION};
}
