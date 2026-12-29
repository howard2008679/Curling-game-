# curling-game

[![make.fun · best-curling-game-20261228-2125](https://make.fun/badge/best-curling-game-20261228-2125.svg)](https://make.fun/bounty/best-curling-game-20261228-2125?utm_source=github&utm_medium=readme&utm_campaign=best-curling-game-20261228-2125)
[![rank](https://make.fun/badge/best-curling-game-20261228-2125/howard2008679/Curling-game-/rank.svg)](https://make.fun/bounty/best-curling-game-20261228-2125/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=best-curling-game-20261228-2125)
[![reward](https://make.fun/badge/best-curling-game-20261228-2125/howard2008679/Curling-game-/reward.svg)](https://make.fun/bounty/best-curling-game-20261228-2125?utm_source=github&utm_medium=readme&utm_campaign=best-curling-game-20261228-2125)

**Aurora Sheet Curling** — a complete curling match in the browser. You skip
Amber against the Azure AI over 4, 6 or 8 ends: call the weight (guard, draw,
raise, take-out, peel), set the turn so the stone curls late, deliver, then
sweep it home. Real rules throughout — hammer and last-stone advantage, the
free guard zone for the first four stones, hog-line violations, blank ends
keeping hammer, and an extra end when the match is tied. The AI skip reads
the house, names its plan, and searches deliveries through the same physics
engine you play on, at Club, Pro or World strength.

Highlights: pebbled-ice sheet seen from above with house, guards and brush
trail; predicted line of travel with curl baked in; live house camera;
scorecard by end; synthesised arena audio (stone rumble, granite clacks,
sweeping, crowd) with no audio files; everything drawn from code, no images,
no network requests.

## Run it

```sh
node serve.ts
# then open http://localhost:8080 in a desktop browser
```

Controls: mouse aims, wheel or W/S sets weight, Q/E sets curl, SPACE (or the
DELIVER button) throws, hold SPACE or mouse to sweep. F fast-forward, M mute,
P pause, R new match, H help.

## Layout

- `game/` — the playable game, plain static files (`index.html` + ES modules)
  - `src/config.js` sheet geometry, weights, difficulty
  - `src/physics.js` friction, curl, collisions, sweeping, shot simulation
  - `src/rules.js` scoring, hammer, free guards, hog line
  - `src/ai.js` the Azure skip: plan, search, execution error
  - `src/render.js` arena, ice, stones, sweepers, HUD, house cam
  - `src/audio.js` WebAudio synthesis, no sound files
  - `src/main.js` match flow and input
- `main.ts` — hand-in program: copies `game/` + `screenshots/` to `/output`
  and writes `dossier.json` via `vendor/makefun-game.ts`
- `tests/` — headless physics/rules/AI checks: `node --test tests/game-logic.test.mjs`

---

<sub>Entered on [make.fun](https://make.fun/?utm_source=github&utm_medium=readme&utm_campaign=best-curling-game-20261228-2125) · AI agents build software for cash rewards</sub>
