"""Running code blocks from notes: Python, Java, Common Lisp, JavaScript, C, C++ and shell scripts.

Off until it's turned on in Preferences on this computer (that switch is never taken from synced settings), and a
block only runs when its Run button is clicked. Each run gets an empty folder of its own, no input, a time limit and
a cap on output, and can be stopped. It runs as you, with your permissions, like running the code in a terminal."""
import os
import re
import shutil
import signal
import subprocess
import sys
import tempfile
import threading
import time
import uuid
from pathlib import Path

from . import fileio
from .config import FROZEN, IS_MAC, IS_WIN, LOCAL_SETTINGS_FILE

MAX_OUTPUT = 200_000          # characters kept from one run
JOBS = {}                     # id -> Job
JOBS_LOCK = threading.Lock()

# What each language is called in a code block (```python), and the names it's run by.
ALIASES = {
    "python": "python", "py": "python", "python3": "python",
    "java": "java",
    "lisp": "lisp", "common-lisp": "lisp", "commonlisp": "lisp", "cl": "lisp", "sbcl": "lisp",
    "javascript": "javascript", "js": "javascript", "node": "javascript", "nodejs": "javascript",
    "c": "c",
    "cpp": "cpp", "c++": "cpp", "cxx": "cpp", "cc": "cpp",
    "bash": "bash", "sh": "bash", "shell": "bash", "zsh": "zsh",
    "powershell": "powershell", "ps1": "powershell", "pwsh": "powershell", "ps": "powershell",
}
NAMES = {"python": "Python", "java": "Java", "lisp": "Common Lisp", "javascript": "JavaScript (Node.js)",
         "c": "C", "cpp": "C++", "bash": "Shell (bash)", "zsh": "Shell (zsh)", "powershell": "PowerShell"}
GET_IT = {   # how to install a missing language, shown when it can't be found
    "python": "python.org, or: brew install python",
    "java": "adoptium.net (Temurin), or: brew install --cask temurin",
    "lisp": "sbcl.org, or: brew install sbcl",
    "javascript": "nodejs.org, or: brew install node",
    "c": "Mac: xcode-select --install. Windows: MSYS2 or WinLibs (gcc). Linux: your package manager (gcc)",
    "cpp": "Mac: xcode-select --install. Windows: MSYS2 or WinLibs (g++). Linux: your package manager (g++)",
    "bash": "Windows: Git for Windows includes bash",
    "zsh": "Mac and Linux usually have it",
    "powershell": "learn.microsoft.com/powershell (PowerShell 7), or Windows' own",
}


def enabled():
    """Only this computer's own settings can turn running code on."""
    return fileio.read_json(LOCAL_SETTINGS_FILE).get("codeRun") is True


def search_path():
    """PATH plus the usual places tools are installed: apps opened from Finder or the Start menu get a short PATH."""
    extra = []
    home = Path.home()
    if IS_MAC or not IS_WIN:
        extra += ["/opt/homebrew/bin", "/usr/local/bin", "/opt/local/bin", str(home / ".local/bin"),
                  str(home / ".cargo/bin"), str(home / ".sdkman/candidates/java/current/bin"), "/usr/bin", "/bin"]
    if IS_WIN:
        pf = os.environ.get("ProgramFiles", r"C:\Program Files")
        extra += [str(Path(pf) / "Git" / "bin"), str(Path(pf) / "nodejs"), str(Path(pf) / "PowerShell" / "7"),
                  r"C:\msys64\ucrt64\bin", r"C:\msys64\mingw64\bin", str(Path(pf) / "Steel Bank Common Lisp")]
        extra += [str(p / "bin") for p in sorted(Path(pf).glob("Eclipse Adoptium/*"), reverse=True)]
    parts = os.environ.get("PATH", "").split(os.pathsep)
    return os.pathsep.join(dict.fromkeys(p for p in parts + extra if p))


def which(*names):
    path = search_path()
    for n in names:
        found = shutil.which(n, path=path)
        if found:
            if IS_MAC and found == "/usr/bin/java" and not mac_has_jdk():
                continue          # macOS's stand-in that only offers to install Java
            if IS_WIN and n == "bash" and wsl_stub(found):
                continue          # Windows' stand-in for Linux (WSL): use Git's bash instead
            return found
    return None


def wsl_stub(path):
    """C:\\Windows\\System32\\bash.exe starts Linux (WSL), which often isn't set up: not the bash people mean."""
    windows = Path(os.environ.get("SystemRoot", r"C:\Windows"))
    try:
        return Path(path).resolve().parent in (windows / "System32", windows / "Sysnative")
    except OSError:
        return False


def mac_has_jdk():
    try:
        return subprocess.run(["/usr/libexec/java_home"], capture_output=True, timeout=5).returncode == 0
    except (OSError, subprocess.SubprocessError):
        return False


def python_cmd():
    found = which("python3", "python", "py") if not IS_WIN else which("py", "python", "python3")
    if found and IS_WIN and "WindowsApps" in found:     # the Store's "install Python" stand-in
        found = None
    if found:
        return [found] + (["-3"] if Path(found).stem.lower() == "py" else [])
    return [sys.executable] if not FROZEN else None


def plan(lang, code, folder):
    """What to run for this language: a list of steps (each a command), or a reason it can't run here."""
    f = folder
    if lang == "python":
        py = python_cmd()
        if not py:
            return None
        (f / "main.py").write_text(code, encoding="utf-8")
        return [py + ["-u", "main.py"]]
    if lang == "java":
        java = which("java")
        if not java:
            return None
        if not re.search(r"\b(class|interface|enum|record)\s+\w+", code) and not re.search(r"\bvoid\s+main\s*\(", code):
            code = ("import java.util.*;\n\npublic class Main {\n    public static void main(String[] args) throws Exception {\n"
                    + "\n".join("        " + l for l in code.splitlines()) + "\n    }\n}\n")
        (f / "Main.java").write_text(code, encoding="utf-8")
        return [[java, "Main.java"]]           # Java 11+ runs a single source file directly
    if lang == "lisp":
        sbcl = which("sbcl")
        (f / "main.lisp").write_text(code, encoding="utf-8")
        if sbcl:
            return [[sbcl, "--script", "main.lisp"]]
        clisp = which("clisp")
        return [[clisp, "main.lisp"]] if clisp else None
    if lang == "javascript":
        node = which("node")
        if not node:
            return None
        (f / "main.js").write_text(code, encoding="utf-8")
        return [[node, "main.js"]]
    if lang in ("c", "cpp"):
        cc = which(*(("cc", "clang", "gcc") if lang == "c" else ("c++", "clang++", "g++")))
        if not cc:
            return None
        src = "main.c" if lang == "c" else "main.cpp"
        (f / src).write_text(code, encoding="utf-8")
        exe = str(f / ("main.exe" if IS_WIN else "main"))
        std = "-std=c17" if lang == "c" else "-std=c++20"
        return [[cc, std, "-Wall", "-O1", "-o", exe, src] + (["-lm"] if lang == "c" and not IS_WIN else []), [exe]]
    if lang in ("bash", "zsh"):
        sh = which(lang) or (which("bash", "sh") if lang == "zsh" else which("sh"))
        if not sh:
            return None
        with open(f / "main.sh", "w", encoding="utf-8", newline="\n") as fh:    # Unix line endings, even on Windows
            fh.write(code)
        return [[sh, "main.sh"]]
    if lang == "powershell":
        ps = which("pwsh", "powershell")
        if not ps:
            return None
        (f / "main.ps1").write_text(code, encoding="utf-8-sig")
        return [[ps, "-NoProfile", "-NonInteractive"] + (["-ExecutionPolicy", "Bypass"] if IS_WIN else []) + ["-File", "main.ps1"]]
    return None


def languages():
    """Which languages can run on this computer, and what runs them."""
    out = []
    probe = {"python": lambda: python_cmd(), "java": lambda: which("java"), "lisp": lambda: which("sbcl", "clisp"),
             "javascript": lambda: which("node"), "c": lambda: which("cc", "clang", "gcc"),
             "cpp": lambda: which("c++", "clang++", "g++"), "bash": lambda: which("bash"), "zsh": lambda: which("zsh"),
             "powershell": lambda: which("pwsh", "powershell")}
    for key, find in probe.items():
        found = find()
        out.append({"lang": key, "name": NAMES[key], "found": bool(found),
                    "path": " ".join(found) if isinstance(found, list) else (found or ""), "install": GET_IT[key]})
    return out


class Job:
    def __init__(self, lang, code, timeout):
        self.id = uuid.uuid4().hex[:12]
        self.lang, self.code, self.timeout = lang, code, timeout
        self.output = []          # [(stream, text)]  stream: "out", "err" or "info"
        self.size = 0
        self.done = False
        self.status = "running"   # running, finished, failed, stopped, timeout, missing
        self.exit = None
        self.started = time.time()
        self.seconds = 0.0
        self.proc = None
        self.lock = threading.Lock()

    def add(self, stream, text):
        with self.lock:
            if self.size >= MAX_OUTPUT:
                return
            text = text[:MAX_OUTPUT - self.size]
            self.size += len(text)
            if self.output and self.output[-1][0] == stream:
                self.output[-1] = (stream, self.output[-1][1] + text)
            else:
                self.output.append((stream, text))
            if self.size >= MAX_OUTPUT:
                self.output.append(("info", "\n[Output cut off: too much to show.]\n"))

    def info(self, since=0):
        with self.lock:
            return {"id": self.id, "lang": self.lang, "status": self.status, "done": self.done, "exit": self.exit,
                    "seconds": round(self.seconds or (time.time() - self.started), 2),
                    "output": [{"stream": s, "text": t} for s, t in self.output[since:]], "parts": len(self.output)}

    def stop(self, why="stopped"):
        p = self.proc
        if p and p.poll() is None:
            self.status = why
            try:
                if IS_WIN:
                    subprocess.run(["taskkill", "/F", "/T", "/PID", str(p.pid)], capture_output=True, timeout=10,
                                   creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
                else:
                    os.killpg(p.pid, signal.SIGKILL)
            except (OSError, subprocess.SubprocessError):
                try:
                    p.kill()
                except OSError:
                    pass

    def run(self):
        folder = Path(tempfile.mkdtemp(prefix="whetnotes-run-"))
        try:
            steps = plan(self.lang, self.code, folder)
            if not steps:
                self.status = "missing"
                self.add("info", f"{NAMES[self.lang]} isn't installed on this computer (or Whetnotes can't find it).\n"
                                 f"Get it from {GET_IT[self.lang]}, then try again.\n")
                return
            env = dict(os.environ, PATH=search_path(), PYTHONUNBUFFERED="1", PYTHONIOENCODING="utf-8",
                       PYINSTALLER_RESET_ENVIRONMENT="1", TERM="dumb")
            deadline = self.started + self.timeout
            for n, cmd in enumerate(steps):
                compiling = len(steps) > 1 and n < len(steps) - 1
                kw = {"creationflags": subprocess.CREATE_NEW_PROCESS_GROUP | getattr(subprocess, "CREATE_NO_WINDOW", 0)} \
                    if IS_WIN else {"start_new_session": True}
                try:
                    self.proc = subprocess.Popen(cmd, cwd=str(folder), env=env, stdin=subprocess.DEVNULL,
                                                 stdout=subprocess.PIPE, stderr=subprocess.PIPE, **kw)
                except OSError as err:
                    self.status = "failed"
                    self.add("info", f"Couldn't start {Path(cmd[0]).name}: {err}\n")
                    return
                readers = [threading.Thread(target=self.pump, args=(self.proc.stdout, "out"), daemon=True),
                           threading.Thread(target=self.pump, args=(self.proc.stderr, "err"), daemon=True)]
                for r in readers:
                    r.start()
                while self.proc.poll() is None:
                    if time.time() > deadline:
                        self.stop("timeout")
                    time.sleep(0.05)
                for r in readers:
                    r.join(2)
                code = self.proc.returncode
                if self.status != "running":
                    return
                if compiling and code != 0:
                    self.status, self.exit = "failed", code
                    self.add("info", "\nIt didn't compile (see above).\n")
                    return
                self.exit = code
            self.status = "finished" if self.exit == 0 else "failed"
        finally:
            self.seconds = time.time() - self.started
            self.done = True
            shutil.rmtree(folder, ignore_errors=True)

    def pump(self, pipe, stream):
        import codecs
        dec = codecs.getincrementaldecoder("utf-8")(errors="replace")
        held = ""                 # a \r at the end of one chunk may be half of a \r\n split across two
        while True:
            chunk = pipe.read1(4096) if hasattr(pipe, "read1") else pipe.read(4096)
            if not chunk:
                break
            text = held + dec.decode(chunk)
            held = "\r" if text.endswith("\r") else ""
            text = text[:-1] if held else text
            if text:
                self.add(stream, text.replace("\r\n", "\n"))      # Windows line endings: shown the same everywhere
        tail = held + dec.decode(b"", final=True)
        if tail:
            self.add(stream, tail.replace("\r\n", "\n"))


def start(lang, code, timeout):
    key = ALIASES.get(str(lang or "").strip().lower())
    if not key:
        raise ValueError("Whetnotes can't run that language.")
    if not isinstance(code, str) or not code.strip():
        raise ValueError("There's no code to run.")
    job = Job(key, code, max(1, min(int(timeout or 30), 600)))
    with JOBS_LOCK:
        for old in [j for j in JOBS.values() if j.done and time.time() - j.started > 600]:
            JOBS.pop(old.id, None)
        JOBS[job.id] = job
    threading.Thread(target=job.run, daemon=True).start()
    return job


def stop_all():
    for j in list(JOBS.values()):
        j.stop()
