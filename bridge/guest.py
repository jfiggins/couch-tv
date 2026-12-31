"""Guest mode: one-tap temporary privacy state for the TV home.

When enabled, the TV home (tv-home/web/app.js) hides personal rows (Keep watching, people
switcher, personal notes/lists/memories), the smart home tile and dialog, and the household
agenda, while optionally limiting the app row to `apps`. Each TV has its own: turning it on in the
guest room leaves the lounge as it was.

This is separate from the existing guest stays feature (/api/guest, data/guest.<tv>.json,
and stayView() in app.js), which stores a booked guest's name and calendar stay dates for the
Welcome widget. Guest mode never modifies config.json, people.json, kids.json, or any booking.

Stored in data/guest-mode.json ({"tvs": {"<tv id>": {enabled, apps, updated_at}}}) so it never
collides with data/guest.<tv>.json. A file from before it was per TV has one state for every TV: each
TV keeps that one until it is changed there, so nothing private shows again by itself.
"""
import json
import os
import re
import tempfile
import time

import apps
import config

GUEST_FILE = os.path.join(config.DATA, "guest-mode.json")
MAX_APPS = 12
PKG_RE = re.compile(r"[A-Za-z0-9_]+(\.[A-Za-z0-9_]+)+")


def _read():
    try:
        with open(GUEST_FILE, encoding="utf-8") as f:
            data = json.load(f)
        return data if isinstance(data, dict) else {}
    except (FileNotFoundError, json.JSONDecodeError, OSError):
        return {}


def _write(data):
    folder = os.path.dirname(GUEST_FILE)
    os.makedirs(folder, exist_ok=True)
    fd, tmp = tempfile.mkstemp(dir=folder, suffix=".tmp")
    with os.fdopen(fd, "w", encoding="utf-8") as f:
        json.dump(data, f, indent=1)
    os.replace(tmp, GUEST_FILE)


def clean_apps(items):
    """App ids or package names, validated and deduplicated."""
    out = []
    for a in items if isinstance(items, list) else []:
        if not isinstance(a, str):
            continue
        a = a.strip()
        app = apps.BY_ID.get(a.lower())
        pkg = app["package"] if app else a
        if PKG_RE.fullmatch(pkg) and pkg not in out and pkg != "com.android.tv.settings":
            out.append(pkg)
        if len(out) >= MAX_APPS:
            break
    return out


def _of(data, tv_id):
    """What the file says for this TV: its own state, else the one for every TV from an older file."""
    tvs = data.get("tvs")
    mine = tvs.get(tv_id) if isinstance(tvs, dict) else None
    return mine if isinstance(mine, dict) else {k: data[k] for k in ("enabled", "apps", "updated_at") if k in data}


def state(tv_id):
    """This TV's guest mode state: {enabled, apps, updated_at}."""
    d = _of(_read(), tv_id)
    return {
        "enabled": bool(d.get("enabled", False)),
        "apps": clean_apps(d.get("apps")),
        "updated_at": int(d.get("updated_at") or 0),
    }


def set_state(tv_id, enabled=None, guest_apps=None):
    """Update guest mode on one TV without touching any personal profile or config."""
    data = _read()
    d = dict(_of(data, tv_id))
    if enabled is not None:
        if not isinstance(enabled, bool):
            raise ValueError("enabled must be true or false")
        d["enabled"] = enabled
    if guest_apps is not None:
        if not isinstance(guest_apps, list):
            raise ValueError("apps must be a list of app ids or package names")
        d["apps"] = clean_apps(guest_apps)
    d["updated_at"] = int(time.time() * 1000)
    if not isinstance(data.get("tvs"), dict):
        data["tvs"] = {}
    data["tvs"][tv_id] = d
    _write(data)
    return state(tv_id)


def clear():
    """Reset guest mode (used by tests and cleanup)."""
    try:
        os.remove(GUEST_FILE)
    except FileNotFoundError:
        pass
