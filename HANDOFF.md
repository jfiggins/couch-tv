# Handoff: where this fork stands

Written 2026-12-31, after commit `bb1d2c5f` on branch `my-tv`.

This is a personal fork of [Seagey/couch-tv](https://github.com/Seagey/couch-tv) for one Google TV. It adds a
layout designer, puts everything into one phone app, and changes a few tiles. `AGENTS.md` and `CLAUDE.md` come
from the original project and are about setting up a new TV. For work on this fork, start here.

**This repo is public.** Keep addresses, web names, locations, passwords, tokens and saved layouts out of files
and commit messages. They live in ignored files on the server (listed below) and in the owner's private notes.

## Status

Everything below is committed, pushed and running on the owner's server and TV.

| | |
|---|---|
| Based on | couch-tv 0.13.49 (`fb33ce7d`), merged in `1b5d9e60` |
| Original project since then | 2 commits, one fix in `tv-home/web/design.js` (card alignment and the Keep watching row). Not merged yet |
| App on the TV | the official release, 0.13.46. We don't build our own |
| Bridge | Docker (`examples/docker/compose.yaml`), container `couch-tv`, port 5400, host network |

## What this fork adds

| Part | Files |
|---|---|
| **Designer**: drag and drop layouts, Send to TV, saved layouts. It is the Design tab of the phone app, and `/designer/` by itself | `designer/`, `designer/bridge_routes.py`, `remote/src/App.jsx`, `gestures.js`, `styles.css` |
| **More than one TV in the designer**: a picker (only with two or more TVs), a layout for each, copy from another TV. It opens on the TV picked in the remote, shows a layout changed somewhere else by itself, and asks before Send replaces a newer one | `designer/designer.js`, `designer/bridge_routes.py`, `tests/test_designer_tvs.py` |
| **Live updates**: the TV asks every 4 s which layout it should show, and reloads when it changes | `tv-home/web/own/live.js` |
| **My teams tile**, with each team's logo from ESPN (its letters when a logo can't be read). No heading unless the layout gives the tile a title. A slim one (under 480 wide) has a layout of its own, `drawTall`: full rows spread down the card. With less height, teams out of season take two lines, then the last results go | `tv-home/web/own/myteams.js`, `designer/teams.js`, `tests/test_myteams_tall_browser.mjs` |
| **Home Assistant from the phone page**: the TV uses the bridge's setup when the app has none of its own | `tv-home/web/smarthome.js` |
| **Now playing tile**: options `idle: "hide"` and `from: "spotify"`, no progress bar when the length is unknown, a music note when there is no cover | `tv-home/web/widgets.js`, `design.js` |
| **Full player**: its buttons reach the music app, and it redraws when the song changes | `mediaKey` in `design.js`, `CouchDetail.song` in `widget-detail.js` |
| **Guard for web names**: opened through a reverse proxy, the bridge shows only the app shell until the password is typed | `designer/away.py` |
| **Guest mode for one TV**: a switch in the phone app's TV sheet, for the TV picked there. It also hides the private and smart home tiles of a layout, and the TV follows within about 4 s. Before this it was one switch for every TV, with no button. A lights and switches tile that names its own devices (`switches`) stays, and shows only those: a guest's own light and fan. So does a sensor tile that names its own (`reading`), for the room's temperature, and a thermostat tile that does (`entity`) | `bridge/guest.py`, `GUEST_HIDES` in `design.js`, `own/live.js`, `Sheets.jsx`, `tests/test_guest_own_controls_browser.mjs` |
| **Fan speeds**: OK on a lights and switches tile shows a fan's speeds under the switches, and the tile says the speed it is on. Only through the bridge: the TV app's own Home Assistant link (`HaReadings.kt`) still only turns a fan on and off. Used on a real fan | `control` and `answer` in `smarthome.py`, `speedRow` in `widget-detail.js`, `tests/test_fan_speed_browser.mjs` |
| **The remote starts on an app**: after a page load it was on the whole dock, because the page is still hidden for its fade in when the start is worked out. Down from a tile above then went back to the whole dock too. Down also goes to the app right below the tile, not the last one used, and Up to the tile over the app you are on | `stops` and `step` in `NAV`, `design.js`, `tests/test_design_focus.js`, `tests/test_dock_start_browser.mjs` |
| **Long Home Assistant names in a layout**: a name of 32 letters or more was taken for a key and silently dropped, so its tile did not show. Now checked word by word | `haId` in `design.js`, `tests/test_design_ha_names.js` |
| **Sleep timer tile**: the phone remote's choices on the TV, with the time left. It is the same timer as the phone's, so each follows the other | `tv-home/web/own/sleeptimer.js`, `applySleep` in `app.js`, `CouchDetail.define` in `widget-detail.js`, `own/live.js` |
| **A background that changes through the day**: a collection of photos each for morning (6 AM), daytime (10 AM), afternoon (2 PM), evening (5 PM), night (8 PM) and overnight (12:01 AM), by the TV's own clock. One photo of the collection shows each day: a shuffled order, so all of them come by, none two days running, the same one on every TV. Photos of your own are files in `tv-home/web/backgrounds/mine/` (not in git), so a layout only names them. To offer the five in `extra-scenes/` too, copy their `.jpg` files there | `background.times`, `TIMES`, `ofDay` and `turn` in `design.js`, `screenProps` in `designer.js` (its hours are words only: change them with `TIMES`), `photo` in `bridge_routes.py`, `tests/test_day_background_browser.mjs` |
| **Lights that follow the background**: the main colour of the home's photo goes into a Home Assistant text helper, and an automation there sets the lights. Set per TV with `background_colour` in `config.json` (docs/CONFIG.md). Only while the home is on screen, so an app in front never changes them, and neither does the screensaver: a photo that changes behind it reaches the lights once the home is back (Send to TV waits for that too). Working on the Living room TCL since 2027-01-01 | `own/bgcolour.js`, `photo` in `design.js`, `h_background_colour` in `server.py`, `tests/test_background_colour.js`, `tests/test_background_colour_bridge.py` |
| **Notifications over any app**: a card with a title and text, sent to `/api/notify` (docs/CONFIG.md). Needs `home.notifications` and **our own build of the TV app**: the official one does not have it, and is signed with another key, so the first install of ours means uninstalling it. Build with `COUCHTV_KEYSTORE` naming the owner's keystore (not in git; losing it means uninstalling again) and `-PupdateRepo=`, or the TV offers official updates that cannot install. Android hides the card over its own Settings. The Home button watch has to be on: without it an Android 15 emulator cut the app off from the network behind another app, even as the home. Not tried on a TV yet | `bridge/notices.py`, `Notices.kt`, `tv-home/tools/apply.sh`, `tests/test_notices_bridge.py`, `NoticesTest.kt` |
| **A camera tile that is only there while someone is**: option `when` on a Camera tile names a Home Assistant on/off sensor (Frigate's person one). The tile shows within about 3 s of it going on, stays 30 s after it goes off, and asks for no pictures while it is away. The designer keeps the option and always shows the tile, but has no field for it yet: it is set in the layout file | `OPT.when` in `design.js`, `quiet` in `widgets.js`, `data-ha-when` in `smarthome.js`, `seen` in `bridge/smarthome.py`, `tests/test_camera_when_browser.mjs` |
| **A screensaver of our own**: the time, date, weather and Spotify song, dim, over the home's photo for that hour. Opt in with `COUCH_SAVER=1` on `apply.sh`, and it needs **our own build of the TV app**. The page is served by the bridge, so its look changes with no new app. Testing on an emulator with a short screen timeout: after two wake-ups Android holds the screen on for 10 minutes by itself (`UndimDetectorWakeLock`), which looks like a broken screensaver: `device_config put attention_manager_service keep_screen_on_enabled false` and restart it. On all three TVs since 2027-01-01; seen running with the song on the Living room TCL. The words stay in the top left: the owner does not want them to move | `Saver.kt`, `own/saver.html`, `background` in `design.js`, `tests/test_saver_browser.mjs`, `SaverTest.kt` |
| Small ones: US dates, frosted tile limit 7 instead of 6, the default TV gets its own layout | `i18n.js`, `design.js`, `bridge/config.py` |

To see the whole difference: `git diff fb33ce7d my-tv`.

## Files that are not in git

A fresh clone needs these on the server. All are ignored.

- `config.json`: the bridge's settings and password. This fork also reads:
  - `tv_designs`: `{"<tv id>": "<path to a layout file>"}`. Optional: a TV not named here keeps its layout in
    `designer/layouts/tv-<id>.json`.
  - `bridge.away_hosts`: a list of web names the guard may let in. Don't put them in `fallback_hosts`: that skips
    the safety net that keeps the name refused if `away.py` fails to load.
- `bridge/private_routes.py`: loads our routes. Its contents are in the comment at the top of `designer/bridge_routes.py`.
- `bridge/data/`: saved layouts and the Home Assistant sign-in.
- `designer/layouts/`: the layout each TV is showing.
- `remote/dist/`: the built phone app.

## Working on it

- **The owner's PC has a partial, shallow, sparse clone.** `bridge/`, `tests/`, `scripts/` and `docs/` are not on
  disk there. Read them with `git show HEAD:<path>`, or bring them in with `git sparse-checkout add`.
- **Merge the original project on the PC, not on the server.** The server's clone is too shallow to merge.
- **After changing the server's files:**
  - `tv-home/web/`: nothing to restart. The TV shows it when its page reloads, which Send to TV does.
  - Python: `docker restart couch-tv`
  - `remote/src/`: `docker exec -w /app/remote couch-tv npm run build`
- **Ask the owner before each push and before changing the TV.**
- **To prove a player button works, read `/api/spotify/now_playing`.** The icon on screen flips by itself.

## Tests

The original project's JS tests, last run in full on `f4fea213`: 150 pass, 105 skipped, 8 fail.

- 5 fail because of this fork's choices: US dates and the My teams tile.
- 3 fail in the original too.
- `test_design_widgets.js` is one of the 8. It also stops at the frosted limit of 7, which is on purpose.

In the Python tests, the only failures left also fail in the original, such as `test_matter_bridge`.
`test_philips` and `test_phone_page_bridge` pass but need 1 to 2 minutes each on a Raspberry Pi.

`tests/test_designer_tvs.py` covers layouts for more than one TV on the bridge. This fork's other checks (live updates, Home Assistant, now playing, designer routes, the guard) all passed, but they
were throwaway scripts and **are not in this repo**.

## Not checked yet

- The Sleep timer tile on a real TV. It was only checked with made-up TVs and a browser on a PC.
- Two real TVs in the designer. It was only checked with made-up TVs and a browser on a PC.
- Next, previous and volume in the full player, on the real TV.
- The full player redrawing when the song changes, and the music note, on the real TV.
- The now playing tile hiding itself, on the real TV. It was only seen in a browser on a PC.
- The guard from outside the home network, and installing the phone app from a web name.

## Known limits

- Spotify on this TV never says how long a song is, so there is no progress bar.
- The bridge keeps showing a paused song for 10 minutes.
- Now playing follows the TV's own Spotify. Music on a phone would need the Spotify login in `bridge/spotify_now.py`.

## Good next steps

1. Go through "Not checked yet".
2. Merge the 2 new commits from the original project.
3. Turn the throwaway checks into tests in this repo, the guard's first.
