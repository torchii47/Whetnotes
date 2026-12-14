"use strict";
// The web version's changes to the page, loaded after the page's own scripts: things a browser does differently from
// the desktop app (files open in a new tab, zips are downloaded, syncing runs from here), and wording in Preferences.

/* ---------- files ---------- */
const _openAttachment = openAttachment;
openAttachment = async (name, head) => {
  name = String(name).split("/").pop();
  if (/\.pdf$/i.test(name) && innerWidth > 900) return _openAttachment(name, head);
  window.open(attUrl(name), "_blank", "noopener");
};
revealAttachment = name => window.open(attUrl(String(name).split("/").pop()), "_blank", "noopener");
function saveBlob(name, blob){
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob); a.download = name; document.body.append(a); a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 4000);
}
exportZip = async (what, folder = "") => {
  await Promise.all([...state.notes.map(flushNote), ...(state.canvases || []).map(flushNote), ...state.lists.map(flush)]);
  toast("Making the zip…");
  try {
    const r = await fetch("api/export", {method:"POST", headers:{"Content-Type":"application/json"}, body:JSON.stringify({what, folder})});
    if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || r.statusText);
    const name = decodeURIComponent(r.headers.get("X-Whet-Name") || "Whetnotes.zip"), n = +r.headers.get("X-Whet-Count") || 0;
    saveBlob(name, await r.blob());
    toast(`Downloaded “${name}” (${n} file${n === 1 ? "" : "s"}${what === "lists" ? "" : ", plus the pictures and files they use"}).`);
  } catch (e){ toast("Could not export: " + e.message); }
};
openFolder = () => { openPrefs(); setTimeout(() => $("#web-browser")?.scrollIntoView({block:"start"}), 50); };
$("#folder-btn").onclick = () => openFolder();
$(".side-foot").firstChild.textContent = "Saved in this browser.";
$("#folder-btn").textContent = "Keep a copy…";
$("#folder-btn").title = "Sync with GitHub, or download your files";

/* ---------- syncing with GitHub: when Whetnotes opens, a little after each change, and every so often ---------- */
const webSync = {busy:false, timer:null, hiddenAt:0};
async function webSyncNow(why){
  if (webSync.busy || !navigator.onLine || !settings.gitSync) return;
  webSync.busy = true; clearTimeout(webSync.timer); webSync.timer = null;
  try {
    state.lists.forEach(l => l.timer && save(l)); state.notes.forEach(n => n.timer && saveNote(n));
    for (let i = 0; i < 60 && busy(); i++) await new Promise(r => setTimeout(r, 50));
    const info = await _api("GET", "api/git");
    if (!info.repo || info.needAuth) return;
    setStatus("Syncing…");
    const r = await _api("POST", "api/git-commit", {push:true});
    if (r.ok === false){ setStatus("Not synced", true); if (why !== "background") toast("Sync: " + r.message); }
    else { setStatus(r.got || r.kept ? "Synced: " + r.message : "Synced"); if (r.got || r.kept) await refresh(true); }
  } catch { setStatus("Not synced", true); }
  finally { webSync.busy = false; }
}
function webSyncSoon(){
  if (!settings.gitSync) return;
  clearTimeout(webSync.timer);
  webSync.timer = setTimeout(() => webSyncNow("background"), 20000);
}
const _api = api;
api = async (method, url, body) => {
  const r = await _api(method, url, body);
  if (method !== "GET" && !/api\/(git|notifications|settings|notify|web-)/.test(url)) webSyncSoon();
  return r;
};
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "hidden"){ webSync.hiddenAt = Date.now(); if (webSync.timer) webSyncNow("background"); }
  else if (Date.now() - webSync.hiddenAt > 60000) webSyncNow("background");
});
addEventListener("online", () => webSyncNow("background"));
setTimeout(() => webSyncNow("background"), 1500);
setInterval(() => { if (document.visibilityState === "visible") webSyncNow("background"); }, 60000 * Math.max(5, +settings.gitEvery || 30));

/* ---------- installing (Chrome, Edge and Android offer it; on iPhone it's Share › Add to Home Screen) ---------- */
let installPrompt = null;
addEventListener("beforeinstallprompt", e => { e.preventDefault(); installPrompt = e; const b = $("#web-install"); if (b) b.hidden = false; });
const standalone = () => matchMedia("(display-mode: standalone)").matches || navigator.standalone === true;
const isIOS = /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);

/* ---------- Preferences: what's different in a browser ---------- */
function textBefore(el, text){         // the words of a <label> that also holds an input or select
  const n = [...el.childNodes].find(c => c.nodeType === 3 && c.textContent.trim());
  if (n) n.textContent = text;
}
(function webPrefs(){
  const label = id => $(id)?.closest("label");
  textBefore(label("#pref-notify"), " Show reminders as notifications");
  const remindNote = $("#pref-test").closest(".col").querySelector("p");
  remindNote.innerHTML = "Give an item a time from its <b>…</b> menu, or type it after the date: <code>@2026-12-29 14:00</code>. In the browser, reminders only arrive while Whetnotes is open. On iPhone and iPad they need Whetnotes on the home screen.";
  const git = $("#pref-git").closest("fieldset");
  git.querySelector("legend").textContent = "Syncing with GitHub";
  textBefore(label("#pref-git"), " Sync automatically: when Whetnotes opens, after changes, and every ");
  label("#pref-git-push").hidden = true;
  $("#pref-git-now").hidden = true;
  git.querySelector("p").innerHTML = "Syncing keeps this browser, your other devices and the desktop app in step through a private GitHub repository. "
    + "If a note was changed in two places, this browser's copy stays and the other is saved beside it as “(from other computer)”. "
    + "Earlier versions of a note are in its <b>…</b> menu under Version history.";
  git.insertAdjacentHTML("beforebegin", `<fieldset id="web-browser"><legend>This browser</legend><div class="col">
    <span id="web-store-msg" style="font-size:14px"></span>
    <div class="row" style="margin:0"><button type="button" class="btn" id="web-install" hidden>Install Whetnotes</button>
      <button type="button" class="btn" id="web-zip-lists">Download lists (.zip)</button><button type="button" class="btn" id="web-zip-notes">Download notes (.zip)</button></div>
    <p id="web-install-help" style="margin:0;font-size:14px" hidden></p>
    <div class="row" style="margin:0"><button type="button" class="btn danger" id="web-wipe">Delete everything in this browser…</button></div>
  </div></fieldset>`);
  $("#web-install").onclick = async () => { if (!installPrompt) return; installPrompt.prompt(); await installPrompt.userChoice.catch(() => {}); installPrompt = null; $("#web-install").hidden = true; };
  $("#web-zip-lists").onclick = () => exportZip("lists");
  $("#web-zip-notes").onclick = () => exportZip("notes");
  $("#web-wipe").onclick = async () => {
    const info = await _api("GET", "api/git").catch(() => ({}));
    const text = info.repo ? `Your lists and notes are removed from this browser. The copy in ${info.remote.replace("https://github.com/", "")} on GitHub isn't touched, and you can connect again to get it back.`
      : "Your lists and notes are removed from this browser. You haven't set up syncing, so download them first if you want to keep them. This can't be undone.";
    if (!await confirmBox("Delete everything in this browser?", text, "Delete everything")) return;
    await _api("POST", "api/web-reset", {}).catch(() => {});
    localStorage.removeItem("whetnotes-prefs");
    location.reload();
  };
  const bib = $("#pref-bib-list").closest(".col").querySelector("p");
  bib.innerHTML = "Write <b>[@</b> in a note to cite a source; the reference list goes at the end. Sources come from .bib files in the notes folder: add them on a computer and they arrive here when you sync.";
  const tokenNote = $("#gs-token").closest("details").querySelector("p");
  tokenNote.innerHTML = tokenNote.innerHTML.replace(/It's kept in[^<]*$/, "It's kept in this browser only, not in your notes. Anyone who can use this browser can use the token, so don't do this on a shared computer.");
  for (const id of ["#gs-user"]){ const el = $(id); el.hidden = true; const l = document.querySelector(`label[for="${id.slice(1)}"]`); if (l) l.hidden = true; }
  const intro = $("#dlg-gitsetup p");
  intro.textContent = "Syncing keeps this browser, your other devices and the desktop app in step through a private GitHub repository. Use the same repository everywhere.";
  const sum = $("#gs-tok-wrap summary"); if (sum) sum.textContent = "Sign in with a token";
})();
const _openPrefs = openPrefs;
openPrefs = () => {
  _openPrefs();
  $("#web-install").hidden = !installPrompt;
  const help = $("#web-install-help");
  help.hidden = standalone() || (!isIOS && !installPrompt);
  help.textContent = isIOS ? "To use Whetnotes like an app, with reminders and offline use: tap Share, then Add to Home Screen." : "Installing gives Whetnotes its own window and icon.";
  _api("GET", "api/web-storage").then(s => {
    const mb = s.usage != null ? ` (${(s.usage / 1048576).toFixed(1)} MB)` : "";
    $("#web-store-msg").textContent = `Your lists and notes are kept in this browser on this device: ${s.files} file${s.files === 1 ? "" : "s"}${mb}. `
      + (s.persisted ? "The browser has agreed to keep them. " : "The browser may clear them if the device runs short of space" + (isIOS ? ", or if Whetnotes isn't opened for a few weeks (unless it's on your home screen). " : ". "))
      + "Set up syncing below to keep a copy on GitHub.";
  }).catch(() => {});
};

/* The desktop app's Quit and folder commands mean nothing here. */
if (typeof ACTIONS !== "undefined" && Array.isArray(ACTIONS)) for (const a of ACTIONS) if (a.id === "quit") a.when = () => false;
