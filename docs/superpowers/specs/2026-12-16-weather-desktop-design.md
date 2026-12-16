# Let It Snow — GNOME Weather Desktop Design

Date: 2026-12-16
Status: Approved approach, reviewed, answers incorporated

## Intent and why

A GNOME Shell extension that renders live weather on the desktop: snow falls
and accumulates on windows, panels and icons; rain bounces off and collects;
wind pushes everything around. The desktop should feel alive and playful —
weather you catch yourself watching, with small character moments (gnomes
digging out windows, snowman building) as the later flourish. It must never
make the computer hard to use.

Initially a personal passion project for the author's machine; publishing on
extensions.gnome.org is the eventual goal, so the code must be clean and
honest, but other-people's-setup hardening is deferred until publishing.

## Goals

- **v1 (this design):** manual weather mode — snow and rain — with settings
  for intensity, wind (direction, strength, gustiness/change over time), and
  on/off.
- Weather interacts with the desktop:
  - Raindrops bounce off unmaximized windows and splash.
  - Snow accumulates on top edges of windows, bottom panels (e.g. the
    Ubuntu Dock), partial side panels, and desktop icons; piles grow,
    slump, and eventually slide/fall off near edges when too thick.
  - Rain collects in a limited way in v1: a thin water layer builds up on
    window top edges, runs down the window's sides, and drips off when it
    grows too heavy or the window is moved fast. Full puddles (creatures
    jumping in) are a later phase.
  - Snow is "live": moving a window fast shakes its snow off as loose
    flakes. Closing or minimizing a window drops its snow as loose flakes
    (same detach mechanic).
- Wind: configurable, can change over time (gusts from different directions).
- Good graphics: cartoon-style realism. Hybrid pipeline — procedural drawing
  for weather (flakes, drops, accumulation, later sun flares / leaves),
  artwork sprites for living things (gnomes, snowman, umbrella — later phases).
- Performance watchdog: extension monitors its own frame cost and thins
  particles automatically rather than ever risking stutter.

**Later phases (not this design's scope, but shape it):**
- Live weather from a weather service (default: Open-Meteo, free, no API key).
- Creature "happenings": small gnomes walk in from the panel, dig snow off
  windows, fight, climb ropes between windows, build a snowman from gathered
  snow, walk with umbrellas in the rain.
- Additional weather types: sun flares, leaves in the wind.
- GPU shader renderer for very high particle density.

## Non-goals

- Pixel-perfect physical simulation. Believability over accuracy.
- X11-specific features. Wayland (Ubuntu 24.04) is the target; X11 works only
  insofar as the same APIs function.
- Other users' setup hardening (themes, exotic shell versions) — until
  publishing time.

## Anti-goals

- **Any stutter, hang, or input interference with normal desktop use.** This
  is the failure condition even if everything else works. The overlay must
  never intercept mouse/keyboard input, and the watchdog must degrade
  gracefully (less snow) instead of ever hurting frame timing.

## Constraints

- **Platform:** GNOME Shell 46 (Ubuntu 24.04, Wayland). Author will move to
  GNOME 4x on Ubuntu 26.04 later; code must be structured so version-specific
  APIs are isolated and easy to adapt.
- **Runtime:** GJS (JavaScript) inside the gnome-shell process, using Clutter
  for rendering and Mutter/Meta for window geometry. No external processes
  can render above windows on Wayland.
- **Desktop icons:** provided by DING (`ding@rastersoft.com`), a separate
  process whose icons the shell cannot see individually. Icon positions must
  be obtained via integration with DING (it is known to be extensible) or
  approximated; if neither works, icon interaction degrades gracefully.
  Investigate early (see Open Questions).
- **Art:** sprites AI-generated initially, replaced by an artist later.
  Sprites are data (files + a size/frames config), never code, so art can be
  swapped without touching simulation.

## Approaches considered

1. **All inside the shell extension (JS + Clutter/Cairo).** One process, full
   access to window geometry and scene graph, draws above windows, ignores
   input. Shares CPU with the shell, so discipline is required. Chosen.
2. **GPU shader rendering inside the shell.** Near-zero CPU for thousands of
   particles (burn-my-windows proves the technique), but 2–3× the engineering
   and interactive particles still need CPU logic. Deferred: the renderer
   stays behind an interface so this is an upgrade, not a rewrite.
3. **Separate renderer process (xsnow/DING style).** Best crash isolation but
   on Wayland cannot draw above windows — kills the core feature. Rejected.

**Chosen: approach 1, structured for approach 2 as a later upgrade.**

## Design

### Architecture

```
let-it-snow@<uuid>/
  metadata.json, prefs (GTK4 settings dialog)
  src/
    extension.js        — entry: enable/disable, wiring
    stage.js            — full-screen click-through overlay actor(s)
    windows.js          — window geometry tracker (Meta.Window), shell
                          elements (bottom/side panels, Ubuntu Dock),
                          overview transformation, per-monitor mapping,
                          occlusion (exposed edges only)
    icons.js            — DING icon position provider (with fallback)
    weather/
      controller.js     — weather state machine: type, intensity, wind model
      wind.js           — wind vector over time (base + gusts + direction
                          changes, smooth noise)
      particles.js      — particle system (spawn, move, collide, die)
      accumulation.js   — snow depth field per surface; rain runoff
      shakeoff.js       — window-motion detection → detach snow as flakes
    render/
      renderer.js       — interface: draw(particles, surfaces, dt)
      clutterRenderer.js— v1: Clutter actors for particles, Cairo surface
                          for accumulation layers
    watchdog.js         — frame-cost monitor → auto particle budget
    settings.js         — GSettings schema wrapper
```

### Repository and commit conventions (author's rules)

- Conventional commit format (`feat:`, `fix:`, `chore:`, …) with a body of
  2–3+ lines describing the change.
- **Never** add AI attribution lines of any kind (Co-Authored-By,
  Generated-with, etc.) to commit messages.
- Never commit AI/tooling-related files (AGENTS.md, .omc, and similar);
  `.gitignore` covers all of them from the first commit.
- No emojis in README.md unless strictly required.
- One commit per feature/stage of the plan. Multiple fixes addressing the
  same problem are squashed into one commit before pushing to origin.

- **Stage:** one full-screen, click-through (`Clutter.Actor` with reactive
  false), per-monitor overlay added above windows but below nothing — snow
  visibly lands *on* windows, so the overlay sits above them; it must not
  cover the pointer or menus visually for input (menus are shell chrome, drawn
  above our layer anyway if we insert below the shell UI groups).
- **Windows tracker:** subscribes to Meta window events (position, size,
  raise/lower, minimize, close, maximize). Maintains a list of "surfaces":
  each unmaximized window contributes its top edge; the panel and dash
  contribute their top edges; icons contribute their whole bounding boxes.
  Surfaces move with their window — the tracker maps surface → owner.
- **Wind model:** a wind vector = slowly-drifting base direction/strength +
  gusts (occasional stronger bursts from varying directions). Drives particle
  horizontal acceleration, snow slumping, and pile slide-off direction.
  Exposed in settings: strength slider, gustiness, direction mode
  (fixed / variable).
- **Particles:** pool-based (pre-allocated, recycled). Snow flakes: fall,
  drift with wind, slight rotation; on reaching a surface top edge, transfer
  their "mass" into the accumulation field and die. Raindrops: fall faster,
  on hitting a surface bounce/splash (small procedural splash anim) then die
  or run off. Particle budget cap from watchdog (default ~400, tuned).
- **Accumulation:** per-surface 1-D depth profile (array of column heights
  sampled along the edge, e.g. every 4–8 px). Landing flakes add depth to the
  nearest column. Columns slump toward neighbors; when local slope exceeds a
  threshold, snow detaches as falling flakes (slide-off near edges). Rendered
  as a Cairo-drawn shape per surface, redrawn only when depth changes —
  a smooth cartoon-white profile with soft shading, procedurally drawn.
  Moving a window carries its accumulation with it (depth arrays are
  per-surface, not per-screen).
- **Shake-off:** tracker computes each window's velocity from position deltas;
  when speed exceeds a threshold, a share of the depth profile detaches as
  loose flakes with the window's velocity plus randomness. Also triggered by
  quick maximize/restore.
- **Watchdog:** measures our frame callback cost (and shell frame drops);
  if our cost exceeds a budget (e.g. > 3 ms/frame sustained), it lowers the
  particle budget and coarsens redraw frequency, and notes the fact in the
  settings dialog. Never blocks; auto-recovers upward slowly.
- **Fullscreen respect:** when a window is fullscreen on a given monitor
  (games, video), the overlay pauses **on that monitor only** (particles
  freeze and fade out or clear there; other monitors continue). Setting to
  override (global pause / never pause).
- **Overview (Activities):** the bottom panel (Ubuntu Dock) remains visible
  in the overview, and its snow pile must persist — pile continuity across
  overview sessions is a hard requirement. Windows remain visible as scaled,
  repositioned thumbnails; window surfaces follow the overview transformation
  so their snow moves with them. If tracking overview geometry proves
  unreliable on GNOME 46, degrade to freezing window piles in place during
  the overview (reattaching on return) rather than resetting them. Weather
  keeps falling during the overview in either case.
- **Surfaces and shell chrome:**
  - The **top panel is ignored**: snow does not accumulate on it. Snow
    falls past it (particles render over it) or, if that looks wrong,
    the effect simply starts below it.
  - **Bottom panels** (Ubuntu Dock) and **partial side panels** are
    accumulation surfaces; a side panel spanning full height has no usable
    ledge and is treated like the top panel.
  - Only **exposed** window top edges accumulate: a window hidden behind
    another does not grow invisible snow (tracker computes stacking/overlap
    and registers exposed edges only).
  - **Close/minimize:** the window's snow detaches as loose flakes and
    falls (reuses the shake-off mechanic).
- **Rain accumulation (v1, deliberately limited):** a thin water layer
  accumulates on window top edges (a liquid depth profile alongside snow
  columns — the accumulation module has two depth models: solid columns
  vs. liquid runoff). Excess water runs down the window's side edges and
  drips off the bottom corners; fast window movement sheds it. Rendered as
  a translucent shiny layer by the accumulation renderer. Full puddles and
  interactions are a later phase.
- **Settings (v1):** weather on/off + type (snow / rain), intensity (light /
  medium / heavy → spawn rate + particle budget), wind strength, wind
  direction mode, gustiness toggle, "collect on windows" toggle (snow;
  rain collection follows), "shake-off" toggle, fullscreen pause mode
  (per-monitor default), particle budget display (from watchdog).

### Art (hybrid pipeline)

- v1 is 100% procedural: flakes (soft white circles with slight
  translucency/blur), drops (elongated translucent teardrops), splashes
  (procedural crown + droplets), accumulation (white Cairo profile with
  gradient shading). Tuned for cartoon-pleasant, not photoreal.
- Sprites (later phases, gnomes/happenings): AI-generated by the agent during
  development, stored as PNG + JSON frame config (dimensions, frame count,
  anchor, fps). Artist replacement = file swap.

### Performance budget

- Target: < 2–3% of one CPU core at default settings, memory < 30 MB.
- 30 fps update rate (decoupled from shell's 60 fps where possible).
- Accumulation redraws only on depth change, dirty-region discipline.
- All per-frame work O(particles + changed surfaces), no allocations in the
  hot loop.

### Testing and safety

- GJS unit tests for pure logic (wind model, depth-field slumping, collision
  math) run outside the shell.
- Manual test checklist per build: enable/disable, window drag (shake-off),
  maximize/unmaximize, multi-monitor, fullscreen pause, DING icons present,
  watchdog reacts to artificial load.
- Failure mode discipline: any exception in a frame callback is caught,
  disables the effect, and logs — the desktop must keep working even if we
  are buggy.

## Decisions made in conversation

- Build for personal use first, publish later; Wayland multi-monitor designed
  in from the start.
- Target: GNOME Shell 46 now, adaptable to GNOME 4x/26.04 later.
- Hybrid art: procedural weather, sprite creatures (AI-generated initially).
- Approach 1 now, approach 2 (GPU shader) as a later upgrade behind a
  renderer interface.
- Anti-goal governs architecture: watchdog + click-through + exception
  containment are v1 must-haves, not niceties.
- Quality bar references: xsnow's wind playfulness (but richer), Skyrim-town
  snow density (aspirational, GPU phase), SnowPane-style creature happenings
  (later phase).
- Reviewer questions answered by the author:
  - Overview: pile continuity is the requirement; surfaces follow the
    overview transformation, fallback = frozen piles during overview.
  - Rain: limited v1 collection (top-edge water layer, runs down sides,
    drips off); full puddles later.
  - Panels: bottom and partial side panels accumulate; the top panel is
    ignored.
  - Builder calls (accepted by silence, flagged for veto): fullscreen pause
    is per-monitor; only exposed window edges accumulate; close/minimize
    drops snow as loose flakes.

## Open questions (to resolve during build, with fallbacks)

- **DING icon positions:** best path is DING's own DBus/extension interface
  (author-friendly); fallback is approximating icon geometry from DING's
  window + grid settings; worst case, v1 ships without icon interaction and
  it becomes a stretch goal. Investigate in the first week.
- **Exact overlay insertion point** in the shell scene graph so snow renders
  above app windows but doesn't visually cover shell menus/popups — verify
  early with a spike; fallback is rendering above everything except the
  shell chrome groups.
- **Overview geometry reliability** on GNOME 46 (how robustly the shell
  exposes thumbnail positions/scales): determines whether window snow
  follows thumbnails in the overview or freezes in place. Spike in the
  first week; both outcomes satisfy the pile-continuity requirement.

## Left to the builder

- UUID and extension naming/branding.
- GSettings schema key names and prefs dialog layout.
- Specific Clutter/Cairo drawing idioms and GNOME 46 API details.
- Tuning: all physics constants (fall speeds, slump thresholds, bounce
  restitution, shake-off velocity threshold, watchdog budgets).
- Repo tooling: lint (eslint), test runner choice, packaging via `meson` or
  plain zip for installation during development.
