# Stage insertion spike (task 2)

Candidate: `Main.layoutManager.addTopChrome(actor, { affectsInputRegion: false, trackFullscreen: true })`
per monitor, full-bleed `Clutter.Actor`, `reactive: false`.

Expected properties:
- Above app windows (top chrome).
- No input-region impact (affectsInputRegion: false) - clicks pass through.
- Hidden automatically on a monitor with a fullscreen window
  (trackFullscreen) - complements the per-monitor pause implemented later.
- Shell chrome added after us (menus, dialogs, popovers) draws above us.

## Verification observations

Verified by the author on GNOME 46 / Wayland (2026-12-16):

- Tint sits above app windows - required (weather lands on windows).
- Top-panel menus (Apps, Places, other panel menus) and dock right-click
  menus render ABOVE the tint - shell chrome is usable and unobscured.
- Alt-Tab switcher renders above the tint.
- Overview renders BELOW the tint. This is intended for us: per the design,
  weather keeps falling during the overview and piles follow window
  thumbnails, so the weather layer must draw over the overview scene.
  Input is unaffected (non-reactive, affectsInputRegion false).
- Fullscreen monitor hiding (trackFullscreen) not separately reported;
  per-monitor pause (later task) covers the behavior regardless.

Conclusion: addTopChrome with affectsInputRegion false / trackFullscreen
true is the final insertion method. Debug tint removed after verification.
