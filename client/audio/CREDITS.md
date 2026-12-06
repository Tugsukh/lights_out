# Sound credits

Every file in this folder is **CC0 1.0 (public domain)**: free to use, change and share, no
attribution required. The sources are listed anyway, with thanks to their authors.

The files were converted for the game with ffmpeg: mono, 44.1 kHz, Ogg Vorbis, loudness-normalised.

| File | What it is | Source (original file) |
| --- | --- | --- |
| `ambience.ogg` | the dark ambience loop | OpenGameArt: [Abandoned Passages (horror ambience loop)](https://opengameart.org/content/abandoned-passages-horror-ambience-loop) (`freezer_0.ogg`) |
| `chase.ogg` | the chase music | OpenGameArt: [Assault](https://opengameart.org/content/assault) (`assault.ogg`) |
| `scream.ogg` | jumpscare scream | OpenGameArt: [80 CC0 creature SFX](https://opengameart.org/content/80-cc0-creature-sfx) (`scream_01`) |
| `growl1.ogg`, `growl2.ogg` | monster growls | same pack (`monster_04`, `monster_07`) |
| `breath.ogg` | the monster's swipe | same pack (`breath`) |
| `roar.ogg`, `growl3.ogg` | roars | OpenGameArt: [80 CC0 creature SFX 2](https://opengameart.org/content/80-cc0-creture-sfx-2) (`roar_05`, `roar_04`) |
| `mstep.ogg` | the monster's step | same pack (`stomp_01`) |
| `step0..4.ogg` | footsteps on concrete | Kenney: [Impact Sounds](https://kenney.nl/assets/impact-sounds) (`footstep_concrete_000..004`) |
| `wood0..4.ogg` | footsteps on wood | Kenney: Impact Sounds (`footstep_wood_000..004`) |
| `bang.ogg` | locker yanked open, fuse box clank | Kenney: Impact Sounds (`impactMetal_heavy_000`) |
| `creak.ogg`, `latch.ogg`, `door-open.ogg`, `door-close.ogg` | locker and door sounds | Kenney: RPG Audio, via OpenGameArt (`creak1`, `metalLatch`, `doorOpen_1`, `doorClose_1`) |
| `power-off.ogg` | power failing | OpenGameArt: [Machine shutting down](https://opengameart.org/content/machine-shutting-down) (`MachinePowerOff.ogg`) |
| `buzz.ogg` | lights buzzing back on, sparks | OpenGameArt: [Electric buzz](https://opengameart.org/content/electric-buzz) (`buzz_0.ogg`) |

The heartbeat, the start menu's mains hum and the small UI beeps are still synthesised in
`client/audio.js`. If a file fails to load (or a browser cannot play Ogg Vorbis), the game falls
back to the synthesised version of that sound.
