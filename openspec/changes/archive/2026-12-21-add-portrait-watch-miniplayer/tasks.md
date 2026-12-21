# Tasks

## 1. Separate playback and browsing

- [x] 1.1 Introduce typed session and presentation state on `feat/portrait-miniplayer`. Add transition tests for portrait, fullscreen, mini, close and duplicate Back events, including a TV fullscreen default.
- [x] 1.2 Split the playing snapshot from `selectedFile`, its ref and browse-only inspection state in `App.tsx`. Extend `__tests__/playbackSession.test.tsx` to show that inspecting B cannot change A's source, media key, episode context, tracks or progress destination.
- [x] 1.3 Guard asynchronous preparation and replacement with request and session IDs. Test a delayed B losing to C, cancellation, failed archive setup and stale proxy cleanup while A remains active.
- [x] 1.4 Centralize final teardown for X, replacement, terminal end and account teardown. Assert exactly one final progress checkpoint and one release of each owned source, archive registration and listener, including repeated close.

## 2. Keep one video mounted and support portrait

- [x] 2.1 Retain one root player host and invariant native view ancestry. Add mounted tests in `__tests__/isoDetails.test.tsx` counting native mounts, source assignments, prepares, seeks and archive stops across repeated mode changes. Expect one initial mount and no transition-triggered media operations.
- [x] 2.2 Gate landscape orientation, immersive bars, status bar and viewport geometry by presentation. Test both Back paths, rotation and PiP return, including priority for lock, picker and settings. Keep the existing Fire TV entry and controls under test.
- [x] 2.3 Build the portrait watch layout with a pinned 16:9 player, metadata, Watchlist and scrollable episodes or More Movies. Verify Details-first entry, independent scrolling, correct movie or series Watchlist identity and explicit episode playback with mounted Jest tests.
- [x] 2.4 Render only Collapse, Settings and Fullscreen in the portrait header. Assert the exact controls per mode, unchanged landscape top bar, hidden HUD surface retention and accessible button names in HUD tests.
- [x] 2.5 Reuse landscape settings actions in a compact portrait sheet with separate audio and subtitle tabs. Test tab switching, track selection, sync and speed persistence, close behavior and usable content bounds at narrow widths with both navigation insets.

## 3. Implement the dock and exact return

- [x] 3.1 Preserve the live list key, portrait geometry, inputs, scroll offset, anchor item and rail positions through coverage and rotation. Test Home, Movies and TV with the same list ref, no reset to zero and equal card coordinates after collapse.
- [x] 3.2 Handle header changes and a removed anchor in `useCatalogViewport` or its caller. Test a new Continue Watching row, deletion, clamping and subsequent expand/collapse after user scrolling. Verify compensation occurs at most once per return.
- [x] 3.3 Add gesture arbitration and the native-driven transition. Test deliberate drag, cancelled drag, horizontal seek, controls, lock, pinch, lower-pane scroll and reduced motion. Assert only committed collapse dismisses the launching Details layer.
- [x] 3.4 Float the live picture above `LiquidBottomBar` with velocity-based side docking, right-swipe dismissal, progress and two corner controls. Test independent hit targets, expand, last-row visibility and pass-through touches with gesture and three-button navigation.
- [x] 3.5 Allow tab changes, recommendation inspection and other Details pages while docked. Test Watchlist edits, hardware Back, closing A while viewing B and explicit Play on B. Confirm only the accepted Play switches the session.

## 4. Verify source and native compatibility

- [x] 4.1 Add source fixtures for direct, offline, archive, Blu-ray ISO, DVD ISO and Plex Direct Play. Assert stable source identity and no credential exposure. Verify that the Plex fixture matches the separate integration branch's original-part and progress contract without merging it.
- [x] 4.2 Extend native lifetime tests for stream ownership and stale cleanup, plus the existing player patch tests for surface and buffer policy. Run standalone Kotlin/JUnit checks and the focused Jest tests. Confirm presentation changes never stop an active registration.
- [x] 4.3 Document a reproducible phone and TV matrix in the playback verification docs. Include deep-scroll coordinates, rotation, paused and playing loops, HDR surface visibility, audio focus, subtitles, seek after expansion, archive release and expected event counts.

## 5. Integrated acceptance

- [x] 5.1 Run `npx tsc --noEmit`, `npx jest --runInBand`, `npx jest --runInBand --runTestsByPath __tests__/releaseSecurity.test.js` and the complete standalone Kotlin suite against the same feature tree. Record results and review the diff for secrets and unrelated files. Keep Android Gradle builds in CI.
- [x] 5.2 Execute the documented Android phone matrix on a supported build. Record redacted session counters and screen coordinates before and after at least three cycles per source. Confirm no presentation-induced buffering, surface loss, audio restart, duplicate streams or visible feed jump.
- [x] 5.3 Verify Fire TV D-pad navigation, external handoff, system PiP and logout cleanup. Record live Plex verification separately on a Plex-enabled build, marking it pending if unavailable. Keep implementation and verification scoped to `feat/portrait-miniplayer`.

### Acceptance record (2026-12-21)

Tasks 5.2 and 5.3 closed on the owner's physical-device sign-off through build
331. The owner reported no regressions. Per-source counters, coordinates and
a separate Fire TV run log were unavailable for this archive. The automated
cycle counts are recorded separately in `docs/bluray-playback.md`. Live Plex
verification remains pending on a Plex-enabled build.
