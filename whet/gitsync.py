"""History and syncing with Git: saving versions, getting the other computer's changes, connecting a repository."""
import os
import re
import shutil
import subprocess
import time
import urllib.parse
from datetime import datetime
from . import config, fileio, github, prefs, vaults
from .config import IS_MAC, LOCK, NO_WINDOW


CONNECT_JOB = {"running": False, "result": None}   # the connect or sign-in running now, and how the last one ended


GIT_STATE = {"last": None, "message": "", "ok": None, "busy": False, "needAuth": False}


GIT_ENV = {**os.environ, "GIT_TERMINAL_PROMPT": "0"}   # never wait for a password typed in a terminal nobody can see


def git(*args, timeout=60, input=None):
    if args and args[0] in ("fetch", "push", "pull", "ls-remote"):
        github.github_fresh()
    try:
        return subprocess.run(["git", *args], cwd=config.GIT_ROOT, capture_output=True, text=True, encoding="utf-8", input=input,
                              errors="replace", timeout=timeout, creationflags=NO_WINDOW, env=GIT_ENV)
    except (OSError, subprocess.SubprocessError):
        return None


def git_available():
    if not config.GIT_ROOT.is_dir():
        return bool(shutil.which("git"))
    r = git("--version", timeout=10)
    return bool(r and r.returncode == 0)


def git_pull():
    """Fetch and merge the other computer's notes. When both changed the same file, this computer's copy
    stays and the other one is saved beside it as '<name> (from other computer)'. Returns a message."""
    remote = git("remote")
    if not remote or not remote.stdout.strip():
        return ""
    r = git("fetch", "-q", "origin", timeout=120)
    if not r or r.returncode:
        raise RuntimeError("Could not fetch from the remote: " + ((r.stderr or "").strip()[:200] if r else "timed out"))
    branch = (git("rev-parse", "--abbrev-ref", "HEAD") or None)
    branch = branch.stdout.strip() if branch and branch.returncode == 0 else "main"
    have = git("rev-parse", "--verify", "-q", f"origin/{branch}")
    if not have or have.returncode:
        return ""
    with LOCK:
        r = git("merge", "--no-edit", "--allow-unrelated-histories", f"origin/{branch}")
        if r and r.returncode == 0:
            return "" if "Already up to date" in (r.stdout or "") else " Got changes from the other computer."
        clash = git("diff", "--name-only", "--diff-filter=U")
        files = [f for f in (clash.stdout.splitlines() if clash else []) if f.strip()]
        if not files:
            git("merge", "--abort")
            raise RuntimeError("Git could not merge: " + ((r.stderr or r.stdout).strip()[:200] if r else ""))
        for f in files:
            theirs = subprocess.run(["git", "show", f":3:{f}"], cwd=config.GIT_ROOT, capture_output=True, creationflags=NO_WINDOW, env=GIT_ENV)
            p = config.GIT_ROOT / f
            if theirs.returncode == 0:
                copy = p.with_name(f"{p.stem} (from other computer){p.suffix}")
                n = 2
                while copy.exists():
                    copy, n = p.with_name(f"{p.stem} (from other computer {n}){p.suffix}"), n + 1
                copy.parent.mkdir(parents=True, exist_ok=True)
                copy.write_bytes(theirs.stdout)
            ours = git("checkout", "--ours", "--", f)
            if not ours or ours.returncode:          # deleted here, changed there: keep theirs
                git("checkout", "--theirs", "--", f)
        git("add", "-A")
        r = git("commit", "-q", "--no-edit", "-m", "Merged notes from the other computer")
        if not r or r.returncode:
            git("merge", "--abort")
            raise RuntimeError("Git could not finish the merge.")
    return f" {len(files)} note{'s' if len(files) != 1 else ''} changed on both computers: the other copy is saved beside yours as '(from other computer)'."


def git_commit(push=False):
    """Commit every change in the notes folder, then (if asked and there is a remote) merge the
    other computer's changes and push."""
    if GIT_STATE["busy"]:
        return GIT_STATE
    GIT_STATE["busy"] = True
    try:
        config.GIT_ROOT.mkdir(parents=True, exist_ok=True)     # first, or Git can't run in it
        if not git_available():
            raise RuntimeError("Git is not installed on this computer." + (" Run: xcode-select --install" if IS_MAC else ""))
        marker = config.GIT_ROOT / ".gitignore"
        if marker.exists() and "whetnotes-source-code" in marker.read_text(encoding="utf-8", errors="replace"):
            raise RuntimeError("This folder is a copy of the Whetnotes source code, so Git here belongs to the code, not your notes. "
                               "Copy the app files into a folder of their own and turn on Git there.")
        if not (config.GIT_ROOT / ".git").exists():
            r = git("init")
            if not r or r.returncode:
                raise RuntimeError("Could not start a Git repository in the Whetnotes folder.")
        ignore = config.GIT_ROOT / ".gitignore"
        if not ignore.exists():
            fileio.write_text(ignore, "__pycache__/\n_backups/\n_bin/\n*.tmp\n.DS_Store\nsettings.json\n*.lnk\n"
                               "\n# The app itself: this repository is for notes and lists only\n"
                               "whetnotes.py\nindex.html\nGuide.html\nDATA-FORMAT.md\nOpen Whetnotes.bat\nOpen Whetnotes.command\nvendor/\npackaging/\n")
        r = git("config", "--local", "user.email")
        if not r or not r.stdout.strip():          # a neutral name for this folder only: GitHub refuses pushes that show a hidden email
            git("config", "user.name", "Whetnotes")
            git("config", "user.email", "whetnotes@localhost")
        with LOCK:
            git("add", "-A")
        r = git("diff", "--cached", "--quiet")
        if r and r.returncode == 1:
            r = git("commit", "-q", "-m", "Saved " + datetime.now().strftime("%Y-%m-%d %H:%M"))
            if not r or r.returncode:
                raise RuntimeError("Git could not commit: " + ((r.stderr or r.stdout).strip()[:200] if r else ""))
            msg = "Saved a new version."
        else:
            msg = "Nothing had changed."
        if push:
            remote = git("remote")
            if remote and remote.stdout.strip():
                msg += git_pull()
                r = git("push", "-q", "-u", "origin", "HEAD", timeout=120)
                if not r or r.returncode:
                    raise RuntimeError("Committed, but the push failed: " + ((r.stderr or "").strip()[:200] if r else "timed out"))
                msg += " Pushed."
            else:
                msg += " Not pushed: the notes folder has no Git remote set up."
        GIT_STATE.update(last=datetime.now().strftime("%Y-%m-%d %H:%M"), message=msg, ok=True, needAuth=False)
    except RuntimeError as err:
        msg, auth = str(err), False
        url = git("remote", "get-url", "origin", timeout=10)
        url = url.stdout.strip() if url and url.returncode == 0 else ""
        if url and any(w in msg.lower() for w in AUTH_WORDS):    # a sign-in problem: say so plainly and offer the sign-in step
            msg, auth = git_problem(msg, url)
            if auth:
                msg = "Couldn't sync: the repository didn't let this computer in. Choose Sign in… to sign in again."
        GIT_STATE.update(last=datetime.now().strftime("%Y-%m-%d %H:%M"), message=msg, ok=False, needAuth=auth)
    finally:
        GIT_STATE["busy"] = False
    return GIT_STATE


def git_loop():
    last = 0.0
    try:                                   # get the other computer's notes as soon as the app opens
        st = prefs.read_settings()
        if st.get("gitSync") and st.get("gitPush") and (config.GIT_ROOT / ".git").exists():
            last = time.time()
            git_commit(True)
    except Exception:
        pass
    while True:
        time.sleep(60)
        try:
            st = prefs.read_settings()
            every = max(5, int(st.get("gitEvery") or 30)) * 60
            if st.get("gitSync") and time.time() - last >= every:
                last = time.time()
                git_commit(bool(st.get("gitPush")))
        except Exception:
            pass


def git_info():
    on = (config.GIT_ROOT / ".git").exists()
    remote = git("remote", "get-url", "origin", timeout=10) if on else None
    return {**{k: v for k, v in GIT_STATE.items() if k != "busy"}, "available": git_available(), "repo": on,
            "remote": remote.stdout.strip() if remote and remote.returncode == 0 else "", "cloud": vaults.cloud_service(config.GIT_ROOT),
            "githubApp": bool(github.GITHUB_APP_CLIENT_ID)}


# Online repositories: https (signed in through the computer's password store), SSH, or a folder (a USB stick or network drive).
GIT_URL = re.compile(r"^(https://[^\s/@]+(:\d+)?/\S+|ssh://\S+|[\w.-]+@[\w.-]+:[^\s:]\S*|file:///\S+|[A-Za-z]:[\\/].+|/\S.*|\\\\\S+)$")


AUTH_WORDS = ("authentication failed", "could not read username", "could not read password", "terminal prompts disabled",
              "invalid username or password", "repository not found", "permission denied", "access denied", "not authorized",
              "returned error: 401", "returned error: 403", "403", "401")


NET_WORDS = ("could not resolve host", "failed to connect", "timed out", "network is unreachable", "connection refused",
             "unable to access")


def git_problem(err, url):
    """Turn Git's error into (plain message, whether signing in might fix it)."""
    low = (err or "").lower()
    if any(w in low for w in AUTH_WORDS):
        if url.startswith("https://"):
            return ("The repository didn't let this computer in. Either the address is wrong, or this computer needs to "
                    "sign in: use the sign-in step below."), True
        return ("The repository didn't let this computer in. For an SSH address this computer needs an SSH key added to "
                "your account, or use the https:// address instead."), False
    if any(w in low for w in NET_WORDS) and "repository not found" not in low:
        return "Couldn't reach the repository. Check the address and the internet connection.", False
    line = next((l.strip() for l in (err or "").splitlines() if l.strip()), "no answer")
    return "Git couldn't connect: " + line[:200], False


def git_branch():
    r = git("symbolic-ref", "--short", "HEAD")
    return r.stdout.strip() if r and r.returncode == 0 else ""


def git_connect(url):
    """Link this folder to an online repository and sync with it. Works on the first computer (sends the notes up)
    and on the next ones (gets the notes, and combines them with any already here)."""
    url = str(url or "").strip()
    if not url or url.startswith("-") or "::" in url or not GIT_URL.match(url):
        return {"ok": False, "message": "That doesn't look like a repository address. Copy the https:// address from the repository's page."}
    first = git_commit(False)                     # makes the repository if needed and saves what is here now
    if first.get("ok") is False:
        return {"ok": False, "message": first.get("message", "Git could not start.")}
    if GIT_STATE["busy"]:
        return {"ok": False, "message": "Git is busy. Try again in a moment."}
    GIT_STATE["busy"] = True
    try:
        has = git("remote", "get-url", "origin")
        git("remote", "set-url" if has and has.returncode == 0 else "add", "origin", url)
        r = git("ls-remote", "--symref", "origin", timeout=180)
        if not r or r.returncode:
            msg, auth = git_problem(r.stderr if r else "timed out", url)
            return {"ok": False, "needAuth": auth, "message": msg}
        heads = re.findall(r"refs/heads/(\S+)", r.stdout)
        m = re.search(r"ref: refs/heads/(\S+)\s+HEAD", r.stdout)
        branch = m.group(1) if m else ("main" if "main" in heads else "master" if "master" in heads else heads[0] if heads else "")
        born = git("rev-parse", "--verify", "-q", "HEAD")
        born = bool(born and born.returncode == 0)
        before = len((git("ls-files").stdout or "").splitlines()) if born else 0
        merged = ""
        if branch:                                  # the repository already has notes (from another computer)
            if git_branch() != branch:
                git("branch", "-m", branch) if born else git("symbolic-ref", "HEAD", f"refs/heads/{branch}")
            f = git("fetch", "-q", "origin", timeout=300)
            if not f or f.returncode:
                msg, auth = git_problem(f.stderr if f else "timed out", url)
                return {"ok": False, "needAuth": auth, "message": msg}
            if born:                                # combine with the notes already here
                try:
                    merged = git_pull()
                except RuntimeError as err:
                    return {"ok": False, "message": str(err)}
                if "Got changes" in merged:              # already said, with the number of files
                    merged = ""
            else:
                with LOCK:
                    m2 = git("merge", "-q", "--ff-only", f"origin/{branch}")
                if not m2 or m2.returncode:
                    return {"ok": False, "message": "Git could not get the notes: " + ((m2.stderr if m2 else "") or "").strip()[:200]}
        elif not born:
            git("commit", "-q", "--allow-empty", "-m", "Started syncing")
        p = git("push", "-q", "-u", "origin", "HEAD", timeout=300)
        if not p or p.returncode:
            msg, auth = git_problem(p.stderr if p else "timed out", url)
            return {"ok": False, "needAuth": auth, "message": "Connected, but sending this computer's notes failed. " + msg}
        after = len((git("ls-files").stdout or "").splitlines())
        settings = prefs.read_settings()
        settings.update(gitSync=True, gitPush=True)
        prefs.write_settings(settings)
        got = max(0, after - before)
        msg = ("Connected. " + (f"Got {got} file{'s' if got != 1 else ''} from the repository." if branch and got else
                                "Your notes are in the repository now." if not branch else "Everything was already in step.")
               + merged + " Syncing is on.")
        GIT_STATE.update(last=datetime.now().strftime("%Y-%m-%d %H:%M"), message=msg, ok=True, needAuth=False)
        return {"ok": True, "message": msg, "got": got}
    finally:
        GIT_STATE["busy"] = False


def git_signin(url, username, token):
    """Save a username and token in this computer's password store (Windows Credential Manager, the Mac keychain),
    then try connecting again."""
    url, username, token = str(url or "").strip(), str(username or "").strip(), str(token or "").strip()
    parts = urllib.parse.urlsplit(url)
    if parts.scheme != "https" or not parts.hostname:
        return {"ok": False, "message": "Signing in here only works with an https:// address."}
    if not username or not token or any(c in username + token for c in "\r\n"):
        return {"ok": False, "message": "Fill in both the username and the token."}
    config.GIT_ROOT.mkdir(parents=True, exist_ok=True)
    if not git_available():
        return {"ok": False, "message": "Git is not installed on this computer."}
    if not (config.GIT_ROOT / ".git").exists():
        git_commit(False)
    github.credential_helper()
    host = parts.hostname + (f":{parts.port}" if parts.port else "")
    r = git("credential", "approve", input=f"protocol=https\nhost={host}\nusername={username}\npassword={token}\n\n")
    if not r or r.returncode:
        return {"ok": False, "message": "Could not save the sign-in on this computer."}
    return git_connect(url)


def git_disconnect():
    if (config.GIT_ROOT / ".git").exists():
        git("remote", "remove", "origin")
    settings = prefs.read_settings()
    settings["gitPush"] = False
    prefs.write_settings(settings)
    GIT_STATE.update(message="Stopped syncing. Your notes are still here, and versions are still saved on this computer.", ok=True)
    return {"ok": True, "message": GIT_STATE["message"]}
