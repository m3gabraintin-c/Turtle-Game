# Little Dark Beach

A small browser game about turtles. You can only see when the lighthouse looks. So can the gulls.

Seven hatchlings cross the beach one at a time, and each crossing is harder. The end screen shows how many reached the sea. If the seventh turtle gets home, the light goes out to sea and finds them all first.

## Play it here

Open `index.html` in a browser, or run `python3 -m http.server` in this folder. There's no build step and nothing to install.

- Hold anywhere (or use the arrow keys or WASD) to crawl that way. Let go to tuck in.
- Crawling in the light gets you spotted.
- Tucked in the open, you get away with it once. The gulls' eye turns red, and the next time the light finds you a gull comes down.
- Rocks and logs throw shadows. If the light goes over while you're in one, the gulls forget you.
- On the stormy crossings, thunder comes about a second before the lightning. Crawl through it in the open and you're spotted. Shadows are safe from it too.
- If a gull dives, get up against a rock or a log before it lands.
- The light stops crabs, so you can see where they are. Their eyes shine for a few seconds after it goes.
- In the dark, a crab puts its claws up before it pinches. Tuck in or back off and it wanders away.
- Footprints slow you down.

The first run each day uses the same beaches for everyone. "Try another beach" gives you random ones.

## How it's made

- `game.js` holds the whole game. `CROSSINGS` near the top sets the difficulty of each crossing.
- Pictures are drawn in code on a canvas, and sounds are made with Web Audio, so there are no image or sound files.
- The sand, rocks and sky are painted once for each beach. The shafts of light, haze, glow, rain and spray are drawn on top every frame, and none of them change the rules. If a phone can't keep up, the game turns the glow, weather and blur off by itself.
- `window.beach` lets a test or a filming script drive the clock by hand: `beach.manual(true)`, `beach.seed(5)`, `beach.skipTo(3)`, `beach.step(1/60)`, `beach.draw()`. `beach.rich(false)` shows the plainer version a slow phone gets.
- The font is Averia Serif Libre, under the SIL Open Font License (`fonts/LICENSE`).
