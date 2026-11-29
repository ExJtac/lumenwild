# Progress

## Milestone 0 — Repository and runtime audit

- Status: complete
- Completed:
  - Audited `osint-desk` and `tpusa-exposed` for an OpenRouter credential: none
    present in either (the only `openrouter` hits are inside vendored Maigret
    docs). Nothing changed in those repos.
  - Credential supplied directly by the user; stored only in gitignored `.env`.
  - Probed 26 OpenRouter models live with a real tool-call request; recorded the
    verified cheap and best ladders in `memory/api.md`.
- Verification:
  - `node -v` 20.19.0, `npm -v` 11.3.0, `python --version` 3.13.1

## Milestone 1 — Original world prototype

- Status: complete
- Completed: seed, deterministic terrain, materials, chunking, rendering, camera,
  loading and error states.
- Verification: `npm run build` exit 0; `node verify.mjs` all checks pass.

## Milestone 2 — Player interaction

- Status: complete
- Completed: movement, gravity, swept AABB collision, DDA targeting, break and
  place, controls overlay. The free-roam body is now retired while the society
  layer is active; targeting still works from any camera mode.
- Verification: `node verify.mjs` (no tunnelling at 90 cells/s, correct faces).

## Milestone 3 — Simulation systems

- Status: complete
- Completed: inventory, Lumen field, day/night cycle, world edits, save and
  restore (edits-only diff).
- Verification: `node verify.mjs` save -> prune -> regenerate -> restore round trip.

## Milestone 4 — Agent/API integration

- Status: complete
- Completed: `server/index.js` with `/api/health`, `/api/lore`, `/api/council`;
  `src/systems/lore.js` and `src/systems/dialogue.js` never throw and return
  `null` on failure. `agent.py` autonomous build harness with `--tier cheap|best`.
- Verification: `node --check server/index.js`, `python -m py_compile agent.py`.

## Milestone 5 — Autonomous society (added 2026-09-12)

- Status: complete, first pass
- Completed:
  - 18 inhabitants with an 8-axis personality model (`src/agents/personas.js`).
  - Utility-based behaviour at 4 Hz: rest, eat, warm, forage, timber, quarry,
    delve, build, socialise, patrol, explore, loaf (`src/agents/actions.js`).
  - Surface A* pathfinding, need decay shaped by personality, relationships,
    short memory, resource contribution tracking.
  - Settlement with stockpile and a block-by-block build queue: hearth,
    storehouse, council hall, two lodges, watchtower.
  - Supreme Council of 6 with the Leader above it. Proposals raised by live
    settlement pressure. Voting model where the Leader's directive re-scores
    every member's position (deference, conviction, standing, loyalty) rather
    than adding a heavy ballot; reconvene; dissent branch with overrule / defer /
    send back; standing as the persistent cost or reward.
  - Camera director: oversee, watch (third person), inhabit (first person, with
    possession). Tab cycles, [ ] step subjects, GSAP transitions.
  - Roster, chronicle feed, questions from inhabitants to the Leader.
- Verification:
  - `node society-verify.mjs` — 27 checks pass (cast, vote model, dissent
    branch, live settlement, pathfinding, council end-to-end).
  - Standing sweep over 720 contested directives: members moved 1.29 -> 2.06 and
    contested directives carried 8.2% -> 16.5% from zero to full standing.
- 2026-09-12, second pass: the Leader is a seat, not a gate. Questions to the
  Leader removed in favour of self-resolution; the council adjourns on a clock
  when the Leader is silent; `TIME_SCALE` halved; night lighting lifted.
- Remaining:
  - Browser playtest of the roster and council panel layout on a phone.
  - Persistence does not yet replay saved edits when a pruned chunk regenerates
    mid-session (save file is correct; the live view reverts until reload).
  - Society state is serialised but not yet written into the save file by
    `saveGame`; wire `state.settlement.serialize()` into persistence.

## Roadmap Stage 1 — Visual identity (2026-09-12)

- Status: complete
- Completed: `src/agents/bodySkin.js` (261 lines), `src/agents/bodyBuilder.js`
  (200), `src/agents/body.js` rewritten (215). Public `Body` API unchanged;
  `society.js` and `director.js` untouched. Concept captured in
  `memory/concept.md`; roadmap rebuilt around it.
- Verification: `node society-verify.mjs` 46/46 (10 new identity checks);
  `npm run build` 48 modules; all three files under the 300-line cap.
- Not yet: browser look at the actual bodies (Chrome extension not connected).

## Roadmap Stage 0 — Prerequisites (2026-09-12)

- Status: complete
- Completed: five over-cap files split along owned seams — `blueprints.js`,
  `enact.js`, `locomotion.js`, `directorInput.js`, `dom.js` + `councilFloor.js`
  — and `edit-diff.js` split from `persistence.js`. BUG-002 fixed: `society`
  and `council` persist (additive keys; old saves load; `SAVE_KEY` untouched).
  BUG-001 fixed: pruned-chunk edits stashed and replayed on regeneration.
  `CONTRACT.md` updated.
- Verification: `node society-verify.mjs` 54/54 (8 new persistence checks);
  `node verify.mjs` 11/11; `npm run build` 55 modules; secret scan clean; no
  file in `src/` or `server/` over 300 lines.

## Inner life and the viewer (2026-09-13)

- Status: complete, first pass — answers `review.md`
- Completed: affect, thoughts (before/during/after/muse + notes on others),
  structured `EventLog`, thirst + well, visible harvest with carry-and-unload
  traffic, work particles, numbered council sittings with named holdouts and
  escalating cooldown, Life panel, filterable/exportable chronicle, council
  clock patched in place, `agentState.js` split.
- Verification: `node society-verify.mjs` 65/65, `node verify.mjs` 11/11,
  `npm run build` 65 modules, cap audit clean.
- Not yet: seen in a browser by me (extension not connected); the user is on
  the dev server at :5173. Moss/trees do not regrow yet. Minds (Stage 2) will
  rewrite the local thoughts in a model voice.

## Stage 2 Minds + envelope, talk, town hall, fauna, regrowth, deploy (2026-09-13)

- Status: complete, first pass. Built by a six-agent workflow on disjoint
  files, verified per module, integrated through `src/boot/systemsLayer.js`.
- Verification: `npm run verify` 262/262 across 8 suites; build 85 modules;
  cap audit clean; live mind and talk calls against OpenRouter; page loads all
  new surfaces with no console errors.
- Not yet: Chrome-extension tab opens in a hidden window (render loop
  frozen), so live visual checks come from the user's own tab. Morale is
  computed but not yet shown; assembly at dawn/dusk (Stage 3) not built;
  shear/milk/butcher actions declared in species data but not yet actions.

## Assembly, farming, tools, roads, social life, law (2026-09-13, workflow 2)

- Status: complete, first pass. Six-agent workflow, verified per module,
  integrated through `src/boot/townLayer.js` (world) and `systemsLayer.js`
  (Leader-facing).
- Verification: `npm run verify` 14 suites / 516 checks; build 109 modules;
  cap audit clean; browser loads all surfaces with no console errors.
- Integrated headless run (society + council + envelope + town, three
  in-game days, 28,800 frames in 5 s): after the claim fix, 23/23 structures
  built, food 29 → 155, 12 of 18 with tools, herds growing, wolves held at
  four, no NaN, 105 KB save round-trips.
- Not yet: the town is fully built by day three — Stage 4 (hiring/growth)
  and more blueprints are what keep it going after that. Vehicles, children
  and households, connectors. `npm run verify` takes ~2 min.

## Ground zero, calendar, treasure, Netlify (2026-09-14)

- Status: complete. Flat founding clearing ringed by forest (`clearing.js`,
  `shaping.js`), empty starting store, `SAVE_KEY` v2, calendar
  (`calendar.js`) on the roster and assembly, treasure cairns and rare finds
  (`treasure.js`), Netlify function + `netlify.toml`, `npm run all`.
- Verification: 14 suites / 516 checks green (suites moved from the old
  spawn height 67 to the founding ground 53); build 114 modules; cap clean;
  Netlify function tested locally (health 200, real mind reply 2.7 s, bad
  payload 400); headless ground-zero run raised 18 structures from nothing in
  two days.
- Deployed 2026-09-14: https://lumenwild.netlify.app — `netlify sites:create`, env set from `.env` without echo, `netlify deploy --prod`; live health OK, live mind reply 1.6 s.
- Next: Stage 4 hiring/growth (agents spun up when they decide they need
  hands; births), politics beyond the council (elections, factions),
  expansion outward (outposts), vehicles.

## Real time, the living world, members (2026-09-14)

- Status: complete, first pass. Contract in `host.md`.
- Completed: real-time pacing (a day is a real day); thought bubbles and
  click-to-select; the always-on host (`server/sim/*`, `server/routes/*`),
  persistence to a volume, SSE stream, member accounts with owner-issued
  codes, acts with limits; the viewer (`src/net/*`, `remoteLayer.js`,
  sign-in bar, puppet mode); Railway deployment with the Netlify site as the
  proxy/window.
- Verification: `npm run verify` 15 suites / 583 checks; build 128 modules;
  cap audit clean; live: register → watcher refused → admin code seats the
  owner → real in-character reply in 3.1 s; the Railway service restarted
  and reported "World restored"; the extension tab shows
  `data-world="hosted"`, the sign-in bar and hidden Save/Load/Reset.
- Not yet: members voting as a bloc; Stage 4 hiring/growth. The Chrome
  extension tab freezes timers, so the sign-in flow was proven with curl,
  not clicks — the user's own tab is the visual check.

## Eight times life, memory, feelings, voices, portraits, ledger (2026-09-14)

- Status: complete, first pass. Pace ×8 at the user's request ("way too
  slow"); the five Hugging Face features and the decisions ledger built by
  a five-agent workflow (1.19M tokens, 26 min) on disjoint files and
  integrated through `host.js` / `views.js` / `act.js` / `societyLayer.js`.
- Verification: `npm run verify` 20 suites (see the changelog for counts);
  build; cap audit; live model pricing checked (deepseek-v4-flash-0731:
  $0.00006 a mind turn, ≈ $0.26/day at full cadence); daily caps added.
- Not yet: the graphics overhaul (staged plan agreed in conversation —
  rounded low-poly bodies, painted textures, real trees, lighting; then
  smooth natural terrain over the same cells); a portrait token from the
  user; hiring/growth.

## Security, git, graphics stage 1, sleep, map, observatory (2026-09-14)

- Status: complete, first pass. The open model routes are closed while
  hosting; the Netlify key and function are gone; the repo is on GitHub
  (private, `lorddreadcoin/lumenwild`). Graphics stage 1 landed (four-agent
  workflow). The reporting workflow hit the account's session limit, so the
  observatory (audit log, dossier, metrics, narrator, mailer, daily clock,
  report routes), the sleep rebuild, the map, the welcome card and the
  sign-in fix were written by hand in-session.
- Verification: 25 suites (see the changelog); build; cap audit.
- Not yet: `RESEND_API_KEY` / `REPORT_TO` / `REPORT_FROM` on Railway (the
  user must create the Resend account and verify a sending domain);
  `HF_TOKEN`; Stage 2 graphics (smooth terrain); Stage 4 hiring/growth —
  now the critical path, since the town is built out by day three.

## The broadcast: the 24/7 stream camera (2026-09-13)

- Status: complete, first pass. Contract and runbook in `broadcast.md`.
  `?broadcast=1` hides the cards, puts the on-air graphics up and seats an
  unattended director: `src/broadcast/interest.js` (moments and people
  scored from the chronicle, feelings, work, company, sleep, screen time),
  `planner.js` (the rhythm: council first, breaking moments, a valley-wide
  shot every 4 min, follow / circle / eyes / two-shot / place orbits, no
  double eyes, no eyes at night), `shots.js` (presets and the rig: one pose,
  GSAP-eased blends, ground clearance, first person hides the body),
  `overlay.js` + `ui/broadcast.css` (LIVE chip, lower third, why, ticker,
  address), `broadcast.js` (glue, manual takeover for 45 s, B / N keys,
  wake lock, stall and 8-hour reloads). `director.driven` is the one hook
  in the old director; `main.js` gains four lines.
- Verification: `broadcast-verify.mjs` 79 checks (rankings, 400 planned
  shots, cuts, the hall, night, rig math, overlay lines, and the glue frame
  by frame: first shot, a fight cutting in after the hold, manual takeover
  and return, B, N, ten simulated minutes, dispose); `npm run verify` 26
  suites green; build clean.
- Not verified on screen: the extension's tab was hidden (the user was
  screen-sharing through StreamYard at the time), so the render loop never
  ran there; the user's own tab at `/?broadcast=1` is the visual check.
- Next: the machine setup in `broadcast.md` (a dedicated Windows account on
  the Alienware, StreamYard tab share); music; chat-driven shots.

## The broadcast, second pass: two beats, panels, narrator, hands off (2026-09-13)

- Status: complete. Runbook rewritten in `broadcast.md`. Person beat and
  valley beat alternate at 20–30 s each; the cast card, the full log with
  thoughts and the bottom strip of narrator updates are on screen; no
  input reaches the page; the sim gained the seek behaviour
  (`src/agents/actionsSeek.js`, on the host too). Built by two fork agents
  (panels; seek) on disjoint files plus the rework in-session.
- Verification: 28 suites green (`broadcast-verify` 72, `panels-verify`
  48, `seek-verify` 24); build clean. The extension's tab stays hidden
  during the user's screen share, so the visual check is the user's own
  tab at `/?broadcast=1`.
- Next: the machine setup on the Alienware; music; chat-driven shots.

## Sound: the bank, the cues, the music (2026-09-14)

- Status: complete, first pass. `src/audio/*` (mixer, synth, sfx, cues,
  music, audio), `src/ui/soundButton.js` + `sound.css`, `scripts/music.mjs`,
  `public/music/` with the user's sixteen tracks and `playlist.json`.
  Music at half, effects over it, placed and panned from the camera, ducked
  on loud moments; 44 procedural sounds, no files; the broadcast cues a
  whoosh on every cut and a stinger on a breaking one.
- Verification: `audio-verify.mjs` 48 checks (the bank builds, the cues
  map, the mixer places and caps, shuffle and crossfade and skip, the valley
  heard frame by frame, the layer end to end); `npm run verify` green; build.
- Not yet: heard by a person (the extension's tab is hidden while the user
  screen-shares); Chrome's autoplay allowance on the streaming machine is
  the user's step, in `broadcast.md`.

## The rave (2026-09-14)

- Status: built the same day the user asked. Contract `src/agents/rave.js`;
  sim in `actionsRave.js` and the stage/bar blueprints (two fork agents:
  sim; renderer); look in `src/render/rave*.js` + `bodyDance.js`; sound
  (party playlist by mood, beat pulse, crowd sounds), broadcast (party
  beats, narrator) in-session. Music raised to 80 %. Seven more tracks
  added (23 total, 10 tagged party).
- Verification: see the changelog for counts; suites `rave-verify`,
  `rave-render-verify`, `audio-verify`, `broadcast-verify`.

## The afterparty, begging the DJ, crowd surfing (2026-09-14)

- Status: second pass on the rave the same day. Contract additions in
  `rave.js` (`VERBS.BEG`, `VERBS.SURF`, `AFTERPARTY_END`, `raveLive`);
  sim by a fork agent in `actionsRave.js` (+ `raveNight.js` if split);
  visuals by a fork agent (lift, beg, ONE MORE wall, confetti, gate on
  `raveLive`); mind intent "rave" in `server/mind-route.js`; audio, chair,
  narrator, cues and rankings follow `raveLive`. Eleven more tracks (34
  total, 19 tagged party, 148 MB).

## The guests, the room, the card (2026-09-14)

- Status: complete the same day. Contract `src/agents/guests.js`; sim and
  wire by a fork agent (`guestCrowd.js`, `guestSteer.js`, town layer,
  `views.js`, `apply.js`, `guests-verify` 23); render by a fork agent
  (`render/guests.js`, `guestShapes.js`, `guest-render-verify` 22); reverb
  and the relayered bank in-session (`audio-verify` 58); the music mixing
  rules (history, twins apart, day mixing, mood hold); cast bars fixed from
  the user's screenshot; the strip counts guests in.

## Real guests, 150 across the valley, the chair on the rave, sound for all (2026-09-14)

- Status: complete the same day. Guests carry full personas
  (`guestPersona`), the nearest 48 are settler-pipeline bodies
  (`render/guestBodies.js`), the rest silhouetted impostors; 150 a night in
  groups from every side, camps across the valley, roaming between spots,
  chilling / talking / dancing (`guestCrowd.js`, `guestSteer.js`); the
  chair keeps three valley beats in four on the party, goes low through
  the crowd, circles guest groups with a card (`guestCard.js`), never
  dollies over water; sound on by default for every visitor.
- Verification: guests 35, guest-render 32, broadcast 94, audio 58; the
  full chain and build before deploy.

## Under the map, the festival field, the festival week, the mark (2026-09-14)

- Status: complete. `solidTop` in `world/places.js` is the one ground
  answer (water surfaces, tree crowns and unloaded columns all used to read
  as ground — that put the second stage and its dancers at sea level); the
  dance floors had been laid over the stage platforms, sealing dancers in
  stone, so the festival moved to a verified-clear field 23 cells northwest
  with new blueprint ids; the chair films nobody it cannot see and the lens
  is lifted, clamped and rescued; the rave became the Lumenwild Festival
  (7 nights in 14, stamina-scaled turnout, the morning after, hearth
  gatherings on ordinary evenings); @danksterintel / built by Danks /
  powered by Club Vatra on screen and on the LED walls.
- Verification: 32 suites; rave 87, guests 46, rave-render 60, broadcast
  107, guest-render 34.

## The flicker, the wall of names, beds and z's (2026-09-14)

- Status: complete. The "glitching invisible character" was the sleep pose
  feeding its own 0.35 drop back through the next frame's lerp — two cells
  under at 60 fps, five at 144, then a snap-back sawtooth; now an eased
  `sleepDrop` folded into the target. Names are budgeted
  (`render/tags.js`: subject first, nearest next, screen-space clash test,
  7 at once, reach 34). `SHOT.BEDSIDE` films sleepers from inside the room
  (interior shots skip the focus lift and close in rather than climbing
  over the roof). `viewable` scans from the feet, because scanning from the
  sky found roofs and read everyone indoors as buried. Beds and z's in
  `render/beds.js`.
- Verification: 33 suites; bodylod 25, broadcast 114, beds 24.

