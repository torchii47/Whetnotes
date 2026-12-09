// Loads Whetnotes' page from a running copy of the app in jsdom (a browser without a screen) and fails on any
// script error. Run by tests/test_page.py when jsdom is installed (npm install --prefix tests/js).
const { JSDOM, VirtualConsole } = require("jsdom");
const url = process.argv[2] || "http://127.0.0.1:8795/";
const vc = new VirtualConsole();
const errors = [];
vc.on("jsdomError", e => errors.push("jsdomError: " + (e.detail?.stack || e.message || e).toString().split("\n").slice(0, 3).join(" | ")));
vc.on("error", (...a) => errors.push("console.error: " + a.join(" ").slice(0, 300)));
JSDOM.fromURL(url, { runScripts: "dangerously", resources: "usable", pretendToBeVisual: true, virtualConsole: vc,
  beforeParse(w){
    w.matchMedia = w.matchMedia || (() => ({ matches: false, addListener(){}, removeListener(){}, addEventListener(){}, removeEventListener(){} }));
    w.ResizeObserver = w.ResizeObserver || class { observe(){} unobserve(){} disconnect(){} };
    w.IntersectionObserver = w.IntersectionObserver || class { observe(){} unobserve(){} disconnect(){} };
    w.HTMLCanvasElement.prototype.getContext = () => null;
    w.scrollTo = () => {}; w.HTMLElement.prototype.scrollIntoView = function(){};
    if (!w.HTMLDialogElement) {} else { w.HTMLDialogElement.prototype.showModal = function(){ this.open = true; }; w.HTMLDialogElement.prototype.close = function(){ this.open = false; }; }
  }
}).then(dom => {
  setTimeout(() => {
    const w = dom.window;
    const checks = { title: w.document.title, topbar: !!w.document.querySelector("#topbar"), runAction: typeof w.runAction, ACTIONS: (() => { try { return w.eval("ACTIONS.length"); } catch (e) { return "ERR " + e.message; } })() };
    console.log(JSON.stringify({ checks, errors }, null, 1));
    process.exit(errors.length ? 1 : 0);
  }, 4000);
}).catch(e => { console.log("LOAD FAIL", e.message); process.exit(2); });
