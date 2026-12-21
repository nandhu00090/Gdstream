# portrait-watch Specification

## Purpose

Let phone viewers watch a video in portrait, browse relevant content underneath it and enter or leave fullscreen without ending playback.

## Requirements

### Requirement: Details-first entry
On Android phones, ordinary catalog card taps SHALL open Details first. In-app Play from Details SHALL open the portrait watch screen.

#### Scenario: Select a movie or show
- **WHEN** a viewer taps an ordinary movie or series card on Home, Movies or TV
- **THEN** the appropriate Details screen opens without starting playback
- **AND** pressing Play for the movie or selected episode starts the requested media in portrait after any required format choice

#### Scenario: TV or external playback
- **WHEN** a viewer uses Fire TV or Android TV, or explicitly chooses an external player
- **THEN** the existing TV fullscreen and D-pad flow or external handoff remains available without a forced portrait screen

### Requirement: Pinned video and useful content
The portrait watch screen SHALL keep the video at the top in a 16:9 viewport and provide an independently scrollable area containing title metadata, Watchlist and relevant browsing options.

#### Scenario: Inline video replaces the backdrop
- **WHEN** the portrait player is pinned over movie or series Details
- **THEN** the scrollable pane starts with the actions, synopsis and available quality selector followed by Next Episode when available, then MEDIAINFO
- **AND** the backdrop, Back button, poster, title, badges and Play or Resume button stay hidden for the playing item
- **AND** opening Details while a video is docked retains the standard header, quality position and Play or Resume button

#### Scenario: Episodic content
- **WHEN** the viewer scrolls the episode list below a playing show
- **THEN** the picture remains pinned, the current show and episode are identifiable and the Watchlist action targets the show
- **AND** explicitly playing a different episode selects that episode

#### Scenario: Movie recommendations
- **WHEN** a viewer opens a recommendation under More Movies
- **THEN** its Details appear with the original movie still playing in the dock
- **AND** inspecting or saving the recommendation cannot start it

### Requirement: Presentation-specific controls
The top bar SHALL show only Back/Collapse on the left and Settings and Fullscreen on the right in portrait. The existing landscape top bar SHALL retain its existing appearance, icon order and device eligibility rules.

#### Scenario: Portrait controls
- **WHEN** the portrait HUD is visible
- **THEN** the top bar has exactly the three specified controls with accessible names, no system PiP, Fit/Zoom or extra title labels and no overlap with cutouts

#### Scenario: Landscape and return
- **WHEN** the user presses Fullscreen
- **THEN** the existing immersive landscape HUD appears with Back and its existing PiP, Settings and Fit/Zoom utilities, without added icons or labels
- **AND** pressing the top-left arrow or hardware Back with no higher-priority overlay returns to portrait with the same video

#### Scenario: Back priority
- **WHEN** a sheet, audio picker or player lock has priority and the user presses Back
- **THEN** the existing dismissal or lock behavior runs before any presentation change

### Requirement: Portrait playback settings
The portrait gear SHALL open a dark bottom sheet that fits below the playing video and occupies at most 48% of the screen.

#### Scenario: Narrow phone with HDR playback
- **WHEN** the viewer opens Settings during HDR playback
- **THEN** Audio, Subtitles, Sound & Sync and Speed share one row below the Settings title and close button, with an underline on the selected tab
- **AND** each track list scrolls independently above the safe inset, with a checkmark for the active choice
- **AND** tapping the scrim or close button dismisses the sheet without interrupting playback
- **AND** pulling down from the handle, header or top of the list dismisses the sheet after a quarter-length pull or downward flick
- **AND** the sheet stays usable with gesture navigation or three-button navigation

#### Scenario: Changes carry across modes
- **WHEN** the viewer changes an available track, sync value or speed, dismisses the sheet and enters fullscreen
- **THEN** both presentations report the same active selections and effects
