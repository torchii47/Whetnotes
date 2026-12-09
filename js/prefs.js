"use strict";
// Preferences, syncing, updates and where the notes are kept.
// One of the page's scripts: they load in order (see index.html) and share one set of names.

/* ================= preferences ================= */
const SETTINGS_DEFAULTS = {localTheme:"", theme:"paper", textSize:"normal", handwriting:false, miniColour:"yellow", miniOnTop:true, miniSource:"today", lastMini:false, closeToTray:true, startWithWindows:false, notify:true, notifySummary:true, summaryTime:"08:00", notifyLead:15,
  reminderPopup:true, weeklyReview:true, reviewDay:5, reviewTime:"15:00", captureKey:"ctrl+alt+space"};
let settings = {...SETTINGS_DEFAULTS};
const THEMES = [
  {key:"paper", name:"Paper",      desk:"#ddd5c6", paper:"#fffdf6", bind:"#4a3f35", rule:"#ece4d3"},
  {key:"legal", name:"Legal pad",  desk:"#c9cfd4", paper:"#fdf4a8", bind:"#7d2a25", rule:"#a9c8ea"},
  {key:"graph", name:"Graph paper",desk:"#d0d6dc", paper:"#fbfdff", bind:"#2f4a66", rule:"#c9d8ea"},
  {key:"kraft", name:"Kraft",      desk:"#5e4a37", paper:"#d8bd8f", bind:"#2b2117", rule:"#b8955e"},
  {key:"night", name:"Night desk", desk:"#17191d", paper:"#26282d", bind:"#0e0f12", rule:"#45484f"},
];
const SIZES = [["small", "Small", .9], ["normal", "Normal", 1], ["large", "Large", 1.12], ["xl", "Extra large", 1.25]];
const NOTES = [["yellow", "Yellow", "#fff27a"], ["pink", "Pink", "#ffc2d6"], ["blue", "Blue", "#b4e0fa"], ["green", "Green", "#cdeea8"], ["orange", "Orange", "#ffcf8a"]];

function applySettings(){
  const b = document.body;
  const ct = customTheme(themeKey());
  b.dataset.theme = ct ? "custom" : THEMES.some(t => t.key === settings.theme) ? settings.theme : "paper";
  applyCustomTheme(ct);
  b.dataset.note = settings.miniColour;
  b.classList.toggle("hand", !!settings.handwriting);
  document.documentElement.style.setProperty("--zoom", (SIZES.find(s => s[0] === settings.textSize) || SIZES[1])[2]);
}
async function loadSettings(){
  try { Object.assign(settings, await api("GET", "/api/settings")); } catch {}
  await loadThemes();
  applySettings();
}
let settingsTimer;
function saveSettings(tellShell = true){
  clearTimeout(settingsTimer);
  settingsTimer = setTimeout(async () => {
    try { await api("PUT", "/api/settings", settings); } catch { toast("Could not save preferences."); return; }
    if (tellShell && shell.native){
      const r = await shell.call("settings_changed");
      if (r && settings.startWithWindows && !r.startup) toast("Could not add Whetnotes to the Startup folder.");
    }
  }, 250);
}

function openPrefs(){
  const radios = (name, items, value, html) => items.map(it => `<label class="${name === "theme" ? "theme-card" : ""}"><input type="radio" name="pref-${name}" value="${it[0] ?? it.key}"${(it[0] ?? it.key) === value ? " checked" : ""}>${html(it)}</label>`).join("");
  prefThemes();
  $("#pref-size").innerHTML = radios("size", SIZES, settings.textSize, s => s[1]);
  $("#pref-note").innerHTML = radios("note", NOTES, settings.miniColour, n => `<span class="dot" style="background:${n[2]}"></span>${n[1]}`);
  $("#pref-hand").checked = !!settings.handwriting;
  $("#pref-ontop").checked = !!settings.miniOnTop;
  $("#pref-tray").checked = !!settings.closeToTray;
  if (IS_MAC){                         // a Mac has a menu bar icon, not a tray, and doesn't start with Windows
    $("#pref-tray").parentElement.lastChild.textContent = " The close button hides Whetnotes in the menu bar (quit from its icon at the top right, or with Cmd+Q)";
    $("#pref-startup").parentElement.lastChild.textContent = " Open Whetnotes when you log in, in the menu bar";
  } else if (/Linux/.test(navigator.platform || "") && !/Android/.test(navigator.userAgent)){
    $("#pref-tray").parentElement.lastChild.textContent = " The close button hides Whetnotes in the tray, if your desktop has one (quit from its icon)";
    $("#pref-startup").parentElement.lastChild.textContent = " Open Whetnotes when you log in";
  }
  $("#pref-startup").checked = !!settings.startWithWindows;
  $("#pref-notify").checked = !!settings.notify;
  $("#pref-summary").checked = !!settings.notifySummary;
  $("#pref-summary-time").value = settings.summaryTime || "08:00";
  $("#pref-lead").innerHTML = [[0, "at the time"], [5, "5 minutes before"], [10, "10 minutes before"], [15, "15 minutes before"], [30, "30 minutes before"], [60, "1 hour before"], [120, "2 hours before"]]
    .map(([v, t]) => `<option value="${v}"${+settings.notifyLead === v ? " selected" : ""}>${t}</option>`).join("");
  $("#pref-test-msg").textContent = "";
  $("#pref-popup").checked = !!settings.reminderPopup;
  $("#pref-review").checked = !!settings.weeklyReview;
  $("#pref-review-day").innerHTML = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"].map((d, i) => `<option value="${i + 1}"${+settings.reviewDay === i + 1 ? " selected" : ""}>${d}</option>`).join("");
  $("#pref-review-time").value = settings.reviewTime || "15:00";
  $("#pref-capture").innerHTML = [["", "Off"], ["ctrl+alt+space", "Ctrl+Alt+Space"], ["ctrl+shift+space", "Ctrl+Shift+Space"], ["ctrl+alt+n", "Ctrl+Alt+N"], ["ctrl+alt+c", "Ctrl+Alt+C"]]
    .map(([v, t]) => `<option value="${v}"${(settings.captureKey || "") === v ? " selected" : ""}>${t}</option>`).join("");
  captureStatus();
  $("#pref-git").checked = !!settings.gitSync; $("#pref-git-push").checked = !!settings.gitPush;
  $("#pref-git-every").innerHTML = [[10, "10 minutes"], [30, "30 minutes"], [60, "hour"], [120, "2 hours"], [240, "4 hours"]].map(([v, t]) => `<option value="${v}"${+settings.gitEvery === v ? " selected" : ""}>${t}</option>`).join("");
  gitStatus(); dataFolderStatus();
  $("#pref-upd-auto").checked = settings.updateCheck !== false; updateStatus();
  bibStatus();
  $("#pref-coderun").checked = !!settings.codeRun;
  $("#pref-codetime").value = String([10, 30, 60, 300].includes(+settings.codeTimeout) ? +settings.codeTimeout : 30);
  $("#pref-codelangs-list").hidden = true;
  dialog("#dlg-prefs", null, () => {});
}
$("#dlg-prefs").addEventListener("change", e => {
  const t = e.target;
  if (t.name === "pref-theme"){ useTheme(t.value); prefThemes(); return; }
  else if (t.name === "pref-size") settings.textSize = t.value;
  else if (t.name === "pref-note") settings.miniColour = t.value;
  else if (t.id === "pref-hand") settings.handwriting = t.checked;
  else if (t.id === "pref-ontop") settings.miniOnTop = t.checked;
  else if (t.id === "pref-tray") settings.closeToTray = t.checked;
  else if (t.id === "pref-startup") settings.startWithWindows = t.checked;
  else if (t.id === "pref-notify") settings.notify = t.checked;
  else if (t.id === "pref-summary") settings.notifySummary = t.checked;
  else if (t.id === "pref-summary-time"){ if (!hhmm(t.value)) return; settings.summaryTime = hhmm(t.value); }
  else if (t.id === "pref-lead") settings.notifyLead = +t.value;
  else if (t.id === "pref-popup") settings.reminderPopup = t.checked;
  else if (t.id === "pref-review") settings.weeklyReview = t.checked;
  else if (t.id === "pref-review-day") settings.reviewDay = +t.value;
  else if (t.id === "pref-review-time"){ if (!hhmm(t.value)) return; settings.reviewTime = hhmm(t.value); }
  else if (t.id === "pref-git") settings.gitSync = t.checked;
  else if (t.id === "pref-git-push") settings.gitPush = t.checked;
  else if (t.id === "pref-git-every") settings.gitEvery = +t.value;
  else if (t.id === "pref-upd-auto") settings.updateCheck = t.checked;
  else if (t.id === "pref-codetime") settings.codeTimeout = +t.value;
  else if (t.id === "pref-coderun") return;           // asks first: see below
  else if (t.id === "pref-capture"){ settings.captureKey = t.value; setTimeout(captureStatus, 900); }
  applySettings(); saveSettings();
});

function gitText(r){
  if (!r.available) return IS_MAC ? "⚠ Git is not installed. In Terminal run: xcode-select --install" : "⚠ Git is not installed on this PC.";
  if (r.needAuth) return `Last: ${r.last}. ${r.message}`;
  return [r.last ? `Last: ${r.last}. ${r.message}` : r.repo ? "Ready." : "No versions saved yet.", r.repo ? (r.remote ? "Remote linked." : "No remote linked, so versions stay on this PC.") : ""].join(" ").trim();
}
async function gitStatus(info){
  const el = $("#pref-git-msg");
  try { info ||= await api("GET", "/api/git"); } catch { el.textContent = ""; return; }
  el.textContent = gitText(info);
  $("#pref-git-remote").textContent = info.remote || "none";
  $("#pref-git-setup").textContent = info.needAuth ? "Sign in…" : info.remote ? "Change…" : "Set up syncing…";
  $("#pref-git-stop").hidden = !info.remote;
  $("#pref-git").checked = !!settings.gitSync; $("#pref-git-push").checked = !!settings.gitPush;
  const c = $("#pref-git-cloud");
  c.hidden = !(info.cloud && info.repo);
  c.textContent = info.cloud ? `⚠ Your notes folder is inside ${info.cloud}. If another computer opens this same folder through ${info.cloud}, don't also sync it with Git there: use one or the other.` : "";
}

/* ---------- bibliography (Zotero) ---------- */
async function bibStatus(r){
  const ul = $("#pref-bib-list");
  try { r ||= await api("GET", "/api/bib"); } catch { ul.innerHTML = ""; return; }
  state.bib = Object.fromEntries(r.entries.map(e => [e.key, e])); state.bibFiles = r.files; state.bibSources = r.sources || [];
  ul.innerHTML = (r.sources || []).map(f => `<li>${f.found ? "✓" : "✗"} <b>${esc(f.name)}</b>: ${f.found ? `${f.count} source${f.count === 1 ? "" : "s"}` : "can't be found"}`
    + `${f.where === "notes" ? " (in the notes folder)" : ` <button type="button" class="btn small" data-bib-remove="${esc(f.path)}">Remove</button>`}</li>`).join("")
    || "<li>No .bib files yet.</li>";
}
$("#pref-bib-list").addEventListener("click", async e => {
  const b = e.target.closest("[data-bib-remove]"); if (!b) return;
  try { bibStatus(await api("POST", "/api/bib-files", {action:"remove", path:b.dataset.bibRemove})); } catch (err){ toast(err.message || "Couldn't remove it."); }
});
$("#pref-bib-add").onclick = async () => {
  let path = null;
  if (typeof window.pywebview?.api?.pick_file === "function") path = await shell.call("pick_file");
  if (!path){ const v = await ask({title:"Add a .bib file", text:"", textLabel:IS_MAC ? "The file's full path, e.g. /Users/me/Zotero/My Library.bib" : "The file's full path, e.g. C:\\Users\\me\\Zotero\\My Library.bib", ok:"Add"}); path = v?.text || null; }
  if (!path) return;
  try { bibStatus(await api("POST", "/api/bib-files", {action:"add", path})); $("#pref-bib-msg").textContent = "✓ Added."; }
  catch (err){ $("#pref-bib-msg").textContent = "⚠ " + (err.message || "Couldn't add it."); }
};
$("#pref-bib-zotero").onclick = async () => {
  const m = $("#pref-bib-msg"); m.textContent = "Checking…";
  try { const r = await api("POST", "/api/zotero", {action:"probe"});
    m.textContent = r.ready ? "✓ Zotero and Better BibTeX are ready: “Pick in Zotero…” will work." : "✗ Zotero isn't open, or Better BibTeX isn't installed in it."; }
  catch { m.textContent = "⚠ Couldn't check."; }
};

/* ---------- running code ---------- */
$("#pref-coderun").addEventListener("change", async e => {
  const on = e.target.checked;
  if (on && !await confirmBox("Let code run on this computer?", "Code blocks in your notes will get a Run button. Clicking it runs the code as you, with your permissions, like running it in a terminal. Only run code you trust.", "Turn on")){
    e.target.checked = false; return;
  }
  settings.codeRun = on; saveSettings();
  if (state.view === "notes"){ delete $("#sheet").dataset.key; render(); }
});
$("#pref-codelangs").onclick = async () => {
  const ul = $("#pref-codelangs-list");
  ul.hidden = false; ul.innerHTML = "<li>Looking…</li>";
  let r; try { r = await api("GET", "/api/run-langs"); } catch { ul.innerHTML = "<li>Couldn't check.</li>"; return; }
  ul.innerHTML = r.languages.map(l => l.found ? `<li>✓ <b>${esc(l.name)}</b>: ${esc(l.path)}</li>`
    : `<li>✗ <b>${esc(l.name)}</b>: not found. Get it from ${esc(l.install)}</li>`).join("");
};

/* ---------- updates ---------- */
async function updateStatus(u){
  try { u ||= await api("GET", "/api/update"); } catch { return null; }
  const dev = u.version === "dev";
  $("#pref-upd-ver").textContent = dev ? "running from the code" : u.version;
  $("#pref-upd-msg").textContent = (u.error ? "⚠ " : "") + (u.message || (dev ? "" : "Not checked yet."))
    + (u.available && !u.canInstall && u.reason ? " " + u.reason : "");
  const b = $("#pref-upd-install");
  b.hidden = !u.available; b.disabled = !!u.busy;
  b.textContent = u.canInstall ? `Update to ${u.latest} and restart` : `Download ${u.latest}…`;
  $("#pref-upd-check").disabled = !!u.busy || dev;
  return u;
}
$("#pref-upd-check").onclick = async () => {
  $("#pref-upd-msg").textContent = "Checking…";
  try { updateStatus(await api("POST", "/api/update", {action:"check"})); } catch (e){ $("#pref-upd-msg").textContent = "⚠ " + (e.message || "Could not check."); }
};
$("#pref-upd-install").onclick = () => installUpdate();
async function installUpdate(){
  const u = await api("GET", "/api/update").catch(() => null);
  if (!u?.available) return;
  if (!u.canInstall){ api("POST", "/api/update", {action:"page"}).catch(() => toast("Could not open the browser.")); return; }
  if (!await confirmBox(`Update to Whetnotes ${u.latest}?`, "Whetnotes saves everything, downloads the new version, then closes and opens again. Your notes and settings aren't touched.", "Update and restart")) return;
  state.lists.forEach(l => l.timer && save(l)); state.notes.forEach(n => n.timer && saveNote(n));
  for (let i = 0; i < 60 && busy(); i++) await new Promise(r => setTimeout(r, 50));
  try { await api("POST", "/api/update", {action:"install"}); } catch (e){ toast(e.message || "Could not start the update."); return; }
  const show = m => { toast(m); const el = $("#pref-upd-msg"); if (el) el.textContent = m; };
  for (let gone = 0; ; ){
    await new Promise(r => setTimeout(r, 1000));
    let s; try { s = await api("GET", "/api/update"); } catch { s = null; }
    if (s){
      if (s.version !== u.version){ location.reload(); return; }          // the new version is answering
      updateStatus(s);
      if (!s.busy){ show("⚠ " + (s.message || "The update didn't finish.")); return; }
      show(s.message || "Updating…");
    } else if (++gone > 120){ show("Whetnotes is taking a while to start again. Open it from its usual place."); return; }
  }
}
let updateToldAbout = "";
async function updateNotice(){
  if (settings.updateCheck === false) return;
  const u = await api("GET", "/api/update").catch(() => null);
  if (!u?.available || u.busy || updateToldAbout === u.latest) return;
  updateToldAbout = u.latest;
  toast(`Whetnotes ${u.latest} is available.`, u.canInstall ? "Update" : "Download", installUpdate);
}
if (!MODE){ setTimeout(updateNotice, 30000); setInterval(updateNotice, 3600000); }

/* ---------- where the notes are kept ---------- */
async function dataFolderStatus(){
  let d; try { d = await api("GET", "/api/data-folder"); } catch { return; }
  $("#pref-data-path").textContent = d.path;
  $("#pref-data-default").hidden = !d.chosen || d.fixed;
  $("#pref-data-choose").disabled = d.fixed;
  const m = $("#pref-data-msg"), lines = [];
  if (d.missing) lines.push(`⚠ The folder chosen on this computer (${d.missing}) can't be found, so Whetnotes is using the usual one. Plug in the drive or choose the folder again.`);
  if (d.fixed) lines.push("The folders are set by how Whetnotes was started, so they can't be changed here.");
  if (d.cloud) lines.push(`✓ Inside ${d.cloud}: choose the same folder on your other computers and ${d.cloud} keeps them in step.`);
  m.hidden = !lines.length; m.textContent = lines.join(" ");
}
async function pickFolder(title){
  let path = null;
  if (typeof window.pywebview?.api?.pick_folder === "function") path = await shell.call("pick_folder");
  if (!path){ const v = await ask({title, text:"", textLabel:IS_MAC ? "The folder's full path, e.g. /Users/me/Library/CloudStorage/OneDrive/Whetnotes" : "The folder's full path, e.g. C:\\Users\\me\\OneDrive\\Whetnotes", ok:"Next"}); path = v?.text || null; }
  return path;
}
async function chooseDataFolder(){
  const path = await pickFolder("Where should your notes be kept?");
  if (!path) return;
  let c; try { c = await api("POST", "/api/data-folder", {action:"check", path}); } catch (e){ toast(e.message || "Can't use that folder."); return; }
  if (c.same){ toast("Your notes are already kept there."); return; }
  const git = await api("GET", "/api/git").catch(() => ({}));
  const facts = [];
  const count = [c.lists && `${c.lists} list${c.lists === 1 ? "" : "s"}`, c.notes && `${c.notes} note${c.notes === 1 ? "" : "s"}`].filter(Boolean).join(" and ");
  if (c.hasData) facts.push(`It already has Whetnotes ${count ? `notes in it (${count})` : "settings in it"}. Whetnotes will use those. The notes you have now stay where they are.`);
  else if (!c.exists) facts.push("The folder will be made.");
  else if (!c.empty) facts.push("It has other files in it. Whetnotes adds its own folders (checklists, notes and so on) beside them.");
  else facts.push("It's empty.");
  if (c.cloud) facts.push(`✓ It's inside ${c.cloud}, so your other computers can use it too: choose the same folder in Whetnotes there.`);
  if (c.cloud && (c.git || (git.remote && !c.hasData))) facts.push(`⚠ Git syncing would come with it. With ${c.cloud} doing the syncing, stop Git syncing afterwards (Preferences › Stop syncing), or keep the notes outside ${c.cloud}.`);
  if (!c.cloud && !c.hasData) facts.push("It isn't inside OneDrive, iCloud Drive or Dropbox, so only this computer will see it unless you set up Git syncing.");
  const ok = await new Promise(res => dialog("#dlg-datafolder", () => {
    $("#df-path").textContent = c.path;
    $("#df-facts").innerHTML = facts.map(f => `<li>${esc(f)}</li>`).join("");
    $("#df-copy-wrap").hidden = c.hasData; $("#df-copy").checked = true;
  }, v => res(v === "ok")));
  if (!ok) return;
  await switchDataFolder({action:"use", path, copy:!c.hasData && $("#df-copy").checked});
}
async function switchDataFolder(body){
  state.lists.forEach(l => l.timer && save(l)); state.notes.forEach(n => n.timer && saveNote(n));
  for (let i = 0; i < 60 && busy(); i++) await new Promise(r => setTimeout(r, 50));
  try {
    const r = await api("POST", "/api/data-folder", body);
    toast(r.copied ? "Copied your notes and switched folder." : "Switched folder.");
    setTimeout(() => location.reload(), 700);
  } catch (e){ toast(e.message || "Could not use that folder."); }
}
$("#pref-data-choose").onclick = () => chooseDataFolder();
$("#pref-data-show").onclick = () => api("POST", "/api/data-folder", {action:"show"}).catch(() => toast("Could not open the folder."));
$("#pref-data-default").onclick = async () => {
  if (!await confirmBox("Go back to the usual folder?", "Whetnotes will use its usual folder on this computer again. The folder you chose isn't changed or deleted.", "Go back")) return;
  switchDataFolder({action:"default"});
};

/* ---------- setting up Git syncing ---------- */
function openGitSetup(){
  dialog("#dlg-gitsetup", async () => {
    $("#gs-msg").textContent = ""; $("#gs-auth").hidden = true; $("#gs-token").value = ""; $("#gs-go").textContent = "Connect"; $("#gs-go").disabled = false; $("#gs-go").hidden = false;
    $("#gs-go").onclick = gitConnect; $("#gs-gh-step").hidden = true; $("#gs-tok-wrap").open = false; ghStop();
    const info = await api("GET", "/api/git").catch(() => ({}));
    gitInfo = info;
    $("#gs-url").value = info.remote || "";
    const c = $("#gs-cloud"); c.hidden = !info.cloud;
    c.textContent = info.cloud ? `⚠ Your notes folder is inside ${info.cloud}. That's fine if only this computer opens it. If your other computers open the same folder through ${info.cloud}, they're already in step: you don't need Git syncing too.` : "";
    if (info.needAuth && info.remote){
      const m = info.remote.match(/^https:\/\/github\.com\/([^/]+)\//i); if (m && !$("#gs-user").value) $("#gs-user").value = m[1];
      $("#gs-msg").textContent = "⚠ This computer needs to sign in to the repository again.";
      showAuth(); return;
    }
    if (!info.available) $("#gs-msg").textContent = IS_MAC ? "⚠ Git isn't installed. In Terminal run: xcode-select --install, then try again." : "⚠ Git isn't installed on this computer. Install Git for Windows (git-scm.com), then try again.";
    setTimeout(() => $("#gs-url").focus(), 0);
  }, () => { gitStatus(); });
}
$("#gs-url").addEventListener("input", () => {
  const m = $("#gs-url").value.match(/^https:\/\/github\.com\/([^/]+)\//i);
  if (m && !$("#gs-user").value) $("#gs-user").value = m[1];
});
async function gitConnect(){
  const url = $("#gs-url").value.trim(), msg = $("#gs-msg"), go = $("#gs-go");
  if (!url){ msg.textContent = "⚠ Paste the repository's address first."; $("#gs-url").focus(); return; }
  const signin = !$("#gs-auth").hidden && $("#gs-token").value.trim();
  if (!$("#gs-auth").hidden && !signin){ msg.textContent = "⚠ Paste the token first."; $("#gs-token").focus(); return; }
  state.lists.forEach(l => l.timer && save(l)); state.notes.forEach(n => n.timer && saveNote(n));
  go.disabled = true; msg.textContent = signin ? "Signing in and connecting…" : "Connecting… (a sign-in window may open)";
  let r;
  try {
    r = signin ? await api("POST", "/api/git-signin", {url, username:$("#gs-user").value.trim(), token:$("#gs-token").value.trim()})
               : await api("POST", "/api/git-connect", {url});
    for (let waited = 0; r.pending; waited++){          // it runs in the background: ask how it's going
      await new Promise(res => setTimeout(res, 1000));
      const s = await api("POST", "/api/git-connect", {action:"status"});
      if (!s.running && s.result){ r = s.result; break; }
      if (waited === 20) msg.textContent = "Still connecting… Git is fetching the repository. If a Keychain or sign-in window has opened, answer it.";
    }
  } catch (e){ r = {ok:false, message:e.message || "Could not run Git."}; }
  go.disabled = false; $("#gs-token").value = "";
  if (r.ok){
    msg.textContent = "✓ " + r.message;
    settings.gitSync = true; settings.gitPush = true;
    go.textContent = "Done"; go.onclick = () => { $("#dlg-gitsetup").close(); if (r.got) location.reload(); else refresh(true); };
    return;
  }
  msg.textContent = "⚠ " + r.message;
  if (r.needAuth) showAuth();
}
let gitInfo = {}, ghTimer = null, ghLast = 0;
const isGitHubURL = u => /^https:\/\/github\.com\/[\w.-]+\/[\w.-]+?(\.git)?\/?$/i.test(u);
function showAuth(){
  $("#gs-auth").hidden = false;
  const gh = !!gitInfo.githubApp && isGitHubURL($("#gs-url").value.trim()), d = $("#gs-tok-wrap");
  $("#gs-gh").hidden = !gh;
  d.querySelector("summary").style.display = gh ? "" : "none";
  if (!gh) d.open = true;
  $("#gs-go").textContent = "Sign in and connect"; $("#gs-go").hidden = gh && !d.open;
  setTimeout(() => (gh ? $("#gs-gh-go") : $("#gs-user").value ? $("#gs-token") : $("#gs-user")).focus(), 0);
}
$("#gs-tok-wrap").addEventListener("toggle", () => { if (!$("#gs-gh").hidden) $("#gs-go").hidden = !$("#gs-tok-wrap").open; });
function ghStop(){ clearInterval(ghTimer); ghTimer = null; }
async function ghStart(){
  const url = $("#gs-url").value.trim();
  state.lists.forEach(l => l.timer && save(l)); state.notes.forEach(n => n.timer && saveNote(n));
  $("#gs-gh-go").disabled = true; $("#gs-msg").textContent = "Asking GitHub for a code…";
  let r; try { r = await api("POST", "/api/github-signin", {action:"start", url}); } catch (e){ r = {step:"error", message:e.message || "Could not start signing in."}; }
  $("#gs-gh-go").disabled = false;
  ghShow(r);
  if (r.step === "code"){ ghStop(); ghTimer = setInterval(ghPoll, 1500); }
}
async function ghPoll(){
  if (!$("#dlg-gitsetup").open){ ghStop(); api("POST", "/api/github-signin", {action:"cancel"}).catch(() => {}); return; }
  let r; try { r = await api("GET", "/api/github-signin"); } catch { return; }
  if (r.step === "install" && Date.now() - ghLast > 5000){ ghLast = Date.now(); api("POST", "/api/github-signin", {action:"recheck"}).catch(() => {}); }
  ghShow(r);
}
function ghShow(r){
  const msg = $("#gs-msg"), text = $("#gs-gh-text");
  $("#gs-gh-step").hidden = !["code", "checking", "install", "connecting"].includes(r.step);
  $("#gs-gh-coderow").hidden = r.step !== "code";
  $("#gs-gh-install").hidden = !(r.step === "install" && r.installUrl);
  $("#gs-gh-code").textContent = r.code || "";
  if (r.step === "code"){ msg.textContent = ""; text.textContent = "GitHub has opened in your browser. Type this code there and choose Authorize. This window carries on by itself once you have."; }
  else if (r.step === "checking"){ msg.textContent = ""; text.textContent = `Signed in as ${r.login}. Checking the repository…`; }
  else if (r.step === "install"){ msg.textContent = ""; text.textContent = `Signed in as ${r.login}. One more step, needed once: install Whetnotes on your notes repository. On the install page choose “Only select repositories”, pick the repository, then Install. This window notices by itself.`; }
  else if (r.step === "connecting"){ msg.textContent = ""; text.textContent = `Signed in as ${r.login}. Connecting…`; }
  else if (r.step === "error"){ ghStop(); msg.textContent = "⚠ " + r.message; }
  else if (r.step === "done"){
    ghStop(); $("#gs-auth").hidden = true; msg.textContent = "✓ " + r.message;
    settings.gitSync = true; settings.gitPush = true;
    const go = $("#gs-go"); go.hidden = false; go.disabled = false; go.textContent = "Done";
    go.onclick = () => { $("#dlg-gitsetup").close(); if (r.got) location.reload(); else refresh(true); };
  }
}
$("#gs-gh-go").onclick = () => ghStart();
$("#gs-gh-copy").onclick = () => navigator.clipboard.writeText($("#gs-gh-code").textContent).then(() => toast("Code copied."), () => toast("Couldn't copy: type the code instead."));
$("#gs-gh-open").onclick = () => api("POST", "/api/github-signin", {action:"code"}).catch(() => {});
$("#gs-gh-install").onclick = () => api("POST", "/api/github-signin", {action:"install"}).catch(() => {});
for (const id of ["#gs-url", "#gs-user", "#gs-token"]) $(id).addEventListener("keydown", e => { if (e.key === "Enter"){ e.preventDefault(); $("#gs-go").click(); } });
$("#pref-git-setup").onclick = () => openGitSetup();
$("#pref-git-stop").onclick = async () => {
  if (!await confirmBox("Stop syncing?", "This computer stops sending and getting changes. Your notes stay here, and the online repository isn't changed. Versions are still saved on this computer.", "Stop syncing")) return;
  try { const r = await api("POST", "/api/git-connect", {action:"disconnect"}); settings.gitPush = false; toast(r.message); gitStatus(r.info); } catch { toast("Could not stop syncing."); }
};
$("#pref-git-sync").onclick = async () => {
  const el = $("#pref-git-msg"); el.textContent = "Syncing…";
  try { const r = await api("POST", "/api/git-commit", {push:true}); el.textContent = (r.ok === false ? "⚠ " : "✓ ") + gitText(r); gitStatus(); refresh(true); } catch { el.textContent = "⚠ Could not run Git."; }
};
$("#dlg-prefs").addEventListener("click", e => {
  const b = e.target.closest("[data-td]"); if (!b) return;
  const C = customTheme(themeKey());
  if (b.dataset.td === "new") openThemeDesigner(C ? {...C.theme, name:C.name + " copy"} : null);
  else if (b.dataset.td === "edit") openThemeDesigner();
  else if (b.dataset.td === "export" && C) exportTheme(C.name);
  else if (b.dataset.td === "delete" && C) deleteTheme(C.name);
  else if (b.dataset.td === "import") importTheme();
});
$("#pref-git-now").onclick = async () => {
  const el = $("#pref-git-msg"); el.textContent = "Saving…";
  try { const r = await api("POST", "/api/git-commit", {push:!!settings.gitPush}); el.textContent = (r.ok === false ? "⚠ " : "✓ ") + gitText(r); if (r.needAuth) $("#pref-git-setup").textContent = "Sign in…"; } catch { el.textContent = "⚠ Could not run Git."; }
};
async function captureStatus(){
  const el = $("#pref-capture-msg"); if (!el) return;
  try {
    const r = await api("GET", "/api/shell");
    el.textContent = !r.hotkey ? "" : !r.hotkey.key ? "Off." : r.hotkey.ok === false ? "⚠ Another program is already using that shortcut. Choose a different one." : r.hotkey.ok ? "✓ Ready." : "";
  } catch { el.textContent = ""; }
}
$("#pref-test").onclick = async () => {
  const msg = $("#pref-test-msg");
  if (!shell.native && "Notification" in window && Notification.permission === "default") try { await Notification.requestPermission(); } catch {}
  try {
    const r = await api("POST", "/api/notify-test", {});
    msg.textContent = r.native ? "Sent. It appears in the bottom-right corner of the screen." :
      ("Notification" in window && Notification.permission === "granted" ? "Sent." : "Sent. It shows inside this window, as Windows notifications are not allowed here.");
    if (!r.native) pollNotifications();
  } catch { msg.textContent = "Could not send it."; }
};
