# Art pipeline: v1.4 action rows (user spec, awaiting sprites)

## Authoritative character mapping (user, Dec 21 2026)

- gnome1 = Pip (blue hat)
- gnome2 = Moss (green hat)
- gnome3 = Brum (red hat)
- gnome4 = Tova (purple/pink hat)
- gnome5 = Freja (turquoise hat, the girl)
- gnome6 = Nils (yellow hat, the boy)

New rows for EXISTING personalities - no new cast members. Some
actions are personality-specific. All rows are 4 frames, same
sprite size/canvas conventions as the existing sheets.

## The delivered sheets (all six personalities)

- gnome*-3: single 4-frame row (measured): Pip+Freja hat
  blown off and caught mid-air (chase at 2x stroll speed);
  Moss wind-fighting walk; Brum+Tova umbrella inside-out;
  Nils kite (self-contained in the sprite: plain walk, then
  2-3 kite loops mid-stroll, then plain walk again).
- gnome*-4: 4x3 (measured): sunglasses walk (sunny), umbrella
  walk (rain), snowball throw (snow fights). All six.
- gnome*-5: single 4-frame row: hit-in-the-face reaction for
  snowball fights. All six. (The user first called this -6;
  it is -5 on disk.)

## Behavior rulings from the conversation

- Kite (Nils): mid-stroll splice - plain walk, 2-3 kite loops,
  plain walk again; the kite is self-contained in the sprite.
- Hat blown off (Pip, Freja): wind-gust triggered; chase plays
  at ~2x stroll speed (like departures' scurry).
- Umbrella inside-out (Brum, Tova): spliced into the umbrella
  walk on rain + windy days to vary it.
- Sunglasses walk: sunny days (live-weather dry days; manual
  mode offers only snow/rain, so manual users never see it).
- Umbrella walk: rain days, all six.
- Wind-fighting walk: Moss only, windy days.
- Snowball fight choreography (user pick): retaliation with a
  cap (victim throws back, short exchange of ~2-3 balls) PLUS
  the occasional aimless joy-toss so single-gnome visits still
  see a throw. Aimless toss was the original "for the fun of
  it" intent; the -5 hit rows make aimed hits possible.

## Mechanical implications (for the design round)

- Action pools become per-personality (kite only for the boy);
  the brain's pickAction gains a personality-keyed availability
  table. Weather gating extends beyond snowing: sunny, rain,
  wind/gusts conditions.
- Sheets: main 4x4 and -2 4x2 are full; new rows go on a third
  sheet (4xN). The slicing script already parameterizes grid
  dims per sheet. Loader indexing generalizes beyond two
  configs.
- Snowball aiming feasibility (asked by the user): YES, doable.
  All gnome positions/destinations are known to the layer every
  tick; a stationary target (napping, umbrella, digging) is
  trivial to hit; a walking target is predictable too (the
  brain's spot is internal state, so the throw can lead the
  target). Flight is a short ballistic arc (~0.5-1s); the
  splash row on the victim keys on the projectile's landing
  within a small radius of the victim's head. 8fps sprite sync
  is the timing constraint - the splash sequence needs to start
  on a frame boundary, which the brain already guarantees for
  action switches.
- Open questions for the design round: which personalities get
  which of the shared rows (sunglasses/umbrella/hat/snowball -
  all six, or a subset); whether the hat-off state persists
  (hatless walk row) or the row is self-contained pantomime;
  snowball targeting rules (only idle targets? max one target
  per visit?).

Awaiting: the user will drop the sprites into gnomes/src/ (the
pack pipeline below) and say when ready.

## Measured character scales (Dec 21 2026, live-round finding)

The delivered auxiliary sheets are NOT one uniform character
scale. Measured (median torso width vs each main sheet's walk
row, cross-checked with leg-band width and frame height so poses
do not read as scale), baked out at build time by the packer's
SHEET_SCALE table:

- `-2` (parachute, hang-on): walk scale, 1.0 (hang-on's width is
  the spread-eagle pose; its height is 1.08x)
- `-3`: Pip hat 1.0, Brum inside-out 1.0, Moss wind-fight 2.0,
  Tova inside-out 2.0, Freja hat 2.0, Nils kite ~1.8
- `-4` (sunglasses/umbrella/throw): uniformly ~1.2
- `-5` (hit-face): ~2.0-2.3, per personality in SHEET_SCALE

## Pack pipeline (Dec 21 2026)

The runtime art is packed, not the delivered sheets:

1. Deliver sheets into `gnomes/src/` (PNG + slicer JSON; the
   slicer `tools/slice-gnome-sheets.py` writes its JSONs there).
2. Re-measure any new sheet against its main sheet's walk row and
   update `SHEET_SCALE` in `tools/pack-gnome-sheets.py`.
3. Run `python3 tools/pack-gnome-sheets.py` - writes
   `gnomes/packed/gnomeN.{png,json}` (one file per personality,
   action rows in ACTIONS order, uniform scale baked in).
4. Commit the packed output; the loader and
   `tests/testGnomePacks.js` read `gnomes/packed/` only.

If art is re-delivered for any of these sheets, re-measure and
update SHEET_SCALE in the packer (the runtime divides nothing).
