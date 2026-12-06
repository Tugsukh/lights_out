# Lights Out — LAN hide & seek

A 3D first-person hide-and-seek game for 2–8 players on the same local network.
One player is the seeker, a monster that hunts by the light of its own eyes.
Everyone else hides (in lockers, under bleachers, in crawl ducts), does science
tasks at glowing stations and tries to escape through their own exit. Everything runs on one PC on your
network; no internet connection is needed while playing.

## Install

You need [Node.js](https://nodejs.org) 18 or newer on the PC that hosts the game.

```powershell
npm install
```

That downloads the three dependencies (Express, Socket.io, Three.js) once.
After that the game works offline.

## Start

```powershell
npm start
```

The server prints its addresses, for example:

```
  On this PC : http://localhost:3000
  On the LAN : other players open one of these in their browser
               http://192.168.1.23:3000
```

- The host opens the `localhost` address; everyone else opens the LAN address in
  Chrome, Edge or Firefox.
- If port 3000 is taken, the server picks the next free port and says so. Share
  the address it prints. To force a port, set `PORT` (PowerShell: `$env:PORT=4000; npm start`).
- Stop the server with Ctrl+C.

### Firewall

The first time you start it, Windows may ask whether Node.js may use the network.
Allow it on **private** networks, or the other PCs cannot connect. If you clicked
"Cancel", open *Windows Security → Firewall → Allow an app through firewall* and
tick Node.js for private networks. On macOS/Linux allow incoming connections on
the game port.

## Play online (host it on Render)

The game needs a running Node.js server (GitHub Pages only serves static files, so it
cannot host it). Render can run it for free, built straight from this repo:

[![Deploy to Render](https://render.com/images/deploy-to-render-button.svg)](https://render.com/deploy?repo=https://github.com/Tugsukh/lights_out)

1. Press the button, sign in to Render with your GitHub account and confirm. Render reads
   `render.yaml` (free web service, `npm ci --omit=dev`, `npm start`).
2. After the first build (a few minutes) you get an address like
   `https://lights-out-xxxx.onrender.com`. Send it to your friends: everyone opens it in
   their browser, from anywhere.
3. Every `git push` to `main` redeploys the game automatically, if Render's GitHub app has
   access to the repo (GitHub → Settings → Applications → Render). If not, use
   **Manual Deploy → Deploy latest commit** on the service's Render page.

The public game runs at **https://lights-out-sg.onrender.com** (Render's Singapore region,
the closest to Mongolia and East Asia).

Good to know:

- The free plan sleeps after about 15 minutes without players. The first visit after that
  takes about a minute to wake it up; then it plays normally.
- Everyone with the address can join (there are no passwords). One round runs at a time
  on one server, the same as on a LAN.
- The region is set in `render.yaml` (`region: singapore`). Pick one close to your players;
  the farther away, the more lag.


1. The game opens on a **start menu inside the school's entrance hall**, seen through a security
   camera. Now and then the power cuts out, or the monster stalks past the far doorway. Point at a word in the
   room and click: **Play** (reception desk), **How to play** (notice board), **Settings** (fuse box)
   or **Credits** (planter). Under Play, type a name and pick a colour. The first player in is the **host**.
2. Players press **I'm ready**. The host sets the round options and presses **Start round**.
   The host plus everyone who is ready plays; others watch and join the next round.
3. **Hiding phase:** the seeker's screen is black with a countdown and the seeker cannot move.
   Hiders run and hide.
4. **Seeking phase:** the seeker is a tall, starved monster with burning eyes; its light beam comes
   out of its eyes (others see it). It growls now and then, and its heavy steps carry. Clicking tags a
   hider who is within about 1.5 m, in front of the seeker and in plain sight; the server checks all of it.
   Being caught is a jumpscare: the monster's face lunges into the camera with a scream (Settings →
   Sound → **Jumpscare** off makes it a short glitch and a growl). Caught hiders become spectators and can switch between the remaining players.
   - **Lockers and wardrobes:** a hider presses **E** at a locker (corridors, gym, labs) or a
     wardrobe (upstairs) to step inside and peek out through the slits, for as long as they like.
     A plain click cannot catch them, but the seeker can press **E** to yank a door open: whoever
     is inside is caught. Empty: "Empty."
   - **Power cuts:** about 30 s into the seeking and then roughly every 70 s, the power fails in
     one wing (west wing, the old building in the middle, or the east wing): its lamps flicker and
     die for 25 s. Each wing has a fuse box (cafeteria, entrance hall, gym; a red blinking lamp
     shows which one is dead). A hider who stands at it and presses **E** brings the power back
     after 4 s, but the clanking can be heard across the building, and walking off cancels it.
   - **Crawl spaces:** low ducts and holes (cloakroom ↔ chemical store, restroom stall ↔ gym,
     under the bleachers) fit a crouching player. Everyone can use them, but the monster crawls
     on all fours and is much slower there.
5. Hiders press **E** at glowing stations to do tasks. While a task window is open you cannot
   move or look around; **Esc** cancels it. Finished stations go dim (for you).
6. Each hider gets **one random exit** at the start of the round (shown in the HUD): the library
   door (west), the loading dock (south) or the gym fire exit (south). After enough tasks your
   exit unlocks for you (its light turns green); the other exits stay shut for you. Walk through
   it to escape.
7. **Hiders win** if at least half of them (rounded up) escape before time runs out.
   **The seeker wins** if that becomes impossible or the time runs out.
8. The end screen shows who escaped, who was caught by whom, and when. The host can press
   **Play again** (the seeker role moves to the next player) or **Back to lobby**.

### Controls

| Key | Action |
| --- | --- |
| W A S D | move |
| Mouse | look (click the game to capture the mouse) |
| Shift | sprint (uses the stamina bar) |
| C (or Ctrl) | crouch: slower, quieter, fits under desks, tables and into crawl spaces |
| E | use a station, hide in / step out of a locker (hider); search a locker (seeker); next player (spectator) |
| Q | previous player (spectator) |
| Left click | catch (seeker) |
| Esc | free the mouse / lobby menu / cancel a task |
| M | sound on / off |

Use **C** to crouch: Ctrl+W closes the browser tab and a web page cannot stop that.

The button with four corners (bottom right on menus and in the lobby) switches full screen on and off
(F11 also works on a computer).

### On a phone or tablet

Open the same address in the phone's browser (Chrome on Android works best) and hold the phone
sideways. Touch controls switch on by themselves:

| Touch | Action |
| --- | --- |
| Left half of the screen | joystick under your thumb; push it all the way out to sprint |
| Right half of the screen | drag to look around |
| USE (it names the action: HIDE, OUT, OPEN, FIX) | stations, lockers, fuse boxes; next player when watching |
| CATCH | catch (seeker) |
| CROUCH | crouch on / off |
| ◀ | previous player (watching) |
| Pause button (top left) | stop playing and bring back the lobby (like Esc) |
| Corner-brackets button (next to pause) | full screen on / off |

On Android the game goes full screen. iPhones keep the browser bar (Safari does not allow full screen
for pages); older iPhones may play the code-made sounds instead of the music files. Graphics start on
Medium on phones (sharp, no shadows) and drop to Low by themselves if needed. The camera look is off in
game on phones by default (it costs a whole extra pass); switch it on in Settings → Graphics. Add `?touch=1` (or `?touch=0`) to the
address to force the touch controls on (or off), e.g. on a touch-screen laptop.

Hiders hear a heartbeat (and the screen edges pulse red) when the seeker is within about 8 m.
Footsteps are positional (wooden in the gym and upstairs); crouching is almost silent, sprinting is
loud. Sounds behind walls are muffled. A quiet ambience track plays all the time; the **chase music**
starts when the monster can see you (close by, facing you, nothing in between) and fades a few seconds
after you break its line of sight. The seeker hears it while a hider is in view. Name tags of hiders
are hidden from the seeker.

### Personal settings (start menu → Settings)

Mouse sensitivity, raw mouse input, volume, music volume, the jumpscare, graphics quality and an
FPS counter. They are saved
in your browser and only affect your screen.

- **Graphics: Auto** (default) starts on High and steps down by itself if the picture stays
  choppy for a few seconds. **Low** = no shadows, fewer pixels and fewer lamps lit at once, for
  laptops with integrated graphics. Only the lamps nearest to you are lit (4 / 6 / 8 by level).
- **Raw mouse input** skips the operating system's mouse acceleration (more direct aiming).
- **Camera look**: VHS tape (default), Thermal or Night vision. It covers the start menu and the
  game (lens warp, colour grade, scanlines, grain; a little softer and brighter while playing, and the
  picture tears when the monster is close). **Camera look in game** turns it off for a plain picture
  or a few more frames per second. To try a look without saving it, add `?look=nightvision` (or
  `?look=vhs`, `?look=thermal`) to the address.
- **F3** shows frames per second, the slowest frame, ping and the current graphics level.

### Round settings (host, in the lobby)

| Setting | Default | Range |
| --- | --- | --- |
| Round length (includes the hiding time) | 5:00 | 1:00 – 15:00 |
| Hiding time | 30 s | 5 – 120 s |
| Tasks needed to escape | Auto | Auto, or 1 – 10. Auto scales with the hiders: 1 → 3, 2–3 → 4, 4–5 → 5, 6–7 → 6 |
| Seeker | random | random, or chosen by the host |

## The task types

Each round every station gets a random science task (each type appears at least once):

- **Titration**: add acid drop by drop until the flask matches the target colour. One drop too many starts over.
- **Light the bulb**: put one or two resistors in the circuit so the current is exactly right (R = U ÷ I).
- **Laser mirrors**: flip mirrors to bounce the laser into the sensor.
- **Microscope**: turn the focus knob until the slide is sharp, then say what you see (plant cell, animal cell, bacterium).
- **DNA pairing**: complete the second strand (A–T, C–G). A wrong base gives a new strand.
- **Element lock**: a note pinned up in another room names three elements; enter their atomic numbers (the periodic table is shown).
- **Boiler pressure**: open the right valves to put the gauge needle in the green band.
- **Match the wave**: set the frequency and amplitude on the oscilloscope to match the target wave.

## The map

Three levels of a school:

- **Ground floor:** entrance hall, library, classrooms, cafeteria, restroom, cloakroom and, in the
  east wing, the chemistry lab (with a chemical store), the physics lab and a tall gym with
  bleachers, a stage with curtains (you can walk through them, nobody sees through) and an
  equipment room.
- **Upstairs:** bedrooms with wardrobes.
- **Tunnel:** a service tunnel under the school, reached by the boiler-room stairs and the gym's
  equipment-room stairs.

## Project structure

```
server/
  index.js        entry point (npm start): port choice, prints the LAN address
  server.js       Express static files + Socket.io wiring
  game.js         authoritative game state: lobby, rounds, catching, lockers, exits, tasks, win checks
  movement.js     validation of player movement (basic anti-cheat)
  tasks/          one file per task type + index.js (registry)
client/
  index.html, style.css
  main.js         start-up and error screens
  game.js         client orchestrator: prediction, camera, HUD, overlays, spectator, sound triggers
  net.js          Socket.io connection and server-clock estimate
  input.js        keyboard / mouse
  menu.js         the 3D start menu (words on objects in the hall, camera flights)
  feed.js         camera shader of the menu and the game (lens warp, colour grade, glitches)
  cctv.js         the security-camera text on top of it (camera name, REC, date)
  settings.js     personal settings saved in the browser
  world.js        builds the Three.js scene from shared/map.js
  materials.js, textures.js   procedural materials (no image files)
  figures.js      the jointed bodies: makeHuman (hiders), makeMonster (seeker), walk/crawl poses
  avatars.js      other players (figures, name tags, interpolation)
  flashlight.js   the seeker's eye light and its visible beam
  stations.js     task stations, element notes, the exit doors, locker and wardrobe doors
  taskui.js       the task window; loads client/tasks/*
  tasks/          one file per task type (the client half)
  audio.js        Web Audio: sound files, music + chase crossfade, positional sound, synthesised UI sounds
  audio/          the sound files (OGG, CC0, see audio/CREDITS.md)
  power.js        power cuts on the client: lamp flicker per wing, fuse box lamps and sounds
  jumpscare.js    the catch jumpscare (the monster's face in front of the camera)
  touch.js        phone / tablet controls: joystick, drag to look, on-screen buttons
  hud.js, screens.js   HUD and menus
shared/
  config.js       ALL tunable constants (speeds, distances, timers, rates, lighting)
  physics.js      movement, AABB collision, stamina, raycasts — used by client and server
  map.js          the map as data: boxes, lights, stations, exits, lockers, spawn, note spots
  elements.js     the chemical elements used by the element lock
test/             node --test suites (npm test)
```

### How it works, briefly

- The server is authoritative. Clients send requests (move, catch, open a task, answer);
  the server validates them and broadcasts the result.
- Snapshots go out 20 times a second. Remote players are drawn 100 ms in the past and
  interpolated between snapshots, so movement looks smooth.
- Your own movement is predicted locally with `shared/physics.js` (the same code the server
  uses) and reported 20 times a second. The server checks speed, walls and vertical movement
  and sends a correction if something is off.
- Catches, task answers, unlocking and escaping are decided on the server only.

## Adding a task type

1. **Server:** create `server/tasks/mytask.js`:

   ```js
   export default {
     id: 'mytask',
     title: 'My task',
     // needsNote: true,   // optional: the round pins a note for this station in another room
     create({ rng, note }) { return { /* puzzle state, including the solution */ }; },
     view(state) { return { /* what the player may see, never the solution */ }; },
     answer(state, input) {
       // check one answer; update state
       return { status: 'ok' | 'wrong' | 'done', feedback: 'text', view: this.view(state), penaltyMs: 0 };
     },
   };
   ```

   Import it in `server/tasks/index.js` and add it to `TASK_TYPES`.
2. **Client:** create `client/tasks/mytask.js`:

   ```js
   import { h } from '../taskui.js';
   export default {
     id: 'mytask',
     instructions: 'One line telling the player what to do.',
     mount(body, view, api) {
       // draw into body; call api.send(answer) when the player answers
       return { update(view, result) { /* redraw after the server replied */ }, destroy() {} };
     },
   };
   ```

   Import it in `client/taskui.js` and add it to `MODULES`. Styles go in `client/style.css`.
3. Add a solver for it in `test/round.test.js` and run `npm test` (the round test solves
   every task type through the server).

With `needsNote: true`, `assignStations` in `server/game.js` creates the note (see the
element lock): it is drawn in the 3D world and passed to `create` as `note`.

## Tweaking

Everything adjustable is in `shared/config.js`, for example:

- `player.walkSpeed`, `sprintSpeed`, `crouchSpeed`, `stamina.*`: movement
- `catch.distance`, `catch.halfAngleDeg`, `catch.cooldownMs`: how easy catching is
- `tasks.useDistance`, `tasks.allowDuringHiding`; `autoTasksNeeded()` for the Auto task count
- `player.seekerCrouchFactor`: how slowly the monster crawls (0.55 = 55 % of the hiders' crouch speed)
- `hide.useDistance`, `hide.searchCooldownMs`: lockers and wardrobes
- `audio.heartbeatDistance`, footstep loudness per stance, `audio.chaseDistance` / `chaseHoldSec`
- `power.*`: when the power cuts start, how often, how long, how long a fix takes
- `view.*`: brightness (`exposure`), fog, flashlight strength, shadows (turn
  `flashlightShadows` / `spotShadows` off on slow PCs)
- `net.interpDelayMs`, `server.tickRate`: networking
- `lobby.maxPlayers`, default round settings in `SETTING_DEFS`

The map is plain data in `shared/map.js` (boxes, lights, stations, exits, lockers); both
server and client read it, so collision and visuals always match. Box flags: `noCollide`
(looks only), `occludeOnly` (walk through, blocks sight, e.g. the curtains), `seeThrough`.

## Sound credits

All music and sound effects are CC0 (public domain): ambience and chase music and the creature sounds
from OpenGameArt.org, footsteps, impacts and doors from Kenney.nl. Details per file:
[client/audio/CREDITS.md](client/audio/CREDITS.md).

## Tests

```powershell
npm test
```

Runs the physics, map reachability (every room, stairs, tunnel, crawl spaces, stations, lockers and
exits), lobby and full-round tests (tasks, lockers, exits, monster crawl speed) against a real
server on a free port.
