"use strict";
// Touch screens and narrow windows (phones, and the web version): the side bar becomes a drawer, and on iPhone and iPad
// pressing and holding opens the same menus as a right-click (Android browsers do that themselves).
// One of the page's scripts: they load in order (see index.html) and share one set of names.

/* ================= the side bar as a drawer ================= */
const narrowScreen = matchMedia("(max-width:700px)");
const sideScrim = document.createElement("div");
sideScrim.id = "side-scrim"; sideScrim.setAttribute("aria-hidden", "true");
document.body.append(sideScrim);
function sideOpen(on){
  document.body.classList.toggle("side-open", !!on);
  $("#wb-menu").setAttribute("aria-expanded", String(!!on));
  if (on) $("#side").querySelector(".card.current, .card, button")?.focus({preventScroll:true});
}
$("#wb-menu").addEventListener("click", () => sideOpen(!document.body.classList.contains("side-open")));
sideScrim.addEventListener("click", () => sideOpen(false));
$("#side").addEventListener("click", e => {           // choosing a list or a view closes the drawer; folding a group doesn't
  if (narrowScreen.matches && e.target.closest(".card, .btn")) setTimeout(() => sideOpen(false), 0);
});
narrowScreen.addEventListener("change", () => sideOpen(false));
document.addEventListener("keydown", e => { if (e.key === "Escape" && document.body.classList.contains("side-open")){ sideOpen(false); $("#wb-menu").focus(); } });

let swipe = null;              // swipe in from the left edge to open, swipe left to close
addEventListener("touchstart", e => {
  if (!narrowScreen.matches || e.touches.length !== 1) return;
  const t = e.touches[0];
  swipe = {x:t.clientX, y:t.clientY, open:document.body.classList.contains("side-open"), edge:t.clientX < 24};
}, {passive:true});
addEventListener("touchmove", e => {
  if (!swipe) return;
  const t = e.touches[0], dx = t.clientX - swipe.x, dy = t.clientY - swipe.y;
  if (Math.abs(dy) > 40){ swipe = null; return; }
  if (!swipe.open && swipe.edge && dx > 60){ sideOpen(true); swipe = null; }
  else if (swipe.open && dx < -70){ sideOpen(false); swipe = null; }
}, {passive:true});
addEventListener("touchend", () => { swipe = null; }, {passive:true});

/* ================= press and hold for the menu (iPhone and iPad) ================= */
const TOUCH_IOS = /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
if (TOUCH_IOS){
  let hold = null;
  const stop = () => { if (hold) clearTimeout(hold.timer); };
  document.addEventListener("touchstart", e => {
    stop(); hold = null;
    if (e.touches.length !== 1 || e.target.closest("input, textarea, select, [contenteditable='true'], [contenteditable='plaintext-only'], dialog")) return;
    const t = e.touches[0], target = e.target;
    hold = {x:t.clientX, y:t.clientY, fired:false, timer:setTimeout(() => {
      hold.fired = true;
      target.dispatchEvent(new MouseEvent("contextmenu", {bubbles:true, cancelable:true, view:window, clientX:hold.x, clientY:hold.y}));
    }, 500)};
  }, {passive:true});
  document.addEventListener("touchmove", e => {
    if (hold && Math.hypot(e.touches[0].clientX - hold.x, e.touches[0].clientY - hold.y) > 10){ stop(); hold = null; }
  }, {passive:true});
  document.addEventListener("touchend", e => { stop(); if (hold && hold.fired) e.preventDefault(); hold = null; });   // no tap after the menu opens
  document.addEventListener("touchcancel", () => { stop(); hold = null; });
}

/* ================= notes on a phone: the list of notes folds away behind a button ================= */
new MutationObserver(() => {
  const lay = document.querySelector("#sheet .notes-layout");
  if (!lay || lay.querySelector(":scope > .tree-toggle")) return;
  lay.insertAdjacentHTML("afterbegin", '<button type="button" class="btn tree-toggle" aria-controls="note-tree">All notes</button>');
  const btn = lay.querySelector(".tree-toggle");
  const show = on => { document.body.classList.toggle("tree-shown", on); btn.setAttribute("aria-expanded", String(on)); btn.textContent = on ? "Hide the list of notes" : "All notes"; };
  btn.addEventListener("click", () => show(!document.body.classList.contains("tree-shown")));
  show(!state.note);
}).observe($("#sheet"), {childList:true});
document.addEventListener("click", e => {
  if (narrowScreen.matches && e.target.closest("#note-tree [data-file]")) document.body.classList.remove("tree-shown");
});
