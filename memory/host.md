# The always-on host

Captured 2026-09-14 from the user's instruction: "run from start to infinity…
this is their life… everyone can watch, members can engage… 1 for 1 real
life". This file is the contract between the host and the browser. Read it
before touching `server/sim/*` or `src/net/*`.

## Shape

- **One world, one process.** `server/sim/host.js` runs the same `Society`,
  `Council`, `Envelope`, `TownHall`, `Assembly` and `installTown` the browser
  runs, with `scene = null` (no bodies, no meshes). Pace: `TIME_SCALE`
  8/60 in `src/core/constants.js` (eight of their days per real day; a day
  of theirs is three real hours; a save is in their seconds, so the scale can
  change any time); the sky phase comes from the valley's own clock
  (`Host.simPhase`: founded at 0.3, then elapsed / `DAY_SECONDS`), so a
  restart puts the sun back where it was; walking, fauna legs, breed scans
  and the minds run in real seconds, everything else per in-game second;
  `MIND_INTERVAL` (20 s), `MIND_DAILY_CAP` (4000) and `ACT_DAILY_CAP` (1500)
  put a hard top on the bill (about $0.00006 a mind turn on
  deepseek-v4-flash, so roughly $0.26 a day at full cadence); 4 brain
  ticks per real second, one mind turn every 20 s through `server/model.js`.
- **Persistence.** `server/sim/store.js` writes the same payload the browser
  saves (`buildSave` in `src/systems/persistence.js`) to `DATA_DIR/world.json`
  every 60 s and on SIGTERM/SIGINT. On boot it restores from that file, or
  founds a fresh clearing from `WORLD_SEED`. Refreshing a browser never resets
  anything; the world is on the host.
- **Viewers** run the full renderer locally with the society layer in *puppet*
  mode: `society.pose(dt)` moves bodies; nothing simulates locally. State
  arrives over Server-Sent Events. Fauna wanders locally for smoothness
  (log muted) and is resynced from the host's state event.
- **Everyone watches. Members engage. The owner leads.** No email, no
  password. A username claims a watcher account; an access code the owner
  hands out in the members lives / Club Vatra turns it into a member.

## HTTP (all under `/api`, CORS from `ALLOWED_ORIGINS`)

| Route | Who | Body / result |
| --- | --- | --- |
| `GET /world` | anyone | `{ hosted, base, seed, elapsed, day, population, phase }` — `hosted: false` means no host: play locally |
| `GET /snapshot` | anyone | the full save payload (`v`, `seed`, `edits`, `society`, `council`, `systems`, `town`, …) |
| `GET /stream` | anyone | SSE, see below |
| `POST /register` | anyone | `{ name }` → `{ ok, token, name, member: false }` |
| `POST /join` | bearer | `{ code }` → `{ ok, member, owner }`; `ADMIN_CODE` grants the owner's seat |
| `GET /me` | bearer | `{ name, member, owner }` or 401 |
| `POST /act` | member | `{ type, … }` → `{ ok, … }`, see acts |
| `GET /reports` | anyone | `{ reports: [{ date, bytes }], latest }` |
| `GET /report/<date>.<json\|md\|csv>` | anyone | one day's dossier |
| `GET /portraits`, `GET /portrait/<id>` | anyone | painted likenesses when `HF_TOKEN` is set |

Bearer = `authorization: Bearer <token>` from `/register`; kept in
`localStorage['lumenwild.session']` by `src/net/session.js`.

## Stream events

- `hello` `{ seed, elapsed, phase, version }` on connect.
- `tick` every 0.5 s: `{ t, phase, a: [[id, x, y, z, facing, state, working]] }`
  (`state` is the agent's `state` string; `working` 0/1).
- `vitals` every 5 s: `{ a: [{ id, verb, think, mind, carrying, needs, affect, health }] }`.
- `log` as it happens: `{ entries: [EventLog entry…] }` — appended with
  their original ids and times.
- `edits` as they happen: `{ cells: [[x, y, z, id]…] }` — `world.setBlock`.
- `state` every 60 s: `{ society, council, systems, town }` — the layer's
  `restore`, so needs, notes, envelope, law and herds resync.
- comment heartbeat every 15 s.

On a dropped stream the client refetches `/snapshot` and reapplies it, then
reconnects.

## Acts

| type | who | fields | effect |
| --- | --- | --- | --- |
| `talk` | member | `id, text` | `talkTo` on the host in the member's name; `{ reply, feeling }` |
| `ask` | member | `text` | town hall question; `{ lines }` — 3 per hour per member |
| `summon` / `dismiss` | owner | | call or end a meeting |
| `vote` | owner | `option` | `council.castLeaderVote` |
| `dissent` | owner | `action` | `council.resolveDissent` |
| `approve` / `decline` | owner | `id` | envelope decision |
| `pardon` | owner | `id` | `law.pardon` |
| `objective` | owner | `text` | posts a standing aim |
| `edit` | owner | `x, y, z, id` | one cell, as the Leader's hand |
| `report` | owner | | build, save and mail today's dossier now |
| `codes` | owner | `count` (≤ 20) | mint single-use member codes; `{ codes }` |

## The observatory

`server/sim/observatory.js` stands up beside the host (`host.extras`): the
**audit log** (`audit.js`, `DATA_DIR/audit/YYYY-MM-DD.jsonl`, kinds http /
act / auth / model / host, addresses hashed with a per-boot salt, kept
`AUDIT_DAYS`), the **report store** (`DATA_DIR/reports/<date>.json|md|csv`
+ `last.json` cursor) and the **daily clock** (`daily.js`): after
`REPORT_HOUR` UTC (default 12 = 7 am Central) once per day, `buildDossier`
(`dossier.js`, `metrics.js`, `people.js`) → `narrate` (one model pass, or
the template) → `toMarkdown`/`toCsv` → save → `sendReport` via Resend
(`RESEND_API_KEY`, `REPORT_TO`, `REPORT_FROM`) with the dossier JSON, two
CSVs and the world snapshot attached. Without the mail variables the report
is still written and served; `/api/world.report` says `configured: false`.

Talk is limited to 20 an hour per member, 120 an hour overall and 1,500
model calls a day (`ACT_DAILY_CAP`) so the model bill stays flat. **While
hosting, the raw model routes are closed** (`MODEL_ROUTES_PUBLIC=0`,
default): the host calls them in-process and everyone else goes through
`/api/act`. Found 2026-09-14: they had been open to any request without
an `Origin` header. The Netlify site holds no key and no function. Members' words are labelled with their username in the
chronicle; the inhabitants know a visitor from the Leader.

## Environment (host)

`HOST_SIM=1` runs the world in the server process. `DATA_DIR` (default
`./data`; on Railway a volume at `/data`). `ADMIN_CODE` — the owner's code.
`WORLD_SEED` (default 1337). `PUBLIC_URL` — the host's public origin, sent in
`/world` so a client reached through the Netlify proxy streams from the host
directly. `TZ` — the settlement's clock (`America/Chicago` for Danks).
`ALLOWED_ORIGINS` must list the Netlify site. Railway injects `PORT`, which
wins over `AGENT_PORT`. The container runs as root because the platform
mounts the volume root-owned (a `USER node` image saved nothing — found
2026-09-14). `/api/world` reports `saves`, `saveFailures`, `restored` so a
dead volume is visible from outside. Access codes: `node server/codes.mjs
add 5` prints five single-use codes; `list` shows what is left; `stats`
counts users and members.

Hugging Face (see `server/sim/hf.js`): `HF_LOCAL` (default on) allows local
models through the optional `@huggingface/transformers` package — semantic
memory for the minds (`server/sim/memory.js`), emotion from words
(`server/sim/emotion.js`); everything falls back to hashed / lexicon paths
without it. `HF_TOKEN` enables the Inference API for one-time portraits
(`server/sim/portraits.js`, `GET /api/portrait/<id>`, cached under
`DATA_DIR/portraits`); without it the canvas faces stand in. Voice (Kokoro
TTS, Whisper input) is browser-side, lazy, opt-in (`src/voice/*`).

## Files

- `server/sim/host.js` world + systems + tick + outboxes (log, edits) +
  memory, emotion (`feel`) and the ledger; `views.js` the wire shapes.
- `server/sim/store.js` load / save / autosave of `world.json`.
- `server/sim/stream.js` SSE hub, tick and vitals encoders.
- `server/sim/act.js` member and owner acts with rate and daily limits.
- `server/sim/users.js` accounts, codes, tokens.
- `server/sim/minds.js` the host's mind loop (in-process model route,
  interval and daily cap).
- `server/sim/memory.js` semantic memory (MiniLM or hashed); `emotion.js`
  the classifier; `portraits.js` + `portraitPrompt.js` the painter;
  `hf.js` the one door to transformers.js.
- `server/routes/sim.js` the HTTP handlers for the table above;
  `routes/portraitRoute.js` `GET /api/portrait/<id>` and `/api/portraits`;
  `routes/model.js` the model routes shared with the host.
- `src/net/session.js`, `src/net/remote.js`, `src/net/apply.js`,
  `src/net/bind.js`, `src/ui/signIn.js`, `src/boot/remoteLayer.js`.
- `src/council/ledger.js` + `ledgerMeasure.js`, `src/ui/ledgerPanel.js`;
  `src/agents/feelings.js`; `src/voice/*`, `src/ui/voiceControls.js`;
  `src/ui/portrait.js`.

## Not yet

Members voting as a bloc; owner world edits streamed to viewers as they
happen (they are — via `edits`); a spectator count; kicking a member.
