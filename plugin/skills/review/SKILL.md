---
name: review
description: Make the requested changes on one review branch and hand them to the user as before/after screenshots in the GitDiffer app; the user judges each screenshot and sends all feedback at once.
argument-hint: <what to change>
disable-model-invocation: true
---

# GitDiffer review

The user asked for this, to be reviewed as screenshots: $ARGUMENTS

**One review for the whole request**, even when it has several changes: they often depend on each other, and the
user judges them together. Give every place where a change shows its own screenshot (one recipe each), so the user
can accept one and reject another. Git only changes when you run `merge` or `drop` after their feedback.

Talk to the user in their language. Keep it cheap: **never open or read the PNG screenshots yourself**.
The script checks visibility (pixel diff + `expectText`) and the user looks at the pictures in GitDiffer.

`R` below means `node "${CLAUDE_SKILL_DIR}/review.mjs"`, run from the project's repo.

## 1. Start

`R start "<short title of the whole request>"`. The title becomes the commit message, so follow the project's commit style.
Add `--no-push` when the project's rules (CLAUDE.md, SLAVE.md, AGENTS.md) say not to push.

- "pracovní strom není čistý" → stop and tell the user. Never stash, commit or discard their work yourself.
- "chybí recepty" → write the recipes file at the path it prints (step 2), then run start again.

## 2. Recipes: how to reach the screen where the change shows

`<git-common-dir>/gitdiffer/recipes.json`. It is not committed and is reused next time, so update an existing
recipe or add one rather than starting over. Pick the screen where the change is visible **without scrolling**.
Name each recipe after what the user will judge there (`save-button`, `settings-dark-mode`): GitDiffer shows the name.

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

## 3. Make the changes

Make all the requested changes. Don't commit, merge or push yourself: `finish` commits on the review branch.

## 4. Finish

`R finish --shots a,b,c` with the recipes of this request. It builds and captures *before* on the base branch and
*after* on the review branch, switches back to the base branch and opens GitDiffer.

- Exit 0: go to step 5.
- Exit 2, `ZMĚNA NENÍ VIDĚT` or `CHYBA: "…" na obrazovce není`: that screenshot misses the change. Fix the recipe
  (another screen, a scroll step such as `shell input swipe 500 1500 500 500`, the right `expectText`) and run
  `R finish --shots <that one>` again. A recipe deleted from recipes.json leaves the review. After two failed
  attempts, tell the user what you tried instead of looping.
- Exit 1: read the error. A build failure prints the end of the log; the full logs are next to the review.

## 5. Wait for the user's feedback

Run `R wait` **in the background** (Bash with `run_in_background: true`). Tell the user in one or two lines that the
review is in GitDiffer, and that you continue after they press **Odeslat AI**. Then end your turn: waiting costs nothing.

The output lists, per review, the overall comment and only the screenshots judged since the last send:
`PŘIJATO`, `ODMÍTNUTO` or `BEZ VERDIKTU` (comment only), each maybe with a comment, plus `zatím neohodnoceno`.
Read it as one piece of feedback: comments on one screenshot can be about another.

- **Everything accepted** (no rejected, nothing unjudged, no comment asking for more): `R merge <id>`. It merges into
  the base branch and pushes unless the review was started with `--no-push`. Tell the user in one line.
- **Something rejected or commented**: `R revise <id>`, rework exactly those parts as the comments say, keep accepted
  parts as they are, then `R finish --shots <reworked ones>` (other screenshots keep their verdicts) and `R wait`
  in the background again.
- **Some screenshots unjudged** and nothing to rework: just `R wait` again; the user will judge them later.
- **The user wants the whole thing gone** (all rejected, or the comment says so): `R drop <id>`.

Never merge or push before everything is accepted, and never touch the review branch outside these commands.
`start` also prints the user's latest comments from earlier reviews: follow them.
