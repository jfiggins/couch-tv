"""Notifications over whatever is playing on the TV (home.notifications, docs/CONFIG.md).

  POST /api/notify {"message", "title"?, "seconds"?}   show a card on the TV, over any app
  GET  /api/notify?after=<cursor>&wait=<seconds>       the TV app (Notices.kt) waits here for the next one

Kept apart from say.py on purpose: a message there shows only on the Couch TV home, and the home page
would show these a second time. Nothing is kept on disk. A notice is plain text and is only worth
showing now: one that no TV took within FRESH_S is dropped, so a TV that was off does not show this
morning's laundry when it comes on.
"""
import asyncio
import time

from say import plain

MAX_TITLE = 60
MAX_TEXT = 280
FRESH_S = 20        # a TV that was between two requests still gets it, a TV that was off does not
MAX_WAIT_S = 25
KEEP = 5            # at most this many wait for one TV
CHECK_S = 1.0       # how often a waiting request looks whether its TV is still there
HEARD_S = 10        # the TV asks again at once after each answer; longer silence means it is not listening

_tvs = {}           # tv id -> {"notices": [...], "waiters": set of futures, "heard": monotonic seconds}
_last_id = 0


def _tv(tv):
    return _tvs.setdefault(tv or "default", {"notices": [], "waiters": set(), "heard": None})


def _next_id():
    """Milliseconds, so a TV's cursor still works after the bridge restarts; always going up."""
    global _last_id
    _last_id = max(_last_id + 1, int(time.time() * 1000))
    return _last_id


def _seconds(v):
    if v is None or v == "":
        return 8
    try:
        return max(3, min(60, int(v)))
    except (TypeError, ValueError, OverflowError):
        raise ValueError("seconds must be a whole number from 3 to 60")


def _wake(s):
    for f in list(s["waiters"]):
        if not f.done():
            f.set_result(None)


def send(tv, message, title=None, seconds=None):
    text = plain(message, MAX_TEXT)
    if not text:
        raise ValueError("message is required: the words to show on the TV")
    n = {"id": _next_id(), "title": plain(title, MAX_TITLE), "text": text, "seconds": _seconds(seconds)}
    s = _tv(tv)
    s["notices"] = (s["notices"] + [dict(n, _at=time.monotonic())])[-KEEP:]
    _wake(s)
    return n


def listening(tv):
    """Whether the TV app is waiting for notices now: False when the TV is off or notifications are."""
    s = _tv(tv)
    return bool(s["waiters"]) or (s["heard"] is not None and time.monotonic() - s["heard"] < HEARD_S)


def _fresh(s, after):
    now = time.monotonic()
    s["notices"] = [n for n in s["notices"] if now - n["_at"] < FRESH_S]
    return [{k: v for k, v in n.items() if k != "_at"} for n in s["notices"] if n["id"] > after]


async def wait(tv, after=None, seconds=MAX_WAIT_S, gone=lambda: False):
    """(notices newer than `after`, the next cursor). Without `after` the TV has only just started: it
    gets a cursor at once and nothing old. gone() says the TV hung up (its screen went off), which
    aiohttp does not tell a waiting handler by itself."""
    s = _tv(tv)
    s["heard"] = time.monotonic()
    if after is None:
        return [], _next_id()
    out = _fresh(s, after)
    if not out and seconds > 0:
        f = asyncio.get_running_loop().create_future()
        s["waiters"].add(f)
        end = time.monotonic() + min(seconds, MAX_WAIT_S)
        left = True   # also when the web server cancels this request: then nobody is there either
        try:
            while not f.done() and time.monotonic() < end:
                await asyncio.wait([f], timeout=min(CHECK_S, max(0, end - time.monotonic())))
                if gone():
                    break
            else:
                left = False
        finally:
            s["waiters"].discard(f)
            s["heard"] = None if left else time.monotonic()
        out = _fresh(s, after)
    return out, (out[-1]["id"] if out else after)


def release():
    """Let every waiting TV go (the bridge is stopping)."""
    for s in _tvs.values():
        _wake(s)


def clear():
    release()
    _tvs.clear()
