# World Design

## Current Name

Lumenwild

## Premise

The player explores a living world shaped by luminous underground energy. Veins
of Lumen crystal run beneath layered plateaus; the surface above them is damp,
mossy and slowly recovering from something the world no longer remembers.

## Tone

Quiet, bioluminescent, unhurried. Curiosity over threat. The world is strange
but not hostile.

## Core Experience

Explore, discover resources, restore damaged regions, and learn the history of
the world through environmental clues.

## Materials

Ids are fixed in `src/core/constants.js` and must not be renumbered.

| Id | Name | Role |
| --- | --- | --- |
| 0 | Void | empty space |
| 1 | Loam | common soil |
| 2 | Deepstone | deep bedrock |
| 3 | Moss | surface cap |
| 4 | Lumen | emissive crystal, the energy source |
| 5 | Tidewater | liquid, non-solid, fills below sea level |
| 6 | Emberwood | grove trunks |
| 7 | Palesand | shoreline |
| 8 | Canopy | grove crowns, non-opaque |
| 9 | Chalkrib | banded strata between loam and deepstone |

## Terrain

- Deterministic from a numeric seed; `?seed=` in the URL overrides the default.
- Layered plateaus and valleys from fractal value noise with a continent mask
  and a ridged valley term.
- Sea level is cell y = 34. Tidewater fills void at or below it.
- Palesand within two cells of sea level.
- Lumen veins only below y = 46.
- Emberwood groves on moss or loam columns above sea level.

## Systems

- Resource gathering into an inventory keyed by material `yield` names.
- Lumen energy field: drains at night, recovers in daylight and near Lumen cells.
- Day and night cycle of 480 seconds driving light, fog and star opacity.
- Save and restore of the world seed plus a sparse diff of player edits.

## Creative Constraints (revised 2026-09-12)

- Real-life analogues by their real names. Chickens, sheep, cows, pigs, dogs,
  cats, axes, pickaxes, hoes, roads, jails, romance, fights are all fair game —
  they are life, not anyone's property.
- Mojang-specific inventions stay out: no creeper, redstone, ender, nether,
  villager-trading mechanics or copied textures. Those are IP; everything else
  is the world we live in.
- All textures still generated procedurally in canvas at runtime; the
  repository ships no external art assets.
- Material ids are fixed; new materials are appended at id 10+ and never
  renumbered. Bump `SAVE_KEY` when the save shape changes.

## The Society (the actual game, added 2026-09-12)

Eighteen inhabitants with their own identities build out and survive, deciding
how themselves. The Leader watches from the Supreme Council and is consulted for
major decisions only, on a dawn/dusk assembly, and only when one is needed. The
simulation never blocks on the Leader. The full arc — tools, animals, farming,
roads, construction, love, fighting, dissent, jail — is in `roadmap.md`.
