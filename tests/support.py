"""Shared helpers for Whetnotes' tests: start a real copy of the app on a spare port, with its own throwaway folders,
and talk to it the way the page does. Standard library only, and Python 3.8+, like the app."""
import json
import os
import shutil
import socket
import subprocess
import sys
import tempfile
import time
import unittest
import urllib.error
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent      # the repository: whetnotes.py, index.html, ...


def free_port():
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


class App:
    """A running Whetnotes. Its notes go in self.home, its per-computer files in self.state."""

    def __init__(self, home=None, state=None, env=None):
        self.tmp = Path(tempfile.mkdtemp(prefix="whetnotes-test-"))
        self.home = Path(home) if home else self.tmp / "home"
        self.state = Path(state) if state else self.tmp / "state"
        self.home.mkdir(parents=True, exist_ok=True)
        self.port = free_port()
        e = {k: v for k, v in os.environ.items() if not k.startswith(("WHETNOTES_", "CHECKLISTS_"))}
        e.update(WHETNOTES_HOME=str(self.home), WHETNOTES_STATE=str(self.state), WHETNOTES_PORT=str(self.port),
                 GIT_CONFIG_GLOBAL=str(self.tmp / "gitconfig"), GIT_CONFIG_NOSYSTEM="1", PYTHONUTF8="1")
        e.update(env or {})
        (self.tmp / "gitconfig").write_text("[init]\n\tdefaultBranch = main\n", encoding="utf-8")
        self.log = open(self.tmp / "app.log", "w", encoding="utf-8")
        self.proc = subprocess.Popen([sys.executable, str(ROOT / "whetnotes.py"), "--no-browser"], cwd=str(ROOT),
                                     env=e, stdout=self.log, stderr=subprocess.STDOUT)
        for _ in range(150):
            try:
                if self.get("/api/ping").get("app") == "whetnotes":
                    return
            except OSError:
                pass
            if self.proc.poll() is not None:
                break
            time.sleep(0.1)
        self.stop()
        raise RuntimeError("Whetnotes didn't start:\n" + self.read_log())

    def read_log(self):
        try:
            return (self.tmp / "app.log").read_text(encoding="utf-8", errors="replace")
        except OSError:
            return ""

    def url(self, path):
        import urllib.parse
        return f"http://127.0.0.1:{self.port}{urllib.parse.quote(path, safe='/?=&%')}"

    def request(self, method, path, body=None, raw=False, headers=None):
        data = None if body is None else (body if isinstance(body, bytes) else json.dumps(body).encode("utf-8"))
        h = {"Content-Type": "application/json"} if body is not None and not isinstance(body, bytes) else {}
        h.update(headers or {})
        req = urllib.request.Request(self.url(path), data=data, method=method, headers=h)
        try:
            with urllib.request.urlopen(req, timeout=60) as resp:
                content = resp.read()
                status = resp.status
        except urllib.error.HTTPError as err:
            content, status = err.read(), err.code
        if raw:
            return status, content
        try:
            out = json.loads(content.decode("utf-8")) if content else {}
        except ValueError:
            out = {"_text": content.decode("utf-8", "replace")}
        if isinstance(out, dict):
            out["_status"] = status
        return out

    def get(self, path, **kw):
        return self.request("GET", path, **kw)

    def post(self, path, body=None, **kw):
        return self.request("POST", path, {} if body is None else body, **kw)

    def put(self, path, body, **kw):
        return self.request("PUT", path, body, **kw)

    def wait_connect(self, first):
        """Connecting runs in the background: wait for its result."""
        r = first
        for _ in range(600):
            if not r.get("pending"):
                return r
            time.sleep(0.1)
            s = self.post("/api/git-connect", {"action": "status"})
            if not s.get("running") and s.get("result"):
                return s["result"]
        raise AssertionError("connecting never finished")

    def stop(self):
        if self.proc.poll() is None:
            self.proc.terminate()
            try:
                self.proc.wait(10)
            except subprocess.TimeoutExpired:
                self.proc.kill()
        self.log.close()

    def cleanup(self):
        self.stop()
        shutil.rmtree(self.tmp, ignore_errors=True)


def have_git():
    return bool(shutil.which("git"))


class AppTest(unittest.TestCase):
    """A test with one fresh Whetnotes running."""
    app_env = None

    def setUp(self):
        self.app = App(env=self.app_env)
        self.addCleanup(self.app.cleanup)
