# Snow density knob and release packaging — design

Date: Dec 21 2026. Status: approved in conversation (user: budget
knob plus a small heavy-rate raise; GNOME secrets already set,
full extensions.gnome.org upload wanted).

## Why

Heavy snow feels weak and arrives in batches on slow machines.
Two causes found: heavy spawns 120/s but the particle budget caps
actives at 400, so the pool evicts flakes mid-air; and the
watchdog oscillates (shrink 20% after 2 expensive ticks, floor 50;
recover +50 after 10 cheap) — the sawtooth shows as batches. The
budget key is currently display-only, so a user cannot trade CPU
for density. Separately, releases need packaging: the repo root
is the extension dir but ships with docs/tests/tools/pristine art
that must not go into the zip.

## Goals

- New key `auto-performance` (b, default true). On = today's
  watchdog behavior untouched. Off = the watchdog freezes; the
  `watchdog-budget` key becomes the literal, user-editable budget
  (range widened 2000 → 8000), applied immediately on change.
- Heavy spawn rate 120 → 150/s (the "bit" raise; light/medium
  unchanged).
- Prefs Performance group: the auto toggle plus the budget row
  becomes an editable spin row whose subtitle says it applies
  only when automatic performance is off.
- A tag-push (`v*`) GitHub workflow: run the test suite, stage a
  clean extension copy (exclude docs/, tests/, tools/,
  gnomes/src/, .superpowers/, git artifacts), compile schemas
  into the copy, package via murar8/gnome-extensions-action@0.1.1,
  upload the zip to extensions.gnome.org (GNOME_USERNAME /
  GNOME_PASSWORD secrets, accept-tos), and attach it to a GitHub
  Release.

## Non-goals

- No per-intensity budget presets; one knob.
- No spawn-rate setting; the three intensities stay curated.
- No automatic version bump: metadata.json's version is bumped in
  the release commit before tagging (EGO rejects repeats).

## Anti-goals

- No change to watchdog behavior while auto-performance is on.
- No shipping of pristine art (35MB) or dev files in the zip.

## Approaches considered

1. **Freeze-the-watchdog knob** (chosen): one boolean switches who
   owns the budget — the controller (auto) or the user (manual).
   Minimal surface, both modes stay simple.
2. Separate `manual-budget` key — rejected: two keys to keep in
   sync, prefs confusion.
3. Raise rates only — rejected: the eviction cap and the sawtooth
   remain; the user asked for the knob.

## The how, decided

- extension.js: the BudgetController gains an `auto` flag; with
  auto off, `reportCost` returns the user's value unchanged and
  the extension never writes `watchdog-budget` back. The settings
  router applies a manual budget change immediately; `auto` itself
  toggling re-anchors the controller (its `initial` stays the
  schema default, so auto mode never inherits a stale manual
  ratchet).
- The workflow uses the third-party murar8 action (uncertified;
  user-selected), pinned to 0.1.1, with an explicit exclude-list
  copy step so the zip contents stay reviewable.
