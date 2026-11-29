# Changelog

## 2026-11-28 — Source verification and public repository

### Fixed

- `src/render/quality.js` reads browser facts from `window`, preserving the
  documented headless defaults when Node exposes its own `navigator`.
  `lighting-verify.mjs` and `broadcast-verify.mjs` use compatible browser mocks.
- `src/ui/society.css` reserves the desktop roster's space for controls,
  actions, FPS and the hotbar; short phone layouts scroll the action panel.
  Save and Load were previously covered by the roster.
- `src/audio/music.js` invalidates the shuffled order when the effective mood
  changes, so every fourth daytime pick can use the full playlist.
  `audio-verify.mjs` uses synthetic tracks and checks that selection contract
  without depending on local MP3 files or a generated playlist.

### Verification

- `npm run verify`: passed all 34 verification scripts under Node 24.22.1.
- `npm run build -- --outDir <temporary directory>`: passed; bundle-size warning.
- Browser startup, Save and Load: passed at 1280×800, 390×844 and 760×480 with
  no page errors and the optional API server off. The layout was visually checked.
- Existing API/model configuration unchanged; live AI calls were not tested.
- Source publication uses MIT (`docs/LICENSE`); package metadata, README and
  AGENTS document the license and publication boundary. Git ignores credentials,
  saves, hosting output and local music. The staged source secret scan found
  only the reviewed `SAVE_KEY` localStorage identifier, not a credential.
- GitHub rejected repository creation twice with “You have created too many
  repositories, too quickly.” A later retry succeeded: the source is public at
  `https://github.com/ExJtac/lumenwild`, with local commit `37982874` verified
  against the actual remote `main` ref. The separate `Lumen` RPG repository
  was not changed. All 297 reachable source blobs were checked for credential
  markers and excluded data paths before the first push; no matches were found.
  This publication pass did not change runtime code or rerun application tests.

## 2026-09-14 — Sleep, the map, the observatory, the sign-in bar

### Fixed

- **Morale collapsed for everyone (0.06)**: `envelope.morale` charged up to
  −0.45 for three days of Leader silence, which is what a watching Leader
  always is. Silence now costs at most −0.15; morale is mostly their own
  life — belonging, energy, contentment, the settlement's mood — plus the
  envelope's verdicts. Found by the first live dossier.
- The dossier read the log's ring (300 restored entries); a persistent
  per-day **journal** (`server/sim/journal.js`, `DATA_DIR/journal`) now
  keeps every chronicle line with wall time, and the daily report covers
  the last 24 real hours from it.
- **The sign-in bar was invisible on desktop**: it sat at top-right under
  the roster column (z-index 30 vs 40). It now sits just left of the roster
  (top-right on phones, where the roster docks at the bottom).
- Watchers no longer see the Leader's pack, hotbar or target line.

### Changed

- **Sleep is real** (`src/agents/rest.js`). Energy was draining to zero in
  seven in-game minutes (`1/420` a second, ×1.6 working) and a twenty-second
  nap refunded 0.62 — a stamina loop that read as "everyone exhausted, all
  the time". Now energy is a day-scale need (`1/1500`, ×1.4 working, frozen
  while resting); after dusk a bed in a built lodge or house is the obvious
  choice (beds handed out in roster order across `HOMES`), sleep runs until
  dawn with continuous recovery (`1/480` a second: eight hours fills the
  tank), a nap is an hour, and "sitting by the fire" (`relax`) eases
  weariness and lifts contentment by day. Sleep is only broken by hunger or
  thirst past the critical line. The tired walk at seventy percent. Sleepers
  lie down (the body rolls flat); the stream's tick row carries `sleeping`.

### Added

- **The map** (`src/world/places.js`, `src/ui/mapPanel.js`): a top-down of
  the valley around the hearth repainted from the cells every three seconds,
  every named place — buildings at their footprint centre, groves by the
  compass octant, the shore, the cairns — the people as dots in their colour
  (click to watch), the camera, and a legend. "Larger" expands it.
- **The observatory** (`server/sim/audit.js`, `metrics.js`, `people.js`,
  `dossier.js`, `dossierText.js`, `reportStore.js`, `narrate.js`,
  `mailer.js`, `daily.js`, `observatory.js`, `routes/reportRoute.js`): an
  append-only audit log per UTC day (every request with status, timing and a
  hashed address; every act; every sign-in; model usage every ten minutes;
  host events), and a daily dossier — the numbers, seven indices with
  definitions (contribution Gini, cooperation index, decision latency,
  holdout rate, sentiment drift, directive carry rate, Leader regard), every
  person's day with quotes, notable events, decisions and their effects, the
  bill — as JSON, Markdown and CSV under `DATA_DIR/reports`, narrated by one
  model pass (field notes, three falsifiable hypotheses, an X thread; a
  template without a key), served at `GET /api/reports` and
  `GET /api/report/<date>.<json|md|csv>`, and mailed through Resend after
  `REPORT_HOUR` UTC with the world snapshot attached as the off-box backup.
  Owner acts `report` (send now) and `codes` (mint member codes — a button
  in the sign-in bar). `/api/world` shows the observatory's status.
- **The first-visit card** (`src/ui/welcome.js`): what this is, live facts,
  how to watch, how members join; "?" brings it back.
- `observatory-verify.mjs` (48 checks). 25 suites in `npm run verify`.

## 2026-09-14 — Key doors closed, graphics stage 1, git

### Security

- The raw model routes (`/api/mind`, `/api/talk`, `/api/council`,
  `/api/hall`, `/api/lore`) answered anyone without an `Origin` header —
  60 requests a minute per IP on the key. They are now closed whenever the
  world is hosted (`MODEL_ROUTES_PUBLIC=0`); members act through
  `/api/act`, signed in and capped. The Netlify serverless function and
  its copy of the key are removed; the site is a window only.
  `server/model.js` keeps a `USAGE` tally (calls, tokens, by model).
- The repository is now in git: https://github.com/lorddreadcoin/lumenwild
  (private). `.env`, `data/`, `dist/` never committed.

### Looks (stage 1, four-agent workflow)

- Rounded low-poly people (`bodyShapes.js`, `bodyBuilder.js`, `gearBody.js`)
  and animals (`herdShapes.js`, `herdMesh.js`), ≤ 1,200 triangles a person.
- Painted 64 px atlas (`textures.js`, `paint.js`), linear mipmaps, anisotropy.
- Canopy crowns, root flares and grass as props (`props.js`,
  `propShapes.js`); the mesher hides canopy cells (`options.hidden`).
- Shadows, ACES tone mapping, sky dome, warmer dawns and dusks, quality
  tiers (`lighting.js`, `quality.js`, `skyPalette.js`, `skyDome.js`).
- `src/boot/chunkStream.js` split out of `main.js`. 24 suites, 1,252 checks.

## 2026-09-14 — Memory, feelings, voices, portraits, the ledger (workflow 3)

Five agents on disjoint files, each with its own headless suite, integrated
through `server/sim/host.js`, `act.js`, `views.js` and `societyLayer.js`.

### Added

- **Semantic memory** — `server/sim/memory.js`: every chronicle line is
  embedded (MiniLM through the optional `@huggingface/transformers`, or a
  hashed bag-of-words when the model is absent) and a mind is handed the
  six most relevant lines as `You remember: …` (`world.recall`, validated
  in `mind-route.js`); talk recalls around what was said.
- **Emotion from words** — `src/agents/feelings.js` (379-word lexicon → the
  six affect axes; `applyFeeling`, `emotionOf`, `expressionForEmotion`) wired
  into `applyMind` and `talkTo`; `server/sim/emotion.js` classifies thoughts
  and replies with `onnx-community/emotion-english-distilroberta-base-ONNX`
  (lexicon fallback) and the host nudges affect when the words say more
  than the named feeling (`Host.feel`).
- **Voices** — `src/voice/*` + `src/ui/voiceControls.js`: Kokoro TTS
  (kokoro-js from jsDelivr, a deterministic voice per person) and Whisper
  dictation (transformers.js from jsDelivr), lazy and opt-in under the talk
  box; replies and the selected person's new mind thoughts are read aloud.
- **Portraits** — `server/sim/portraits.js` + `portraitPrompt.js`,
  `GET /api/portrait/<id>`: one painted likeness per person through the
  Hugging Face Inference API when `HF_TOKEN` is set, cached under
  `DATA_DIR/portraits`; `src/ui/portrait.js` shows it in the Life panel and
  the roster, with the canvas face standing in.
- **Decisions → effects** — `src/council/ledger.js` + `ledgerMeasure.js`,
  `src/ui/ledgerPanel.js`: every council resolution, envelope settlement,
  pardon and aim is measured when made and again 6 h and 1 day later
  (stores, morale, buildings, population, jail, health, hope); a
  "Decisions" panel shows what each led to. Persisted under
  `systems.ledger`, streamed to viewers.
- `npm run verify` now runs 20 suites; `Dockerfile` moves to `node:20-slim`
  so the ONNX runtime loads on Railway.

## 2026-09-14 — Real time, the living world, members

### Changed

- **Eight times life** (later the same day, at the user's request — real
  time was "way too slow"): `TIME_SCALE` 8/60 in `src/core/constants.js`
  with `DAY_SECONDS` 1440 and `DAY_LENGTH` derived; a day of theirs is
  three real hours. Walking pace is now `PACE` cells per real second; ages
  and countdowns convert through `TIME_SCALE`; the host's sky follows the
  valley's clock (`Host.simPhase`), not the wall clock. `MIND_INTERVAL`,
  `MIND_DAILY_CAP` and `ACT_DAILY_CAP` put a hard top on the model bill.
- **Real time.** `TIME_SCALE` 1/60: one in-game second is one real minute,
  a day is a real day. Brains tick four times a real second; walking
  (`SPEED` 78 per in-game second), fauna movement, turning, wander legs and
  the breed scan run in real seconds; night rest dwells 360; minds every 20
  real seconds; the sky follows the wall clock (`src/systems/clock.js`).
  Countdowns and ages read in minutes. Fauna steering is seeded
  (`makeRng`) so a run is reproducible.
- **A refresh is not a new world.** The local save is restored at boot;
  with a host, nothing local matters at all.

### Added

- **The always-on host** — `server/sim/host.js` (world + every system,
  headless, real time, outboxes for log and edits), `store.js` (atomic
  `world.json`, autosave 60 s + SIGTERM), `stream.js` (SSE hub: tick 0.5 s,
  vitals 5 s, log, edits, state 60 s, council), `act.js` (member and owner
  acts with per-hour limits), `users.js` (username + access code, tokens,
  `codes.json`), `minds.js`, `routes/sim.js`, `routes/model.js` (one code
  path for every model route), `http.js`, `codes.mjs` CLI. `server/index.js`
  rebuilt on them. Contract in `memory/host.md`.
- **The viewer** — `src/net/session.js`, `remote.js`, `apply.js`,
  `bind.js`, `src/boot/remoteLayer.js`, `src/ui/signIn.js` + css. The
  society layer gets `setRemote` (puppet mode: `society.pose`, fauna ambles
  with the log muted, no simulation), the talk box a `send` hook and a lock
  line, `EventLog.append`, `persistence.buildSave`/`validSave`,
  `mind.setTransport`, a `speaker` on talk and hall so members speak in
  their own name and the inhabitants know a visitor from the Leader.
- **Thought bubbles and click-to-select** — `src/render/bubbles.js`,
  `src/camera/pick.js`.
- **Deployed.** Railway project `lumenwild` (Dockerfile, volume `/data`,
  `PORT` honoured) hosts the world at
  https://lumenwild-production.up.railway.app; Netlify proxies `/api/*`
  there. `host-verify.mjs` (67 checks) joins `npm run verify` — 15 suites,
  583 checks.

### Fixed

- The talk box and every panel were dead to the mouse: the `#hud` overlay
  is `pointer-events: none` and the panels opt back in; the camera ignores
  keys typed into inputs.

## 2026-09-14 — Ground zero, calendar, treasure, Netlify

### Added

- **Ground zero** — `src/world/clearing.js`: a flat founding clearing at the
  origin (radius 26, blended over 14) ringed by forest (30–48); no trees on
  the founding ground; `src/world/shaping.js` holds the noise helpers so
  `generator.js` stays under the cap. The store starts **empty**. Generation
  changed, so `SAVE_KEY` is `v2` (old saves are ignored, not broken).
- **Calendar** — `src/systems/calendar.js`: days → weeks (7) → months (4
  weeks, named) → years (12 months); `longDate`, `shortDate`, `ageOf`. Shown
  on the roster header and the assembly headline.
- **Treasure** — `src/world/treasure.js`: three seed-placed cairns (chalkrib
  under lumen) 28–52 cells out, opened by whoever walks up; rare finds on
  explore/delve/quarry/forage (loose lumen, seed grain, hides, an old knife or
  axe, a map fragment, a lumen heart). Every find is an event and a spark.
- **Netlify** — `netlify.toml` + `netlify/functions/api.mjs`: the full minds
  API as one function (health, lore, council, hall, mind, talk), same
  validation/prompts/parsing as the Node server via `server/lore-route.js`
  (split from `index.js`), reasoning-off ladder, secrets from site env only.
  Tested locally: health 200, a real mind reply in 2.7 s, bad payload 400.
- `npm run all` (`scripts/dev.mjs`) — Vite and the minds server together, on
  Windows too. The old `&` start script never worked in PowerShell.

### Verification

- Headless ground-zero run: spawn on the clearing at y 52, forest ring
  present, 18 structures raised from zero stock in two in-game days, finds
  and cache openings logged, calendar strings correct.

## 2026-09-13 — Assembly, farming, tools, roads, social life, law (workflow 2)

### Added

- **Assembly** — `src/council/assembly.js`, `src/ui/assemblyPanel.js`,
  `assembly.css`: at dawn (0.25) and dusk (0.75) a digest — stores, morale
  (mean of envelope morale, three lowest named), the council matter, major
  proposals waiting, the last eight events and six notes — logged as
  `council`/`assembly`, one HUD line (`pingText`), Assembly button lit while
  unviewed majors wait. Approve/Decline in place. Never modal. Morale and
  health words in the Life panel state line. 36 checks.
- **Farming** — `src/agents/farm.js`, `actionsFarm.js`, `blueprintsFarm.js`:
  tilled plots that ripen in the world (loam → moss → a canopy marker), plant,
  tend, reap; shear, milk; butcher only under scarcity; hunt deer; fish at the
  water; pen, coop and barn blueprints; `eat` draws forage, then grain, meat,
  fish, eggs. New stock: grain, wool, milk, meat, fish, hide. 50 checks.
- **Tools and crafting** — `src/agents/gear.js`, `actionsCraft.js`,
  `gearBody.js`: axe, pickaxe, hoe, shears, bucket, knife, torch, lantern,
  cloak, boots; a `craft` action picks what the role lacks and pays from
  stock at the workbench (new blueprint, 1.7); yields multiply, tools wear
  and break, cloaks slow warmth loss, boots quicken the step; the held tool
  and worn cloak show on the body. 50 checks.
- **Roads, construction, upkeep** — `src/world/roads.js`,
  `agents/blueprintsTown.js`, `agents/upkeep.js`: roads between hubs laid
  through the build queue as **packed earth** (new material id 10), 1.35×
  walking, worn by haulers and relaid; houses, a longhouse, a mill, walls,
  watch posts, a bridge plan; structures age and one cell sometimes gives,
  queuing a repair the build action favours. 43 checks.
- **Social life** — `src/agents/relations.js`, `relationsQuery.js`,
  `quarrel.js`, `health.js`, `actionsRelate.js`: tiers from stranger to
  partner, courtship, breakup, rivalry, arguments, fights with injury,
  witnesses who note it, reputation; passive healing tripled near a healer;
  visit, confront, tend the wounded, make peace; mind notes now warm or cool
  opinions by their wording. 44 checks.
- **Law and dissent** — `src/world/fire.js`, `council/law.js`, `verdict.js`,
  `lawState.js`, `agents/actionsLaw.js`, `blueprintsLaw.js`: dissent from
  resentment and overrule; a dissident may put a torch to a lodge; fire
  spreads over emberwood and canopy and is doused; witnesses accuse; the
  council tries the accused — jail (new blueprint), exile, or pardon; the
  Leader may pardon directly; trials go to the envelope as major items. 31
  checks.
- `src/boot/townLayer.js` — owns the world systems; `systemsLayer.js` keeps
  the Leader-facing ones. Save file gains `systems` and `town`.

### Fixed

- The well blueprint sat inside the storehouse footprint (from the thirst
  tranche); moved south of the hearth. A town house sat on the coop; moved.
  A pairwise footprint scan across all 23 structures is now clean.
- **Build-queue deadlock.** A builder interrupted mid-trip left its claim on
  a cell forever; with a one-cell queue (a road end) that made `hasWork()`
  false for everyone, and because a blueprint only counted as built when the
  queue was *empty*, the well was never marked done and nothing was queued
  after it. Found by an integrated three-day headless run (three structures
  built, 906 stone banked). Claims are now `{ by, at }`: a builder's previous
  claim releases when they claim again, claims expire after 120 in-game s,
  and a blueprint is built when none of *its* cells remain. Result: all 23
  structures raised in three days.
- **Patrol loop.** Low safety's remedy was `patrol`, which never restored the
  patroller's own safety, so twelve of eighteen stood watch at once. Patrol
  now restores safety (+0.45); rest and company give a little too.
- Gathering ignored gluts: quarrying continued at 906 stone. Timber, stone
  and lumen gathering damp to 20% past 40 / 60 / 20 in store.
- Wolves bred from three to eight and ate the hens; capped at four.
- `settlement.js` back under the cap: the water search moved to
  `agents/waterSpot.js`.

### Verification

- `npm run verify` — 14 suites, 516 checks, all passing
- `npm run build` — 109 modules; cap audit clean
- Headless integrated run: see progress.md

## 2026-09-13 — Minds, the envelope, talk, the town hall, animals, regrowth, deploy

### Added

- **Minds** — `server/mind-route.js` (`POST /api/mind`, `POST /api/talk`;
  `/api/hall` = council route with 24 speakers) and `src/systems/mind.js`
  (`MindLoop`, round-robin one inhabitant every 4 s; `buildMindPayload`,
  `applyMind`). Each turn the model is that person — bio, trait sketch, needs,
  feelings, current reasoning, last six thoughts, opinions and notes on others,
  recent events, stores, the council matter, standing objectives, what the
  Leader last said — and answers with a thought (logged, phase `mind`), an
  intent (a scorer lean for 140 in-game s), maybe a note on someone (logged as
  `social`, kept on the agent, shown in the Life panel), maybe a proposal.
  Mind model `OPENROUTER_MIND_MODEL` (default `deepseek/deepseek-v4-flash-0731`,
  ~$0.00004 per turn); reasoning disabled per request so the budget goes to
  the answer; ladder fallback. `server/probe.mjs` is a raw diagnostic.
- **The envelope** (workflow) — `src/council/envelope.js`, `objectives.js`,
  `src/ui/envelopePanel.js`, `envelope.css`: proposals from minds; a chief of
  staff (elected from the council) clears routine ones and decides stale major
  ones in the Leader's absence; Approve/Decline for the Leader with spark /
  grudge and regard; approved items become objectives that lean the scorer;
  morale(agent). 38 checks.
- **Talk and the town hall** (workflow) — `src/systems/talk.js`,
  `src/ui/talkBox.js` (inside the Life panel: type, they answer in persona,
  remember it, regard shifts), `src/council/townhall.js`, `src/ui/hallPanel.js`,
  `hall.css`: Call meeting summons everyone to the hall (`assemble` action),
  ask, all answer. Local quips when the server is off. 33 checks.
- **Regrowth** (workflow) — `src/world/regrowth.js`: harvested cells are
  remembered; moss regrows in 600 s, emberwood in 1500 s with a canopy
  sapling; chalkrib and lumen do not. 26 checks.
- **Fauna** (workflow) — `src/fauna/` (species, steer, herdMesh, herd,
  ground, fauna): chickens, sheep, cows, pigs, dogs, cats near the hearth;
  deer and wolves in the wild; `InstancedMesh` per part; wander, graze, flock,
  flee, sleep; wolves hunt at night; breeding; dogs and cats bond to a person
  after 20 s of company and follow; chickens lay eggs into the store. 23
  checks.
- **Deploy** (workflow) — `ALLOWED_ORIGINS`, `BIND_HOST`, `SERVE_STATIC`,
  `STATIC_DIR`; `server/static.js` serves `dist/` (safe paths, content types,
  SPA fallback); `Dockerfile`, `.dockerignore`; README Deploy section. 51
  checks. `server/index.js` listens only when run directly.
- **Body LOD** (workflow) — small parts hide past 40 cells, limbs freeze past
  70. 15 checks.
- `src/boot/systemsLayer.js` — owns regrowth, fauna, envelope, town hall and
  their panels; `src/agents/actionsSocial.js` + `score.js` — social half of
  the action set, so `assemble` fits; `npm run verify` runs all eight suites.

### Fixed

- `OPENROUTER_TIMEOUT` was read as milliseconds and clamped to a 1 s floor,
  so every real model call aborted — council enrichment had never worked.
  Values under 1000 are now seconds.
- Reasoning models spent the whole `max_tokens` thinking and returned empty
  content; `reasoning: { enabled: false }` on mind, talk and council calls.
- `interrupted()` re-decided every tick when an urgent need's remedy lost the
  score (12 identical "decide" lines in two minutes on screen): the remedy now
  gets a real bonus and a fresh decision holds for 12 in-game s.

### Verification

- `npm run verify` — 262 checks across 8 suites, all passing
- `npm run build` — 85 modules
- Cap audit — no file in `src/` or `server/` over 300 lines
- Live: 17 of 18 minds answered in 25 s; five independently wrote notes
  about the one inhabitant whose autopilot idles. `/api/talk` answers in
  persona in ~2.5 s. Page loads with every new surface and no console errors.

## 2026-09-13 — Inner life, visible work, numbered sittings, a readable log

### Added

- `src/agents/affect.js` — six feelings (anxiety, excitement, contentment,
  weariness, resentment, hope) pulled toward targets from needs and
  circumstance; `spark` on finished work, `grudge` on an overrule. `feeling`
  gives the word the UI shows.
- `src/agents/thoughts.js` — first-person thought at four moments: before a
  decision (the scorer's ranked field turned into reasoning: what pressed, what
  was chosen, what was passed over), during a task, after it (with numbers),
  and musing between tasks (worries, hopes, and a note on who is or is not
  pulling their weight, which nudges opinions).
- `src/systems/log.js` — structured ring buffer `{ t, who, kind, text, data }`
  with a per-person index, filters, day/hour stamps, JSON export; persisted
  tail. `society.record` writes to it; the chronicle is a view over it.
- Thirst — `hydration` need, `drink` action, `settlement.waterSpot` (nearest
  tidewater from the hearth, cached) and a **well** blueprint after the
  storehouse so water becomes local once built.
- `src/agents/work.js` — gathering now takes the cell out of the world (moss
  to loam, trunks, rock and lumen to void) and the gatherer **carries** it to
  the store on a `haul` action; credit at the face, stock on unload.
- `src/render/workFx.js` — pooled chip/spark particles at the worked cell,
  coloured by material.
- `src/council/minutes.js` — opening and closing minutes: the sitting number
  for a recurring matter, the room's split, every holdout by name with their
  reason, and the outcome; all structured into the log. Cooldown now escalates
  with each sitting so the same question stops churning.
- `src/ui/lifePanel.js` + `life.css` — per-person Life panel: bio, now-and-why,
  needs, feelings, thought stream, opinions, contributions, memory. Opened from
  a Life button on each roster row or a name in the chronicle.
- `src/ui/chronicleView.js` — filterable (All / Thoughts / Work / Council /
  Needs & people / Events), stamped, attributed, exportable; patches in what is
  new rather than rebuilding.
- `src/agents/agentState.js` — serialise/restore split out of `agent.js`.
- `memory/review.md` — the codebase review this tranche answers.

### Changed

- `councilPanel.tick()` patches the countdown in place; `render()` runs on
  phase changes only.
- The body shows a carried bundle on the back while hauling.
- `explore` no longer writes a boolean into the numeric need map.

### Fixed after the first real browser look (Chrome extension connected)

- Life button shared a grid cell with Inhabit and was unreachable — each has
  its own area now.
- Chronicle sat just below the fold under eighteen rows — the roster is a
  column: header, scrolling list, chronicle pinned at the bottom.
- Name tags were 1.7 cells wide, depth-test off, painting over everything up
  close — 0.9 wide, depth-tested, hidden inside 2.2 cells and past 48, faded
  from 36.
- The council modal auto-opened on every convene — it no longer takes the
  screen; the roster's chamber button lights up *Council sits: …* instead.
- The Life panel opened underneath the roster — it sits beside it (top of the
  screen on phones).
- **Decision loop.** An inhabitant with an urgent need whose remedy lost the
  score re-decided every tick (4 Hz) — silent before, a wall of identical
  "decide" lines once logged. Fixed twice over: the remedy for an urgent need
  gets a strong score bonus (`FIXES` in `actions.js`), and a fresh decision
  holds for `INTERRUPT_GRACE` (12 in-game s). Verified in the browser: longest
  identical run in a stream is 1.
- Thirst decayed faster than any other need (everyone dry within a real
  minute) — `1/460` → `1/820`.

### Verification

- Command: `npm run build` — passed (65 modules)
- Command: `node verify.mjs` — passed (11/11)
- Command: `node society-verify.mjs` — passed (65/65; 11 new)
- Cap audit: no file in `src/` or `server/` over 300 lines
- Browser: dev server at :5173, zero console errors; Life panel, chronicle
  filters, council badge, hauling and work particles seen live.

## 2026-09-12 — Prerequisites (Roadmap Stage 0)

### Added

- `src/agents/blueprints.js`, `src/agents/locomotion.js`,
  `src/council/enact.js`, `src/camera/directorInput.js`, `src/ui/dom.js`,
  `src/ui/councilFloor.js` — seams cut from the five files that were over the
  300-line cap. No public API changed; every host now has room to grow.
- `src/systems/edit-diff.js` — chunk diffing moved out of `persistence.js`,
  plus the prune stash: `stashPruned` before `World#prune`, `replayFresh` after
  `ensureAround`, `primeStash` on load, folded into every save.

### Fixed

- BUG-001 — edits no longer vanish when a chunk is pruned and regenerated
  mid-session.
- BUG-002 — the settlement (inhabitants' needs, memory, opinions, stock,
  chronicle, council standing and history) is written to the save and
  restored. Keys are optional, so saves from before today still load.

### Verification

- Command: `npm run build` — passed (55 modules)
- Command: `node verify.mjs` — passed (11/11)
- Command: `node society-verify.mjs` — passed (54/54)
- Cap audit: no file in `src/` or `server/` over 300 lines
- Secret scan of `dist/`, `src/`, `index.html` — clean

## 2026-09-12 — Visual identity (Roadmap Stage 1)

### Added

- `src/agents/bodySkin.js` — canvas faces (seven expressions mapped from
  `moodLabel`), role-patterned garments, hash-driven marks so each of the
  eighteen is recognisable; name-tag texture moved here. `fillRect`/`arc` only,
  so the headless stub can draw them.
- `src/agents/bodyBuilder.js` — one shared unit cube scaled into every part.
  Role decides headgear, coat, pack, satchel, quiver and the tool in hand;
  traits decide proportions (grit broadens, curiosity enlarges the head, elders
  stoop). Limbs hang from joint pivots.
- `memory/concept.md` — the agent-village concept the user supplied, as an
  original summary mapped onto Lumenwild.

### Changed

- `src/agents/body.js` — rewritten on the builder. Mood in posture (slump,
  hunch, shiver, head down), expression swap on need change, eight idle
  gestures weighted by temperament and need, deterministic per body. Public
  API unchanged.
- `memory/roadmap.md` — rebuilt around the concept: Stage 2 is now Minds
  (LLM-backed inhabitants, notes, morale, envelope, town hall, talk), Stage 4
  Hiring; connectors are a late opt-in stage.
- Design docs, `README.md`, `AGENTS.md`, `skills/*.md` — real-life parity
  replaces the original-only rule; Mojang-specific IP stays excluded.

### Verification

- Command: `npm run build` — passed (48 modules)
- Command: `node verify.mjs` — passed (11/11)
- Command: `node society-verify.mjs` — passed (46/46)
- Manual browser check — not run (Chrome extension not connected)

## 2026-09-12 — The settlement stops waiting on the Leader

### Changed

- `src/agents/society.js` — `TIME_SCALE` 6 → 3. The day runs at half speed.
- `src/systems/dialogue.js` — `questionFor` (questions put to the Leader with
  Grant / Refuse / Wait) replaced by `selfResolution`. An inhabitant with a
  pressing need settles it out of their own character: grit and conviction act,
  deference endures, urgency overrides both. Returns a chronicle line; asks
  nothing.
- `src/boot/societyLayer.js` — the question timer now drives
  `applySelfResolution`. Acting relieves the need (and draws the stores for
  hunger); enduring wears on belonging. No Leader involvement, no `regardLeader`.
- `src/ui/roster.js`, `src/ui/society.css` — question stack and its buttons
  removed.
- `src/council/council.js` — a `DELIBERATION` clock (90 in-game s) on
  `AWAITING_LEADER` and `DISSENT`. When it runs out `adjourn()` enacts the
  council's own leading option with `OUTCOME.ADJOURNED`, standing delta 0.
  Silence is a true abstention — it neither spends nor banks standing.
- `src/council/voting.js` — `OUTCOME.ADJOURNED` added.
- `src/ui/councilPanel.js` — the stage line no longer reads "They are waiting on
  you"; it shows the countdown. `ADJOURNED` renders as "Carried without you".
- `src/render/sky.js` — night keys (phase 0.00 / 0.20 / 0.82) lifted. Midnight
  hemisphere 0.22 → 0.46 (noon is 0.95), moon fill 0.12 → 0.30, ground bounce
  colour raised off near-black. Stars unchanged. Still clearly night; readable.

### Verification

- Command: `npm run build` — passed (46 modules)
- Command: `node verify.mjs` — passed (11/11)
- Command: `node society-verify.mjs` — passed (36/36; 9 new: adjourn on
  silence, standing-neutral, self-resolution by temperament)
- Manual browser check — not run (Chrome extension not connected this session)

## 2026-09-12 — Autonomous society and the Supreme Council

### Added

- `src/agents/` — personas (18), needs, actions, agent, pathfind, body,
  settlement, society. Inhabitants live, work, build and rest on their own.
- `src/council/` — voting model, proposals, session machine. Leader's directive
  re-scores each member's position; reconvene; overrule / defer / send back;
  standing.
- `src/camera/director.js` — oversee, watch, inhabit; Tab cycles, [ ] step.
- `src/ui/roster.js`, `src/ui/councilPanel.js`, `src/ui/society.css`.
- `src/boot/societyLayer.js` — wires the layer; `main.js` gains four lines.
- `src/systems/dialogue.js` — local vote reasoning, refusals, questions to the
  Leader; optional model enrichment that never throws.
- `server/council-route.js` and `POST /api/council` — one line per speaker,
  validated and bounded, key stays server-side.
- `society-verify.mjs` — 27 headless checks.

### Changed

- `.env` / `.env.example` — two-tier model ladder (`cheap`, `best`) plus
  `OPENROUTER_TIER`, `OPENROUTER_MODEL_HARD`, `OPENROUTER_LORE_MODEL`.
- `agent.py` — `--tier cheap|best`, command allow-list, path sandbox.
- `server/index.js` — `callModel` takes options; `requestText` walks the ladder
  for any prompt.

### Fixed

- Review pass: 17 confirmed defects across 11 files, including the Lumen field's
  inverted day-phase, lost edits after prune-and-regenerate, frontier chunks
  meshed against empty neighbours, two blockers in `agent.py`.
- `OUTCOME.DISSENT` was missing from the voting enum, so a dissenting council
  resolved to `undefined` and read as carried.

### Verification

- Command: `npm run build` — passed (46 modules)
- Command: `node verify.mjs` — passed (11/11)
- Command: `node society-verify.mjs` — passed (27/27)
- Command: `node --check server/index.js server/council-route.js` — passed
- Command: `python -m py_compile agent.py` — passed
- Secret scan of `dist/`, `src/`, `server/`, `index.html` — clean
- Manual browser check — not run

## 2026-09-12 — First build

### Added

- Full Lumenwild engine per `CONTRACT.md`: world, mesher, textures, sky, player,
  physics, raycast, targeting, inventory, lumen, persistence, lore, HUD.
- `skills/output.md`, `skills/memory.md`, `AGENTS.md`, `memory/`.

### Verification

- Command: `npm run build` — passed
- Command: headless engine smoke — passed

## Floating cards, the curtain, the map rebuilt (2026-09-13)
- `src/ui/float.js` + `float.css`: every card (roster, sign-in, map, Life, hall, envelope, assembly, ledger, council) drags by a grip, minimises to a bar, raises on click, resets with ⌂; layout remembered in `localStorage` `lumenwild.float.<key>`.
- `src/ui/curtain.js`: `H` or the eye button (bottom left) hides every card; clock and crosshair stay.
- Envelope in remote mode: `bind.js decide()` settles the mirror at once, then the wire; `routes/sim.js` zeroes `host.clocks.state` after any successful owner act so all viewers get the state within 0.5 s instead of 60 s.
- Map: `mapView.js` (centre + zoom + cached terrain region 220 cells) and `mapPanel.js` (drag pan, wheel zoom, click ground/place to fly the camera via `director.flyTo`, Follow and Hearth buttons, grouped clickable legend beside a 560×480 canvas when large).
- Sign-in bar moved to top centre (was under/over the side panels at the roster's edge).
