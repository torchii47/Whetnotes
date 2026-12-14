"""Build the website for GitHub Pages: the landing page (site/) at the top, and the web version of Whetnotes in app/.

    python web/build.py [OUT]        (OUT defaults to _site)

The web version uses the desktop app's own page (index.html, js/, css/, vendor/) unchanged, plus the files in web/:
a service worker that stands in for the desktop server, so nothing here needs a server of its own.
"""
import hashlib
import json
import re
import shutil
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
WEB = ROOT / "web"
WEB_FILES = ["boot.js", "after.js", "vfs.js", "api.js", "remind.js", "github.js", "web.css",
             "icon-192.png", "icon-512.png", "icon-maskable.png", "apple-touch-icon.png"]


def page(html):
    """index.html for the web: its scripts wait for the service worker (boot.js loads them), plus the app manifest."""
    scripts = re.findall(r'<script src="(js/[\w.-]+\.js)"></script>', html)
    if not scripts:
        raise SystemExit("index.html has no <script src=\"js/...\"> tags: has its layout changed?")
    for s in scripts:
        html = html.replace(f'<script src="{s}"></script>', f'<script type="whet/later" data-src="{s}"></script>')
    last = f'<script type="whet/later" data-src="{scripts[-1]}"></script>'
    html = html.replace(last, last + '\n<script type="whet/later" data-src="web/after.js"></script>\n<script src="web/boot.js"></script>')
    head = ('<meta name="theme-color" content="#4a3f35">\n'
            '<meta name="apple-mobile-web-app-capable" content="yes">\n'
            '<meta name="mobile-web-app-capable" content="yes">\n'
            '<meta name="apple-mobile-web-app-title" content="Whetnotes">\n'
            '<meta name="apple-mobile-web-app-status-bar-style" content="black-translucent">\n'
            '<link rel="manifest" href="manifest.webmanifest">\n'
            '<link rel="apple-touch-icon" href="web/apple-touch-icon.png">\n'
            '<link rel="stylesheet" href="web/web.css">\n')
    html = html.replace("</head>", head + "</head>", 1)
    html = html.replace('content="width=device-width, initial-scale=1"', 'content="width=device-width, initial-scale=1, viewport-fit=cover"', 1)
    return html


def starter():
    out = {}
    for f in sorted((WEB / "starter").rglob("*")):
        if f.is_file():
            out[f.relative_to(WEB / "starter").as_posix()] = f.read_text(encoding="utf-8")
    return json.dumps(out, ensure_ascii=False, indent=1)


def build(out):
    out = Path(out).resolve()
    if out == ROOT or out in ROOT.parents or out in [ROOT / d for d in ("web", "site", "js", "css", "vendor", "whet")]:
        raise SystemExit("Choose an empty output folder.")
    if out.exists():
        shutil.rmtree(out)
    shutil.copytree(ROOT / "site", out)
    app = out / "app"
    app.mkdir()
    for folder in ("js", "css", "vendor"):
        shutil.copytree(ROOT / folder, app / folder, ignore=shutil.ignore_patterns("__pycache__", ".DS_Store"))
    (app / "web").mkdir()
    for name in WEB_FILES:
        shutil.copyfile(WEB / name, app / "web" / name)
    (app / "web" / "starter.json").write_text(starter(), encoding="utf-8")
    (app / "index.html").write_text(page((ROOT / "index.html").read_text(encoding="utf-8")), encoding="utf-8")
    shutil.copyfile(ROOT / "Guide.html", app / "guide.html")
    shutil.copyfile(WEB / "manifest.webmanifest", app / "manifest.webmanifest")
    (out / ".nojekyll").write_text("", encoding="utf-8")

    assets = sorted(p.relative_to(app).as_posix() for p in app.rglob("*") if p.is_file())
    digest = hashlib.sha1()
    for a in assets:
        digest.update(a.encode())
        digest.update((app / a).read_bytes())
    for name in ("sw.js", "vfs.js", "api.js", "remind.js", "github.js"):
        digest.update((WEB / name).read_bytes())
    version = digest.hexdigest()[:12]
    sw = (WEB / "sw.js").read_text(encoding="utf-8")
    sw = sw.replace('"__VERSION__"', json.dumps(version)).replace("__ASSETS__", json.dumps(["./"] + assets))
    (app / "sw.js").write_text(sw, encoding="utf-8")
    print(f"Built {out} (web version {version}, {len(assets)} files)")
    return out


if __name__ == "__main__":
    build(sys.argv[1] if len(sys.argv) > 1 else ROOT / "_site")
