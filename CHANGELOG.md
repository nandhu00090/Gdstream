# Onyx release notes

## [2.0.19-motion.20]

- Show each episode once and switch releases from Series or Episode Details.
- Remember the selected season quality for playback, Continue Watching and Next Episode.

## [2.0.19-motion.19]

- Match season subtitles against TV series and clear stale folder metadata after renames or identity changes.
- Refresh placeholder episode names and missing stills in the background while cached episodes stay visible.

## [2.0.19-motion.18]

- Keep the four bottom tabs evenly spaced and center the sliding pill as labels change.
- Open Continue Watching with a 140 ms depth push while playback starts. Reduced Motion uses a fade.

## [2.0.19-motion.17]

- Keep movie posters flying on cold starts and after scrolling by using the tap and card layout when Android cannot immediately measure the artwork.
- Check that a recycled card still shows the same movie before flying back to it.

## [2.0.19-motion.16]

- Measure the tapped movie poster again after scrolling and start its 240 ms flight with the Details screen.
- Keep the destination hidden through disc inspection and reveal it on landing. Rank recommendations after the flight.

## [2.0.19-motion.15]

- Open the next movie with a short depth push when its selection interrupts a returning poster.
- Cancel returning posters on drag and ignore late measurements and animation callbacks from earlier selections.

## [2.0.19-motion.14]

- Hide the catalog poster until its return flight lands. Touching or dragging the grid cancels the flight immediately.
- Fade Movie Details back to the catalog when the original poster is offscreen or its cell has been recycled.

## [2.0.19-motion.13]

- Keep trailer Settings and Back tappable as fullscreen opens.
- Resize the Quality and Language lists with the trailer window and retain available tracks through repeated rotations.

## [2.0.19-motion.12]

- Keep the flying movie poster in its own slot while the Details Hero shows a landscape or a dark gradient.
- Prefetch visible movie landscapes alongside Series artwork. Show cached backdrops immediately and fade in cold images over 150 ms.

## [2.0.19-motion.11]

- Open More Like This recommendations directly on an opaque surface. Movie posters fly only from the catalog.
- Prefetch landscape artwork for visible Series cards and fade cold artwork over a dark gradient. Show Play while episodes load.
- Shorten Details transitions and give the opening frame priority over uncached requests.

## [2.0.19-motion.10]

- Open Episode Details with the same depth transition as Series and return to the same spot in the episode list.
- Show the episode backdrop immediately and keep the thumbnail in place. Only movie posters fly into Details.

## [2.0.19-motion.9]

- Keep the Series Back button and Hero aligned with the status bar from the first frame.
- Show available Series badges immediately and reserve their row while episode details load.

## [2.0.19-motion.8]

- Show movie and episode controls, badges and cached cast as soon as Details opens.
- Hand the episode thumbnail to the backdrop on landing and reuse loaded Series artwork on return.

## [2.0.19-motion.7]

- Ease the Series page over the still-visible catalog grid and reverse the motion on Back. Show the cached poster behind the Hero until the landscape artwork fades in.

## [2.0.19-motion.6]

- Open series in a dark expanding panel and collapse it back to the original card without stretching the poster. Use a short fade for PiP, reduced motion or unavailable cards.

## [2.0.19-motion.5]

- Fly the episode thumbnail or series poster back to its visible card on Back.
- Reuse warm season and archive listings and keep shared Details controls and cast in place on Next Episode.

## [2.0.19-motion.4]

- Expand series and episode artwork into Details and ease back to the previous list on Back.
- Keep the Filter label below its icon and center unselected filter and sort options.

## [2.0.19-motion.3]

- Start movie and series artwork transitions directly from Home and More Like This taps.
- Keep Hero metadata aligned on return and show cached artwork while Details loads.
- Accept immediate mini-player dismiss swipes and start expansion before rebuilding Details.
- Open Search promptly and warm profile images during launch.

## [2.0.19-motion.2]

- Keep Home artwork and title information ready across tab changes.
- Open attributes and rating details in themed popovers and connect posters to Details.
- Coordinate profile selection, episode artwork, playback controls and mini-player progress.

## [2.0.19-motion.1]

- Reveal Home and placeholder artwork during launch and retain artwork until new images load.
- Show cached technical specs immediately and tuck extra metadata into an accessible badge.
- Synchronize tab, picker, search, episode and download feedback with their active states.

## [2.0.18]

- Watch trailers above Details, change quality or language, and switch to fullscreen and back without restarting.
- Swipe up to enter fullscreen. With controls visible, swipe up for Watch Next or down to return to portrait.
- With controls hidden in fullscreen, swipe on the left for brightness or on the right for volume and up to 200% PCM boost.
- Browse more smoothly during floating playback, with darker navigation bars, faster episode lists and steadier artwork as the Home carousel loops.
- Resume at the saved timestamp and skip the profile picker for an unlocked single or remembered profile.
- Improve Blu-ray seeking, audio buffering for TrueHD and DTS-HD, and fullscreen rotation during 4K playback.

## [2.0.17]

- Watch in portrait with the video pinned above Details. Switch to fullscreen and back without restarting playback.
- Swipe down to keep watching as you browse. The floating player remembers your place in the catalog or episode list and moves above the keyboard when you type.
- Tap the floating picture to expand it, use the corner controls to pause or close, or swipe past the right edge to dismiss.
- Switch quality at the current position, jump to the next episode and adjust audio, subtitles, sync and speed in portrait.
- Choose Dolby Vision or HDR10 in a compact picker. See episode stills or movie artwork while the next stream loads.
- Release old stream requests promptly when changing titles and give playback priority over background media scans.

## [2.0.16]

- Home refreshes missing Hero logos and stale posters in the background and retries a failed logo download.
- Fast swipes advance one title at a time, with adjacent slides prepared across both ends of the carousel.

## [2.0.15]

- Home and Details recover retired TMDB IDs and refresh backdrops, logos, overviews and cast photos together.
- Title matching handles subtitles, alternate sequel numbers, ampersands and shifted or missing release dates.

## [2.0.14]

- Onyx now mixes multichannel audio to stereo for Bluetooth headphones and other stereo outputs, including during Blu-ray ISO and MKV playback.
- Audio follows output changes during playback and preserves surround sound on compatible PCM devices.

## [2.0.13]

- External Blu-ray playback reuses in-flight disc reads when a player reconnects to change audio.
- DVD playback can prepare adjacent segments concurrently while keeping encoding in order.
- Video output detaches earlier on exit, and trailers defer browser startup and release the browser on close.

## [2.0.12]

- Player startup skips the unused native controls and spreads initialization across frames.
- Playback cleanup detaches the video output once and cancels pending layout work when leaving the player.

## [2.0.11]

- External playback renews access in the background and ignores delayed launches and Stop actions from older sessions.
- Temporary network failures keep verified sessions available, with local playback for up to 24 hours after token expiry.
- Disconnecting headphones pauses playback. Calls and brief audio interruptions respect your pause and volume settings.
- Archive registrations and ZIP indexes now evict older entries to limit memory and disk use.

## [2.0.10]

- Player startup prepares playback resources in the background and defers Watch Next artwork until the stream loads.
- ISO reads and writes can proceed in parallel. Leaving playback cancels pending setup and detaches the video surface before releasing the player.

## [2.0.9]

- The startup theme stays quiet in Silent, Vibrate and Do Not Disturb modes, or when media volume is zero.

## [2.0.8]

- Push alerts prefer English or Tamil title artwork, with Tamil first for Tamil originals.
- Profile and notification loading screens now preview the upcoming layout. Details keeps badges on one line and reserves space for cast portraits.

## [2.0.7]

- New series alerts use episode metadata and matching TV backdrops.
- Notification taps show a loading screen while Onyx finds the title. Details reserves space for playback controls, badges and season labels.

## [2.0.6]

- Home ranks each series by the newest season in your library, falling back to its premiere when a season cannot be matched.
- The Hero carousel now features up to eight titles and fills in missing release dates and artwork for current-year movies across the library.

## [2.0.5]

- Read the expandable synopsis directly below the playback actions. About keeps the title information at the bottom of Details.
- Home pairs textless widescreen backdrops with transparent TMDB logos when available and refreshes older artwork automatically.
- Featured titles follow movie release dates and the latest aired TV episodes. Recently Added still follows Drive uploads.

## [2.0.4]

- Match titles with spelled-out numbers and TV season subtitles more reliably, restoring missing ratings, cast photos, overviews and widescreen artwork.
- Find the expandable synopsis and title information in About at the bottom of Details, below MediaInfo and Cast & Crew.

## [2.0.3]

- Home and Details prefer widescreen TMDB backdrops and refresh incomplete artwork automatically.
- Details opened from notifications now match filenames with punctuation and load the synopsis, cast portraits and full credits for the top 12 actors.

## [2.0.2]

- Receive new movie and series alerts in the background, with poster art and shortcuts to Play Now or Details.
- Catalog sync and push alerts share a history to prevent repeats. Android notification settings drop obsolete channels.

## [2.0.1]

- Get one new-title alert per catalog sync, with artwork and shortcuts to play or view details.
- Track download speed and remaining size, pause or resume transfers and open saved titles from notifications.
- See release highlights and verified update alerts while progress and playback services stay quiet.

## [2.0.0]

- Tap a Continue Watching card to resume or hold it to open movie or series details.
- Catalog sync clears deleted Drive titles from Continue Watching while keeping offline entries.
- Check for Updates now lives in one place under Profile & Settings → Library & System.

## [1.9.109]

- Routed metadata and artwork exclusively through the authenticated proxy and removed legacy library login credentials.
- Hardened release signing checks, archive request validation, diagnostic redaction and Worker access management.

## [1.9.108]

- Added signed-in access to TMDB metadata and artwork, with automatic session refresh for expired credentials.

## [1.9.107]

- Excluded app data from Android backups and device transfers. Added security checks before each APK release.

## [1.9.106]

- Blu-ray ISO playback reuses upstream connections and reads ahead continuously, with larger UHD requests on phones with enough memory.

## [1.9.105]

- DVD ISO playback now reads upcoming video chunks in parallel and cancels stale reads when you seek or stop.

## [1.9.104]

- Fixed HTTPS certificate checks that could prevent library and disc streams from opening or seeking on Android.

## [1.9.103]

- Onyx requires HTTPS for remote connections and issues temporary access tokens for local playback and downloads.
- Five incorrect profile PINs start a 30-second cooldown. Further misses extend the wait to two minutes, then five.

## [1.9.102]

- Onyx now encrypts saved sign-ins with Android Keystore and migrates existing sessions automatically.
- Debug logs and crash reports mask credentials. Startup and update checks now verify the same signing identity.

## [1.9.101]

- Tapping posters on phones now gives subtle press feedback without a white outline. TV cards retain their D-pad focus ring.

## [1.9.100]

- My List now uses a single heart tap and shows a guide when empty.
- Scrubbing shows the time without loading or decoding preview images.

## [1.9.99]

- Downloads flags files removed from storage and offers Re-download or Remove. Play and Resume stream online when the local copy is missing.

## [1.9.98]

- Large downloads use up to eight HTTP/1.1 connections and 1 MiB writes. Onyx reduces concurrency on rate limits and saves partial buffers on pause.

## [1.9.97]

- Tap Saved to open Downloads and go Back to the same title and quality.
- Large downloads use four verified ranges with independent retries, larger writes and a smoother speed readout.

## [1.9.96]

- Trailers get translucent controls, softer edge shading, a responsive scrubber and a rounded Quality and Language panel.
- Trailer controls stay visible while paused, scrubbing or choosing settings.

## [1.9.95]

- Continue Watching slides back into bounds when you remove cards near the end.
- Double-Back now closes the Android task and process so Onyx starts fresh when reopened.

## [1.9.94]

- Press Back twice within two seconds on Home to exit. Hold the profile avatar to switch viewers directly.
- Synopsis toggles on phones now use subtle press feedback without a focus border.

## [1.9.93]

- The ONYX logo stays in place when Who’s Watching opens at launch. The in-app switcher keeps the Home header hidden.

## [1.9.92]

- Settings keeps the profile row compact and puts Device Specs in one place.
- Debug Mode stays off by default and remembers your choice across restarts, including boot-time logging.

## [1.9.91]

- Profile & Settings now puts profiles, preferences and library actions in a compact list with the installed version and build.
- Debug Logs and Downloads logging are off by default and require explicit activation each session.

## [1.9.90]

- Home keeps its ambient glow as Search opens and fades it gently behind results.
- Dark Android navigation bars and inset-aware sheets keep controls and catalog titles clear of three-button navigation.

## [1.9.89]

- Switch profiles from the new header avatar and find catalog refresh, startup sound, updates and diagnostics in Profile & Settings.
- Tap ONYX to scroll to the top or hold it to open Debug Logs. Search clears on profile changes and dismisses the keyboard when you open a result.

## [1.9.88]

- Frosted Detail headers and sheets now complement smoother artwork loading, tactile controls, and a ruby burst when saving to My List.
- Swipe down to cancel Logout or Exit on mobile.

## [1.9.87]

- Home poster taps open the displayed title even while the catalog refreshes or combines editions.

## [1.9.86]

- Mobile catalogs recycle poster cells and reuse loaded artwork. An obsidian shimmer fills loading frames, and Hero metadata clears between slides.

## [1.9.85]

- Home picks up the featured artwork’s color behind the header. Backdrops and approved title logos reveal together, with subtle depth as you swipe.

## [1.9.84]

- Android navigation haptics now use a short tactile pulse when the phone cannot confirm support for a native tick or click.

## [1.9.83]

- Catalog art scrolls beneath a frosted Home header and floating navigation capsule on Android 12+. Tab switches and filter swipes pair spring motion with subtle touch feedback.

## [1.9.82]

- A luminous ruby-rose overlay travels across the white startup letters, with the corner star lighting up as the highlight fades from X.

## [1.9.81]

- The startup letters emerge in white. A brief rose highlight travels from N to Y to X, clearing as the corner star lights up.

## [1.9.80]

- Onyx opens on obsidian with a ruby charge, rose-to-white lettering, and a star glint on the X. The logo now glides into the header while profile loading finishes.

## [1.9.79]

- The real ruby gem springs into view with crimson shockwaves and staggered lettering. The Home glide now follows the shimmer directly, independently of the burst animation.

## [1.9.78]

- A native vector intro builds the ruby ring, reveals the ONYX lettering, and sweeps a highlight across the wordmark before it glides into Home.

## [1.9.77]

- The ruby ring assembles into ONYX on obsidian and docks before profiles or Home appear. The Hero reserves its space while loading to keep Continue Watching steady.

## [1.9.76]

- The startup and profile-picker logos now glide into the Home header as the catalog fades in. Returning viewers go straight to Home after profile selection or PIN unlock.

## [1.9.75]

- The mobile Home dock pairs a midnight surface with a slate-blue glass tab indicator. Swipe to reveal Filter as a fifth labeled slot, with a matching pill and cyan dot when filters are active.

## [1.9.74]

- The mobile Home dock now uses a smoky-grey sliding tab indicator. Swipe right on the bar to reveal filters. Active filters stay visible, and the control retracts after inactivity or a reset.

## [1.9.73]

- Restored regional trailer discovery, including Tamil releases from distributors without a YouTube verification badge. After a bot check, Onyx opens subsequent trailers directly in the WebView for 12 minutes and continues through same-language alternatives when an embed is blocked.

## [1.9.72]

- Trailers can play in native Media3 with separate video and audio streams and exact-quality switching. Onyx tries same-language alternatives for blocked trailers and retains the WebView for playback failures.

## [1.9.71]

- Landscape trailers extend behind the camera cutout. The buffering ring and label stay centered on the play button as controls appear and fade.

## [1.9.70]

- YouTube trailers recover from HTML5 Error 5 at the last playback position, retaining the selected quality or the active 4K rendition on Auto. Debug Logs report both recovery attempts and their outcome.

## [1.9.69]

- Trailers retry frozen playback at the selected quality, suppress Android’s default video poster, and cover landscape display cutouts.

## [1.9.68]

- Phone PIN entry now uses the keyboard’s own keypress feedback. The Fire TV keypad retains its tactile tick.

## [1.9.67]

- Sign-in checks cloud profiles before opening the profile picker or first-profile setup. Existing devices restore missing cloud profiles with their saved lists and watch progress.
- Debug Logs now include Firestore profile sync errors and failed saves retry from local storage.

## [1.9.66]

- The phone PIN sheet stays above the Android number pad during setup and unlock. Tap the PIN boxes to reopen a dismissed keyboard.
- Enlarged and aligned the ruby emblem and NYX lettering on the profile picker.

## [1.9.65]

- Profile PINs use four masked boxes and the phone keyboard. Fire TV keeps its remote keypad. Existing PINs upgrade after successful verification for faster future unlocks.
- Enlarged the selected avatar in the profile editor and aligned the ruby emblem with the NYX wordmark.

## [1.9.64]

- Choose from 20 bundled character avatars, create or edit profiles, and unlock PIN-protected profiles with a keypad.
- Switch profiles from the Onyx menu, see registered device usage, and choose whether to remember the last profile on launch.

## [1.9.63]

- Accounts support two registered devices by default. Signing out frees a device slot.
- Added cloud-backed storage for up to five profiles, with optional PINs and first-profile migration of My List and Continue Watching.

## [1.9.62]

- Home keeps its bottom bar, selected-tab spotlight, and Filter Orb in place when returning from Android Recents.

## [1.9.61]

- Series playback and MediaInfo now resolve ZIP/RAR episodes against the active archive index, including after returning from the player. MediaInfo retries a missing local registration once.

## [1.9.60]

- Home navigation now meets the bottom edge, with a gliding spotlight under the selected tab and a floating Filter Orb above My List.
- Tab switches, filters, saves and download transitions use Android touch feedback in place of interface sounds and follow the system haptics setting.

## [1.9.59]

- Home sorting, Dolby Vision and movie collections now live in the filter orb beside the floating dock.
- Navigation, reactions and download transitions play short crystal tones in normal ringer mode. A custom caret keeps the masked password field clear on Android.

## [1.9.58]

- A floating glass dock switches Home filters. Hold the My List heart on a movie or series to choose a reaction and save it.
- Movie and episode Details show live download progress inside the action tile and a green check when the file is saved.

## [1.9.57]

- A new Onyx sign-in card lets masked password dots tumble, bounce and respond to touch after a failed attempt. A verified sign-in gathers the dots into a checkmark before the welcome reveal.

## [1.9.56]

- Home Refresh bypasses the TMDB proxy cache for worldwide artwork. When no landscape image is listed, it uses a distinct backdrop from title details and records that path in Debug Logs.

## [1.9.55]

- Home Refresh recognizes resized copies of the same poster and rechecks TMDB for regional backdrops. Hero and Details share the repaired artwork across launches, and Debug Logs show which image was selected.

## [1.9.54]

- Home Refresh picks up newly added regional TMDB backdrops for Hero and Details, including series previously showing a poster.

## [1.9.53]

- Series artwork keeps its full frame. A white Start or Continue button plays the episode, and tapping an episode row opens its details.
- Confirming Exit removes Onyx from Recents. Reopening starts the logo reveal and honors your startup sound preference.

## [1.9.52]

- Series headers fill the screen and prefer English title artwork. Season menus show just the season number, and episode thumbnails and titles fade in over a ruby shimmer. Hold an episode for details.

## [1.9.51]

- Series open on a dedicated page with an inline season picker, episode stills and progress, and one-tap Start or Continue. Back restores the catalog or search results.

## [1.9.50]

- The Onyx logo reveal has an original two-beat startup sound. Tap the Onyx logo to preview it or turn it off. Opening a movie or trailer cuts the sound immediately.

## [1.9.49]

- YouTube trailers center the picture in the embed viewport and start with captions off. Settings now offers available caption languages and playback speeds, with room above the scrubber for subtitles.

## [1.9.48]

- Blu-ray seeks align DTS-HD and video to the indexed video timestamp. Playback can keep reading for a starved track at its buffer target, with bounded allocator headroom.
- UHD Blu-ray playback reads ahead in five 8 MiB ranges and evicts consumed chunks as the window advances.

## [1.9.47]

- Blu-ray seeks align DTS-HD audio to a complete core frame. If FFmpeg rejects the HD stream, Onyx retries the selected language in DTS core.
- Blu-ray playback now caps its sample buffer and ISO read-ahead memory. Fatal Java exceptions retain their top stack frames in Debug Logs after restart.

## [1.9.46]

- Copy the full session from Debug Logs and inspect HDR support and hardware decoders in the redesigned device panel.
- Onyx asks before signing out or exiting from Home. Back still dismisses the current overlay first.

## [1.9.45]

- Home and Search show saved posters with the first catalog rows. New titles load in parallel, with visible posters and the current Hero backdrop warmed ahead of offscreen artwork.

## [1.9.44]

- Metadata and artwork now load through the Onyx TMDB proxy, including posters saved by earlier versions. If the proxy is unavailable or rate-limited, metadata requests retry directly with TMDB.

## [1.9.43]

- The ruby-and-chrome Onyx ring now appears on the Android launcher, TV banner, splash, and in-app header. Launcher icons use a dark crimson background and support Android 13+ themed colors.

## [1.9.42]

- The Collection header fades to solid Onyx as you scroll, keeping movie cards clear of the Back button, collection title, and status bar.

## [1.9.41]

- Open movie collections from Home or Search to browse the films you own in release order, resume a part, or start the next one. Collection cards use official TMDB artwork or a collage of your movie posters.

## [1.9.40]

- In Details → Full Specs, swipe down on the header or a spec tile at the top of the list to dismiss MediaInfo.

## [1.9.39]

- MediaInfo and Select Quality now follow your finger from the title bar or the top of the list. A deliberate downward pull or quick flick dismisses either sheet.

## [1.9.38]

- The Episodes equalizer follows playback. Locking gives centered feedback, and a tap reveals a compact unlock control on the right.
- Swipe down to dismiss MediaInfo or Select Quality. Update offers have a swipe-away Home banner and bulleted release notes with a Later action in the Android shade.

## [1.9.37]

- Home and Series render smaller batches of cards and request artwork at its display size. The Hero carousel pauses when scrolled offscreen.
- Details opens before loading the cast and recommendation rails, which now render cards as they enter view.

## [1.9.36]

- Playback ticks and swipe indicators update independently of the catalog. Progress saves every 12 seconds and on pause or exit.
- Play shows its loading state during preparation. Covered screens pause background work, and Search waits for a short typing pause before filtering.

## [1.9.35]

- Player cards show quality on the thumbnail. Episodes pair the air date and runtime with a three-line synopsis. Watch Next pairs titles with genres and prefers landscape artwork with the title already printed.

## [1.9.34]

- Home Hero checks backdrops for printed titles before fading in a logo. Continue Watching now recovers from failed or stalled episode stills using series landscapes and posters.

## [1.9.33]

- Home Hero now ranks recent WEB movies by the later of their TMDB release and Drive upload, including titles with confirmed digital dates. The carousel updates as refreshed listings and landscape artwork arrive, while catalog reuploads retain their original release dates.

## [1.9.32]

- Home Hero recognizes more regional OTT release tags and ranks recent TMDB movies with a single backdrop by release date, even before they receive a score. Unrated titles show their certification, genres and quality without a star rating.

## [1.9.31]

- Details now shows one selected version above Play, with the available quality tiers at a glance. Open the card to compare files and switch versions in a bottom sheet.

## [1.9.30]

- Home Hero metadata fades and lifts with each swipe. The centered page dots brighten and expand in step with the artwork, including when the carousel loops.

## [1.9.29]

- Details keeps the current backdrop visible until the next still loads and finishes fading in. Slow or broken slides are skipped, and older full-size TMDB images load at mobile-friendly width.

## [1.9.28]

- Home Hero ranks recent WEB-DL and WEBRip movies alongside digital premieres and new TV episodes by date. Confirmed premieres win same-day ties, and re-uploading a classic alone cannot move it into the carousel.

## [1.9.27]

- Opening Details or refreshing Home retries missing TMDB ratings, synopses and credits, even when artwork is already cached.
- Repaired metadata updates the open Details screen, edition cards and Home Hero together. Cast portraits and verified ratings survive later catalog reads.

## [1.9.26]

- Home and Details repair incomplete TMDB records in the background. Regional sequels get a second search without the year filter so their synopsis, runtime, credits and cast photos can load.
- The Home Hero can feature recent WEB releases that lack a listed digital date. Confirmed digital and TV premieres keep priority, and uploading a classic does not give it a new premiere date.

## [1.9.25]

- The Home Hero shows the age rating, TMDB score, year and up to two genres below the artwork, with quality at the right and page dots centered underneath.
- Age ratings prefer India and fall back to the US. Existing featured titles pick up ratings and genres in the background.

## [1.9.24]

- Tap the Home Hero artwork to open Details. Ratings, year, quality and page indicators now sit in a single row below the image.
- Textless backdrops show a fitted title logo or text title. Artwork with its own lettering stays unobstructed, including while older cached artwork is checked.

## [1.9.23]

- Home features textless cinematic backdrops and original-language title logos when available. The grid uses titled posters, and Continue Watching uses landscape artwork.
- Details opens on a different still when available. Tap the compact header to change scenes, or let it dissolve into the next one. Older cached artwork upgrades automatically.

## [1.9.22]

- Hold a clear spot on the video for half a second to lock. A crimson ring contracts around your fingertip, and the right-edge lock orb snaps shut. Tap the screen to reveal the orb, then tap it once to unlock.
- On Fire TV, hold Select with the controls hidden to lock. Press Select to wake the orb and again to unlock.

## [1.9.21]

- Tap the locked player to reveal Hold to Unlock. A short tap keeps playback locked, and a completed hold gives a light haptic pulse.
- Home’s seven featured titles prioritize recent digital premieres and returning shows. Release dates are cached across restarts, and the library’s Newest sort still follows uploads.

## [1.9.20]

- The player remembers your audio track, subtitle track, and explicit Subtitles Off choice. Episodes inherit the series preference until you choose their own.
- Continue Watching restores saved track choices after reinstall or sign-in on another device, including disc and archive titles.

## [1.9.19]

- Home keeps your place while posters, ratings and movie editions load. Changing a filter, sort order or search, or refreshing manually, returns the catalog to the top.
- Fixed-height catalog rows stay visible during fast swipes, with more rows rendered ahead and a short poster fade.

## [1.9.18]

- Series and player episode cards remember stills, titles, ratings, and synopses across restarts. On a first visit, episode cards show a placeholder while artwork loads.
- Continue Watching loads the playing season first, then the other available seasons, including episodes inside ZIP archives.

## [1.9.17]

- Swipe up from the thumbnail strip to browse Watch Next and Episodes in one full-width player tray. Choose a season to see episode stills, descriptions, and saved progress. Episodes opens on the currently playing episode.

## [1.9.16]

- Player controls and Watch Next use a full-screen overlay in Fit, Fill, and pinch zoom. Volume and brightness meters clear the camera cutout and animate smoothly during edge swipes.

## [1.9.15]

- Player controls fade edge to edge, align with the display cutout, and keep the buffering indicator centered. Transport buttons and the seek thumb respond with a gentle spring.
- Swipe Watch Next over the picture or tap its chevron to browse. Swipe down or tap outside to return to playback.
- Disc inspection failures show a short connection message and a retry button in Details.

## [1.9.14]

- Direct MKV and MP4 playback now allows 80 seconds of retry backoff while mobile DNS recovers.
- Android release builds cache Gradle task outputs between runs and skip release lint during APK assembly.

## [1.9.13]

- Direct MKV and MP4 playback retries transient network failures for 50 seconds of backoff while mobile DNS recovers. Each scheduled retry appears in the debug log.

## [1.9.12]

- Direct MKV/MP4 and ZIP/RAR playback retries brief mobile network outages. Archive streams reconnect at the interrupted byte.
- Standalone M2TS playback uses six concurrent reads and bounds startup PCR sampling.
- Continue Watching opens indexed Blu-ray and DVD titles at the saved position. Stopping playback cancels pending disc reads and retries.
- Concurrent MediaInfo inspections share one header and tail scan per archive entry.

## [1.9.11]

### Fixed
- Continue Watching and timeline seeks on indexed Blu-ray ISOs keep their place when the stream reconnects. If the requested position stays unavailable, Onyx shows a retry message.
- Disc streaming gives brief mobile DNS outages more time to recover during playback.

## [1.9.10]

### Improved
- Seek previews load when you scrub. Regular playback keeps the connection free for the movie.
- Technical Specs reports the video track’s recorded bitrate, including tags near the end of archived MKV files. An unavailable rate appears as a dash.

### Fixed
- Landscape controls and their edge-to-edge shading now follow window changes when rotating or returning from picture-in-picture.

## [1.9.9]

### New
- Explore cast portraits, directing and creator credits, and a compact About panel on Details. More Like This links to related titles you can play from your library.

### Improved
- Swipe either way through Recently Uploaded, including straight from the last title to the first. The TV remote follows the same loop.
- Open Full Specs from the labeled MediaInfo strip.

## [1.9.8]

### Improved
- Drag up from the Watch Next handle to browse over the video. Tap a poster or use the TV remote to choose what plays next.
- Browse matching disc, archive and direct-file editions together in Versions, ordered by quality.

### Fixed
- Technical Specs can show an average bitrate from a movie’s size and runtime when its archive entry has no bitrate tag.
- Continue Watching appears on Home and clears when you enter a folder, search or filter.

## [1.9.7]

### Improved
- Compare more versions at a glance. Each compact card pairs the format and quality with a single line for size, codec and audio.
- Follow updates from check to installation with a platinum light sweep, a gently pulsing Onyx gem and a progress bar that tracks the download.

## [1.9.6]

### New
- Compare movie editions in Versions. Each card shows the available format and size, with a platinum check on your selection.

### Improved
- Player controls follow the landscape viewport and leave room for camera cutouts and system bars after rotation or picture-in-picture.

### Fixed
- The last video frame stays visible when controls fade during buffering.
- High-bitrate Blu-ray ISOs keep loading until there is enough playable video to start or resume after a seek. Phones and Fire TV devices with smaller heaps use a shorter buffer window.

## [1.9.5]

### Improved
- Onyx now checks the dedicated public `onyx-releases` channel for signed Android and Fire TV updates. Future updates arrive in the app as usual.

## [1.9.4]

### New
- Browse the seven most recent uploads on Home. A new episode brings its series back into the spotlight.
- Open Watch Next from the player for a shelf of movies and series, with the following episode first when available.
- Tap Specs on Details for the full technical breakdown and source filename.

### Improved
- Player settings use platinum checkmarks and simpler track names that highlight language, format and channel layout.
- Movie and series controls keep recommendations and episode navigation within reach. Audio, subtitles and speed stay together in Settings.

### Fixed
- Trailer controls keep the title at the top, transport in the center and timeline at the bottom. Language and quality are available from the gear.

## [1.9.3]

### New
- Open player Settings to compare audio and subtitle tracks side by side, adjust sound and sync, or choose a playback speed.
- Switch trailer quality and language from two tabs in the same full-screen overlay.

### Improved
- Movies, episodes and trailers share a left-aligned cinema header, glass transport controls and ruby timeline. Fit and Fill stay one tap away.
- Series keep Episodes and Next Episode close to the timeline for quick browsing.

### Fixed
- A single ruby-and-white arc shows when a stream is loading or buffering, keeping the play icon and loading indicator from overlapping.

## [1.9.2]

### New
- Switch between Fit and Fill with one tap. A brief on-screen label confirms how the picture is framed.
- Audio and subtitle pickers show full language names and available format details.

### Improved
- Compact glass controls and inset player drawers leave more of the picture visible while you choose a track, episode or speed.

### Fixed
- Sound Boost applies the same gain curve to embedded and external audio, with a soft limiter for loud peaks.
- Tapping the Home logo or transport controls on a phone no longer draws a rectangular highlight. TV remote focus remains visible.

## [1.9.1]

### New
- Read what's new and track download speed directly in the update card.
- Pick playback speed and picture fit from dedicated player drawers.

### Improved
- A single metallic glint welcomes you to Home. The refresh icon turns while your library reloads.
- Softer cinema shadows, a slimmer timeline and quieter controls keep more of the picture visible.
- Landscape track and episode drawers make the current selection easier to spot.
- Updates download over multiple connections when the server supports them.

### Fixed
- Library refresh no longer covers the featured artwork with a spinner.
- Verified downloads go straight to Android installation. If you cancel the prompt, you can retry with the downloaded copy.
