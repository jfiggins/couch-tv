"""My designer with more than one TV (designer/bridge_routes.py): each TV has a layout of its own, a TV that config.json
has no "tv_designs" entry for can be sent one too, and it is still there after the bridge restarts."""
import json
import os
import sys
import tempfile
import unittest
from types import SimpleNamespace
from unittest.mock import patch

os.environ.setdefault("COUCH_DATA", tempfile.mkdtemp(prefix="couchtv-designer-"))
ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..")
sys.path.insert(0, os.path.join(ROOT, "bridge"))
sys.path.append(ROOT)
from aiohttp import web  # noqa: E402
from aiohttp.test_utils import AioHTTPTestCase, TestClient, TestServer  # noqa: E402
import config  # noqa: E402
import server  # noqa: E402
from designer import bridge_routes  # noqa: E402


def layout(kind):
    return {"v": 1, "objects": [{"id": kind + "1", "type": "widget", "kind": kind, "x": 100, "y": 100, "w": 560, "h": 200}]}


class DesignerTvs(AioHTTPTestCase):
    def bridge_app(self):
        app = web.Application(middlewares=[server.middleware])
        bridge_routes.register(app, server)
        return app

    async def get_application(self):
        d = tempfile.mkdtemp()
        self.lounge, self.on_tv = os.path.join(d, "lounge.json"), os.path.join(d, "layouts")
        # off, so a send does not wait for a TV to answer; the bedroom is at this computer's own address
        tvs = {"lounge": SimpleNamespace(name="Lounge", ip="192.0.2.1", fallback_ip="192.0.2.1", is_on=False, state={"sleep": {"ends": None, "handle": None}}),
               "bedroom": SimpleNamespace(name="Bedroom", ip="127.0.0.1", fallback_ip="127.0.0.1", is_on=False, state={"sleep": {"ends": None, "handle": None}})}
        for p in (patch.object(server, "TVS", tvs), patch.object(server, "DEFAULT_TV", "lounge"), patch.object(config, "DEFAULT_TV", "lounge"),
                  patch.object(config, "PAIRING_KEY", ""), patch.object(config, "TV_DESIGNS", {}), patch.dict(config.CONFIG, tv_designs={"lounge": self.lounge}),
                  patch.object(bridge_routes, "ON_TV", self.on_tv), patch.object(bridge_routes, "SAVED", os.path.join(d, "saved"))):
            p.start()
            self.addCleanup(p.stop)
        return self.bridge_app()

    async def put(self, kind, q="", code=200):
        r = await self.client.put("/api/own/design" + q, data=json.dumps(layout(kind)))
        self.assertEqual(r.status, code, await r.text())
        return await r.json()

    async def kind(self, q="", client=None):
        d = (await (await (client or self.client).get("/api/own/design" + q)).json())["design"]
        return d and d["objects"][0]["kind"]

    async def test_own_photos_and_one_for_each_time_of_day(self):
        folder = tempfile.mkdtemp()
        with patch.object(server, "LAUNCHER_DIR", folder):
            jpeg = b"\xff\xd8\xff\xe0 a picture \xff\xd9"
            r = await self.client.put("/api/own/photos", data=jpeg)
            self.assertEqual(r.status, 200, await r.text())
            name = (await r.json())["photo"]
            self.assertRegex(name, r"^backgrounds/mine/photo-[0-9a-f]{16}\.jpg$")
            with open(os.path.join(folder, *name.split("/")), "rb") as f:
                self.assertEqual(f.read(), jpeg)
            await self.client.put("/api/own/photos", data=jpeg)    # the same one again is not a second file
            self.assertEqual((await (await self.client.get("/api/own/layouts")).json())["photos"], [name])
            self.assertEqual((await self.client.put("/api/own/photos", data=b"<svg onload=x>")).status, 400)
            self.assertEqual((await self.client.put("/api/own/photos", data=b"\xff\xd8\xff" + b"0" * bridge_routes.MAX)).status, 413)
        background = {"image": name, "times": {"dawn": "backgrounds/scene-dawn.jpg", "night": [name, "backgrounds/scene-night.jpg"]}}
        r = await self.client.put("/api/own/design?tv=bedroom", data=json.dumps({**layout("clock"), "background": background}))
        self.assertEqual(r.status, 200, await r.text())
        self.assertEqual((await (await self.client.get("/api/own/design?tv=bedroom")).json())["design"]["background"], background)

    async def test_the_sleep_timer_tells_only_that_tv_and_never_when(self):
        async def mark(tv):
            text = await (await self.client.get("/own/design?tv=" + tv)).text()
            self.assertNotIn("2099", text)
            return json.loads(text)["sleep"]
        lounge, bedroom = await mark("lounge"), await mark("bedroom")
        server.TVS["bedroom"].state["sleep"]["ends"] = "2099-01-01T22:30:00-05:00"
        self.assertEqual(await mark("lounge"), lounge)
        changed = await mark("bedroom")
        self.assertNotEqual(changed, bedroom)
        self.assertEqual(await mark("bedroom"), changed)

    async def test_guest_mode_tells_only_that_tv(self):
        with patch.object(server.guest, "GUEST_FILE", os.path.join(tempfile.mkdtemp(), "guest-mode.json")):
            async def stamp(tv):
                return (await (await self.client.get("/own/design?tv=" + tv)).json())["guest"]
            self.assertEqual([await stamp("lounge"), await stamp("bedroom")], ["0", "0"])
            server.guest.set_state("bedroom", enabled=True)
            self.assertEqual(await stamp("lounge"), "0")
            self.assertNotEqual(await stamp("bedroom"), "0")

    async def test_each_tv_keeps_its_own(self):
        await self.put("clock")
        self.assertEqual(await self.kind(), "clock")
        self.assertIsNone(await self.kind("?tv=bedroom"))
        await self.put("weather", "?tv=bedroom")
        self.assertEqual([await self.kind("?tv=lounge"), await self.kind("?tv=bedroom")], ["clock", "weather"])
        # what the TVs themselves ask: two different layouts, and the default one with no ?tv=
        sent = [(await (await self.client.get("/own/design" + q)).json())["sent"] for q in ("", "?tv=lounge", "?tv=bedroom")]
        self.assertEqual(sent[0], sent[1])
        self.assertNotEqual(sent[1], sent[2])
        self.assertEqual([config.public(t)["design"]["objects"][0]["kind"] for t in (None, "lounge", "bedroom")], ["clock", "clock", "weather"])

    async def test_no_entry_needed_and_kept_after_a_restart(self):
        await self.put("weather", "?tv=bedroom")
        self.assertEqual(os.listdir(self.on_tv), ["tv-bedroom.json"])
        self.assertFalse(os.path.exists(self.lounge))
        config.TV_DESIGNS.clear()
        async with TestClient(TestServer(self.bridge_app())) as again:
            self.assertEqual(await self.kind("?tv=bedroom", again), "weather")
            self.assertIsNone(await self.kind("", again))

    async def test_a_newer_layout_is_told_and_never_overwritten_unasked(self):
        async def get(q=""):
            return await (await self.client.get("/api/own/design?tv=bedroom" + q)).json()
        self.assertEqual((await get())["sent"], "")
        first = (await self.put("weather", "?tv=bedroom&base="))["sent"]
        self.assertEqual(await get("&have=" + first), {"ok": True, "sent": first})
        with patch.object(bridge_routes.time, "time", lambda: 4e9):
            newer = (await self.put("clock", "?tv=bedroom&base=" + first))["sent"]
        self.assertNotEqual(newer, first)
        self.assertIn("design", await get("&have=" + first))
        await self.put("date", "?tv=bedroom&base=" + first, 412)
        self.assertEqual((await get())["design"]["objects"][0]["kind"], "clock")
        await self.put("date", "?tv=bedroom")    # asked, and said yes
        self.assertEqual(await self.kind("?tv=bedroom"), "date")

    async def test_the_list_of_tvs(self):
        await self.put("weather", "?tv=bedroom")
        d = await (await self.client.get("/api/own/layouts")).json()
        self.assertEqual(d["default_tv"], "lounge")
        self.assertEqual(d["tvs"], [{"id": "lounge", "name": "Lounge", "has": False}, {"id": "bedroom", "name": "Bedroom", "has": True}])

    async def test_refused(self):
        await self.put("clock", "?tv=../kitchen", 400)    # not a TV, so never a file name
        with patch.dict(config.CONFIG, tv_designs={"bedroom": layout("clock")}):
            async with TestClient(TestServer(self.bridge_app())) as c:
                r = await c.put("/api/own/design?tv=bedroom", data=json.dumps(layout("clock")))
                self.assertEqual(r.status, 409)    # written inside config.json: never overwritten

    async def test_apps_changed_with_the_remote_stay_with_their_tv(self):
        for q in ("", "?tv=bedroom"):
            await self.put("dock", q)
        q = {"have": "1", "apps": json.dumps({"dock1|dock": ["netflix"]})}
        await self.client.get("/own/design", params={**q, "tv": "bedroom"})
        await self.client.get("/own/design", params={**q, "tv": "lounge"})    # not from the lounge TV's address: ignored
        got = [(await (await self.client.get("/api/own/design?tv=" + t)).json())["design"]["objects"][0].get("opts", {}).get("apps") for t in ("bedroom", "lounge")]
        self.assertEqual(got, [["netflix"], None])


if __name__ == "__main__":
    unittest.main()
