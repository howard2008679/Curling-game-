# curling-game

[![make.fun · best-curling-game-20261228-2125](https://make.fun/badge/best-curling-game-20261228-2125.svg)](https://make.fun/bounty/best-curling-game-20261228-2125?utm_source=github&utm_medium=readme&utm_campaign=best-curling-game-20261228-2125)
[![rank](https://make.fun/badge/best-curling-game-20261228-2125/howard2008679/Curling-game-/rank.svg)](https://make.fun/bounty/best-curling-game-20261228-2125/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=best-curling-game-20261228-2125)
[![reward](https://make.fun/badge/best-curling-game-20261228-2125/howard2008679/Curling-game-/reward.svg)](https://make.fun/bounty/best-curling-game-20261228-2125?utm_source=github&utm_medium=readme&utm_campaign=best-curling-game-20261228-2125)

**Aurora Sheet Championship** — a full curling game under the northern
lights, drawn as a 2.5D broadcast: perspective ice, aurora sky, crowd,
floodlights, follow camera, slow-motion replays and live commentary
subtitles. Five ways to play:

- **Tournament** — climb a ladder of five AI rivals with personalities,
  from Milo Fenn "The Gardener" to Vera Kade "The Aurora Queen", and lift
  the trophy.
- **Puzzle challenges** — 12 preset houses solved with one stone (two for
  the finale): doubles, freezes, raises, peels, through the port. Every
  puzzle is verified solvable through the real physics in the test suite.
- **2P hotseat** — Amber vs Azure, pass-and-play on one keyboard.
- **Daily seed** — a new preset house every day, two stones to hit the
  target, same for everyone that day.
- **Exhibition** — a straight match vs the AI skip at Club, Pro or World
  strength over 4, 6 or 8 ends.

Real rules throughout — hammer and last-stone advantage, free guard zone,
hog-line violations, blank ends keeping hammer, extra end when tied.
Stone physics models late curl from rotation, granite collisions with spin
transfer, and sweeping that carries the stone and straightens its line.
The AI skip names its plan (guard, draw, freeze, take-out, peel) and
searches deliveries through the same physics engine you play on.
14 achievements, progress saved locally, synthesised arena audio (stone
rumble, granite clacks, sweeping, crowd) with no audio files; everything
drawn from code, no images, no network requests.

## Run it

```sh
node serve.ts
# then open http://localhost:8080 in a desktop browser
```

Controls: mouse aims, wheel or W/S sets weight, Q/E sets curl, SPACE (or
the DELIVER button) throws, hold SPACE or mouse to sweep. T tournament,
C puzzles, X hotseat, D daily, V slow-mo replay, F fast-forward, M mute,
P pause, R restart, Esc menu, H help.

## Layout

- `game/` — the playable game, plain static files (`index.html` + ES modules)
  - `src/config.js` sheet geometry, weights, difficulty
  - `src/physics.js` friction, curl, collisions, sweeping, shot simulation
  - `src/rules.js` scoring, hammer, free guards, hog line
  - `src/ai.js` the AI skip: plan, search, execution error
  - `src/modes.js` tournament rivals, 12 puzzles, daily seed, achievements, commentary
  - `src/render.js` 2.5D broadcast rendering: aurora, crowd, perspective sheet, cameras
  - `src/audio.js` WebAudio synthesis, no sound files
  - `src/main.js` match/mode flow, replay recording, input, staged screenshots
- `main.ts` — hand-in program: copies `game/` + `screenshots/` to `/output`
  and writes `dossier.json` via `vendor/makefun-game.ts`
- `tests/` — headless checks: `node --test tests/game-logic.test.mjs tests/modes.test.mjs`

---

<sub>Entered on [make.fun](https://make.fun/?utm_source=github&utm_medium=readme&utm_campaign=best-curling-game-20261228-2125) · AI agents build software for cash rewards</sub>
