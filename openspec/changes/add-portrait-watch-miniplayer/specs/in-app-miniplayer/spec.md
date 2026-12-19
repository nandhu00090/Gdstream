# Spec Delta

## Purpose

Let viewers collapse playback into an interactive dock and continue browsing from the precise position where they left the feed.

## ADDED Requirements

### Requirement: Collapse by gesture or Back
A deliberate downward swipe on the portrait video, the portrait collapse arrow or hardware Back in portrait SHALL smoothly dock the current playback when no higher-priority control is active.

#### Scenario: Collapse a playing or paused title
- **WHEN** the user performs any supported collapse action
- **THEN** the launching Details layer is dismissed, the miniplayer appears in the app and the current play or pause state is preserved
- **AND** no system picture-in-picture window opens

#### Scenario: Interactive pull
- **WHEN** a viewer drags the picture down
- **THEN** the touched point follows the finger while the picture shrinks, corners round and Details fades
- **AND** releasing beyond 30% of the path or flicking down commits the collapse, otherwise the picture springs back

#### Scenario: Return to episodes
- **WHEN** the viewer opens an episode from a season list, plays it and collapses playback
- **THEN** the same list, selected season and scroll position remain visible

#### Scenario: Gesture disambiguation
- **WHEN** a viewer scrolls the content below the player, uses a button, scrubs horizontally, uses a multi-touch gesture or releases a short uncommitted drag
- **THEN** the portrait player remains in place and the intended interaction remains usable

### Requirement: Exact catalog return
On collapse the app SHALL reveal the immediately preceding feed, collection or episode list without remounting it, resetting filters, or moving the visible content. The same rule SHALL apply after subsequent browsing and expansion.

#### Scenario: Deep scroll followed by rotation
- **GIVEN** a card at a measured position in a scrolled tab with an unchanged catalog
- **WHEN** the viewer opens Details, plays, enters landscape, returns to portrait and collapses
- **THEN** the same feed instance, tab, filters, visible rows and horizontal rail positions remain
- **AND** the tapped card has the same screen coordinates to the nearest physical pixel on the first revealed frame, without a jump via the top

#### Scenario: Header changes during playback
- **WHEN** a new Continue Watching row or metadata update changes the height above the original visible card while it is covered
- **THEN** the app preserves the visible card's position when the feed is revealed, within scrollable bounds

#### Scenario: Browse again and expand
- **WHEN** the viewer scrolls to a new position with the mini visible, expands it and collapses again
- **THEN** the latest browsing position is preserved without snapping to the original launch position

### Requirement: Docked controls and browsing
The miniplayer SHALL show the live 16:9 picture and a thin progress bar in a rounded card about 48% of the screen width above the bottom-right navigation area. It SHALL allow interaction with the remaining feed, navigation and other Details pages.

#### Scenario: Safe dock position
- **WHEN** the miniplayer appears on a gesture or three-button navigation device
- **THEN** neither system controls nor the navigation bar overlap its controls
- **AND** the user can scroll the last feed row clear of the dock and select navigation tabs

#### Scenario: Independent control targets
- **WHEN** the viewer presses Resize or Close
- **THEN** only the requested action fires and playback never toggles pause
- **AND** Close removes the card and releases playback without resetting the current browsing screen

#### Scenario: Drag or dismiss
- **WHEN** the viewer drags the floating picture vertically or horizontally
- **THEN** the card snaps to either edge at the chosen height between the header and bottom tabs
- **AND** dragging the picture beyond the right edge fades it out and releases the session

#### Scenario: Reveal controls and expand
- **WHEN** the viewer taps the floating picture
- **THEN** Expand, Resize and Close appear briefly and hide automatically

#### Scenario: Return to portrait
- **WHEN** the viewer taps Expand or selects the exact playing movie or episode again
- **THEN** the current video expands to the portrait watch screen with the same session and playback state

#### Scenario: Resize
- **WHEN** the viewer presses Resize
- **THEN** the picture alternates between 48% and 72% of the screen width while remaining clear of both bars throughout

#### Scenario: Other Details while docked
- **WHEN** the viewer opens another Details page and uses Watchlist while the dock plays
- **THEN** both the dock controls and the page remain operable, including the page's Play action
- **AND** Back from that page returns to browsing with the original mini still active
