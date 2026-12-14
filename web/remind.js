"use strict";
// Reminders for the web version (whet/reminders.py): the morning summary, reminders before timed items and the
// weekly review. A browser can't run anything while Whetnotes is closed, so these are checked whenever the open page
// asks for notifications (every 15 seconds). What has been sent is remembered, so nothing is sent twice.

const ITEM_OPEN = /^\s*[-*+]\s+\[ \]\s+(.*)$/;
const ITEM_DONE = /^\s*[-*+]\s+\[([xX ])\]\s+(.*)$/;
const DUE_AT = /(?:^|\s)@(\d{4}-\d{2}-\d{2})(?:[ T](\d{1,2}):(\d{2}))?(?![\w-])/;
const DUE_AT_G = new RegExp(DUE_AT.source, "g");
const WD_R = "(?:mon(?:day)?|tue(?:s|sday)?|wed(?:nesday)?|thu(?:r|rs|rsday)?|fri(?:day)?|sat(?:urday)?|sun(?:day)?)";
const REPEAT_AT = new RegExp("(?:^|\\s)@(?:every\\s+(?:other\\s+)?(?:day|weekday|week|fortnight|month|year|\\d{1,3}\\s+(?:days|weeks|months)|"
  + WD_R + "(?:\\s*(?:,|and)\\s*" + WD_R + ")*|\\d{1,2}(?:st|nd|rd|th))|daily|weekly|monthly|yearly|weekdays|fortnightly)(?![\\w-])", "gi");

const dayOf = s => { const [y, m, d] = s.split("-").map(Number); const t = new Date(y, m - 1, d); return t.getMonth() === m - 1 && t.getDate() === d ? t : null; };
const ordinal = d => Math.round(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / 864e5);

function listTitle(text, file){
  for (const line of text.split("\n")) if (line.startsWith("# ")) return line.slice(2).replace(/\s*<!--.*?-->\s*$/, "").trim() || stemOf(file);
  return stemOf(file);
}
function noteTaskFiles(){
  return allNotes().notes.filter(n => n.text.includes("- [ ]") || n.text.includes("* [ ]"))
    .map(n => ({file:"note:" + n.file, text:n.text, title:stemOf(n.file)}));
}
function dueItems(){
  const out = [];
  for (const f of [...allLists(), ...noteTaskFiles()]){
    const title = f.title || listTitle(f.text, f.file);
    let inCode = false;
    for (const line of f.text.split("\n")){
      if (/^\s*(```|~~~)/.test(line)) inCode = !inCode;
      if (inCode) continue;
      const m = line.match(ITEM_OPEN);
      if (!m) continue;
      const raw = m[1].replace(/\s*<!--.*?-->\s*$/, "").trim(), d = raw.match(DUE_AT);
      if (!d) continue;
      const day = dayOf(d[1]);
      if (!day) continue;
      let at = null;
      if (d[2] != null && +d[2] < 24 && +d[3] < 60) at = new Date(day.getFullYear(), day.getMonth(), day.getDate(), +d[2], +d[3]);
      let text = raw.replace(DUE_AT_G, " ").replace(REPEAT_AT, " ");
      text = text.replace(/\*\*(.+?)\*\*|`([^`]+)`/g, (x, a, b) => a || b).replace(/\[\[([^\]]+)\]\]/g, "$1").replace(/\s+/g, " ").trim() || "(no text)";
      out.push({list:title, file:f.file, raw, text, date:day, at});
    }
  }
  return out;
}
function doneBetween(start, end){
  let n = 0;
  for (const f of allLists()) for (const line of f.text.split("\n")){
    const m = line.match(ITEM_DONE), c = m && m[2].match(/<!--(.*?)-->\s*$/);
    if (!c) continue;
    for (let part of c[1].split(";")){
      part = part.trim();
      if ((part.startsWith("done ") && "xX".includes(m[1])) || part.startsWith("last ")){
        const d = dayOf(part.split(/\s+/)[1] || "");
        if (d && ordinal(start) <= ordinal(d) && ordinal(d) <= ordinal(end)) n++;
      }
    }
  }
  return n;
}
const clockTime = (s, def = [8, 0]) => { const m = String(s || "").match(/^(\d{1,2}):(\d{2})$/); return m && +m[1] < 24 && +m[2] < 60 ? [+m[1], +m[2]] : def; };
const hm = d => `${pad2(d.getHours())}:${pad2(d.getMinutes())}`;

/* A system notification if this browser allows them, otherwise the page shows it. */
let pageQueue = [];
async function notify(title, message){
  try {
    if (self.Notification && Notification.permission === "granted"){
      await self.registration.showNotification(title.slice(0, 60), {body:message.slice(0, 250), icon:"web/icon-192.png", badge:"web/icon-192.png", tag:title.slice(0, 60)});
      return true;
    }
  } catch {}
  pageQueue.push({title, message}); pageQueue = pageQueue.slice(-20);
  return false;
}

async function checkReminders(nowArg){
  const now = nowArg || new Date();
  now.setSeconds(0, 0);
  const settings = await readSettings();
  if (settings.notify === false){ const q = pageQueue; pageQueue = []; return q; }
  const sent = (await metaGet("notified")) || {};
  const remember = key => { sent[key] = `${isoDay(now)}T${hm(now)}`; };
  const items = dueItems(), today = new Date(now.getFullYear(), now.getMonth(), now.getDate()), tOrd = ordinal(today);
  const [h, m] = clockTime(settings.summaryTime);
  let key = "summary " + isoDay(today);
  if (settings.notifySummary !== false && now.getHours() * 60 + now.getMinutes() >= h * 60 + m && !sent[key]){
    const over = items.filter(i => ordinal(i.date) < tOrd), due = items.filter(i => ordinal(i.date) === tOrd);
    if (over.length || due.length){
      const head = [due.length ? `${due.length} due today` : "", over.length ? `${over.length} overdue` : ""].filter(Boolean).join(", ");
      const lines = due.sort((a, b) => (a.at || now) - (b.at || now)).map(i => (i.at ? hm(i.at) + " " : "") + i.text).concat(over.map(i => "Overdue: " + i.text));
      await notify(`Whetnotes: ${head}`, lines.slice(0, 4).join("\n") + (lines.length > 4 ? `\n…and ${lines.length - 4} more` : ""));
    }
    remember(key);
  }
  const lead = Math.max(0, parseInt(settings.notifyLead, 10) || 0);
  for (const i of items){
    if (!i.at) continue;
    const mins = (i.at - now) / 60000;
    if (mins < -60 || mins > lead) continue;
    key = `at ${isoDay(i.at)}T${hm(i.at)} ${i.list} ${i.text}`;
    if (sent[key]) continue;
    const when = mins <= 0 ? "now" : `in ${Math.round(mins)} minute${Math.round(mins) !== 1 ? "s" : ""}`;
    await notify(`Due ${when}: ${i.text}`.slice(0, 60), `${i.text}\n${hm(i.at)} · ${i.list}`);
    remember(key);
  }
  const rday = parseInt(settings.reviewDay, 10) || 5, [rh, rm] = clockTime(settings.reviewTime, [15, 0]);
  key = "review " + isoDay(today);
  const isoWeekday = (today.getDay() + 6) % 7 + 1;
  if (settings.weeklyReview !== false && isoWeekday === rday && now.getHours() * 60 + now.getMinutes() >= rh * 60 + rm && !sent[key]){
    const monday = new Date(today); monday.setDate(today.getDate() - (isoWeekday - 1));
    const ticked = doneBetween(monday, today), over = items.filter(i => ordinal(i.date) < tOrd).length;
    const nxt = ordinal(monday) + 7, coming = items.filter(i => ordinal(i.date) >= nxt && ordinal(i.date) <= nxt + 6).length;
    await notify("Whetnotes: weekly review", `${ticked} ticked this week · ${over} overdue · ${coming} due next week\nOpen Weekly review to see them.`);
    remember(key);
  }
  for (const [k, v] of Object.entries(sent)) if (ordinal(dayOf(v.slice(0, 10)) || today) < tOrd - 7) delete sent[k];
  await metaSet("notified", sent);
  const q = pageQueue; pageQueue = [];
  return q;
}

/* The read-only calendar of due items (calendar.py calendar_feed), for downloading as an .ics file. */
function calendarFeed(){
  const icsText = v => String(v).replace(/\\/g, "\\\\").replace(/;/g, "\\;").replace(/,/g, "\\,").replace(/\n/g, "\\n");
  const fold = line => { const out = []; let cur = ""; for (const ch of line){ if (new TextEncoder().encode(cur + ch).length > 73){ out.push(cur); cur = ch; } else cur += ch; } out.push(cur); return out.join("\r\n "); };
  const ymd = d => `${d.getFullYear()}${pad2(d.getMonth() + 1)}${pad2(d.getDate())}`, hms = d => `${pad2(d.getHours())}${pad2(d.getMinutes())}${pad2(d.getSeconds())}`;
  const now = new Date(), out = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Whetnotes//EN", "CALSCALE:GREGORIAN", "METHOD:PUBLISH", "X-WR-CALNAME:Whetnotes"];
  let n = 0;
  for (const i of dueItems()){
    out.push("BEGIN:VEVENT", `UID:web${++n}-${ymd(i.date)}@whetnotes`, `DTSTAMP:${ymd(now)}T${hms(now)}`);
    if (i.at){ const end = new Date(i.at.getTime() + 30 * 60000); out.push(`DTSTART:${ymd(i.at)}T${hms(i.at)}`, `DTEND:${ymd(end)}T${hms(end)}`); }
    else { const nx = new Date(i.date); nx.setDate(nx.getDate() + 1); out.push(`DTSTART;VALUE=DATE:${ymd(i.date)}`, `DTEND;VALUE=DATE:${ymd(nx)}`, "TRANSP:TRANSPARENT"); }
    out.push(fold("SUMMARY:" + icsText(i.text)), fold("DESCRIPTION:" + icsText("From the checklist: " + i.list)), "END:VEVENT");
  }
  out.push("END:VCALENDAR");
  return out.join("\r\n") + "\r\n";
}
