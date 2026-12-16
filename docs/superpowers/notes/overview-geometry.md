# Overview geometry spike (task 13)

Question: can the tracker follow window thumbnails in the overview?

## Finding

Yes, robustly. GNOME 46's `WindowPreview` (read from libshell-14.so gresource,
`ui/windowPreview.js`) takes the REAL window actor - `metaWindow
.get_compositor_private()` - and reparents it into the preview's
`window_container` (line 50, 414; `Shell.WindowPreviewLayout`). The overview
does not clone windows; it moves and scales the actual `Meta.WindowActor`.

Therefore `actor.get_transformed_position()` /
`actor.get_transformed_size()` yields the exact on-screen thumbnail
geometry while the overview is open - no access to the workspace layout
strategy needed. Out of the overview, the same calls return the normal
window geometry.

## Decision

WindowTracker._windowRect uses the frame rect when the overview is hidden
(cheaper, exact) and the window actor's transformed geometry when
`Main.overview.visible` is true. Pile continuity holds: profiles are keyed
by window id, which does not change across the overview transition, and
profile-local coordinates map onto the (scaled) rect automatically because
the surface width only changes when the window resizes - during the
overview the surface rect shrinks, so the profile's `width` mismatch is
handled by v1's fixed-at-creation policy (the pile keeps its column count;
the actor is sized to the current rect and the profile is drawn at that
width - visually the pile scales with the thumbnail; acceptable v1
behavior, recorded here).

Minimized windows are filtered by the tracker both in and out of the
overview; their piles drop as flakes exactly as when closing.

## Fullscreen pause

Polled per tick: any `win.is_fullscreen()` on a monitor pauses that monitor
(per-monitor mode), all monitors (global mode), or nothing (never).
The stage's trackFullscreen already hides the overlay actor on fullscreen
monitors; the pause stops the simulation there as designed.
