"""The web clipper: fetch a page and turn its main text into Markdown."""
import re
import urllib.parse
import urllib.request


# ---------------------------------------------------------------- web clipper

class Clipper:
    """Turns a web page into Markdown: headings, paragraphs, lists, links, pictures (left on the web), quotes, code and tables."""
    SKIP = {"script", "style", "noscript", "nav", "footer", "header", "aside", "form", "svg", "iframe", "button", "select", "template", "dialog"}
    BLOCK = {"p", "div", "section", "article", "main", "figure", "figcaption", "ul", "ol", "li", "blockquote", "pre", "table", "tr",
             "h1", "h2", "h3", "h4", "h5", "h6", "hr", "br", "dl", "dt", "dd"}

    def __init__(self, base):
        from html.parser import HTMLParser
        self.base = base
        self.title = ""
        self.out = []          # finished lines
        self.cur = ""          # text of the block being built
        self.skip = 0
        self.lists = []        # "ul" / "ol" counters
        self.quote = 0
        self.pre = False
        self.href = []
        self.in_title = False
        self.table = None
        self.cell = None
        outer = self

        class P(HTMLParser):
            def handle_starttag(self, tag, attrs):
                outer.start(tag, dict(attrs))

            def handle_endtag(self, tag):
                outer.end(tag)

            def handle_startendtag(self, tag, attrs):
                outer.start(tag, dict(attrs))
                if tag not in ("br", "hr", "img"):
                    outer.end(tag)

            def handle_data(self, data):
                outer.data(data)
        self.parser = P(convert_charrefs=True)

    def flush(self):
        text = self.cur.strip() if not self.pre else self.cur.rstrip("\n")
        self.cur = ""
        if not text:
            return
        if self.pre:
            self.out += ["```", text, "```", ""]
            return
        prefix = "> " * self.quote
        if self.quote:
            self.out += [prefix + line for line in text.split("\n")]
        elif self.lists:                 # text inside a list item: no gap
            self.out.append(text if re.match(r"\s*(?:[-*]|\d+\.) ", text) else "  " * len(self.lists) + text)
        else:
            self.out += [text, ""]

    def start(self, tag, a):
        if tag == "title":
            self.in_title = True
        if self.skip or tag in self.SKIP:
            if tag in self.SKIP:
                self.skip += 1
            return
        if self.table is not None:
            if tag == "tr":
                self.table.append([])
            elif tag in ("td", "th"):
                self.cell = ""
            elif tag == "a":
                self.href.append(urllib.parse.urljoin(self.base, a.get("href") or ""))
                self.cell = (self.cell or "") + "["
            return
        if tag == "table":
            self.flush()
            self.table = []
            return
        if tag in self.BLOCK and tag not in ("br",):
            if tag != "li":
                self.flush()
        if tag in ("h1", "h2", "h3", "h4", "h5", "h6"):
            self.cur = "#" * int(tag[1]) + " "
        elif tag in ("ul", "ol"):
            if self.cur.strip():
                self.out.append(self.cur.rstrip())
            self.cur = ""
            self.lists.append(0 if tag == "ol" else None)
        elif tag == "li":
            if self.cur.strip():
                self.out.append(self.cur.rstrip())
            self.cur = ""
            depth = max(0, len(self.lists) - 1)
            kind = self.lists[-1] if self.lists else None
            if kind is None:
                self.cur = "  " * depth + "- "
            else:
                self.lists[-1] += 1
                self.cur = "  " * depth + f"{self.lists[-1]}. "
        elif tag == "blockquote":
            self.quote += 1
        elif tag == "pre":
            self.pre = True
        elif tag == "br":
            self.cur += "\n" if self.pre else "  \n"
        elif tag == "hr":
            self.out += ["---", ""]
        elif tag in ("strong", "b"):
            self.cur += "**"
        elif tag in ("em", "i"):
            self.cur += "*"
        elif tag == "code" and not self.pre:
            self.cur += "`"
        elif tag == "a":
            self.href.append(urllib.parse.urljoin(self.base, a.get("href") or ""))
            self.cur += "["
        elif tag == "img":
            src = a.get("src") or a.get("data-src") or ""
            if src and not src.startswith("data:"):
                alt = (a.get("alt") or "").replace("]", "").strip()
                self.cur += f"![{alt}]({urllib.parse.urljoin(self.base, src)})"

    def end(self, tag):
        if tag == "title":
            self.in_title = False
        if tag in self.SKIP:
            self.skip = max(0, self.skip - 1)
            return
        if self.skip:
            return
        if self.table is not None:
            if tag in ("td", "th") and self.cell is not None:
                if self.table:
                    self.table[-1].append(" ".join(self.cell.split()).replace("|", "\\|"))
                self.cell = None
            elif tag == "a" and self.href:
                link = self.href.pop()
                if self.cell is not None:
                    self.cell += f"]({link})" if link.startswith("http") else "]"
            elif tag == "table":
                rows = [r for r in self.table if r]
                self.table = None
                if rows:
                    width = max(len(r) for r in rows)
                    rows = [r + [""] * (width - len(r)) for r in rows]
                    self.out += ["| " + " | ".join(rows[0]) + " |", "|" + " --- |" * width] + ["| " + " | ".join(r) + " |" for r in rows[1:]] + [""]
            return
        if tag in ("strong", "b"):
            self.cur += "**"
        elif tag in ("em", "i"):
            self.cur += "*"
        elif tag == "code" and not self.pre:
            self.cur += "`"
        elif tag == "a" and self.href:
            link = self.href.pop()
            self.cur += f"]({link})" if link.startswith(("http://", "https://")) else "]"
        elif tag in ("ul", "ol"):
            self.flush()
            if self.lists:
                self.lists.pop()
            if not self.lists:
                self.out.append("")
        elif tag == "li":
            text = self.cur.rstrip()
            self.cur = ""
            if text.strip(" -0123456789."):
                self.out.append(text)
        elif tag == "pre":
            self.flush()
            self.pre = False
        elif tag == "blockquote":
            self.flush()
            self.quote = max(0, self.quote - 1)
            self.out.append("")
        elif tag in self.BLOCK:
            self.flush()

    def data(self, text):
        if self.in_title:
            self.title += text
        if self.skip:
            return
        if self.table is not None:
            if self.cell is not None:
                self.cell += text
            return
        self.cur += text if self.pre else re.sub(r"\s+", " ", text)

    def run(self, html):
        self.parser.feed(html)
        self.parser.close()
        self.flush()
        out, blank = [], False
        for line in self.out:
            line = line.rstrip()
            if not line.strip("> "):
                if not blank and out:
                    out.append(line.strip())
                blank = True
                continue
            out.append(line)
            blank = False
        return "\n".join(out).strip() + "\n"


def main_part(html):
    """The page's <article> or <main> if it has one, else its <body>."""
    for tag in ("article", "main"):
        m = re.search(rf"<{tag}\b[^>]*>(.*)</{tag}>", html, re.S | re.I)
        if m and len(re.sub(r"<[^>]+>", "", m.group(1)).strip()) > 400:
            return m.group(1)
    m = re.search(r"<body\b[^>]*>(.*)</body>", html, re.S | re.I)
    return m.group(1) if m else html


def clip_page(url):
    if not re.match(r"^https?://", url or "", re.I):
        return 400, {"error": "Give a web address starting with http:// or https://"}
    req = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0 (Windows NT 10.0) Whetnotes-clipper", "Accept": "text/html,*/*;q=0.5"})
    try:
        with urllib.request.urlopen(req, timeout=15) as resp:
            ctype = resp.headers.get("Content-Type", "")
            raw = resp.read(6 * 1024 * 1024)
            final = resp.geturl()
    except Exception as err:            # noqa: BLE001 - any network failure is reported the same way
        return 502, {"error": f"Could not fetch the page: {err}"}
    if "html" not in ctype and not raw.lstrip()[:200].lower().startswith((b"<!doctype", b"<html")):
        return 415, {"error": "That address isn't a web page (it might be a file to download)."}
    charset = (re.search(r"charset=([\w-]+)", ctype) or re.search(rb'<meta[^>]+charset=["\']?([\w-]+)', raw[:4000], re.I))
    enc = charset.group(1) if charset else "utf-8"
    enc = enc.decode() if isinstance(enc, bytes) else enc
    try:
        html = raw.decode(enc, errors="replace")
    except LookupError:
        html = raw.decode("utf-8", errors="replace")
    head = Clipper(final)
    m = re.search(r"<title[^>]*>(.*?)</title>", html, re.S | re.I)
    import html as htmllib
    title = " ".join(htmllib.unescape(m.group(1)).split()) if m else ""
    og = re.search(r'<meta[^>]+property=["\']og:title["\'][^>]+content=["\']([^"\']+)', html, re.I)
    if og:
        title = htmllib.unescape(og.group(1)).strip() or title
    body = head.run(main_part(html))
    return 200, {"title": title or urllib.parse.urlparse(final).netloc, "markdown": body, "url": final,
                 "site": urllib.parse.urlparse(final).netloc}
