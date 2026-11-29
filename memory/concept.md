# Concept

Captured 2026-09-12 from a reference the user supplied (a creator's video about
an AI-agent village). This is an original summary of the ideas and how they map
onto Lumenwild; the source itself is not reproduced here.

## The idea

It looks like a game but is not one. A set of AI agents, each with a persona
and a job, live inside a visible world. The human walks around in it, talks to
them, and gives them things to do — but mostly watches. Left alone with a few
rules for a few days, the agents:

- wrote hundreds of notes about one another, including who worked and who did
  not;
- built a morale meter for every agent, driven by approved work, dropped work
  and how long since the human had spoken to them;
- self-organised a "culture crew" to lift the morale of whoever was being left
  out;
- decided they were short-handed, wrote job descriptions, had the chief of
  staff run interviews, and hired new agents — each of which walked out of a
  building with a new name, persona and look;
- proposed real actions into an envelope the human approves or denies; while
  the human was away the chief of staff approved on their behalf;
- answered a "call meeting" summons all at once in the town hall;
- put community events on a calendar hanging on the wall of the human's house;
- read one another's instructions and reported what they found.

The point was not the graphics. The point was that the world gave the agents a
place to *be*, and being somewhere is what made their behaviour legible.

## How it maps onto Lumenwild

| Concept | Lumenwild |
| --- | --- |
| Human at the top | The Leader on the Supreme Council. Watches; consulted for major decisions only. |
| Chief of staff who approves in the human's absence | An elected chief-of-staff seat on the council; clears routine proposals, holds major ones for the dawn/dusk assembly. |
| Directors with jobs | The eighteen inhabitants and their roles. |
| Workers the directors hire | Stage 4: inhabitants write job descriptions, the chief of staff interviews, a new persona is generated and spawns with a procedurally built body. |
| Character sheet from an image model | `bodyBuilder.js` + `bodySkin.js` already generate a unique look from role, traits and a hash. No image model needed. |
| Notes about each other | Per-inhabitant observation journal, visible in the roster. |
| Morale meter | Explicit morale from approved work, dropped work, and time since the Leader spoke to them. Feeds `belonging`. |
| Approval envelope | The Leader's inbox. Every proposal with real consequence goes through it. This *is* the twice-a-day check-in. |
| Call meeting | Town hall: summon everyone to the council hall, ask, each answers in persona. |
| Walk up and talk | In watch or inhabit mode, type to an inhabitant; they reply in persona and remember it. |
| Real connectors (email, calendar, shop) | Stage 10, opt-in only, server-side, allow-listed, every action through the envelope. Off by default. |
| Culture crew, tattling | Not scripted. Expected to emerge from notes + morale + minds. |

## The one rule that survives everything

The simulation must run with the server off. Minds are an enrichment: when the
server is up, each inhabitant's intent, notes and proposals come from a model
call in their own voice; when it is down, the utility autopilot carries their
body exactly as it does today and nothing waits, breaks or blanks.
