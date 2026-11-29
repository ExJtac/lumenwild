# The broadcast — the 24/7 stream

Captured 2026-09-13 from the user's instruction: run Lumenwild full time on
the clips channel through StreamYard, from the Alienware, like a chicken-farm
cam that finds its own action; then (same day) "every 20 or 30 seconds it
goes into a character, then it zooms out and does a 360", a side panel that
shows who is on and their life, a full log with thoughts, updates along the
bottom about the world and the people, and no way for anyone at the machine
to touch it. This file is the runbook and the contract for `src/broadcast/*`.
Read it before touching the camera or the on-air panels.

## What it is

`https://lumenwild.netlify.app/?broadcast=1` (also `?tv=1` or `#broadcast`).

The page is the same viewer everyone gets — a puppet of the Railway host over
the stream — with the operator's cards hidden, the on-air panels up and an
unattended camera operator in the chair. Nothing simulates in the tab; it
renders and picks shots from what it already receives (positions, verbs,
thoughts, feelings, the chronicle, the council's sitting).

- **Two beats, always alternating** (`planner.js`). A *person* beat: fly in
  on someone and stay 20–30 s over the shoulder or circling, sometimes
  ending with 8 s through their eyes (never at night, never twice). A
  *valley* beat: pull out to a slow 360, 20–30 s — over the hearth, straight
  up from where the person was, or a dolly out to a named place, in turn.
  The council's sitting takes the valley beat (at most once a minute). A
  breaking moment (weight ≥ 7: a fight, an arrest, an argument, a member's
  words, someone going looking for someone) cuts in after a 3 s hold as a
  two-shot or a circle. The person is whoever the narrator last spoke about
  (for 75 s), else the best-ranked awake person who has rested at least
  three beats off screen.
- **What is worth watching** (`interest.js`): every chronicle entry becomes
  a moment weighted by kind (`WEIGHTS`), halving every 40 real seconds;
  people are ranked by their moments, feelings, work, company, minus sleep
  and screen time.
- **The narrator** (`stories.js`): scans every 4 s and keeps arcs in the
  valley's own seconds — out past a named place for N hours (with the
  partner left at the hearth), back within sight, hurt and at what percent,
  a critical need in words, the jail and exile and their ends, a finished
  building, the hour's store take and who carried the most, the build in
  hand and its cells left, morale and who sleeps and works, the pens, the
  council floor. Each update names a person the chair moves in on.
- **Going looking for someone** (the sim, `src/agents/actionsSeek.js`, on
  the host and locally): away is beyond 30 cells for a third of a day;
  the partner, else the person who thinks most of them, walks out to find
  them; found within 5 cells; both walk home. Log phases `missing`,
  `seek`, `found`, `returned` — the narrator and the chair read them.
- **The panels**: `castCard.js` (left, top: portrait, name, epithet, role,
  mood, health, needs, six feelings, verb, carrying, latest thought, partner
  or rival, contributions, notes; two cards with the relation between them
  on a two-shot), `logPanel.js` (left, below: every chronicle line, thoughts
  included, colour by kind, time and name, the person on screen
  highlighted, auto-scroll, 60 rows), `strip.js` (bottom: rolling headlines
  — the narrator's updates and chronicle lines of weight ≥ 4 — 9 s each,
  pressing ones pre-empt after 3 s; a stats line with the day, clock,
  people, store, morale, herds, viewers), `overlay.js` (top right: LIVE chip
  with the sky's clock and viewers, the why line, the address). CSS in
  `src/ui/broadcast.css` and `src/ui/broadcastPanels.css`.
- **Hands off** (`broadcast.js`): every key, click, wheel, touch and drag is
  swallowed at the capture stage before any other listener, the director's
  own input is detached, the viewport and HUD take no pointer, and the
  cursor is hidden. There is no takeover, no pause key and no skip key: the
  only way to change the stream is to close the tab.
- **Days unattended**: screen wake lock; the page reloads if the valley's
  clock stands still for 3 minutes on a hosted world (dead wire) and every
  8 hours at a shot boundary (a fresh snapshot, no leak lives that long).

## Sound

Captured 2026-09-14: "add sound effects to all the actions … some version of
music, perhaps 50% volume in background with sound effects able to be heard
over the music". `src/audio/*`, suite `audio-verify.mjs`.

- **The mixer** (`mixer.js`): one AudioContext, a music bus at 0.5 and a
  sound bus at 1.0 into the master. Sounds are placed in the valley: gain
  falls from full at 4 cells to nothing at 48, pan follows where the source
  sits relative to the camera. Loud moments duck the music to a third for
  0.6 s. At most 14 voices at once, counted on the context's own clock.
- **The bank** (`synth.js`, `sfx.js`): 44 sounds built from four primitives
  (shaped noise, shaped tone, thump, click) — nothing to license, load or
  cache. Work (chop, quarry, hammer, break, rustle, footstep, drop, drink,
  eat, snore, till, sow, reap, tinker, milk, shear, bowstring, fish, fire,
  hiss, torch), people (talk, quarrel, punch, hurt, heal, chord, murmur,
  bell, gavel, clank, stone, sparkle), animals (pop, cluck, bleat, moo,
  snort, howl, bird, cricket, wind, water), the stream (stinger, whoosh).
- **The cues** (`cues.js`): chronicle `kind:phase` → sound (a fight is a
  punch and a duck, an assembly a bell, an arrest a clank…), text matches
  for cairns, eggs, wolves, loads to the store, crafted things; verb loops
  for whoever is within earshot (an axe every 0.9 s while cutting, a hammer
  every 0.7 s while building, snores while asleep, footsteps while
  travelling); every cell laid a hammer and every cell taken a break,
  muted past 12 a second so a snapshot is not a storm; the hearth's
  crackle and any cell alight; one animal within earshot calls now and
  then (wolves howl at night only); birds by day, crickets by night, wind
  always, from around the lens.
- **The music** (`music.js`, `public/music/`): the user's tracks, copied
  in and listed by `node scripts/music.mjs "C:\path\song.mp3" …` (or
  `npm run music` after dropping files in), shuffled, played end to end
  with a 3 s crossfade on two decks, reshuffled forever, never the same
  track twice running; a track that fails to load is skipped. The song
  shows on the strip's stats line. Sixteen tracks to start (57 MB).
- **Starting** (`audio.js`): browsers only start audio after a gesture or a
  policy allowance. The layer tries on install, on any pointer or key
  (registered before the broadcast's swallowers, so a click on the
  streaming machine still unlocks it), and every 3 s until the context
  runs. On for the broadcast; for a visitor a 🔈 button bottom left,
  remembered. **On the streaming machine**, so it never waits for a
  click: Chrome → Settings → Privacy and security → Site settings → Sound
  → allow, and add `lumenwild.netlify.app` to "Allowed to play sound";
  or launch Chrome with `--autoplay-policy=no-user-gesture-required`.
  In StreamYard tick **Share tab audio** when sharing the tab.

## The rave

Captured 2026-09-14: "turn the night time into a rave scene … glowsticks, DJ
stand up higher elevated, serving cocktails, smoking, partying, different
outfits … flashing lights and electronic DJ lights like Coachella with
massive stages and multiple stages … laser lights … fire throwers and fire
dancers and glowstick dancers". Music at 80 %, effects at 100 % (his call).

- **The contract** (`src/agents/rave.js`): `raveOn(phase)` from 0.78 to
  0.97 every evening (about 34 real minutes a night at ×8); `VERBS`
  (dancing, glowstick dancing, fire dancing, spinning the decks, mixing
  cocktails, sipping a cocktail, smoking by the fire); `STAGES` (the main
  stage 5×5 three high south of the hearth with a floor in front, the
  second stage 3×3 to the east with its own floor) and `BAR`, as offsets
  from the hearth; `DEFAULT_BPM` for lights and bodies when no music is
  heard.
- **The sim** (`src/agents/actionsRave.js`, blueprints `stage`, `stage2`,
  `bar` in `blueprintsTown.js`; on the host): the settlers raise the stages
  and the bar like any building. Each evening the floor opens: a DJ per
  built stage (curiosity + volatility), a bartender (warmth), up to two fire
  dancers (volatility + grit), the rest of the awake with energy on the
  floors, most with glowsticks, a few smoking by the hearth, cocktail
  breaks at the bar; the tired go to bed as usual. Log phases `rave`
  (open/close), `dance`, `firedance`, `dj`, `bar`.
- **The look** (`src/render/rave.js`, `raveLights.js`, `raveProps.js`,
  `src/agents/bodyDance.js`): over each floor a truss of colour-cycling
  floods, strobes on the beat (capped well under seizure territory), fans
  of laser beams sweeping from the stage tops and up into the sky, an LED
  wall behind each stage repainting patterns on the beat, a disco ball over
  the main floor, decks and speaker stacks on the stage, bottles on the
  bar, smoke at the stage fronts and the hearth, flame trails around the
  fire dancers' hands, braziers gouting on the beat; bodies bob and sway
  and throw arms up on the beat, the DJ nods over the decks, glowsticks in
  the glow dancers' hands, party-tinted outfits, cups for the drinkers. At
  most three extra point lights; everything else emissive or additive,
  instanced. All of it fades in at dusk and is gone by day.
- **The sound** (`src/audio/*`): party tracks (`mood: 'party'` in the
  playlist, tagged by title — bounce, party, trap, neon, industrial, pulse…)
  during the rave, the rest by day; a beat pulse from an analyser on the
  music bus (falls back to a steady 124 bpm) drives the lights and bodies;
  airhorn and cheer when the floor opens, whistles for the DJ, clinks at
  the bar, whooshes for fire dancers, lighters for smokers, cheers from the
  floor.
- **The night is theirs** (second pass, same day: "raving til the morning,
  taking on their own personalities … begging the DJ to stay, DJ gets
  tossed in the air and crowd surfs"): the window still closes at 0.97, but
  each raver decides in character whether to stay — volatility, curiosity,
  low deference, energy, plus a fresh mind intent of "rave" — and stayers
  keep going until they tire or dawn (`AFTERPARTY_END` 0.25). At closing
  the most excited stayers beg the DJ (`VERBS.BEG`, log `beg`); the DJ
  stays (`stay`) or calls it a night (`leave`) by warmth, volatility,
  deference and how many begged, and the most curious stayer takes the
  decks (`handover`). When the floor is hot — four or more dancers at the
  main stage front, mean excitement over 0.55 — the DJ or a fire dancer
  gets lifted over the crowd (`VERBS.SURF`, log `crowdsurf`): the sim moves
  them along an arc over the floor, the body lies back over raised hands,
  strobes max, floods go white, confetti. `raveLive(society, phase)` — the
  window or anyone still raving — is what the lights, the party tracks and
  the chair follow, so a night that runs till morning is lit till morning;
  the LED walls read ONE MORE / TILL DAWN. The minds can answer with the
  intent "rave" (`server/mind-route.js`), and the prompt tells them the
  floor is open; nothing is scripted beyond the scorer's weights.
- **The broadcast**: during the rave the valley beat is the party — the
  crowd from above one stage's floor, then the other; the DJ and the fire
  dancers rank highest for person beats; the narrator says who is on the
  decks and how many are on the floor each of their hours.

## The guests

Captured 2026-09-14: "a solid 50 agents that come to the party and start
showing up with cool gear on and in groups talking to each other and
backpacks on and sunglasses that flicker and flash at night".

- **The contract** (`src/agents/guests.js`): 50 a night in groups of 3–6,
  the first group setting out a little before the floor opens and the rest
  spread over the next tenth of a day, appearing on the valley's edge 46
  cells out, walking in at 2.6 cells a real second; states arriving,
  mingling, dancing, at the bar, leaving, gone; eight styles, 60 % with a
  backpack, 70 % with glasses that flash at night; names from a fixed list
  by id. On the wire: `g: [[id, x, y, z, facing, state]…]` on the tick
  only while any guest is present; looks (`list`) on the state event and
  in the town save payload.
- **The sim** (`src/agents/guestCrowd.js`, on the host, in the town
  layer): no needs, no minds — a crowd system like the herds: groups walk
  straight in from a compass edge, mingle in circles facing inward, most
  move to the floor edge and dance, some go to the bar and back, and they
  leave the way they came when `raveLive` turns false or at dawn. Log
  `guests` arrive / all / leave, once each a night.
- **The look** (`src/render/guests.js`, `guestShapes.js`): one low-poly
  body instanced (torso, head, legs), a backpack mesh for the packed, a
  glasses bar for the glassed with an emissive pulse per guest at night;
  colours by style and group; walk cycle from movement, sway when
  mingling, bob on the beat when dancing. No name tags (fifty would be
  heavy); the strip says how many are in.

## The guests, second pass (2026-09-14, "colored blocks — UNACCEPTABLE")

- **150 a night, spread across the valley.** `GUEST_COUNT` 150; `CAMP_SHARE`
  of the groups head for camps laid out each night (at least ten, nine
  cells apart, clear of every footprint, seeded from the groves, the shore
  and rings around the settlement); the rest for the floors or the bar; a
  group moves on every 3–6 real minutes (`ROAM_MIN/MAX`) so everyone
  circulates. A new state `CHILL` (chilling at a camp). At most ~60 on the
  floors at once.
- **Real people.** `guestPersona(n)` gives every guest a settler-shaped
  persona (name, epithet, a role the body builder knows, eight traits, a
  party palette, bio, quips, pronouns, `from`, `look`), so the nearest 48
  to the camera are drawn by the settlers' own body pipeline — faces,
  hats, packs, name tags — with guest sunglasses that pulse at night, and
  `guestVerb(state, look)` maps their state onto the dance module so
  dancers dance (glowsticks for the glassed), drinkers sip, talkers talk,
  chillers sit. Beyond the near set, impostors with a silhouette (hat by
  role, hair, pack, glasses), coloured from the same palette.
- **The chair stays on the rave.** While live, three valley beats in four
  are the party — over the floor with people on it, then low through the
  crowd — and the fourth the 360; every third person beat circles a guest
  group with a card of two of them (`guestCard.js`: face, name, epithet,
  role, where from, trait words, bio, a quip) and the spot between them;
  ravers rank higher for person beats. Dollies never go to the shore, and
  at night only to something built.

## Sound, second pass

Same day: "additional better sound fx as well, they're just very basic".
The mixer gained a room — a 1.6 s reverb from a generated impulse on the
effects bus, a quarter of every effect sent — and the bank was relayered:
an impact, then the body that rings (`body()` in `synth.js`: decaying
partials at wood, stone or metal ratios), then the debris (noise grains);
voices are vowels now (`vowel()`: a sawtooth through a moving band-pass)
for talk, quarrels, cheers, the murmur of a hall and the animals. The cast
card's bars were made tall enough for their labels (the user's screenshot
showed them clipped).

## Under the map: the one bug, and the guards (2026-09-14)

The user saw "people under the map on the second stage" and "the second
stage under the map under water". The mechanism, measured on seed 1337:
**`topOf` on an open-water column returns the water's own surface**, y 35,
not void — while the hearth stands at 53. Anything that took that number
as ground was placed eighteen cells down, at water level, under the map.
Unloaded columns (`topOf` → -1) are the same class of bug. Water begins
about 34 cells out, so the camps, the guests and any future stage move are
all exposed; the stage coordinates moved twice while the host ran.

`solidTop(world, x, z, from, fallback)` in `src/world/places.js` is now the
one way anything finds ground: the topmost solid dry cell, else the terrain
function (`surfaceHeight`, which needs no chunk), else the caller's
fallback, and never a negative or anything below the sea. It is used by the
rave renderer, the guest crowd and the camera. The rave rig re-places
itself every 2 s while any column is still a guess, refuses to draw a
stage below the sea or more than 12 cells off the hearth's ground
(`handle.skipped`), and trusts `settlement.built` only when the platform's
cells are really there — it probes the centre column for a solid cell at
platform height, so a stale flag cannot float the rig. The viewer also
refuses to draw any guest whose height is impossible
(`HEIGHT_BAND` in `render/guests.js`, `skipped`), bodies and impostors
alike, however bad a row arrives over the wire.

The chair will not film anyone it cannot see (`viewable` in `planner.js`:
above the sea, not sunk below their column's ground, not sealed in a cell,
not under a roof), and the rig sanitises every shot: the focus is lifted to
the surface before the lens is placed (`aim`), the lens never sits below
the sea or inside a cell, and if every guard still leaves it buried it is
rescued to a high vantage behind the focus (`rescues` counts it).

## The channel mark

Always on screen bottom right, above the ticker: **@danksterintel** over
"built by Danks · powered by Club Vatra" (`BRAND` in `overlay.js`,
`.bc-brand` in `broadcast.css`). The same words are the LED walls'
text at the rave (`BRAND_WORDS` in `raveLights.js`: @DANKSTERINTEL, BUILT
BY DANKS, POWERED BY CLUB VATRA), the walls staggered so one shows a word
while the other shows a pattern; through the evening every text turn is a
brand line, and after closing they alternate with ONE MORE / TILL DAWN.

## Never stuck, never under the ground (2026-09-14)

The user: "it is stuck zoomed in … I don't want to get stuck zoomed in on
the floor or under the map". Three guards on the lens (`shots.js`
`clear()`): it stays above the ground under it (the ground is the topmost
cell, or the terrain function's height where the chunk is not loaded
yet, so void never reads as open air); it climbs out of any solid cell it
lands in; and it samples the line to its focus about once a cell and
rises over any ridge, wall or roof that cuts it (at most 24 cells), then
looks at the focus from wherever it ended up. In the chair
(`planner.js`): a moment may take a close beat only right after a wide
one unless it is breaking — a busy night of moments (fifty guests, the
rave) had been one close shot after another with the valley never coming
back — and nobody under a roof (`roofed`) gets a person beat, because a
lens inside four walls sees nothing.

## Mixing the music (2026-09-14, "feels like the same song repeatedly")

Three rules in `music.js`, all checked in `audio-verify.mjs`: a track heard
in the last 8 picks is left out of the next shuffle while the pool allows;
near-twin titles (`familyOf`: the same name with a v2, a (1), a II, a
number, "remix", "version") are kept at least three picks apart; and by
day every fourth pick opens the whole list so the afternoons are not one
colour. In `audio.js` the party/day switch waits `MOOD_HOLD` (45 s) so a
flicker of verbs between plans cannot reshuffle the deck every few
seconds — that flicker was the likeliest cause of the repeats at night,
together with the twins in the party pool.

## The ticker (2026-09-14)

"Create a banner I can type into that scrolls as a ticker the entire time
slowly." The Leader types the line in the sign-in bar on their own PC
(owner only: a "Ticker line for the stream" field and **Set ticker**; an
empty line clears it). It is an owner act `ticker` (`{ text }`, 240 chars)
on the host, kept on `host.ticker`, saved with the systems payload so it
survives a restart, and sent on every tick as `ticker`. The broadcast page
draws it as a slow marquee just above the strip (`src/broadcast/ticker.js`,
`.tick` in `broadcast.css`): a CSS animation whose length grows with the
text so long and short lines move at one pace; a new line is swapped in at
the moment the scroll loops so it never jumps. With no host line the page
shows `?ticker=…` from its address, if given. Checked in `host-verify`
(act, tick view, save, clear) and `broadcast-verify` (the overlay and the
glue).

## The Lumenwild Festival

Captured 2026-09-14: "we have to make sure they are living their lives as
well … maybe they shouldn't be raving every night, how are they going to
sleep? … it should be raver week like Lumenwild Festival until a week has
passed by."

- **The calendar** (`rave.js`): `FESTIVAL_DAYS` 7 nights, `FESTIVAL_EVERY`
  14 days, from `FESTIVAL_FIRST` (day 1). `festivalNight(day, phase)` gives
  1..7 or 0, and an evening that runs past midnight still belongs to the
  night it began. `ravePlanned(society, phase)` is the sky AND the
  calendar; `raveLive` follows it, so the lights, the party tracks and the
  chair all obey the festival. `festivalState` feeds the strip, which reads
  "Lumenwild Festival night 5 of 7" or "festival in 6 days".
- **The festival field** (`FIELD` in `rave.js`): the stages stood in the
  middle of the town, and the main dance floor was laid over the main
  stage's own platform — which sealed its dancers inside the stone. The
  whole ground moved to open, level, dry land about 23 cells northwest of
  the hearth, verified clear of every blueprint footprint, with new
  blueprint ids (`festivalStage`, `festivalStage2`, `festivalBar`) so the
  settlers actually raise it.
- **Living their lives** (`actionsRave.js`, `raveNight.js`): the bar to go
  at all rose (energy 0.45, nothing near critical), a rolling count of the
  last few nights taxes a third night running, scaled by stamina
  (`volatility·0.9 + (1−deference)·0.6 + curiosity·0.3`) so the wild go all
  seven nights and the steady peel off and drift back; a low larder pulls
  the diligent to work instead; somebody who stayed past closing pays for
  it the next day (`morningafter`). Turnout over a week ran 17, 17, 15, 8,
  14, 15, 14 of 18.
- **Ordinary evenings** (`actionsEvening.js`): on non-festival nights a few
  gather at the hearth — sitting by the fire, talking — scored below needs
  and below rest, so it is a choice. Log `gathering`, once a night.
- **The festival's lines**: `festival` night / last / over, and the
  morning-after line, all in the chronicle for the narrator and the chair.

## The flicker, the wall of names, and sleep (2026-09-14)

The user, watching: "there is never a glitching fast up and down invisible
character … names just colliding with each other, we can't see anything …
showing the same names in a stack of 10 or 20 … we need to see them
sleeping, they need to be putting up z's and we should see them in their
bed, not just zooming in on top of the tree."

- **The flicker was the sleep pose.** `Body.update` lerped the group toward
  the agent and *then* subtracted 0.35 from that same position, so the
  subtraction fed back through the next frame's lerp. The steady state was
  `agent.y − 0.35/(dt·10)`: about two cells under the ground at 60 fps,
  five at 144, and past three cells the "too far, snap" branch fired and
  threw the body back up — a sawtooth, underground, invisible, at frame
  rate. It is now an eased `sleepDrop` folded into the *target*, so a
  sleeper settles 0.35 below their spot and stays there at any frame rate.
  Checked in `bodylod-verify.mjs` under a deliberately jittery 144/60/240
  fps mix.
- **Names are budgeted** (`src/render/tags.js`): eighteen settlers plus up
  to forty-eight guest bodies each carried a tag out to 48 cells. Now every
  body offers its name with a priority (the camera's subject first, then
  nearest), offers are projected to the screen, and a tag is granted only
  if it does not land within 13 % of the screen of one already granted —
  at most `MAX_TAGS` (7) on screen, reach 34 cells, fading from 22. Wired
  in `societyLayer`; the guest crowd offers through `offerTags`.
- **Sleep is worth watching** (`SHOT.BEDSIDE`): at night every other person
  beat goes to a sleeper, filmed from beside the bed. The shot is marked
  `interior`, and for an interior shot the rig does not lift the focus to
  the surface and does not climb over the roof — it closes in on the
  subject until there is clear air, which is why the lens no longer ends up
  looking at a treetop. Sleepers are otherwise passed over by the ranking,
  so `bedside()` is the only path that reaches them.
- **Beds and z's** (`src/render/beds.js`, `bedShapes.js`): every cell
  `bedFor` can hand out in a built home gets a pallet — frame, blanket,
  pillow — three instanced meshes for the whole valley, standing all day;
  and every sleeper within 40 cells sends up a slow stream of pale "z"
  glyphs from one additive point cloud of 40, rising 1.2 cells over three
  seconds with a per-person cadence so they never pulse in unison. Four
  draw calls in total. Ground comes from `solidTop`, so no bed is ever
  under the map, and they re-place once real columns arrive.
- **`viewable` scans from the feet, not the sky.** Scanning down from high
  above finds a *roof* first, so everybody indoors read as buried and was
  never filmed. It now scans from the person's own feet, and takes an
  `allowRoof` flag that only the bedside path passes.

## The machine

One dedicated login runs the stream; the user lives elsewhere.

- **A separate Windows account on the Alienware** (a local account, e.g.
  "Lumenwild"), set to sign in automatically, with power settings *never*
  sleep and *never* turn off the display, and Windows Update active hours
  covering the day. **Never lock it and never switch users while live**: a
  locked or switched-away session has no live display and the capture goes
  black. The user's own account stays on the main PC.
- **A Chrome profile in that account signed into the clips channel's Google
  account only.** StreamYard signs in with that account; the destination is
  the clips channel. In Chrome: Performance → Memory Saver off (or "always
  keep active" for lumenwild.netlify.app), Energy Saver off. Windows
  Graphics settings → Chrome → High performance.
- **The Lumenwild tab is an anonymous watcher.** It needs no name and no
  code, so the Leader's owner token stays on the main PC and the two never
  collide (a session token lives in each browser's own storage). Members
  who talk to the inhabitants do it from their own browsers; their words
  land in the chronicle and the chair cuts to that person.
- **StreamYard**: Create → destination clips channel → Share screen →
  *Chrome tab* → the Lumenwild tab → the only thing on stage, full-screen
  layout, camera and mic off. A tab share survives the page's own reloads.
  Keep the Chrome window unminimised (a captured tab keeps rendering, a
  minimised window may not). Check the plan's stream-length cap and YouTube's
  12-hour archive cap: if the stream must be re-started daily, do it at a
  quiet hour; the world itself never stops.
- **If it must survive a month unattended**, OBS with a Browser Source
  pointed at the same URL is the sturdier rig: it reconnects to YouTube by
  itself, has no session cap of its own, and can start on login from Task
  Scheduler. Same page, same chair, nothing to change on our side.

## Verification

`node broadcast-verify.mjs`, `node panels-verify.mjs`, `node seek-verify.mjs`
(all in `npm run verify`): the switch, the weights, the rankings and their
decay, 400 planned shots (strict alternation, 20–30 s beats, eyes only on
the person just shown, nobody back before resting, every kind used), the
narrator steering a beat, a breaking moment cut and covered, the council on
the valley beat, no eyes at night, the narrator's arcs one by one, the rig's
camera math, the chip, and the glue frame by frame with every input event
swallowed; the panels' rendering; the seek behaviour end to end.

## Not yet

Music or ambience on the stream. Chat-driven shots (a "!watch Vesna" from
YouTube chat would need a relay from the YouTube chat API). A map inset.
Painted portraits need `HF_TOKEN` on the host; the canvas faces stand in.
