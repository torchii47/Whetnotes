"use strict";
// The web version's files: the same folders as the desktop app (checklists/, notes/, templates/, calendars/, themes/,
// settings.json), kept in this browser's IndexedDB. Loaded into memory when the service worker starts; every change is
// written straight through to IndexedDB before the page is answered.
// Paths are relative, with forward slashes: "notes/MSc/Week 1.md". Text files hold a string, others a Blob.

const DB_NAME = "whetnotes";
const TEXT_EXTS = [".md", ".canvas", ".json", ".bib", ".ics", ".txt", ".csv", ".py", ".gitignore", ".markdown"];

let dbPromise = null;
function idb(){
  return dbPromise ||= new Promise((resolve, reject) => {
    const r = indexedDB.open(DB_NAME, 1);
    r.onupgradeneeded = () => { r.result.createObjectStore("files", {keyPath:"path"}); r.result.createObjectStore("meta"); };
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
}
function idbDo(store, mode, work){
  return idb().then(db => new Promise((resolve, reject) => {
    const t = db.transaction(store, mode), s = t.objectStore(store);
    let out;
    const req = work(s);
    if (req) req.onsuccess = () => { out = req.result; };
    t.oncomplete = () => resolve(out);
    t.onerror = t.onabort = () => reject(t.error || new Error("IndexedDB failed"));
  }));
}
const metaGet = key => idbDo("meta", "readonly", s => s.get(key));
const metaSet = (key, value) => idbDo("meta", "readwrite", s => s.put(value, key));

/* ---------- small path helpers ---------- */
const baseName = p => String(p).split("/").pop();
const dirName = p => { const i = String(p).lastIndexOf("/"); return i < 0 ? "" : p.slice(0, i); };
const join = (...parts) => parts.filter(x => x !== "" && x != null).join("/");
function suffix(p){ const b = baseName(p), i = b.lastIndexOf("."); return i > 0 ? b.slice(i) : ""; }
function stemOf(p){ const b = baseName(p), s = suffix(b); return s ? b.slice(0, -s.length) : b; }
const isText = p => TEXT_EXTS.includes(suffix(p).toLowerCase()) || baseName(p) === ".gitignore";

/* ---------- the folder in memory ---------- */
const FS = {files:new Map(), dirs:new Set(), ready:null, lastStamp:0};

function fsReady(){
  return FS.ready ||= (async () => {
    const all = await idbDo("files", "readonly", s => s.getAll());
    for (const f of all || []) FS.files.set(f.path, f);
    for (const d of (await metaGet("dirs")) || []) FS.dirs.add(d);
    for (const p of FS.files.keys()) addParents(p, false);
  })().catch(err => { FS.ready = null; throw err; });
}
function stamp(){        // like a file's modified time: a string that moves on with every save
  const n = Math.max(Date.now() * 1000, FS.lastStamp + 1);
  FS.lastStamp = n;
  return String(n);
}
let dirsTimer = null;
function saveDirs(){ clearTimeout(dirsTimer); return metaSet("dirs", [...FS.dirs]); }
function addParents(p, persist = true){
  let changed = false;
  for (let d = dirName(p); d; d = dirName(d)){ if (!FS.dirs.has(d)){ FS.dirs.add(d); changed = true; } }
  return changed && persist ? saveDirs() : null;
}

const exists = p => FS.files.has(p) || FS.dirs.has(p);
const isFile = p => FS.files.has(p);
const isDir = p => FS.dirs.has(p);
/* Windows and Macs ignore case in file names, so two names that differ only in case would clash on the desktop. */
function existsCI(p){
  const low = p.toLowerCase();
  for (const k of FS.files.keys()) if (k.toLowerCase() === low) return true;
  for (const k of FS.dirs) if (k.toLowerCase() === low) return true;
  return false;
}
function readText(p){
  const f = FS.files.get(p);
  if (!f) return null;
  if (typeof f.text === "string") return f.text.replace(/^\uFEFF/, "");
  return null;
}
async function readBytes(p){
  const f = FS.files.get(p);
  if (!f) return null;
  if (typeof f.text === "string") return new TextEncoder().encode(f.text);
  return new Uint8Array(await f.blob.arrayBuffer());
}
const mtimeOf = p => (FS.files.get(p) || {}).mtime || null;

/* data: a string (text) or a Blob / Uint8Array (anything else). sha: the Git blob id, when known (after a download). */
async function writeFile(p, data, sha = null){
  const rec = {path:p, mtime:stamp(), sha};
  if (typeof data === "string") rec.text = data;
  else rec.blob = data instanceof Blob ? data : new Blob([data]);
  rec.size = typeof data === "string" ? data.length : rec.blob.size;
  rec.shaAt = sha ? rec.mtime : null;
  await idbDo("files", "readwrite", s => s.put(rec));
  FS.files.set(p, rec);
  await addParents(p);
  return rec.mtime;
}
async function removeFile(p){
  if (!FS.files.has(p)) return;
  await idbDo("files", "readwrite", s => s.delete(p));
  FS.files.delete(p);
}
async function moveFile(a, b){
  const f = FS.files.get(a);
  if (!f) throw new Error("Not found");
  const rec = {...f, path:b, mtime:stamp()};
  await idbDo("files", "readwrite", s => { s.delete(a); return s.put(rec); });
  FS.files.delete(a); FS.files.set(b, rec);
  await addParents(b);
  return rec.mtime;
}
async function makeDir(p){ if (!FS.dirs.has(p)){ FS.dirs.add(p); addParents(p, false); await saveDirs(); } }
/* Move a whole folder (os.replace on a folder). */
async function moveDir(a, b){
  const pre = a + "/";
  for (const k of [...FS.files.keys()]) if (k.startsWith(pre)) await moveFile(k, b + "/" + k.slice(pre.length));
  for (const d of [...FS.dirs]) if (d === a || d.startsWith(pre)){ FS.dirs.delete(d); FS.dirs.add(b + d.slice(a.length)); }
  addParents(b, false);
  await saveDirs();
}
async function removeDir(p){       // shutil.rmtree
  const pre = p + "/";
  for (const k of [...FS.files.keys()]) if (k.startsWith(pre)) await removeFile(k);
  for (const d of [...FS.dirs]) if (d === p || d.startsWith(pre)) FS.dirs.delete(d);
  await saveDirs();
}
/* Files and folders directly inside a folder ("" = the top). */
function children(dir){
  const pre = dir ? dir + "/" : "", files = [], dirs = new Set();
  for (const k of FS.files.keys()){
    if (!k.startsWith(pre)) continue;
    const rest = k.slice(pre.length);
    const i = rest.indexOf("/");
    if (i < 0) files.push(rest); else dirs.add(rest.slice(0, i));
  }
  for (const d of FS.dirs){
    if (!d.startsWith(pre)) continue;
    const rest = d.slice(pre.length);
    if (rest) dirs.add(rest.split("/")[0]);
  }
  const ci = (a, b) => a.toLowerCase() < b.toLowerCase() ? -1 : a.toLowerCase() > b.toLowerCase() ? 1 : 0;
  return {files:files.sort(ci), dirs:[...dirs].sort(ci)};
}
/* os.walk: a folder's files, then each sub-folder in turn. skipDir(name, parentPath) leaves a folder out. */
function walk(root, skipDir){
  const out = [];
  (function go(dir){
    const c = children(dir);
    for (const f of c.files) out.push(join(dir, f));
    for (const d of c.dirs) if (!skipDir(d, dir)) go(join(dir, d));
  })(root);
  return out;
}

/* Git's id for a file's contents: sha1("blob <size>\0" + bytes). Kept with the file until it changes. */
async function gitSha(bytes){
  const head = new TextEncoder().encode(`blob ${bytes.length}\0`);
  const all = new Uint8Array(head.length + bytes.length);
  all.set(head); all.set(bytes, head.length);
  const h = new Uint8Array(await crypto.subtle.digest("SHA-1", all));
  return [...h].map(b => b.toString(16).padStart(2, "0")).join("");
}
async function shaOf(p){
  const f = FS.files.get(p);
  if (!f) return null;
  if (f.sha && f.shaAt === f.mtime) return f.sha;
  const sha = await gitSha(await readBytes(p));
  f.sha = sha; f.shaAt = f.mtime;
  idbDo("files", "readwrite", s => s.put(f)).catch(() => {});
  return sha;
}

/* Remove everything (Preferences › This browser › Delete). */
async function wipeAll(){
  await idbDo("files", "readwrite", s => s.clear());
  await idbDo("meta", "readwrite", s => s.clear());
  FS.files.clear(); FS.dirs.clear();
}
