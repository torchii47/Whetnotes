"""Updating the packaged app from the repository's GitHub releases."""
import json
import os
import re
import shutil
import subprocess
import sys
import threading
import time
import urllib.error
import urllib.request
from datetime import datetime
from pathlib import Path
from . import config, gitsync, prefs
from .config import APP_DIR, FROZEN, IS_MAC, IS_WIN, LOCK, NO_WINDOW


# ---------------------------------------------------------------- updates
# The packaged app checks the repository's latest GitHub release. Installing downloads the build for this
# system, puts it in place of the app's own files (anything else in the folder, such as 'Whetnotes data',
# is left alone) and starts the new version. Run from the code, it only says that a new version exists.

UPDATE_REPO = "torchii47/Whetnotes"        # releases are read from here, so the repository must be public


UPDATE_ASSET = "-windows.zip" if IS_WIN else "-mac.zip" if IS_MAC else "-linux.tar.gz"


def appimage():
    """The AppImage file this copy runs from, on Linux (its runtime says where), or None."""
    path = os.environ.get("APPIMAGE")
    return Path(path) if path and not IS_WIN and not IS_MAC else None


def update_asset():
    return "-linux.AppImage" if appimage() else UPDATE_ASSET


UPDATE_WORK = ".whetnotes-update"          # made beside the app while updating, so moves stay on one drive


def read_version():
    try:
        return (APP_DIR / "version.txt").read_text(encoding="utf-8").strip().lstrip("vV") or "dev"
    except OSError:
        return "dev"


VERSION = read_version()


UPDATE_STATE = {"checked": None, "latest": "", "available": False, "building": False, "page": "", "notes": "",
                "asset": None, "message": "", "error": False, "busy": False, "restarting": False}


def version_tuple(v):
    nums = re.findall(r"\d+", re.split(r"[-+]", str(v or "").lstrip("vV"))[0])
    return tuple(int(n) for n in nums[:4]) if nums else None


def update_target():
    """(folder whose contents are replaced, why it can't be updated here or '')."""
    if not FROZEN or VERSION == "dev":
        return None, "Running from the code: update it with git pull, or download the new version."
    image = appimage()
    if image:                                                  # an AppImage: the one file is replaced
        if not os.access(image.parent, os.W_OK) or not os.access(image, os.W_OK):
            return None, f"This account can't change {image}, so download the new AppImage and replace it."
        return image, ""
    exe = Path(sys.executable).resolve()
    if not IS_WIN and not IS_MAC and str(exe).startswith("/opt/whetnotes/"):
        return None, "Whetnotes was installed from a .deb package: install the new .deb to update it."
    target = exe.parents[2] if IS_MAC else exe.parent         # Whetnotes.app, or the folder holding Whetnotes(.exe)
    if IS_MAC and target.suffix != ".app":
        return None, "Whetnotes isn't in an app bundle, so it can't update itself."
    if IS_MAC and "AppTranslocation" in str(target):
        return None, "Move Whetnotes.app into your Applications folder first (macOS runs downloaded apps from a hidden copy)."
    if not os.access(target.parent, os.W_OK) or not os.access(target, os.W_OK):
        return None, f"This account can't change the files in {target.parent}, so download the new version and replace the app."
    return target, ""


def update_info():
    target, reason = update_target()
    return {**{k: v for k, v in UPDATE_STATE.items() if k != "asset"}, "version": VERSION,
            "canInstall": bool(target), "reason": reason}


def update_check():
    if VERSION == "dev":
        UPDATE_STATE.update(message="Running from the code, so there's no version to compare.", error=False)
        return update_info()
    req = urllib.request.Request(f"https://api.github.com/repos/{UPDATE_REPO}/releases/latest",
                                 headers={"User-Agent": f"Whetnotes/{VERSION}", "Accept": "application/vnd.github+json"})
    try:
        with urllib.request.urlopen(req, timeout=20) as resp:
            rel = json.loads(resp.read().decode("utf-8"))
    except urllib.error.HTTPError as err:
        msg = ("Couldn't find any releases. The repository may be private, or nothing is published yet." if err.code == 404
               else "GitHub is limiting checks for now. Try again in an hour." if err.code in (403, 429)
               else f"GitHub answered {err.code}. Try again later.")
        UPDATE_STATE.update(message=msg, error=True)
        return update_info()
    except (OSError, ValueError):
        UPDATE_STATE.update(message="Couldn't reach GitHub. Check the internet connection.", error=True)
        return update_info()
    tag = str(rel.get("tag_name") or "")
    latest, current = version_tuple(tag), version_tuple(VERSION)
    asset = next((a for a in rel.get("assets") or [] if str(a.get("name", "")).endswith(update_asset())), None)
    newer = bool(latest and current and latest > current)
    shown = tag.lstrip("vV")
    UPDATE_STATE.update(checked=datetime.now().strftime("%Y-%m-%d %H:%M"), latest=shown, page=str(rel.get("html_url") or ""),
                        notes=str(rel.get("body") or "")[:3000], asset=asset if newer else None,
                        available=bool(newer and asset), building=bool(newer and not asset), error=False,
                        message=(f"Version {shown} is ready to install." if newer and asset else
                                 f"Version {shown} is still being built. Try again in a few minutes." if newer else
                                 f"Whetnotes is up to date ({VERSION})."))
    return update_info()


def update_loop():
    time.sleep(20)
    try:                                   # tidy up after an update that has finished
        target, _ = update_target()
        if target and (target.parent / UPDATE_WORK).exists():
            shutil.rmtree(target.parent / UPDATE_WORK, ignore_errors=True)
    except Exception:
        pass
    while True:
        try:
            if prefs.read_settings().get("updateCheck", True) and VERSION != "dev" and not UPDATE_STATE["busy"]:
                update_check()
        except Exception:
            pass
        time.sleep(6 * 3600)


def child_env():
    """Surroundings for the new copy: without the ones this packaged copy set up for itself."""
    env = dict(os.environ, PYINSTALLER_RESET_ENVIRONMENT="1")
    if not IS_WIN and not IS_MAC:
        if "LD_LIBRARY_PATH_ORIG" in env:
            env["LD_LIBRARY_PATH"] = env.pop("LD_LIBRARY_PATH_ORIG")
        else:
            env.pop("LD_LIBRARY_PATH", None)
    return env


WIN_UPDATER = r"""param([int]$WaitPid, [string]$Target, [string]$New, [string]$Old, [string]$Work, [string]$Extra, [string]$Version)
# Waits for Whetnotes to close, swaps in the new files (rolling back if any can't be moved), then starts it.
try { Wait-Process -Id $WaitPid -Timeout 90 -ErrorAction SilentlyContinue } catch {}
Start-Sleep -Milliseconds 800
New-Item -ItemType Directory -Force -Path $Old | Out-Null
$done = @(); $ok = $true
foreach ($item in @(Get-ChildItem -LiteralPath $New -Force)) {
  $dest = Join-Path $Target $item.Name
  $moved = $false
  for ($i = 0; $i -lt 30 -and -not $moved; $i++) {
    try {
      if (Test-Path -LiteralPath $dest) { Move-Item -LiteralPath $dest -Destination (Join-Path $Old $item.Name) -Force -ErrorAction Stop }
      Move-Item -LiteralPath $item.FullName -Destination $dest -ErrorAction Stop
      $moved = $true
    } catch { Start-Sleep -Milliseconds 500 }
  }
  if (-not $moved) { $ok = $false; break }
  $done += $item.Name
}
if (-not $ok) {
  foreach ($name in $done) {
    $dest = Join-Path $Target $name
    Remove-Item -LiteralPath $dest -Recurse -Force -ErrorAction SilentlyContinue
    Move-Item -LiteralPath (Join-Path $Old $name) -Destination $dest -Force -ErrorAction SilentlyContinue
  }
  foreach ($item in @(Get-ChildItem -LiteralPath $Old -Force)) {
    $dest = Join-Path $Target $item.Name
    if (-not (Test-Path -LiteralPath $dest)) { Move-Item -LiteralPath $item.FullName -Destination $dest -Force -ErrorAction SilentlyContinue }
  }
  Set-Content -LiteralPath (Join-Path $Work 'failed.txt') -Value 'The update could not replace the files.'
}
# Installed with the installer: show the new version in Settings > Apps too
$key = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\{CD54730D-75D1-4407-BAA6-C8CFFC5CD37E}_is1'
if ($ok -and $Version -and (Test-Path $key)) {
  Set-ItemProperty -Path $key -Name DisplayVersion -Value $Version -ErrorAction SilentlyContinue
  Set-ItemProperty -Path $key -Name DisplayName -Value ('Whetnotes ' + $Version) -ErrorAction SilentlyContinue
}
$exe = Join-Path $Target 'Whetnotes.exe'
if ($Extra) { Start-Process -FilePath $exe -ArgumentList $Extra } else { Start-Process -FilePath $exe }
if ($ok) { Start-Sleep -Seconds 5; Remove-Item -LiteralPath $Work -Recurse -Force -ErrorAction SilentlyContinue }
"""


def update_quit():
    """Close this copy so the new one can start: after saving, and not in the middle of a Git commit."""
    def go():
        time.sleep(1.0)
        for _ in range(60):
            if not gitsync.GIT_STATE.get("busy"):
                break
            time.sleep(0.5)
        with LOCK:                               # no file is half written
            pass
        if config.SHELL:
            try:
                config.SHELL.quit()
            except Exception:
                pass
            time.sleep(8)
        os._exit(0)
    threading.Thread(target=go, daemon=True).start()


def update_install():
    """Download, check and put in place the new version, then restart. Runs in its own thread."""
    import hashlib
    import tarfile
    import zipfile
    asset = UPDATE_STATE.get("asset")
    target, reason = update_target()
    if not asset or not target:
        UPDATE_STATE.update(busy=False, error=True, message=reason or "There's no update to install. Check again first.")
        return
    work = target.parent / UPDATE_WORK
    try:
        UPDATE_STATE.update(message="Downloading the new version…", error=False)
        shutil.rmtree(work, ignore_errors=True)
        work.mkdir()
        archive = work / asset["name"]
        req = urllib.request.Request(asset["browser_download_url"], headers={"User-Agent": f"Whetnotes/{VERSION}"})
        digest, total, size = hashlib.sha256(), int(asset.get("size") or 0), 0
        with urllib.request.urlopen(req, timeout=60) as resp, open(archive, "wb") as out:
            while True:
                chunk = resp.read(1 << 16)
                if not chunk:
                    break
                out.write(chunk)
                digest.update(chunk)
                size += len(chunk)
                if total:
                    UPDATE_STATE["message"] = f"Downloading the new version… {size * 100 // total}%"
        want = str(asset.get("digest") or "")
        if (total and size != total) or (want.startswith("sha256:") and want[7:].lower() != digest.hexdigest()):
            raise RuntimeError("The download didn't match what GitHub listed, so it wasn't installed. Try again.")
        extra = [] if config.SHELL else ["--no-browser"]      # browser mode: the open page reloads itself
        if appimage():                   # an AppImage is the whole app: put the new file in its place and restart
            archive.chmod(0o755)
            os.replace(archive, target)  # the running copy carries on from the old file until it quits
            UPDATE_STATE["message"] = "Restarting…"
            wait = f'while kill -0 {os.getpid()} 2>/dev/null; do sleep 0.3; done; sleep 0.5; '
            subprocess.Popen(["/bin/sh", "-c", wait + '"$@" >/dev/null 2>&1 & sleep 5; rm -rf "$0"', str(work), str(target), *extra],
                             env=child_env(), start_new_session=True, close_fds=True,
                             stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
            UPDATE_STATE.update(message=f"Installing {UPDATE_STATE['latest']}. Whetnotes will open again in a moment.", restarting=True)
            update_quit()
            return
        UPDATE_STATE["message"] = "Unpacking…"
        new = work / "new"
        new.mkdir()
        if IS_MAC:                       # ditto keeps the links and permissions inside the .app
            r = subprocess.run(["ditto", "-x", "-k", str(archive), str(new)], capture_output=True, text=True, timeout=300)
            if r.returncode:
                raise RuntimeError("Couldn't unpack the download: " + (r.stderr or "").strip()[:200])
        elif IS_WIN:
            with zipfile.ZipFile(archive) as z:
                z.extractall(new)
        else:
            with tarfile.open(archive) as t:
                t.extractall(new, **({"filter": "data"} if hasattr(tarfile, "data_filter") else {}))
        root = new / ("Whetnotes.app" if IS_MAC else "Whetnotes")
        exe = root / ("Contents/MacOS/Whetnotes" if IS_MAC else "Whetnotes.exe" if IS_WIN else "Whetnotes")
        if not exe.is_file():
            raise RuntimeError("The download doesn't look like Whetnotes, so it wasn't installed.")
        archive.unlink()
        extra = [] if config.SHELL else ["--no-browser"]      # browser mode: the open page reloads itself
        UPDATE_STATE["message"] = "Restarting…"
        if IS_WIN:
            script = work / "update.ps1"
            script.write_text(WIN_UPDATER, encoding="utf-8-sig")
            flags = getattr(subprocess, "DETACHED_PROCESS", 0) | getattr(subprocess, "CREATE_NEW_PROCESS_GROUP", 0) | NO_WINDOW
            subprocess.Popen(["powershell", "-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-WindowStyle", "Hidden",
                              "-File", str(script), "-WaitPid", str(os.getpid()), "-Target", str(target), "-New", str(root),
                              "-Old", str(work / "old"), "-Work", str(work), "-Extra", " ".join(extra),
                              "-Version", str(UPDATE_STATE.get("latest") or "")],
                             env=child_env(), creationflags=flags, close_fds=True)
        else:                            # Mac and Linux let running files be moved, so swap now and roll back on a problem
            old = work / "old"
            old.mkdir()
            done = []
            try:
                for item in sorted(root.iterdir()):
                    dest = target / item.name
                    if dest.exists() or dest.is_symlink():
                        dest.rename(old / item.name)
                    done.append(item.name)
                    item.rename(dest)
            except OSError as err:
                for name in done:
                    dest = target / name
                    if (old / name).exists():
                        if dest.is_dir() and not dest.is_symlink():
                            shutil.rmtree(dest, ignore_errors=True)
                        elif dest.exists() or dest.is_symlink():
                            dest.unlink()
                        (old / name).rename(dest)
                raise RuntimeError(f"Couldn't replace the app's files ({err}). Nothing was changed.")
            start = (["open", "-n", str(target)] + (["--args", *extra] if extra else [])) if IS_MAC else [str(target / "Whetnotes"), *extra]
            wait = f'while kill -0 {os.getpid()} 2>/dev/null; do sleep 0.3; done; sleep 0.5; '
            subprocess.Popen(["/bin/sh", "-c", wait + '"$@" >/dev/null 2>&1 & sleep 5; rm -rf "$0"', str(work), *start],
                             env=child_env(), start_new_session=True, close_fds=True,
                             stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        UPDATE_STATE.update(message=f"Installing {UPDATE_STATE['latest']}. Whetnotes will open again in a moment.", restarting=True)
        update_quit()
    except Exception as err:             # anything at all: say so, and leave the app as it was
        shutil.rmtree(work, ignore_errors=True)
        UPDATE_STATE.update(busy=False, error=True, message=str(err) if isinstance(err, RuntimeError) else f"The update failed: {err}")
