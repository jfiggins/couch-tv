"""POST /api/background-colour: the photo's colour goes into the Home Assistant text helper named for that TV, and nowhere else."""
import os
import sys
import unittest
from unittest.mock import AsyncMock, patch

from aiohttp.test_utils import AioHTTPTestCase

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "bridge"))
import config  # noqa: E402
import server  # noqa: E402

TV = server.DEFAULT_TV


class Setting(unittest.TestCase):
    def test_only_a_text_helper(self):
        f = config._background_colour
        self.assertEqual(f({"a": "input_text.tv_colour", "b": "light.lamp", "c": "input_text.X y", "d": 3}), {"a": "input_text.tv_colour"})
        self.assertEqual(f(None), {})


class Route(AioHTTPTestCase):
    async def get_application(self):
        return server.make_app()

    async def ask(self, rgb, named=True, settings=True, works=True):
        call = AsyncMock(return_value=works)
        with patch.object(config, "BACKGROUND_COLOUR", {TV: "input_text.tv_colour"} if named else {}), \
                patch.object(server.HA, "settings", lambda: {"base": "http://ha"} if settings else None), patch.object(server.HA, "service", call):
            r = await self.client.post("/api/background-colour", json={"rgb": rgb})
            return r.status, await r.json(), call

    async def test_written(self):
        status, j, call = await self.ask([255, 120, 0])
        self.assertEqual((status, j["result"]), (200, {"ok": True}))
        self.assertEqual(call.await_args.args[1:], ("input_text", "set_value", {"entity_id": "input_text.tv_colour", "value": "255,120,0"}))

    async def test_off(self):
        for kw in ({"named": False}, {"settings": False}):
            _, j, call = await self.ask([1, 2, 3], **kw)
            self.assertEqual(j["result"]["error"], "off")
            call.assert_not_awaited()

    async def test_home_assistant_away(self):
        self.assertEqual((await self.ask([1, 2, 3], works=False))[1]["result"], {"ok": False, "error": "failed"})

    async def test_not_a_colour(self):
        for bad in (None, "red", [1, 2], [1, 2, 256], [1, 2, -1], [1, 2, True], [1.5, 2, 3], ["1", 2, 3]):
            status, _, call = await self.ask(bad)
            self.assertEqual(status, 400, bad)
            call.assert_not_awaited()


if __name__ == "__main__":
    unittest.main()
