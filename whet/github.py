"""Signing in with GitHub (the Whetnotes GitHub App, device sign-in) for Git syncing."""
import json
import os
import re
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
import webbrowser
from . import config, gitsync, updater
from .config import STATE_DIR


# ---------------------------------------------------------------- signing in with GitHub (the Whetnotes GitHub App)
# Device sign-in: Whetnotes shows a code, the person enters it on github.com and approves, and Whetnotes gets a token
# that only reaches the repositories they installed the app on. The token goes in the computer's password store like a
# pasted one; it lasts 8 hours and is renewed quietly before Git goes online (no client secret is needed for that).

GITHUB_APP_CLIENT_ID = "Iv23liQOPkZq6EkDVFmE"       # the app's Client ID (GitHub › Settings › Developer settings › GitHub Apps). Not a secret.


GITHUB_APP_SLUG = "whetnotes"            # the app's name as it appears in its address: github.com/apps/<this>


GH_FILE = STATE_DIR / "github-sign-in.json"     # renewal details, kept on this computer only


GH_STATE = {"step": "", "code": "", "uri": "", "message": "", "login": "", "url": "", "installUrl": "", "got": 0}


GH_LOCK = threading.Lock()


GH_REPO = re.compile(r"^https://github\.com/([\w.-]+)/([\w.-]+?)(?:\.git)?/?$", re.I)


def github_post(url, fields):
    req = urllib.request.Request(url, data=urllib.parse.urlencode(fields).encode(),
                                 headers={"Accept": "application/json", "User-Agent": f"Whetnotes/{updater.VERSION}"})
    with urllib.request.urlopen(req, timeout=30) as resp:
        return json.loads(resp.read().decode("utf-8"))


def github_get(path, token):
    req = urllib.request.Request("https://api.github.com" + path, headers={
        "Accept": "application/vnd.github+json", "Authorization": f"Bearer {token}", "User-Agent": f"Whetnotes/{updater.VERSION}"})
    with urllib.request.urlopen(req, timeout=30) as resp:
        return json.loads(resp.read().decode("utf-8"))


def credential_helper():
    """Make sure Git has somewhere to keep a sign-in. Some Linux set-ups have none: then a file on this computer only."""
    helper = gitsync.git("config", "--get", "credential.helper")
    if not helper or not helper.stdout.strip():
        STATE_DIR.mkdir(parents=True, exist_ok=True)
        store = (STATE_DIR / "git-credentials").as_posix()
        gitsync.git("config", "--local", "credential.helper", f'store --file="{store}"')


def github_save(tok, login):
    r = gitsync.git("credential", "approve", input=f"protocol=https\nhost=github.com\nusername={login}\npassword={tok['access_token']}\n\n")
    if not r or r.returncode:
        raise RuntimeError("Could not save the sign-in on this computer.")
    now = time.time()
    info = {"login": login, "refresh": tok.get("refresh_token", ""),
            "expires": now + int(tok["expires_in"]) if tok.get("expires_in") else 0,
            "refreshExpires": now + int(tok["refresh_token_expires_in"]) if tok.get("refresh_token_expires_in") else 0}
    STATE_DIR.mkdir(parents=True, exist_ok=True)
    GH_FILE.write_text(json.dumps(info), encoding="utf-8")
    try:
        os.chmod(GH_FILE, 0o600)
    except OSError:
        pass


def github_fresh():
    """Before Git goes online: renew the GitHub sign-in if it runs out within 10 minutes. If it can't be renewed,
    Git's own error leads to the sign-in step again."""
    if not GITHUB_APP_CLIENT_ID or not GH_FILE.exists():
        return
    with GH_LOCK:
        try:
            info = json.loads(GH_FILE.read_text(encoding="utf-8"))
        except (OSError, ValueError):
            return
        if not info.get("expires") or info["expires"] - time.time() > 600 or not info.get("refresh"):
            return
        try:
            tok = github_post("https://github.com/login/oauth/access_token",
                              {"client_id": GITHUB_APP_CLIENT_ID, "grant_type": "refresh_token", "refresh_token": info["refresh"]})
        except (OSError, ValueError):
            return                         # offline: Git will say so
        if tok.get("access_token"):
            try:
                github_save(tok, info.get("login") or "x-access-token")
            except RuntimeError:
                pass
        else:                              # revoked, or unused for 6 months: forget it, so the person signs in again
            try:
                GH_FILE.write_text("{}", encoding="utf-8")
            except OSError:
                pass


def github_info():
    return {k: v for k, v in GH_STATE.items() if not k.startswith("_")}


def github_signin_start(url):
    url = str(url or "").strip()
    if not GITHUB_APP_CLIENT_ID:
        return {**github_info(), "step": "error", "message": "Signing in with GitHub isn't set up in this copy of Whetnotes. Use a token instead."}
    if not GH_REPO.match(url):
        return {**github_info(), "step": "error", "message": "Signing in with GitHub needs a https://github.com/… address."}
    try:
        d = github_post("https://github.com/login/device/code", {"client_id": GITHUB_APP_CLIENT_ID})
    except (OSError, ValueError):
        return {**github_info(), "step": "error", "message": "Couldn't reach GitHub. Check the internet connection."}
    if not d.get("device_code"):
        return {**github_info(), "step": "error", "message": "GitHub said: " + str(d.get("error_description") or d.get("error") or "no code")}
    attempt = object()
    GH_STATE.update(step="code", code=d["user_code"], uri=d.get("verification_uri") or "https://github.com/login/device",
                    url=url, message="", login="", installUrl="", got=0, _attempt=attempt, _token="")
    threading.Thread(target=github_poll, args=(d, attempt), daemon=True).start()
    webbrowser.open(GH_STATE["uri"])
    return github_info()


def github_poll(d, attempt):
    interval, end = int(d.get("interval") or 5), time.time() + int(d.get("expires_in") or 900)
    while time.time() < end and GH_STATE.get("_attempt") is attempt:
        time.sleep(interval)
        try:
            tok = github_post("https://github.com/login/oauth/access_token", {
                "client_id": GITHUB_APP_CLIENT_ID, "device_code": d["device_code"],
                "grant_type": "urn:ietf:params:oauth:grant-type:device_code"})
        except (OSError, ValueError):
            continue
        err = tok.get("error")
        if err == "authorization_pending":
            continue
        if err == "slow_down":
            interval = int(tok.get("interval") or interval + 5)
            continue
        if GH_STATE.get("_attempt") is not attempt:
            return
        if err or not tok.get("access_token"):
            GH_STATE.update(step="error", message={"expired_token": "The code ran out. Start again.",
                                                   "access_denied": "Sign-in was cancelled on GitHub."}.get(err, "GitHub said: " + str(tok.get("error_description") or err)))
            return
        try:
            login = github_get("/user", tok["access_token"]).get("login") or "x-access-token"
        except (OSError, ValueError):
            login = "x-access-token"
        try:
            config.GIT_ROOT.mkdir(parents=True, exist_ok=True)
            if not (config.GIT_ROOT / ".git").exists():
                gitsync.git_commit(False)
            credential_helper()
            github_save(tok, login)
        except RuntimeError as e:
            GH_STATE.update(step="error", message=str(e))
            return
        GH_STATE.update(login=login, _token=tok["access_token"])
        github_after_signin()
        return
    if GH_STATE.get("_attempt") is attempt and GH_STATE["step"] == "code":
        GH_STATE.update(step="error", message="The code ran out. Start again.")


def github_after_signin():
    """Signed in: if the app can reach the repository, connect; if not, it needs installing on that repository."""
    try:
        github_after_signin_steps()
    except Exception as err:            # never leave the dialog waiting on "Connecting…"
        GH_STATE.update(step="error", message=f"Git couldn't connect: {err}")


def github_after_signin_steps():
    m = GH_REPO.match(GH_STATE["url"])
    first = GH_STATE["step"] != "install"            # later checks happen quietly while the install page is open
    if first:
        GH_STATE.update(step="checking", message="")
    try:
        github_get(f"/repos/{m.group(1)}/{m.group(2)}", GH_STATE["_token"])
    except urllib.error.HTTPError as err:
        if err.code == 404:
            GH_STATE.update(step="install", installUrl=f"https://github.com/apps/{GITHUB_APP_SLUG}/installations/new" if GITHUB_APP_SLUG else "")
            if first and GH_STATE["installUrl"]:
                webbrowser.open(GH_STATE["installUrl"])
            return
        GH_STATE.update(step="error", message=f"GitHub answered {err.code}. Try again in a moment.")
        return
    except (OSError, ValueError):
        GH_STATE.update(step="error", message="Couldn't reach GitHub. Check the internet connection.")
        return
    GH_STATE.update(step="connecting")
    r = gitsync.git_connect(GH_STATE["url"])
    GH_STATE.update(step="done" if r.get("ok") else "error", message=r.get("message", ""), got=r.get("got", 0))


def github_signin_action(data):
    action = data.get("action")
    if action == "start":
        return github_signin_start(data.get("url"))
    if action == "recheck" and GH_STATE["step"] == "install" and GH_STATE.get("_token") and not GH_STATE.get("_checking"):
        def check():
            try:
                github_after_signin()
            finally:
                GH_STATE["_checking"] = False
        GH_STATE["_checking"] = True
        threading.Thread(target=check, daemon=True).start()
    elif action == "install" and GH_STATE.get("installUrl"):
        webbrowser.open(GH_STATE["installUrl"])
    elif action == "code" and GH_STATE.get("uri"):
        webbrowser.open(GH_STATE["uri"])
    elif action == "cancel":
        GH_STATE.update(step="", code="", _attempt=None, _token="")
    return github_info()
