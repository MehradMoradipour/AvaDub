# Testing AvaDub

| Type | Question it answers | Where | Command | Time |
| :--- | :--- | :--- | :--- | :--- |
| Unit | Is one function right? | `tests/` | `npm test` | seconds |
| Integration | Do the parts work together? The real engine plays a made-up video, the real pages and the real service worker answer messages. Only the browser and the models are replaced | `tests/` (`dub-replay`, `dub-trouble`, `engine-messages`, `capture-session`, `service-worker`, `video-page`, `quick-popup`, `settings-page`, `store`, `online-services`) | `npm test` | seconds |
| End to end | Does a click change what a person sees and hears? The built extension runs in a real Chromium with the real models | `e2e/` | `npm run test:e2e` | about 5 minutes |
| All models | Does every model without a graphics card load and work? | `e2e/all-models/` | `npm run test:e2e:models` | about 15 minutes, 4 GB download |
| User test | Can a person use it without help? | [USER_TEST.md](USER_TEST.md) | by hand | 15 minutes per person |

## End-to-end tests

Install the browser once with `npx playwright install chromium`. The first run downloads about 150 MB of models into `.e2e/`. Later runs use them again.

- `e2e/pages/` opens the popup and the settings page: every setting is stored, shown again and reaches the engine.
- `e2e/dub/` dubs a short video. The tests read what reaches the speakers and the subtitles on the page, not only the stored settings. So a control that does nothing fails here.
- The test video is a page under the address of YouTube that the tests answer themselves. No request goes to YouTube. The voice in it is `e2e/assets/speech.wav`, a speech of 1961 in the public domain.
- The tests use a copy of `dist/`. The copy may open tabs under the test address without a click, which a normal installation may not do.

One file or one test: `npx playwright test e2e/dub/controls.spec.ts` or `npx playwright test -g "word list"`. After a failure, `npx playwright show-report .e2e/report` shows what happened.

## Rules for a new control or feature

1. Add an end-to-end test that uses the control and checks the result: the sound, the subtitle or the file, not the stored value.
2. Check that the test fails when the feature is switched off in the code.
3. `tests/settings-are-used.test.ts` fails when no engine code reads the setting of a control.

## What no automated test covers

Check these by hand before a release:

- In a separate Chrome profile with an older unpacked build, turn on startup alerts in Help & About. Deny the permission once and confirm it stays off. Allow it, fully exit Chrome, then reopen the profile with a newer stable GitHub release available. Expect one quiet notification. Click it to open Help. Restart again and confirm that version does not alert a second time. Check OS notification settings if alerts are blocked. The Playwright fixture grants optional permissions in advance and uses a temporary installation.
- models that need a graphics card (Gemma, Phi, Qwen, Llama and others in WebLLM)
- the real YouTube, with advertisements, live streams and automatic captions
- Brave, and Chrome on macOS and Windows
- the online services with a real key. The tests check only the form of the requests and the answers
- how natural a voice sounds
