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

## Verification and publication

- Run `npx tsc --noEmit` and `npx jest --runInBand` on the exact tree intended for publication. Use the existing Android GitHub Actions workflow for Gradle builds and Android Gradle tests. Keep Gradle out of the Termux/Ubuntu proot workflow.
- Where appearance, HDR output or audible sync needs a phone check, report what was actually observed and give a short reproduction if verification is pending.
- For a requested direct push, use a normal fast-forward push to `origin/main`. If main advances, integrate the focused change and repeat verification. Follow the task's instructions about whether to stop after the push or monitor CI.
