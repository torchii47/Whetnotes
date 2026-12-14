"use strict";
// Syncing the web version with a GitHub repository, through GitHub's web API (browsers can't run Git itself).
// The repository holds the same folders as the desktop app's notes repository, so both can share one.
//
// How a sync works: compare three versions of every file by Git's own content id (the blob sha):
//   B = what this browser and GitHub last agreed on, L = this browser now, R = GitHub now.
//   Only L changed: send it. Only R changed: take it. Both changed: keep this browser's copy and save GitHub's
//   beside it as "<name> (from other computer)", like the desktop app. All changes go up as one commit.
// The token is kept in this browser only (IndexedDB), never in the notes.

const DATA_ROOTS = ["checklists", "notes", "templates", "calendars", "themes"];
const DEFAULT_GITIGNORE = "__pycache__/\n_backups/\n_bin/\n*.tmp\n.DS_Store\nsettings.json\n*.lnk\n\n# The app itself: this repository is for notes and lists only\n"
  + "whetnotes.py\nindex.html\nGuide.html\nDATA-FORMAT.md\nOpen Whetnotes.bat\nOpen Whetnotes.command\nvendor/\npackaging/\nwhet/\njs/\ncss/\nCHANGELOG.md\nLICENSE\nNOTICE\n";

const syncState = async () => (await metaGet("sync")) || {};
const saveSync = s => metaSet("sync", s);
async function ghBase(){ return (await metaGet("ghBase")) || "https://api.github.com"; }

class GitHubError extends Error {
  constructor(status, message, auth){ super(message); this.status = status; this.auth = !!auth; }
}
async function gh(method, path, body, opts = {}){
  const s = opts.state || await syncState(), token = opts.token || s.token;
  let r;
  try {
    r = await fetch((await ghBase()) + path, {method, cache:"no-store", headers:{
      Authorization:"Bearer " + token, Accept:opts.accept || "application/vnd.github+json", "X-GitHub-Api-Version":"2022-11-28",
      ...(body ? {"Content-Type":"application/json"} : {})}, body:body ? JSON.stringify(body) : undefined});
  } catch {
    throw new GitHubError(0, "Couldn't reach GitHub. Check the internet connection; your changes are kept here and sync later.");
  }
  if (r.ok) return opts.raw ? r.text() : r.status === 204 ? null : r.json();
  let msg = ""; try { msg = (await r.json()).message || ""; } catch {}
  if (r.status === 401) throw new GitHubError(401, "GitHub didn't accept the token. It may have expired: sign in again with a new one.", true);
  if (r.status === 403 && /rate limit/i.test(msg)) throw new GitHubError(403, "GitHub has limited how often this token can be used. Try again in a few minutes.");
  if (r.status === 403) throw new GitHubError(403, "The token isn't allowed to change this repository. Give it Contents: Read and write.", true);
  if (r.status === 404 && opts.repoCheck) throw new GitHubError(404, "Can't find that repository, or the token can't see it. Check the address, and that the token includes this repository.", true);
  throw new GitHubError(r.status, msg || `GitHub answered ${r.status}`);
}
const repoPath = (s, rest = "") => `/repos/${s.repo}${rest}`;
const encPath = p => p.split("/").map(encodeURIComponent).join("/");

function parseRepo(url){
  const u = String(url || "").trim();
  let m = u.match(/^https:\/\/github\.com\/([\w.-]+)\/([\w.-]+?)(?:\.git)?\/?$/i) || u.match(/^git@github\.com:([\w.-]+)\/([\w.-]+?)(?:\.git)?$/i) || u.match(/^([\w.-]+)\/([\w.-]+)$/);
  return m ? `${m[1]}/${m[2]}` : null;
}

/* ---------- which files are synced ---------- */
function ignoreRules(text){
  return String(text || "").split(/\r?\n/).map(l => l.trim()).filter(l => l && !l.startsWith("#")).map(pat => {
    const neg = pat.startsWith("!"); if (neg) pat = pat.slice(1);
    const dirOnly = pat.endsWith("/"); if (dirOnly) pat = pat.slice(0, -1);
    const anchored = pat.includes("/"); pat = pat.replace(/^\//, "");
    const glob = pat.split("**").map(x => x.split("*").map(y => y.split("?").map(z => z.replace(/[.+^${}()|[\]\\]/g, "\\$&")).join("[^/]")).join("[^/]*")).join(".*");
    return {neg, dirOnly, anchored, re:new RegExp("^" + glob + "$")};
  });
}
function ignoredBy(path, rules){
  const segs = path.split("/");
  let out = false;
  for (const r of rules){
    let hit = false;
    if (r.anchored){ for (let i = 1; i <= segs.length && !hit; i++) hit = r.re.test(segs.slice(0, i).join("/")) && (i < segs.length || !r.dirOnly); }
    else { for (let i = 0; i < segs.length && !hit; i++) hit = r.re.test(segs[i]) && (i < segs.length - 1 || !r.dirOnly); }
    if (hit) out = !r.neg;
  }
  return out;
}
function syncable(path, rules){
  const segs = path.split("/");
  if (!(DATA_ROOTS.includes(segs[0]) && segs.length > 1) && path !== "settings.json") return false;
  if (segs.includes("_backups") || segs.includes("_bin") || segs.some(s => s.startsWith(".")) || path.endsWith(".tmp")) return false;
  return !ignoredBy(path, rules);
}

/* ---------- bytes <-> base64, in chunks (files can be large) ---------- */
function toBase64(bytes){
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  return btoa(s);
}
const fromBase64 = b64 => Uint8Array.from(atob(b64.replace(/\s/g, "")), c => c.charCodeAt(0));

async function pool(items, size, fn){
  const out = []; let i = 0;
  await Promise.all(Array.from({length:Math.min(size, items.length)}, async () => { while (i < items.length){ const k = i++; out[k] = await fn(items[k]); } }));
  return out;
}

/* ---------- reading GitHub ---------- */
async function remoteHead(s){
  try { return (await gh("GET", repoPath(s, `/git/ref/heads/${encodeURIComponent(s.branch)}`), null, {state:s})).object.sha; }
  catch (e){ if (e.status === 404 || e.status === 409) return null; throw e; }       // an empty repository has no branch yet
}
async function remoteTree(s, head){
  const commit = await gh("GET", repoPath(s, `/git/commits/${head}`), null, {state:s});
  const tree = await gh("GET", repoPath(s, `/git/trees/${commit.tree.sha}?recursive=1`), null, {state:s});
  if (tree.truncated) throw new GitHubError(0, "The repository is too big to sync in the browser (over 100,000 files).");
  const files = new Map();
  for (const e of tree.tree) if (e.type === "blob") files.set(e.path, {sha:e.sha, mode:e.mode});
  return {tree:commit.tree.sha, files};
}
async function blobBytes(s, sha){ return fromBase64((await gh("GET", repoPath(s, `/git/blobs/${sha}`), null, {state:s})).content); }

/* ---------- a sync ---------- */
let syncRunning = null;
function sync(opts = {}){
  if (syncRunning) return syncRunning;
  syncRunning = (async () => {
    try {
      for (let attempt = 0; ; attempt++){
        try { return await syncOnce(opts); }
        catch (e){ if (e.status === 422 && attempt < 3) continue; throw e; }     // someone else pushed in between: start again
      }
    } finally { syncRunning = null; }
  })();
  return syncRunning;
}

async function syncOnce(opts){
  let s = await syncState();
  if (!s.repo || !s.token) return {ok:false, message:"Not set up yet."};
  let head = await remoteHead(s);
  if (!head){                                                  // empty repository: start it with a .gitignore that keeps the app's files out
    await gh("PUT", repoPath(s, "/contents/.gitignore"), {message:"Start the notes repository (Whetnotes)", content:toBase64(new TextEncoder().encode(DEFAULT_GITIGNORE)), branch:s.branch}, {state:s});
    head = await remoteHead(s);
  }
  const remote = await remoteTree(s, head);
  const gi = remote.files.get(".gitignore");
  let giText = gi ? s.gitignoreText : "", giSha = gi ? gi.sha : null;
  if (gi && (gi.sha !== s.gitignoreSha || typeof giText !== "string")) giText = new TextDecoder().decode(await blobBytes(s, gi.sha));
  const rules = ignoreRules(giText);

  // 1. Compare (holding the files still while reading them)
  const plan = await locked(async () => {
    if (opts.first) await dropUntouchedStarter(remote, rules);
    const local = new Map();
    for (const p of [...FS.files.keys()]) if (syncable(p, rules)) local.set(p, await shaOf(p));
    const R = new Map([...remote.files].filter(([p]) => syncable(p, rules)).map(([p, v]) => [p, v.sha]));
    const B = new Map(Object.entries(s.base || {}));
    const take = [], drop = [], up = [], unsend = [], clash = [];
    for (const p of new Set([...local.keys(), ...R.keys(), ...B.keys()])){
      const l = local.get(p) || null, r = R.get(p) || null, b = B.get(p) || null;
      if (l === r) continue;
      if (l === b){ r ? take.push({p, sha:r, was:l}) : drop.push({p, was:l}); }
      else if (r === b){ l ? up.push({p, sha:l}) : unsend.push({p}); }
      else if (!l) take.push({p, sha:r, was:null});              // deleted here, changed there: keep the changed one
      else if (!r) up.push({p, sha:l});                        // deleted there, changed here: keep the changed one
      else clash.push({p, sha:r, mine:l});
    }
    const bytes = new Map();
    for (const x of [...up, ...clash]) bytes.set(x.p, await readBytes(x.p));
    return {take, drop, up, unsend, clash, bytes, R};
  });
  
  // 2. Download what changed there (outside the lock: the page can keep saving)
  const got = new Map();
  await pool([...plan.take, ...plan.clash], 6, async x => got.set(x.p, await blobBytes(s, x.sha)));

  // 3. Put it in place, unless the file changed here in the meantime (then keep both)
  const madeCopies = [];
  let taken = 0;
  await locked(async () => {
    for (const x of plan.take){
      const now = isFile(x.p) ? await shaOf(x.p) : null;
      if (now === x.was){ await writeFile(x.p, asStored(x.p, got.get(x.p)), x.sha); taken++; }
      else if (now !== x.sha) madeCopies.push(await keepTheirs(x.p, got.get(x.p)));
    }
    for (const x of plan.drop){ const now = isFile(x.p) ? await shaOf(x.p) : null; if (now === x.was && now) await removeFile(x.p); }
    for (const x of plan.clash){ const now = await shaOf(x.p); if (now !== x.sha) madeCopies.push(await keepTheirs(x.p, got.get(x.p))); }
  });

  // 4. Send what changed here, as one commit
  const changes = [];
  const upload = [...plan.up.map(x => ({p:x.p, bytes:plan.bytes.get(x.p)})), ...plan.clash.map(x => ({p:x.p, bytes:plan.bytes.get(x.p)})), ...madeCopies];
  await pool(upload, 4, async x => {
    const made = await gh("POST", repoPath(s, "/git/blobs"), {content:toBase64(x.bytes), encoding:"base64"}, {state:s});
    changes.push({path:x.p, mode:(remote.files.get(x.p) || {}).mode || "100644", type:"blob", sha:made.sha});
  });
  for (const x of plan.unsend) changes.push({path:x.p, mode:(remote.files.get(x.p) || {}).mode || "100644", type:"blob", sha:null});
  let newHead = head;
  const after = new Map(plan.R);
  if (changes.length){
    const tree = await gh("POST", repoPath(s, "/git/trees"), {base_tree:remote.tree, tree:changes}, {state:s});
    const n = changes.length;
    const commit = await gh("POST", repoPath(s, "/git/commits"), {message:`Whetnotes (web): ${n} change${n === 1 ? "" : "s"}`, tree:tree.sha, parents:[head]}, {state:s});
    await gh("PATCH", repoPath(s, `/git/refs/heads/${encodeURIComponent(s.branch)}`), {sha:commit.sha, force:false}, {state:s});
    newHead = commit.sha;
    for (const c of changes) c.sha ? after.set(c.path, c.sha) : after.delete(c.path);
  }

  // 5. Remember what both sides now agree on
  s = await syncState();
  s.base = Object.fromEntries(after);
  s.head = newHead;
  s.needAuth = false;
  s.gitignoreSha = giSha; s.gitignoreText = giText;
  const parts = [];
  if (taken + plan.drop.length) parts.push(`got ${taken + plan.drop.length} change${taken + plan.drop.length === 1 ? "" : "s"}`);
  if (changes.length) parts.push(`sent ${changes.length}`);
  if (madeCopies.length) parts.push(`${madeCopies.length} changed in both places, so both copies were kept`);
  s.message = parts.length ? parts.join(", ").replace(/^./, c => c.toUpperCase()) + "." : "Up to date.";
  const t = new Date(); s.last = `${isoDay(t)} ${pad2(t.getHours())}:${pad2(t.getMinutes())}`;
  await saveSync(s);
  return {ok:true, message:s.message, got:taken + plan.drop.length, sent:changes.length, kept:madeCopies.length};
}

const asStored = (p, bytes) => isText(p) ? new TextDecoder("utf-8", {ignoreBOM:true}).decode(bytes) : new Blob([bytes]);
async function keepTheirs(p, bytes){
  const dir = dirName(p), stem = stemOf(p), ext = suffix(p);
  let copy = join(dir, `${stem} (from other computer)${ext}`), n = 2;
  while (existsCI(copy)){ copy = join(dir, `${stem} (from other computer ${n})${ext}`); n++; }
  await writeFile(copy, asStored(copy, bytes));
  return {p:copy, bytes};
}
/* Connecting this browser to a repository for the first time: the starter list and notes aren't sent there,
   unless they've been changed. */
async function dropUntouchedStarter(remote, rules){
  const starter = (await metaGet("starter")) || {};
  for (const [p, sha] of Object.entries(starter)) if (isFile(p) && await shaOf(p) === sha && !remote.files.has(p)) await removeFile(p);
  await metaSet("starter", {});
}

/* ---------- the page's Git calls ---------- */
async function gitInfo(){
  const s = await syncState();
  return {available:true, repo:!!s.repo, remote:s.repo ? `https://github.com/${s.repo}` : "", last:s.last || "", message:s.message || "",
    needAuth:!!s.needAuth, cloud:null, githubApp:false, web:true};
}
async function gitPost(req, path){
  let data; try { data = await body(req); } catch (e){ return send(400, {error:e.message}); }
  if (path === "/api/git-connect" && data.action === "disconnect"){
    const s = await syncState();
    await saveSync({});
    const ls = await localSettings(); ls.gitSync = false; ls.gitPush = false; await metaSet("localSettings", ls);
    return send(200, {message:s.repo ? "Stopped syncing. Your notes stay in this browser, and the repository isn't changed." : "Not syncing.", info:await gitInfo()});
  }
  if (path === "/api/git-connect" && data.action === "status") return send(200, {running:false, result:null, info:await gitInfo()});
  if (path === "/api/git-connect"){
    const repo = parseRepo(data.url), s = await syncState();
    if (!repo) return send(200, {ok:false, message:"Paste the repository's GitHub address, like https://github.com/your-name/my-notes"});
    if (s.repo === repo && s.token) return send(200, await connect(repo, s.token));
    return send(200, {ok:false, needAuth:true, message:"This browser needs a token to use the repository. Make one using the steps below, then paste it in."});
  }
  if (path === "/api/git-signin"){
    const repo = parseRepo(data.url), token = String(data.token || "").trim();
    if (!repo) return send(200, {ok:false, message:"Paste the repository's GitHub address, like https://github.com/your-name/my-notes"});
    if (!token) return send(200, {ok:false, needAuth:true, message:"Paste the token first."});
    return send(200, await connect(repo, token));
  }
  // api/git-commit: sync now
  try {
    const r = await sync();
    return send(200, {...r, ...(await gitInfo()), ok:r.ok, message:r.message});
  } catch (e){
    const s = await syncState();
    if (e.auth){ s.needAuth = true; }
    s.message = e.message; await saveSync(s);
    return send(200, {...(await gitInfo()), ok:false, message:e.message, needAuth:!!e.auth});
  }
}
async function connect(repo, token){
  let info;
  try { info = await gh("GET", `/repos/${repo}`, null, {token, repoCheck:true, state:{}}); }
  catch (e){ return {ok:false, needAuth:e.auth, message:e.message}; }
  if (info.permissions && info.permissions.push === false) return {ok:false, needAuth:true, message:"The token can read the repository but can't change it. Give it Contents: Read and write."};
  if (!info.private) return {ok:false, message:"That repository is public. Notes should go in a private repository: make it private on GitHub (Settings › General › Danger zone), then try again."};
  const old = await syncState();
  const fresh = old.repo !== repo;
  await saveSync({...(fresh ? {} : old), repo, token, branch:info.default_branch || "main", needAuth:false, base:fresh ? {} : old.base || {}});
  const ls = await localSettings(); ls.gitSync = true; ls.gitPush = true; await metaSet("localSettings", ls);
  try {
    const r = await sync({first:fresh});
    return {ok:true, got:r.got > 0, message:`Connected to ${repo}. ${r.message}`};
  } catch (e){
    const s = await syncState(); s.message = e.message; s.needAuth = !!e.auth; await saveSync(s);
    return {ok:false, needAuth:!!e.auth, message:e.message};
  }
}

/* ---------- history from GitHub ---------- */
async function ghHistory(p){
  const s = await syncState();
  if (!s.repo || !s.token) return [];
  try {
    const list = await gh("GET", repoPath(s, `/commits?path=${encPath(p)}&sha=${encodeURIComponent(s.branch)}&per_page=60`), null, {state:s});
    return list.map(c => { const d = new Date(c.commit.committer.date); return {id:"g:" + c.sha, when:`${isoDay(d)} ${pad2(d.getHours())}:${pad2(d.getMinutes())}`, source:"GitHub"}; });
  } catch { return []; }
}
async function ghFileAt(p, sha){
  const s = await syncState();
  if (!s.repo || !s.token) return null;
  try { return await gh("GET", repoPath(s, `/contents/${encPath(p)}?ref=${sha}`), null, {state:s, raw:true, accept:"application/vnd.github.raw+json"}); }
  catch { return null; }
}

/* For tests on this computer: point the sync at a stand-in for GitHub. Refused anywhere else. */
async function webDebug(data){
  if (!["localhost", "127.0.0.1"].includes(new URL(self.registration.scope).hostname)) return send(403, {error:"Not here"});
  if ("ghBase" in data) await metaSet("ghBase", data.ghBase || null);
  if (data.remind) return send(200, {notifications:await checkReminders(new Date(data.remind))});
  if (data.state) return send(200, {sync:{...(await syncState()), token:undefined}});
  if (data.errors) return send(200, {errors:SW_ERRORS, started:SW_STARTED, seen:SW_SEEN});
  return send(200, {ok:true});
}
