# Roadmap

The user's full vision, captured 2026-09-12, in build order. Each stage ends
with `npm run build` exit 0 and every headless suite green. Read `progress.md`
for what is actually done; this file is the plan.

## Principles that every stage obeys

- **The Leader watches.** Inhabitants never ask the Leader for purpose or tasks.
  Nothing blocks on the Leader. Consulted for *major* decisions only, at the
  dawn/dusk assembly, and only when one is actually pending.
- **Their objective is to build out and survive, however they choose.** Every
  system below gives them more ways to do that, never a script.
- **Real life by its real names.** Chickens are chickens. Mojang IP stays out.
- **Watchable.** Every consequence lands in the chronicle and on the body.
- **Real minds, offline bodies.** With the server up, each inhabitant's
  intent, notes and proposals come from a model call in their own voice. With
  it down, the utility autopilot carries the body exactly as today. Nothing
  ever waits on the network. See `concept.md`.
- Three.js + GSAP only. Lambert, `InstancedMesh` for anything in quantity,
  files under 300 lines, mobile first. Playable with the server off.

## Stage 0 — Prerequisites — DONE 2026-09-12

- Over-cap files split along owned seams (`blueprints`, `enact`,
  `locomotion`, `directorInput`, `dom` + `councilFloor`, `edit-diff`). No file
  in `src/` or `server/` is over 300 lines.
- BUG-002 fixed: society and council persist as optional keys — old saves
  load, `SAVE_KEY` untouched. BUG-001 fixed: pruned-chunk edits are stashed
  and replayed on regeneration, primed from the save on load.

## Stage 1 — Visual identity — DONE 2026-09-12

`bodySkin.js` (canvas faces with expression, garments by role, name tags),
`bodyBuilder.js` (role silhouettes, trait proportions, held tool, jointed
limbs), `body.js` (mood posture, shiver, stoop, expression swap, eight idle
gestures weighted by temperament). 18 of 18 silhouettes distinct. This is also
the "character sheet" generator Stage 4 hires with.

## Stage 2 — Minds — DONE 2026-09-13 (first pass; morale not yet shown)

- Server `/api/mind`: one bounded call per inhabitant per mind-tick. Input:
  persona, needs, morale, recent chronicle, their notes on others, current
  objectives. Output, validated and size-capped: an intent (which work or goal
  to favour), optionally a note about someone, a proposal for the envelope, a
  chronicle line. Cheap tier; round-robin so one inhabitant thinks every few
  seconds and cost stays flat regardless of population.
- Client `mind.js`: never throws. Intent becomes a bias in the action scorer;
  the autopilot is untouched when offline.
- **Notes about each other.** Per-inhabitant observation journal; roster
  shows who thinks what of whom, and who they think is or is not working.
- **Morale meter.** From approved work, dropped work, and time since the
  Leader last spoke to them. Visible. Feeds `belonging`.
- **The envelope.** The Leader's inbox of proposals that carry consequence.
  A chief-of-staff seat, elected by the council, clears routine ones and holds
  major ones for the dawn/dusk assembly. This is the twice-a-day check-in.
- **Town hall.** "Call meeting": everyone walks to the council hall, the
  Leader asks, each answers in persona.
- **Talk to them.** In watch or inhabit mode, type to an inhabitant; they
  answer in persona, remember it, and their "since the Leader spoke" resets.

## Stage 3 — Governance and objectives — DONE 2026-09-13 (assembly, objectives, ping)

- Assembly at dawn (0.25) and dusk (0.75): the council reviews the day and the
  envelope; major matters go to the Leader with the floor clock; the rest the
  council settles. Emergency convene for crises.
- Objectives: the Leader posts a goal; it becomes a scorer weight and a mind
  prompt line; the roster tracks it. Ideas, not orders.
- A quiet HUD ping when the Leader is actually needed. Never modal.

## Stage 4 — Hiring and growth

- Inhabitants notice they are short-handed, write a job description, and put
  it in the envelope. The chief of staff interviews (a mind call). On approval
  a new persona is generated — name, epithet, role, traits, bio, quips,
  palette — and walks out of the council hall in a body from Stage 1.
- `POPULATION_CAP` becomes dynamic; personas become data and are persisted.

## Stage 5 — Tools, crafting, equipment — DONE 2026-09-13 (first pass)

- `gear.js`: axe, pickaxe, hoe, shears, bucket, torch, lantern, cloak, boots,
  rope. Durability. Yield multipliers. Shown in hand and on the body.
- `craft` action chosen by the utility scorer from need + role + stock.
  Workbench and forge join the build queue. Per-agent inventory serialised.

## Stage 6 — Animals and farming (the ecosystem) — DONE 2026-09-13 (first pass)

- `src/fauna/`: chicken, sheep, cow, pig, dog, cat; wild deer, wolf, fish.
  `InstancedMesh` herds, steering (graze / flock / flee / sleep), day-night
  behaviour, breeding, ageing.
- Taming and bonding: a dog or cat bonds to one inhabitant and follows them.
- Coops, pens, barns, plots; crops with growth stages (wheat, vegetables).
- Stock: eggs, wool, milk, meat, grain, hide. Actions: tend, feed, shear,
  milk, harvest, hunt, fish, butcher.

## Stage 7 — Roads, construction, maintenance, vehicles — roads/construction/upkeep DONE 2026-09-13; vehicles not yet

- Road planner: A* between hubs, laid as new materials at id 10+ (packed
  earth, gravel, cobble). Roads speed travel and wear; repair actions.
- Construction scales: houses, barn, mill, well, wall, bridge, watchtowers.
  Blueprints as data. Structures decay; maintenance is real work.
- Vehicles, narrowly: a hauling cart on roads; a raft on tidewater.

## Stage 8 — Social life — DONE 2026-09-13 (first pass; children/households not yet)

- Relationships deepen from notes and morale: friendship, romance,
  partnership, breakup, no love. Households. Children and population growth.
- Rivalry, grudges, arguments; fights with injury and healing. Reputation.

## Stage 9 — Law and dissent — DONE 2026-09-13 (first pass)

- Dissent accumulates from grievance and overrule. Dissidents sabotage:
  torching (fire propagation across emberwood, canopy, timber structures;
  bucket-and-water response).
- The watch catches. Trial before the council. Jail structure, sentence,
  release or exile. Pardon is a major decision — it goes to the assembly.

## Stage 10 — Real-world connectors (opt-in, off by default)

- A calendar on the wall of the Leader's house that opens the real one;
  community events placed on it. Email drafts. Anything else the user
  explicitly enables, one connector at a time.
- Credentials live only in the server. Every real action is allow-listed and
  goes through the envelope; nothing fires without an approval. Needs the
  user's explicit go-ahead per connector before any of it is built.

## Stage 11 — Polish and deploy — host, members and Railway DONE 2026-09-14

- Per-person life log and relationship view in the roster.
- Mobile playtest. Env-driven server origin and static serving. Git, CI.
- DONE: the always-on host with persistence, stream, accounts and acts
  (`host.md`); the viewer; Railway + Netlify; pace ×8; semantic memory,
  emotion from words, voices (Kokoro + Whisper), portraits (needs
  `HF_TOKEN`), the decisions → effects ledger. Open: members voting as a
  bloc, a spectator count on the roster.

## Stage 12 — Looks: from blocks to a smooth world (planned 2026-09-14)

The user: "a lot of people do not like Minecraft… make it look better and
more like a smoother game… over time more and more real, like old
RuneScape." The simulation stays on the cell grid (building, pathing,
edits, saves, the host); only the renderer changes, in shippable stages.

1. **People and things** — rounded low-poly bodies (capsule limbs, smooth
   shading, cloth colours) in place of boxes; painted textures instead of
   pixel tiles; real low-poly trees and grass; shadows, fog, tone mapping.
2. **Ground** — a smooth natural surface (marching cubes over the same
   cells) with crisp built structures on it; a water shader; roads as
   blended paths; bodies stand on the smoothed height.
3. **Life** — weather, chimney smoke, richer animation, more detail over
   time. Mobile budget throughout: instancing, simple materials.

## Expected emergent behaviour (not scripted)

A culture crew forming around low morale. One inhabitant reporting another.
Rivalries over who does the work. These should fall out of notes, morale and
minds; if they have to be scripted, the minds are not rich enough yet.
