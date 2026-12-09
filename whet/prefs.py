"""settings.json (shared between computers) and settings-local.json (this computer only)."""
import json
from . import config, fileio
from .config import DEFAULT_SETTINGS, LOCAL_KEYS, LOCAL_SETTINGS_FILE, STATE_DIR


def read_settings():
    """Shared settings (settings.json, synced) with this computer's own on top.
    A computer that has never saved its own settings uses the shared values it finds."""
    settings = dict(DEFAULT_SETTINGS)
    settings.update(fileio.read_json(config.SETTINGS_FILE))
    local = fileio.read_json(LOCAL_SETTINGS_FILE)
    settings.update(local)
    settings["codeRun"] = local.get("codeRun") is True     # running code: only ever this computer's own choice
    return settings


def write_settings(settings):
    shared = fileio.read_json(config.SETTINGS_FILE)
    local = fileio.read_json(LOCAL_SETTINGS_FILE)
    for k, v in settings.items():
        (local if k in LOCAL_KEYS else shared)[k] = v
    fileio.write_text(config.SETTINGS_FILE, json.dumps(shared, indent=1, ensure_ascii=False))
    try:
        STATE_DIR.mkdir(parents=True, exist_ok=True)
        fileio.write_text(LOCAL_SETTINGS_FILE, json.dumps(local, indent=1, ensure_ascii=False))
    except OSError:
        pass
