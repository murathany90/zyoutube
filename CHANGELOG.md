# Changelog

## 1.2.2

- Accept equivalent rich-text Markdown formatting created by Gemini Quill while retaining full transcript verification.
- Reuse identical existing drafts; wait for asynchronous editor updates; scope send button to the actual composer and confirm acceptance.
- Add regression cases for rich lists, bold, existing drafts and disabled send controls.
- Live signed-in Gemini verification remains outstanding.


## 1.2.1

- Default Skill: @youtube-özet, legacy-name migration.
- Classic self-contained production content script; no cross-origin module import loader.
- Foreground Gemini composer, exact normalized multiline prompt validation, guarded insertion retry, precise error feedback.
- CI verifies classic script parsing and includes Skill composer unit regressions.


## 1.2.0 — development candidate

- Gemini Skill mention selection, chip validation, rich-editor preservation, and default sesleyazma.
- Existing Gemini conversation isolation and task concurrency guard; cancellation relay.
- YouTube SPA bootstrap, panel cleanup, clipboard response and runtime timeout fixes.
- Summary preferences via background, cleared session API-key handling, cache fingerprint and cleanup.
- Local AI selection disabled pending implementation.
- GitHub Actions build, tests and artifact packaging.
- Live Gemini verification and successful CI build are outstanding. Full credential storage isolation and MV3 recovery remain follow-up work.
