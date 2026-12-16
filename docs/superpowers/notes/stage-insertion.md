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

(to be filled in after the first re-login with the debug tint enabled)
