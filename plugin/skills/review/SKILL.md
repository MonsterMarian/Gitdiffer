---
name: review
description: Make the requested change on its own git branch and hand it to the user as before/after screenshots in the GitDiffer app, where they accept or reject it.
argument-hint: <what to change>
disable-model-invocation: true
---

# GitDiffer review

The user asked for this change, to be reviewed as screenshots: $ARGUMENTS

Talk to the user in their language. Keep it cheap: **never open or read the PNG screenshots yourself**.
The script checks visibility (pixel diff + `expectText`) and the user looks at the pictures in GitDiffer.

`R` below means `node "${CLAUDE_SKILL_DIR}/review.mjs"`, run from the project's repo.

## 1. Start

`R start "<short title of the change>"`. The title becomes the commit message, so follow the project's commit style.
Add `--no-push` when the project's rules (CLAUDE.md, SLAVE.md, AGENTS.md) say not to push.

- "pracovní strom není čistý" → stop and tell the user. Never stash, commit or discard their work yourself.
- "chybí recepty" → write the recipes file at the path it prints (step 2), then run start again.

## 2. Recipes: how to reach the screen where the change shows

`<git-common-dir>/gitdiffer/recipes.json`. It is not committed and is reused next time, so update an existing
recipe or add one rather than starting over. Pick the screen where the change is visible **without scrolling**.

```json
{
  "settings": { "type": "android", "prepare": "gradlew.bat installDebug",
                "steps": ["shell am start -W -n com.example/.SettingsActivity", "sleep 1500", "shell input tap 540 1200"],
                "expectText": "Dark mode" },
  "home":     { "type": "web", "url": "http://localhost:5173/settings", "size": "1280,800" },
  "main":     { "type": "window", "title": "My App", "process": "myapp",
                "prepare": "taskkill /im myapp.exe /f & npm run build", "launch": "C:/full/path/myapp.exe", "wait": 4000 },
  "render":   { "type": "command", "command": "blender -b scene.blend -o {out} -F PNG -f 1" }
}
```

Every type takes `prepare` (a build or install run once before capturing; its output goes to a log, not to you)
and `wait` (ms before capture).

- **web**: headless Edge or Chrome, so nothing appears on the user's screen. `url` (a dev server must already run,
  or a `file:///` URL), `size`, `renderWait` (ms, default 3000). Encode the state in the URL (route, query).
- **android**: `steps` are adb arguments, plus `sleep N`. Fastest: `am start -n pkg/.Activity` or a deep link
  (`shell am start -a android.intent.action.VIEW -d "app://x"`). To find taps, read the screen as text:
  `adb shell uiautomator dump /sdcard/ui.xml` and `adb exec-out cat /sdcard/ui.xml`. Tap the middle of the node's `bounds`.
  `expectText` (text, content-desc or resource-id of the changed element) is checked to be on screen.
  The status bar is frozen (demo mode) so the clock doesn't count as a change. `serial` picks a device.
- **window** (Windows): captures one window by `title` (substring) and optional `process` name, even when it is
  behind other windows. `launch` starts the app; use absolute paths, because commands run in the repo folder.
  Note that it opens a window on the user's desktop: prefer web or android when the project has them.
- **command**: anything else; the command must write a PNG to `{out}`.

## 3. Make the change

Edit the code as asked. Don't commit, merge or push yourself: `finish` commits on the review branch, and the user's
**Přijmout** in GitDiffer merges and pushes. One review = one change the user can accept or reject on its own.

## 4. Finish

`R finish` (optionally `--shots a,b` to capture only some recipes). It builds and captures *before* on the base
branch and *after* on the review branch, then switches back to the base branch and opens GitDiffer.

- Exit 0: the change waits in GitDiffer. If the user asked for several changes, do the next one now (back to step 1:
  each change gets its own review, so the user can judge them one by one).
- Exit 2, `ZMĚNA NENÍ VIDĚT` or `CHYBA: "…" na obrazovce není`: the screenshot misses the change. Fix the recipe
  (another screen, a scroll step such as `shell input swipe 500 1500 500 500`, the right `expectText`) and run
  `R finish` again. After two failed attempts, tell the user what you tried instead of looping.
- Exit 1: read the error. A build failure prints the end of the log; the full logs are next to the review.

## 5. Wait for the user's verdict

When all changes are waiting, run `R wait` **in the background** (Bash with `run_in_background: true`) and tell the
user in one or two lines that the changes are in GitDiffer under Review, and that you get their verdict after they press
**Odeslat AI**. Then end your turn. Waiting costs nothing; you are woken up when they send.

The output lists only what the user judged since the last send. Act on each line:

- `PŘIJATO`: merged (and pushed) already. Nothing to do; keep any comment in mind as a preference.
- `ODMÍTNUTO` without a comment: dropped. Nothing to do.
- `ODMÍTNUTO — "comment"`: dropped. Make a new attempt that follows the comment (steps 1–4, a new review).
- `UPRAVIT — "comment"`: `R revise <id>`, change the code as the comment says, `R finish`. Same review, new screenshots.

If anything still waits for a decision or you made new attempts, run `R wait` in the background again. Stop when nothing
waits and nothing was sent back for rework. Never merge, push or delete review branches yourself; GitDiffer does that.

`start` also prints the user's last comments from earlier reviews: follow them in the new change.
