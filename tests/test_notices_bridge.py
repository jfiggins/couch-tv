"""Notifications over any app (bridge/notices.py, /api/notify): bounded plain words, handed to a waiting
TV at once, never shown late or twice, one TV's never reach another, and the pairing key guards it."""
import asyncio
import os
import sys
import time
import unittest
from unittest.mock import patch
from aiohttp import web
from aiohttp.test_utils import AioHTTPTestCase

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "bridge"))
import config  # noqa: E402
import notices  # noqa: E402
import server  # noqa: E402


class Rules(unittest.TestCase):
    def setUp(self):
        notices.clear()

    def test_bounded_plain_text(self):
        n = notices.send("tv", "The washer\x07   is done" + "x" * 400, "Laundry" * 20, 9999)
        self.assertTrue(n["text"].startswith("The washer is done"))
        self.assertEqual(len(n["text"]), notices.MAX_TEXT)
        self.assertEqual(len(n["title"]), notices.MAX_TITLE)
        self.assertEqual(n["seconds"], 60)
        self.assertEqual(notices.send("tv", "hi")["seconds"], 8)
        self.assertEqual(notices.send("tv", "hi", seconds="12")["seconds"], 12)
        for bad in (("  ", None), (None, None), ("hi", "soon")):
            with self.assertRaises(ValueError):
                notices.send("tv", bad[0], seconds=bad[1])

    def test_ids_always_go_up(self):
        ids = [notices.send("tv", "hi")["id"] for _ in range(20)]
        self.assertEqual(ids, sorted(set(ids)))

    def test_config_switch(self):
        self.assertIs(config._home({"notifications": True}).get("notifications"), True)
        for off in ({}, {"notifications": False}, {"notifications": "yes"}):
            self.assertNotIn("notifications", config._home(off))


class Waiting(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        notices.clear()

    async def test_a_waiting_tv_gets_it_at_once(self):
        _, cur = await notices.wait("tv")
        t = asyncio.create_task(notices.wait("tv", cur, 5))
        await asyncio.sleep(0.05)
        self.assertTrue(notices.listening("tv"))
        start = time.monotonic()
        notices.send("tv", "hello")
        out, cur2 = await t
        self.assertLess(time.monotonic() - start, 1)
        self.assertEqual([n["text"] for n in out], ["hello"])
        self.assertNotIn("_at", out[0])
        self.assertEqual((await notices.wait("tv", cur2, 0))[0], [], "not twice")

    async def test_a_tv_that_just_started_gets_nothing_old(self):
        notices.send("tv", "old")
        out, cur = await notices.wait("tv")
        self.assertEqual(out, [])
        self.assertEqual((await notices.wait("tv", cur, 0))[0], [])

    async def test_sent_between_two_requests_is_kept_but_not_for_long(self):
        _, cur = await notices.wait("tv")
        notices.send("tv", "a")
        notices.send("tv", "b")
        self.assertEqual([n["text"] for n in (await notices.wait("tv", cur, 0))[0]], ["a", "b"])
        with patch.object(notices, "FRESH_S", 0):
            self.assertEqual((await notices.wait("tv", cur, 0))[0], [], "the TV was off: dropped")

    async def test_one_tv_never_gets_anothers(self):
        _, cur = await notices.wait("bedroom")
        notices.send("tv", "living room only")
        self.assertEqual((await notices.wait("bedroom", cur, 0))[0], [])

    async def test_a_tv_that_is_off_is_not_listening(self):
        self.assertFalse(notices.listening("tv"))
        await notices.wait("tv")
        self.assertTrue(notices.listening("tv"))
        notices._tv("tv")["heard"] -= notices.HEARD_S + 1
        self.assertFalse(notices.listening("tv"))

    async def test_stopping_lets_a_waiting_tv_go(self):
        _, cur = await notices.wait("tv")
        t = asyncio.create_task(notices.wait("tv", cur, 20))
        await asyncio.sleep(0.05)
        notices.release()
        self.assertEqual((await asyncio.wait_for(t, 1))[0], [])


class Http(AioHTTPTestCase):
    async def get_application(self):
        notices.clear()
        app = web.Application(middlewares=[server.middleware])
        app.router.add_get("/api/notify", server.h_notify_wait)
        app.router.add_post("/api/notify", server.h_notify)
        return app

    async def test_send_and_wait(self):
        with patch.object(config, "PAIRING_KEY", ""):
            j = await (await self.client.post("/api/notify", json={"message": "x"})).json()
            self.assertFalse(j["listening"])
            cur = (await (await self.client.get("/api/notify")).json())["cursor"]
            t = asyncio.create_task(self.client.get(f"/api/notify?after={cur}&wait=5"))
            await asyncio.sleep(0.1)
            j = await (await self.client.post("/api/notify", json={"title": "Laundry", "message": "Done", "seconds": 10})).json()
            self.assertTrue(j["listening"])
            j = await (await t).json()
            self.assertEqual(j["notices"][0]["title"], "Laundry")
            self.assertEqual(j["notices"][0]["text"], "Done")
            self.assertEqual(j["cursor"], j["notices"][0]["id"])
            for bad in ("after=x", "after=1&wait=x"):
                self.assertEqual((await self.client.get("/api/notify?" + bad)).status, 400)
            self.assertEqual((await self.client.post("/api/notify", json={"title": "no words"})).status, 400)

    async def test_a_tv_that_hangs_up_is_not_listening(self):
        with patch.object(config, "PAIRING_KEY", ""), patch.object(notices, "CHECK_S", 0.05):
            cur = (await (await self.client.get("/api/notify")).json())["cursor"]
            host, port = self.server.host, self.server.port
            _, w = await asyncio.open_connection(host, port)
            w.write(f"GET /api/notify?after={cur}&wait=20 HTTP/1.1\r\nHost: {host}:{port}\r\n\r\n".encode())
            await asyncio.sleep(0.2)
            self.assertTrue(notices.listening(server.DEFAULT_TV))
            w.close()   # the screen went off: the app drops the connection
            await asyncio.sleep(0.4)
            self.assertFalse(notices.listening(server.DEFAULT_TV))

    async def test_pairing_key_guards_both(self):
        with patch.object(config, "PAIRING_KEY", "secretkey1234"):
            self.assertEqual((await self.client.post("/api/notify", json={"message": "hi"})).status, 401)
            self.assertEqual((await self.client.get("/api/notify")).status, 401)
            h = {"Authorization": "Bearer secretkey1234"}
            self.assertEqual((await self.client.post("/api/notify", json={"message": "hi"}, headers=h)).status, 200)


if __name__ == "__main__":
    unittest.main()
