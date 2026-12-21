# Proposal

## Why

On Android phones, playing a title currently forces landscape and Back ends the stream. People should be able to look up another movie or save a show without losing playback, their place in the catalog, or the buffer they built up for a high-bitrate disc.

## What Changes

- Keep ordinary Home, Movies and TV card taps going to Details first. Start in-app playback in a portrait watch screen with a pinned 16:9 video, title metadata, Watchlist and scrollable episodes or recommendations.
- Give portrait its own minimal controls and settings sheet. Preserve the existing landscape HUD and make both Back paths return to portrait on phones.
- Support a downward swipe on the portrait player or Back to reveal the exact original feed position with a live miniplayer above the navigation dock. Support expand, pause, resume and close.
- Keep one player, its source, tracks and stream resources alive through all three presentations. Browsing and Watchlist edits cannot replace the title. Close and explicit playback replacement release the correct session.
- Retain Fire TV navigation, existing system PiP, external playback, offline sources and disc handling. Preserve the Plex Direct Play contract where available.

## Capabilities

### New Capabilities

- `playback-continuity` — Stable playback, source ownership and cleanup across presentation changes and independent navigation.
- `portrait-watch` — Details-first entry, portrait layout, settings, fullscreen and Back behavior.
- `in-app-miniplayer` — Collapse gestures, docked controls, exact catalog position and concurrent browsing.

### Modified Capabilities

## Impact

The main changes will be in `App.tsx`, the player session and HUD components, and catalog viewport coordination. Android window, surface and proxy lifetime contracts need regression coverage. The design requires no new media engine, permission, credential store or server API. Work is confined to `feat/portrait-miniplayer`. The base checkout does not include the separate Plex integration, so the plan calls for compatibility testing without importing that branch.
