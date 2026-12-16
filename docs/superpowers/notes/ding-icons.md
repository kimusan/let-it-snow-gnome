# DING icon surfaces spike (task 14)

Question: how can the extension learn desktop icon positions from DING?

## What was investigated

DING's installed source (`/usr/share/gnome-shell/extensions/ding@rastersoft.com`,
read as plain JS - it ships unminified on Ubuntu 24.04):

- The icons are drawn by a SEPARATE PROCESS (app/ding.js), not by the
  shell extension part. The shell-side extension.js only manages the
  desktop window and X11 window-type emulation. The shell therefore has
  no in-process access to the file items or their actors.
- DBus surface (app/dbusInterfaces.js): only
  org.freedesktop.FileManager1, ArchiveManager1, Nautilus.FileOperations2,
  SwitcherooControl - nothing exposing icon geometry.
- Position persistence: `metadata::nautilus-icon-position` gvfs metadata
  per file (fileItem.js:48, desktopManager.js:450+). Only icons the user
  has manually placed have stored coordinates; auto-arranged icons (the
  default) get computed positions that are never persisted.

## Why the fallback fails

Approximating positions would require re-implementing DING's grid layout
(margins, element size, available-width wrapping from
org.rastersoft.ding settings) AND would silently miss every auto-arranged
icon. Wrong rects are worse than none: snow would pile on invisible
mid-air ledges above the real icons.

## Decision (per the design's worst case)

Defer icon surfaces to a stretch goal. The clean integration is upstream:
DING exposing an API (DBus or otherwise) for icon rects, or accepting a
patch that does. Raster (DING's author) is known to be extension-friendly,
so a small upstream feature request is the right long-term path. The
tracker/surface model already supports `kind: 'icon'` rects, so when the
API exists, integration is a small provider class plus one line in
WindowTracker.sample().
