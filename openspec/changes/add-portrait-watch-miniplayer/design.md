# Design

## Context

At `a2c9aa8`, `App.tsx` already renders `renderPlayerOverlay()` above the catalog and Details. Its `VolumeVideo` uses `key={playbackIdentity}`. `playbackSession.ts` holds the same source object until that identity changes. Keep both advantages.

Several independent decisions currently share one flag. Internal playback forces landscape and activates immersive bars. A non-null `playMode` blocks the catalog and Details. `selectedFile` and its ref drive browsing, playback, preparation checks and history. Both Back paths reach `closeInternalPlayer`, which clears both media sources and stops the archive proxy. The catalog is mounted underneath, but `homeListKey` includes the responsive column count and `useCatalogViewport.reset()` scrolls to zero.

## Goals / Non-Goals

**Goals**

- Keep one continuous media timeline and one native output across phone presentation changes. A transition itself must cause zero new prepares, source changes, seeks, proxy restarts or rebuffers.
- Separate the playing item, the item under inspection and the user's return position. Make the owner of every callback, resource and Back action explicit.

**Non-Goals**

- No changes to codec selection, HDR routing, disc buffering thresholds, the download engine, system PiP implementation, external players, trailers or TV's fullscreen-first behavior.
- No new navigation framework, Plex login or server discovery, persisted playback state schema, background playback policy or public release. Initial load, explicit source changes and genuine network starvation remain distinct from presentation transitions.

## Decisions

### 1. Keep playback ownership at the app root

Keep a stable host in the current root overlay slot. Its persistent descendants stay in the same order through all presentations, including the viewport, picture transform wrapper, primary video and optional synchronized external audio. Change measured bounds and sibling controls. Avoid a conditional video in each screen, a portal that reparents the view or a second player for the mini preview. Each can break the native surface attachment and buffered timeline.

Separate three concerns in the root coordinator.

| State | Owner and lifetime |
| --- | --- |
| Browsing | Active profile, tab, stack, inspected title, edition, inspection generation and details sheets. Can change while docked. |
| Playback | Stable session ID, resolved file, show and episode context, prepared source, stream handle, selected tracks, clock, progress key, HDR choice, user pause and interruptions. Lives until normal completion, explicit replacement, close or account teardown. |
| Presentation | Portrait, fullscreen or mini, transition progress, measured bounds, active panel and the return anchor. Never contributes to the media key. |

Retain `usePlaybackSource` and the existing player identity. Bind track events, subtitle rendering, progress, Watch Next, ISO watchdogs and external audio to the session. Only an explicit play intent can prepare another browsed title. Keep the existing player during preparation, use a separate request generation and commit the winner once. Cancelled or failed preparation releases only its unclaimed handle. Check native registration ownership before preparing a second archive so a Details probe or failed replacement cannot evict the playing one.

On Close, persist the final position against the playing item, invalidate pending callbacks, release primary and auxiliary sources through the existing idempotent detach path, stop the matching proxy, clear timers and restore window state. Use the same resource rules on logout, profile teardown, terminal completion and explicit replacement. Never clear a newer registration or unrelated browsing state.

### 2. Treat Back and window changes as presentation events

| Input on phones | Result |
| --- | --- |
| Ordinary card tap | Open Details without starting a session |
| Play accepted | Open portrait, retaining launch context |
| Portrait Fullscreen | Enter landscape and immersive bars |
| Landscape arrow or hardware Back | Return to portrait |
| Portrait arrow, hardware Back or committed swipe | Dismiss the launching Details layer and dock |
| Mini body tap | Show or hide temporary controls |
| Mini Expand | Return the current session to portrait |
| Mini drag or swipe past the right edge | Snap to either side at the chosen height or dismiss playback |
| Mini Resize or X | Toggle picture size or close without expanding |
| Hardware Back during mini browsing | Dispatch to the visible browsing layer |

Handle overlays, lock and current panel dismissal before presentation Back. Route both player Back inputs through one transition function. Coalesce duplicate callbacks during rotation. Use current window dimensions, the non-collapsible viewport's layout and safe insets as geometry inputs. Restrict the unconditional landscape lock, hidden status bar and `setPlayerWindowActive` immersive behavior to fullscreen. Keep native PiP events separate from mini state and restore the prior presentation on return. The manifest already handles configuration changes. Avoid launching a second Activity or applying a portrait lock to TV.

Reuse the current landscape `StudioHud` and top-right controls verbatim, including existing visibility gates. Add no landscape labels. Portrait gets only Collapse, Settings and Fullscreen on top. Keep the 16:9 video fixed while the lower pane scrolls independently. Resolve Watchlist with the same profile and canonical movie or series key as Details. Feed episode choices from the playing show and More Movies from the catalog. Opening recommendations inspects them without autoplay.

### 3. Preserve the catalog instance and its geometry

Capture the feed identity, tab, stable visible item, pixel offset within that row, raw vertical offset and relevant rail positions when opening Details. Include header height, row metrics and visible column count. Hold the covered list's portrait dimensions, key and ordered inputs through fullscreen rotation. Let only the player react to the landscape layout. Keep horizontal rails mounted and hold disruptive header or row changes until they can be reconciled without moving the visible card.

On collapse remove only the playing Details layer and preserve the underlying folder and season list, restore the dock and unblock catalog touch, accessibility and viewability. Keep the native offset if unchanged. If layout changed, compensate once by measured anchor displacement before revealing the feed, with animation disabled. Never call a category reset, synthesize a Home tab selection or restore an offset on every render. A raw offset alone drifts when Continue Watching changes the header. If the anchor was deleted, preserve the nearest surviving row and clamp to bounds.

Release the hold as soon as browsing resumes. Capture the user's latest browsing position before subsequent expansions. A new Details page opened while docked owns its own history and Watchlist target. Closing the mini must leave that page intact.

### 4. Coordinate gestures, surfaces and sheets

Claim a downward, predominantly vertical, single-finger drag starting on free portrait video space. Exclude buttons, scrub, lock, active sheets, pinch, horizontal seeking and lower-pane scrolling. Preserve existing landscape brightness, volume and zoom gestures. Use Android raw touch coordinates and a direct Animated event to move the picture on the UI thread. Account for the shrinking distance from the touched point to the top edge. Commit past 30% or on a downward flick and spring back for shorter pulls. Reduce motion when requested. Animate transforms and opacity with the native driver, then commit final viewport bounds in place. Avoid driving layout from React state every frame.

Keep the 16:9 player mounted at portrait size. Scale, round and translate the picture to the floating position while fading Details. Reverse the same transform to expand. Constrain both card sizes between the measured header and bottom navigation including system insets. Reserve end-of-list clearance without moving the first visible row. Handle touch in a separate overlay matching the card bounds, leaving the rest of the screen interactive. Maintain readable contrast, 44 dp minimum touch targets and focus visibility.

Reuse `StudioSettings` tab content, selection and callbacks. In portrait, put the title and close button above a four-tab row. Give audio and subtitles separate scrollable lists with bottom inset padding. Place the sheet below the measured video as a sibling in normal Android composition. This avoids overlap with the HDR surface and avoids moving the player into a dialog. Preserve the native shutter, retained frame and single-owner detach policy in `scripts/patch-player-mount.js`. Keep the fullscreen HUD attached to the full viewport.

## Risks / Trade-offs

- Surface resize or vendor rotation can cause a blank frame even with stable JS refs → compare native player, output attachment, load and buffering events on physical HDR/DV hardware. A transition-induced restart blocks acceptance.
- A late media probe or previous Play promise may target the wrong item → guard results by browsing or playback generation and verify history and proxy ownership with two titles.
- Catalog measurement can change during rotation or hydration → compare actual visible keys and screen coordinates before and after collapse, including horizontal rails and deep list positions.
- Detached Bluetooth, focus loss and PiP can race with controls → maintain independent user pause and interruption state. No transition should clear either.
- Plex exists on `origin/feat/plex-integration` at `b397486`, outside this baseline → use the existing Direct Play contract as a fixture and require a combined device check before claiming live Plex support. Keep authenticated headers in native transport and out of logs and test output.

## Migration Plan

Introduce ownership separation under the current fullscreen behavior first. Then enable the three presentations for Android phones on `feat/portrait-miniplayer`, retaining the TV path. Validate with Jest, TypeScript, standalone Kotlin and release security tests, followed by device checks. No persisted data migration is needed. If continuity or surface checks fail, revert the presentation wiring on the feature branch and retain the existing fullscreen entry and cleanup path.
