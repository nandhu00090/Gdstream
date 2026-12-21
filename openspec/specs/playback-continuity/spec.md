# playback-continuity Specification

## Purpose

Keep the active movie or episode playing continuously as the viewer changes presentation or browses other titles.

## Requirements

### Requirement: Continuous presentation changes
The app SHALL keep one primary playback session, its buffered media, output, timeline and playback selections through portrait, landscape and docked transitions.

#### Scenario: Repeated transitions during playback
- **GIVEN** a playing title with a healthy buffer and selected audio, subtitles and speed
- **WHEN** the user enters fullscreen, returns to portrait, docks and expands repeatedly
- **THEN** picture and sound continue at the expected position with the same settings
- **AND** no transition triggers a player remount, source reload, seek, additional prepare, buffering interval or blank shutter

#### Scenario: Paused or interrupted playback
- **WHEN** the user changes presentation while paused or while audio focus is lost
- **THEN** the transition preserves the paused position or interruption policy and cannot start audio unexpectedly

#### Scenario: High-bitrate and local playback
- **GIVEN** a supported HDR or Dolby Vision title, Blu-ray ISO, DVD ISO, archive entry or offline file
- **WHEN** the presentation changes
- **THEN** the current format, stream registration, audio selection and subtitle timing remain valid without reopening the source
- **AND** an explicit seek after expansion works on the original timeline

#### Scenario: Plex Direct Play compatibility
- **GIVEN** a build with a Plex Direct Play source
- **WHEN** the user docks and expands that source
- **THEN** the same original part and authenticated transport continue, with no new transcoding request or exposed credentials

### Requirement: Explicit ownership of title changes
The app SHALL keep playback and browsing independent. Only a confirmed playback action can replace the active title while browsing.

#### Scenario: Browse B while watching A
- **WHEN** A is docked and the user opens B, inspects versions and edits B's Watchlist membership
- **THEN** the live image, controls and playback progress still belong to A
- **AND** only B's Watchlist membership changes

#### Scenario: Successful replacement
- **WHEN** Play on B succeeds while A is docked
- **THEN** A's progress is saved and its resources released once, B opens in portrait and only B plays
- **AND** late callbacks from A cannot stop B or modify B's progress

#### Scenario: Preparation fails or the user cancels
- **WHEN** preparing B fails, is cancelled or is superseded before handoff
- **THEN** B cannot take over playback or release A's resources
- **AND** any abandoned resources for B are released and the winning session remains usable

### Requirement: Session teardown
The app SHALL perform final progress persistence and playback cleanup exactly once for the owning session when closed, finished or terminated by profile or account teardown.

#### Scenario: Closing a disc while viewing another title
- **WHEN** the user closes the docked disc player while inspecting another title
- **THEN** the old stream, auxiliary audio, proxy activity, audio focus and playback controls are released
- **AND** the inspected title stays open and late cleanup cannot affect a subsequent session

#### Scenario: Account boundary
- **WHEN** the viewer logs out or the active profile is torn down
- **THEN** the old picture and sound disappear and pending playback events cannot update another profile
