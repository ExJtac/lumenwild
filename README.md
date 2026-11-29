# Lumenwild

Source code is available under the [MIT license](docs/LICENSE). Dependencies
retain their own licenses. Local music, saves, credentials and hosting output
are excluded from Git. To use your own licensed audio, put MP3 files in
`public/music/` and run `npm run music`; the simulation works without them.

A procedural voxel world in which eighteen inhabitants build out and survive on
their own terms, and you watch from the Supreme Council. Layered plateaus over
veins of luminous crystal, built entirely from procedural geometry and
canvas-generated textures — the repository ships no external art assets.

Its own name, terrain and energy system; real life by its real names for
everything else — tools, animals, farms, roads, love, fights, jail. Where it is
going is in `memory/roadmap.md`.

## Quick start

```bash
npm install
npm run dev          # http://localhost:5173
```

Optional, for the AI lore panel only:

```bash
cp .env.example .env   # then paste your OpenRouter key into OPENROUTER_API_KEY
npm run server         # http://localhost:8787
```

The simulation is fully playable with the server switched off. Every AI feature
degrades to silence rather than breaking the game.

## The settlement

Eighteen inhabitants live in the valley on their own: they forage, quarry, cut
emberwood, delve for lumen, raise a hearth, a storehouse, a council hall, lodges
and a watchtower, and they eat, sleep, talk and stand watch as their needs and
temperaments dictate. Six of them sit on the **Supreme Council**. You sit above
it.

When the settlement comes under real pressure — hunger, cold, fear, restlessness
— the council convenes. They vote first, without you, and hold the floor for a
short while. You may cast a directive or you may just watch. If you say nothing,
the council carries the matter on its own count and moves on; your standing is
untouched either way.

A directive is not a heavy ballot: it re-opens every member's position, and each
one moves or refuses according to how much they defer, how hard they hold their
own read, and how much standing you have earned. If the reconvened council still
won't back you, you choose — exercise final say (it costs standing, and the
overruled remember), defer to them (standing rises), or send it back for
redrafting. Standing is exactly how far your next directive carries.

Nobody asks you for anything. When an inhabitant's own need gets pressing they
settle it themselves, out of their own character — the gritty act, the biddable
endure — and the chronicle records what they did.

## Controls

| Input | Action |
| --- | --- |
| Drag | Look / orbit |
| Scroll | Zoom (oversee mode) |
| W A S D | Fly (oversee) or walk the inhabited body |
| Space / C | Rise / descend (oversee) |
| Shift | Sprint |
| Tab | Cycle oversee → watch → inhabit |
| [ ] | Previous / next inhabitant |
| Esc | Back to oversee |
| Left click | Break the targeted cell |
| Right click | Place the selected material |
| 1-8 | Select a material |
| Roster | Click a name to watch, **Inhabit** to see through their eyes |

The simulation runs at `TIME_SCALE` in-game seconds per real second
(`src/agents/society.js`); raise it to speed the day up, lower it to slow down.

## Watching them

Every inhabitant thinks in the first person, and it is all written down:

- **Before** a decision — the need that pressed, the state of the stores, what
  they chose and what they passed over, straight from the scorer.
- **During** — the task from the inside. **After** — what it came to, with
  numbers. **Between** — worries, hopes, and notes on who is and is not
  pulling their weight, which shifts how they feel about each other.
- **Feelings** — anxiety, excitement, contentment, weariness, resentment, hope
  — move with circumstance and colour the thoughts.

Press **Life** on any roster row (or a name in the chronicle) for one person's
panel: bio, what they are doing and why, needs, feelings, thought stream,
opinions of others, what they have brought in, what they remember.

The **Chronicle** is the settlement's structured log — filter by thoughts,
work, council, needs and people, or events; every line stamped by day and
hour; **Export** downloads the whole thing as JSON.

## Minds

With the server running, every few seconds one inhabitant thinks through the
model *as themselves* — their bio and nature, their needs and feelings, what
they are doing and why, their last thoughts, what they think of the people
around them, what has happened lately, the stores, the council's matter, and
the last thing you said to them. They answer with a thought in their own
voice, an intent the scorer leans toward, sometimes a **note about someone**,
sometimes a **proposal**. Five of them, unprompted, wrote notes about the one
who keeps avoiding work. With the server off, the local thoughts carry on.

- **The envelope** — proposals land here. A chief of staff, elected from the
  council, clears routine ones on their own and decides stale major ones in
  your absence; you approve or decline the rest. Approved items become
  objectives everyone leans toward. Nothing waits on you.
- **Talk to them** — the box in a Life panel. They answer in persona, remember
  it, and think a little more or less of you for it.
- **Call meeting** — summons everyone to the council hall; ask, and all of
  them answer.

## The living world

Their life runs on a host, not in your tab. With `HOST_SIM=1` the server
process runs the whole society, council, envelope, town hall, assembly and
town systems headless at **eight times life** (`TIME_SCALE` in
`src/core/constants.js`): a day of theirs is three real hours, eight of
their days pass in one of yours, a month of theirs every three and a half
days, a year every six weeks; the sky follows the valley's own clock; the
minds think every `MIND_INTERVAL` (20) seconds up to `MIND_DAILY_CAP` turns
a day — and saves the world to `DATA_DIR/world.json` every minute and on
shutdown. A browser that finds a host (`GET /api/world`)
takes its snapshot, opens the event stream and becomes a window onto it:
bodies follow the wire, panels read the mirror, refreshing changes nothing.
With no host the game runs locally exactly as before.

- **Everyone watches.** No account needed: the valley, the chronicle, the
  council, the envelope, everyone's Life.
- **Members engage.** A username claims a name; an access code from Danks
  (members lives, the Club Vatra community) makes it a member: talk to
  anyone in their own name, put a question to the town hall. `node
  server/codes.mjs add 5` mints five single-use codes; `list` and `stats`
  show what is left.
- **The owner leads.** `ADMIN_CODE` in the host's environment seats the
  Leader: directives, dissent, the envelope, pardons, standing aims, and a
  hand on the ground.

What the host carries that a tab cannot:

- **Memory.** Every chronicle line is embedded (MiniLM on the host through
  the optional `@huggingface/transformers`; a hashed fallback without it),
  and each mind turn is handed the six lines most relevant to this moment
  — "You remember: …". Talk recalls around what you said to them.
- **Feelings in their words.** The feeling a mind or a reply names moves
  their affect (`src/agents/feelings.js`, 379 words); on the host a
  classifier reads the words themselves and nudges again when they say
  more than the named feeling. Faces follow.
- **Voices.** Under the talk box: **Voice** reads their replies and the
  selected person's new thoughts aloud in a voice of their own (Kokoro,
  in your browser, loaded on the first click); **Mic** dictates into the
  box (Whisper, likewise). Nothing downloads until you ask.
- **Portraits.** With `HF_TOKEN` set on the host, one painted likeness per
  person is generated once and kept on the volume; the roster and the
  Life panel show it, and the canvas face stands in without it.
- **Decisions → effects.** The **Decisions** panel lists every council
  resolution, envelope decision, pardon and aim, measured when made and
  again six hours and a day later: stores, morale, buildings, population,
  jail, health, hope.

- **The map.** Bottom-left: the valley from above, every named place — the
  buildings, the groves by the compass, the shore, the cairns — the people as
  dots in their colour (click one to watch them), the camera. "Larger"
  expands it.
- **Sleep.** Energy is a day-scale need. After dusk they go to a bed in a
  built lodge or house and sleep until dawn; by day the exhausted nap and the
  weary sit by the fire. The tired walk slower. Only hunger past the critical
  line wakes a sleeper.

### The observatory — a science project's records

Every day the host writes a **dossier**: the numbers (stores, buildings,
morale, health, hope, jail), seven indices with definitions (contribution
Gini, cooperation index, decision latency, holdout rate, sentiment drift,
directive carry rate, Leader regard), every person's day with their own
words, the notable events, every decision and what it led to, and the bill
— as JSON, Markdown and CSV, narrated by one model pass into field notes,
three falsifiable hypotheses and an X thread you can post as-is. Read them
at `/api/reports` and `/api/report/<date>.md`, or have them mailed: set
`RESEND_API_KEY`, `REPORT_TO` and `REPORT_FROM` on the host (Resend, free
tier; verify your sending domain there first) and `REPORT_HOUR` (UTC,
default 12). The mail carries the world snapshot as an off-box backup. The
Leader can send today's now with the `report` act.

Underneath it an **audit log** records every request (status, timing, a
hashed address), every act, every sign-in and the model spend, one file per
UTC day under `DATA_DIR/audit`, kept `AUDIT_DAYS` (30).

The contract between host and browser — routes, stream events, acts,
limits, environment — is `memory/host.md`. `node host-verify.mjs` proves it
headlessly (founding, ticking, stream, snapshot, save and restore, accounts,
acts, the HTTP face, a viewer's mirror).

## The valley

Chickens, sheep, cows, pigs, dogs and cats live by the hearth; deer and
wolves in the wild. They till plots, plant, tend and reap; shear, milk, fish
and hunt; butcher only when the larder is thin. They craft axes, pickaxes,
hoes, shears, buckets, knives, torches, cloaks and boots at a workbench and
wear them. They lay roads of packed earth between the hearth, the store, the
well and the fields, and walk faster on them; buildings age and get
repaired. Friendships, romances, partnerships, rivalries, arguments and
fights happen among them, with witnesses who remember. A dissident may put a
torch to a lodge; the watch accuses, the council tries — jail, exile, or
pardon — and the pardon is yours to give. At dawn and dusk the **Assembly**
gives you the morning and evening report: stores, morale, who is lowest,
what waits on you. Herds graze, flock, flee and sleep; wolves hunt at night;
animals breed; chickens lay eggs into the store; a dog or cat that keeps
someone's company long enough bonds to them and follows. Harvested moss and
emberwood grow back; chalkrib and lumen do not.

Work is visible: felled trunks are gone, quarried rock is a hole, stripped
moss shows the loam, and the gatherer carries the load back to the store.
They drink at the shoreline until they build a well. When the council takes
up a matter again the minutes say so — *2nd sitting on this* — name every
holdout and their reason, and the matter waits longer each time it returns.

Add `?seed=12345` to the URL for a different world.

## Ground zero

Every world begins on a flat clearing at the origin, ringed by forest, with
**nothing** in the store. The first fire, the first wall, the first road are
all gathered and raised by the inhabitants. Three cairns of chalkrib and
lumen are set out in the valley; whoever walks up to one opens it. Rare finds
— loose lumen, seed grain, hides, an old knife or axe, a scratched map — turn
up now and then for those who explore or delve.

Time reads as a calendar: seven-day weeks, four-week months, twelve-month
years (Thaw, Sowing, Greening, Highsun, Haying, Harvest, Fall, Frost,
Deepcold, Stillness, Melt, Stirring). The roster header shows the full date;
the assembly names the day.

## Materials

| Id | Name | Notes |
| --- | --- | --- |
| 0 | Void | empty |
| 1 | Loam | common soil |
| 2 | Deepstone | deep bedrock |
| 3 | Moss | surface cap |
| 4 | Lumen | emissive crystal, powers the energy field |
| 5 | Tidewater | liquid, swimmable |
| 6 | Emberwood | grove trunks |
| 7 | Palesand | shoreline |
| 8 | Canopy | grove crowns |
| 9 | Chalkrib | banded strata |
| 10 | Packed earth | roads, laid by inhabitants |

Ids are fixed in `src/core/constants.js` and must never be renumbered — saved
worlds reference them.

## Architecture

Chunks of 16 x 96 x 16 cells in flat `Uint8Array`s, face-culled and
ambient-occluded into one non-indexed `BufferGeometry` per chunk, streamed in a
radius around the player. Collision is a substepped per-axis swept AABB;
targeting is an Amanatides-Woo voxel DDA. Saves store the seed plus a sparse
diff of player edits, not the world.

Full detail in `memory/architecture.md`. Module signatures are frozen in
`CONTRACT.md`.

```text
src/
├── core/          constants.js (authoritative), rng.js
├── world/         chunk.js, generator.js, world.js, chunkKeyCache.js
├── render/        textures.js, mesher.js, sky.js
├── player/        controls.js, physics.js, player.js
├── interaction/   raycast.js, targeting.js
├── systems/       inventory.js, lumen.js, persistence.js, edit-diff.js,
│                  edit-merge.js, lore.js, dialogue.js
├── agents/        personas, needs, actions, agent, locomotion, pathfind,
│                  body, bodyBuilder, bodySkin, settlement, blueprints, society
├── council/       voting.js, proposals.js, council.js, enact.js
├── camera/        director.js, directorInput.js
├── boot/          societyLayer.js
├── ui/            hud, roster, councilPanel, councilFloor, dom, hud.css, society.css
├── spawn.js
└── main.js
```

## The build agent

`agent.py` is an autonomous milestone agent that drives OpenRouter with a
sandboxed `write_file` / `read_file` / `list_files` / `run_command` / `finish`
tool loop. It reads `skills/output.md`, `skills/memory.md` and `CONTRACT.md`
into its system prompt and works through the milestones in order.

```bash
pip install openai
python agent.py
```

It defaults to free models and escalates to a cheap paid one only when the free
tier stalls. The ladder and its verification date are in `memory/api.md`.

## Security

- The OpenRouter key lives only in `.env`, which is gitignored.
- Nothing under `src/` reads `.env`, `process.env` or `import.meta.env` — the
  browser bundle cannot contain a credential.
- The only key holders are `server/index.js` and `agent.py`, neither of which
  logs it, including in error paths.
- `/api/lore` validates and size-caps its body, rate-limits per address, and
  returns safe errors that never echo the provider response.
- `agent.py` sandboxes every file write to the project root.

## Conventions

Two-space indent, JSDoc on every export, files under 300 lines, one feature per
file. Three.js and GSAP are the only runtime dependencies. See `AGENTS.md`
before making changes.

## Run it after a reboot

```bash
npm run all      # Vite on :5173 and the server on :8787, together
```

With `HOST_SIM=1` in `.env` the local server hosts a local world in `data/`
(gitignored) and the browser at :5173 is a window onto it; remove the line to
play a purely local, in-tab settlement again.

## Deploy to Railway (the world)

The host lives at https://lumenwild-production.up.railway.app — project
`lumenwild`, service `lumenwild`, a 5 GB volume at `/data`. Built from the
`Dockerfile` (client built, `src/` and `three` in the runtime image).

```bash
railway login                     # once
railway link                      # this directory → project lumenwild
railway up -d -y -s lumenwild     # build and deploy the current tree
railway logs -s lumenwild         # "World restored: seed 1337, day N"
```

Variables on the service (set with `railway variable set KEY --stdin` so
values never sit on a command line): `HOST_SIM=1`, `DATA_DIR=/data`,
`SERVE_STATIC=1`, `BIND_HOST=0.0.0.0`, `TZ`, `PUBLIC_URL` (the host's own
origin, handed to clients reached through the Netlify proxy),
`ALLOWED_ORIGINS` (the Netlify site and the host), `ADMIN_CODE`, and the
`OPENROUTER_*` values. Railway injects `PORT`; the server listens on it.
Access codes: `railway run node server/codes.mjs add 5` against the live
data, or run the command in a `railway ssh` shell.

## Deploy to Netlify (the window)

The client is static; `netlify.toml` proxies `/api/*` to the Railway host,
and `/api/world` hands the client the host's public URL so the stream and
every act go there directly. The Netlify function under `netlify/functions`
is the fallback minds API for a client served without a host: point the
redirect back at `/.netlify/functions/api/:splat` to use it.

1. `npm install -g netlify-cli` (already installed here), then `netlify login`.
2. In the project: `netlify init` (create a new site) — or `netlify link` to an
   existing one.
3. Set the secret in the site, never in the repo:
   `netlify env:set OPENROUTER_API_KEY <your key>` and optionally
   `netlify env:set OPENROUTER_MIND_MODEL deepseek/deepseek-v4-flash-0731`.
4. `netlify deploy --build --prod` — builds `dist/`, bundles the function,
   publishes. Check `https://<site>.netlify.app/api/health`.

Without a host every visitor gets their own settlement in `localStorage`;
without the env var every AI feature degrades to the local voice.

## Deploy (Node or Docker)

Two shapes, both from the same `npm run build` output in `dist/`.

**Static-only.** Any static host (GitHub Pages, Netlify, S3, nginx) serves
`dist/`. The world, the inhabitants and the council all run client-side; the
`/api/*` calls simply resolve to null and the AI layer degrades to silence.
Nothing else is required.

**Full (AI on).** One Node process serves `dist/` and keeps the key server-side.

```bash
# Docker
docker build -t lumenwild .
docker run -p 8787:8787 \
  -e OPENROUTER_API_KEY=... \
  -e ALLOWED_ORIGINS=https://your.site \
  lumenwild

# Or plain node
npm ci && npm run build
SERVE_STATIC=1 BIND_HOST=0.0.0.0 ALLOWED_ORIGINS=https://your.site \
  OPENROUTER_API_KEY=... node server/index.js
```

Environment knobs: `ALLOWED_ORIGINS` (comma list; default is the Vite dev and
preview origins), `BIND_HOST` (`127.0.0.1` by default, `0.0.0.0` in a
container), `SERVE_STATIC=1`, `STATIC_DIR` (default `dist`), `AGENT_PORT`
(default `8787`), and the `OPENROUTER_*` values from `.env.example`. The key is
never logged and never reaches the browser.

Health check: `curl -fsS http://localhost:8787/api/health`

Verify the deploy wiring headlessly: `node deploy-verify.mjs`
