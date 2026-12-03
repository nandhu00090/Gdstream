# Working on GDStream

## Choosing a specialist

Handle straightforward fixes in the main agent. When a bug crosses subsystems or the user requests a review, delegate a specific investigation to the relevant project specialist. A request for “current agent only” keeps the entire task in the main agent.

| Specialist | When to use it |
| --- | --- |
| `playback_audio` | A track switch, HDR mode, external audio file or seek changes what the Android player decodes or plays. |
| `disc_streaming_cache` | A Blu-ray/DVD ISO or archive stalls, serves the wrong range, loses a player socket or puts pressure on memory. |
| `subtitles` | A selected text or bitmap cue is missing, late, doubled, misplaced or changes style. |
| `ui_controls` | Home, Search, Details, player gestures or TV focus behave differently from what the user sees or expects. |

The specialists trace and review. The main agent owns edits, resolves findings across shared files such as `App.tsx` and `VideoPlayerModule.kt`, tests the integrated change and handles publication. For a review, report the triggering action, the affected code and a way to reproduce each finding. Distinguish a demonstrated defect from a hypothesis.

## Phone evidence and working copies

- Read phone logs and screenshots in place. Identify the export by its first and last timestamps, then match the title, track and playback session. Keep device evidence out of Git.
- Inspect HEAD, origin/main, the index, unstaged changes and untracked source before editing. Work in an isolated checkout. If the task relies on unpublished fixes, verify that the isolated source includes them and keep unrelated changes out of the publication commit.
- Preserve the user's original checkout, index, branch and installed app. Use the user's requested baseline for investigation and review the complete publication diff against the latest target branch.

## Repository security and OTA releases

- Keep the source repository `nandhu00090/Gdstream` private. Build the APK there and publish it from GitHub Actions to the public `nandhu00090/onyx-releases` repository. All in-app OTA checks and APK downloads must use the public release channel and work without a token. The cross-repository publishing token belongs in Actions secrets.
- Keep API keys, Firebase credentials, TMDB tokens, private Cloudflare Worker URLs and signing credentials out of tracked files. Store local secret values in the ignored `.env` and CI values in GitHub Actions repository secrets. Check the staged diff and filenames before committing. Never stage or commit a real `.env`, `*.jks` or `*.keystore` file.
- Before committing an app, native Android or UI change, read `versionName` and `versionCode` in `android/app/build.gradle`, inspect `CHANGELOG.md`, and check the latest published tag in `nandhu00090/onyx-releases`. Also check the proposed tag directly before reusing a local version. A failed release lookup is not evidence that a version is available.
- If the current version is published, choose the next unused version above the latest release, increment `versionCode` by one and add the matching `## [x.y.z]` changelog entry. For example, after `1.9.6` (196), ship `1.9.7` (197). Never replace a published APK with new app code under the same version.
- Documentation-only edits, including changes to these instructions, keep the app version and changelog as they are. Use `[skip ci]` in a docs-only commit message while the release workflow triggers on every push to `main`.

## Onyx Studio UI and motion

- Use Deep Cinema Obsidian (`#07080C`) with white glass overlays at 0.03–0.10 opacity and 1px frosted hairline borders. Use Plus Jakarta Sans (`PlusJakartaSans`) and tabular numerals for timestamps, bitrates and file sizes.
- Use Platinum White (`#FFFFFF`) for selected and focused controls. Avoid red or orange selection borders, red radio dots and boxy legacy containers. Every interactive control must work with mobile touch and Fire TV D-pad navigation and show a clear platinum focus state on TV.
- Run animations with `useNativeDriver: true`. Prefer opacity and transforms with smooth springs or cubic easing.

## Media3 playback and player HUD

- Keep `DefaultLoadControl` time-first with `setPrioritizeTimeOverSizeThresholds(true)` or the equivalent protected constructor argument in the patched player. Keep `minBufferMs >= bufferForPlaybackAfterRebufferMs >= bufferForPlaybackMs`. A byte threshold must never stop BD50 or 4K ISO loading before enough playable time is buffered for startup or rebuffering (Media3 runtime check 21004).
- Configure the native `PlayerView` with `setShutterBackgroundColor(Color.TRANSPARENT)` and `setKeepContentOnPlayerReset(true)`. Mid-playback buffering spinners must have transparent backdrops. Hiding the HUD must preserve the video surface and its last decoded frame.
- Attach the HUD and gradient scrims directly to the full-bleed player viewport. Use reactive `useWindowDimensions()` and the root `onLayout` measurement across rotation, system-bar changes and PiP exit. Apply safe-area and cutout padding to controls inside the scrim so the gradient reaches both edges.

## Verification and publication

- Work autonomously through implementation, verification, commit and push. Ask for confirmation only when an unapproved destructive or irreversible external action is required. Follow any explicit user limits on scope or publication.
- For code changes, add or update Jest coverage for changed behavior. Run `npx tsc --noEmit` and `npx jest --runInBand` on the exact tree intended for publication. APK builds and Android Gradle tests run exclusively in GitHub Actions. Never run `./gradlew` or Gradle locally in Termux Ubuntu PRoot.
- Where appearance, HDR output or audible sync needs a phone check, report what was actually observed and give a short reproduction if verification is pending.
- Commit the reviewed change and use a normal fast-forward push to `origin/main`. If main advances, integrate the focused change and repeat verification. Follow the task's instructions about whether to stop after the push or monitor CI.
