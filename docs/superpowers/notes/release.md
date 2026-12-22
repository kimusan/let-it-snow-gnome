# Release process

One release = one tag. The tag-push workflow
(`.github/workflows/release.yml`) runs the test suite, stages a
clean copy of the extension (runtime files only - the repo root
is the extension dir, but docs/tests/tools/pristine art never
ship), compiles fresh schemas, packages the `.shell-extension.zip`
via murar8/gnome-extensions-action, uploads it to
extensions.gnome.org (GNOME_USERNAME/GNOME_PASSWORD repo secrets),
and attaches the zip to a GitHub Release.

## Steps

1. Land everything on main; suite green three times.
2. Bump both version numbers:
   - `version` in `metadata.json` (EGO rejects a repeated
     version; use the next integer).
   - `DISPLAY_VERSION` in `prefs.js` - the human-facing string
     the About dialog shows (matches the tag, e.g. `v1.5` ->
     `'1.5'`).
3. Commit the bump, e.g. `chore: bump extension version to 2`.
4. Tag and push - the tag annotation IS the release note: the
   subject becomes the release title, the body the release
   notes. Use an annotated tag with a message worth reading.
   ```bash
   git tag -a vX.Y -m "Release title" -m "The release note body..."
   git push origin main vX.Y
   ```
5. Watch the Actions run; the Release and the EGO upload are both
   created by it.

## Notes

- FIRST RELEASE ONLY: the extension must be registered on
  extensions.gnome.org before the workflow's upload works - the
  upload API only adds versions to an existing extension, and an
  unregistered UUID answers Bad Request (the v1.4 finding).
  Register it once by uploading the zip through the website form
  (https://extensions.gnome.org/upload/): log in, accept the
  Developer Agreement, choose a license. That first web upload IS
  the release for that version; the workflow takes over from the
  next version on.
- The EGO upload needs the extension registered at
  extensions.gnome.org under the same UUID
  (`let-it-snow@kim.schulz.dk`) and the Developer Agreement
  accepted (the action passes accept-tos).
- The zip excludes `gnomes/src/` (35MB of pristine art - the
  packer's input), `gnomes/profiles/` and `Gnomes.zip` (not
  referenced at runtime), and all dev directories. The runtime
  reads `gnomes/packed/` only.
- If the workflow must package without uploading (e.g. testing),
  push a branch with a temporary workflow that omits
  username/password - without them the action skips the upload
  and still produces the zip artifact.
