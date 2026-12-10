# AgentMEMORY — GitDiffer

Aktualizováno: 2026-12-10 14:13

## Cíl repa
Desktopový git diff klient (Electron + React) podle UI GitHub Desktopu: Branch Diff, History, přepínání větví,
auto-detekce GitHub/GitLab. Nově **Review**: AI změny se screenshoty před/po, které uživatel v aplikaci
přijme nebo odmítne. K tomu Claude Code plugin `gitdiffer` se skillem `/gitdiffer:review` (v `plugin/`), spouští se JEN ručně.

## Stav a jak spustit
- `npm test` (vitest, 18 testů), `npm run typecheck`, `npm run build`, `npm start`, `npm run dist:exe` → `release/GitDiffer.exe`.
- Kontrolní screenshot aplikace bez vyskakování okna: `GITDIFFER_SCREENSHOT_PATH=<png> npx electron . --repo <repo>`
  (okno se v tomhle režimu nezobrazí, vykreslí se skrytě).
- **Netestovat GUI na uživatelově ploše** (vyskakující okna mu vadí, ozval se). Na screenshoty používat skrytý režim výše.

## Hotovo
- Review tok: `plugin/skills/review/review.mjs` (`start "<název>"` → větev `review/<id>`; `finish` → commit,
  screenshot před (na base větvi) a po (na review větvi), porovnání pixelů, otevře GitDiffer `--repo`).
- Data review: `<git-common-dir>/gitdiffer/` (`recipes.json`, `reviews/<id>/review.json + *.png`), nikdy se necommitují.
- Recepty: `web` (headless Edge/Chrome), `android` (adb, demo režim status baru, `expectText` přes uiautomator),
  `window` (Windows PrintWindow, jen cílové okno), `command` (vlastní příkaz s `{out}`).
- Aplikace: záložka Review (Ctrl+3) jen **hodnotí**: u každého screenshotu Přijmout/Odmítnout + komentář, nahoře komentář
  k celku. **Aplikace nesahá na git** (rozhodnutí uživatele 2026-12-10: nic rovnou nemergovat/nepushovat).
- Single instance: druhé spuštění s `--repo` předá repo běžící aplikaci (reload). Aplikace zapisuje `~/.gitdiffer/launch.json`,
  podle kterého ji skript najde (u portable exe přes `PORTABLE_EXECUTABLE_FILE`).
- Zpětná vazba AI: hodnocení se ukládá do review.json (`feedback[shot].at`), **Odeslat AI** zapíše jednu dávku
  `gitdiffer/feedback/<ts>.json` jen s tím, co se změnilo od posledního odeslání (uživatel hodnotí po částech a nechce
  prompt po každém kliknutí). `review.mjs wait` (AI ho pouští na pozadí) dávku vypíše a přejmenuje na `.delivered`.
  AI pak: vše přijato → `merge <id>` (merge + push podle `--no-push`); něco odmítnuto/okomentováno → `revise <id>`
  + `finish --shots <přepracované>` (ostatní screenshoty si drží verdikt); vše pryč → `drop <id>`.
  `start` vypíše poslední komentáře z doručených dávek (paměť preferencí).
- **Jedna review = celé zadání** (změny spolu souvisí), každé místo se změnou = vlastní recept/screenshot.
  `finish` bez `--shots` fotí screenshoty té review; recept smazaný z recipes.json screenshot z review vyřadí.
- `finish` končí na base větvi; když změna není vidět, review zůstane `editing` a GitDiffer se neotevře.
- Návod pro uživatele: `README.md` v kořeni (sekce Plugin).

- Plugin: `.claude-plugin/marketplace.json` (kořen) → `plugin/` (`.claude-plugin/plugin.json`, `skills/review/SKILL.md`).
  Instalace: `/plugin marketplace add MonsterMarian/Gitdiffer`, `/plugin install gitdiffer@gitdiffer`. Ověřeno `claude plugin validate`
  a e2e `claude -p "/gitdiffer:review …" --plugin-dir plugin --model haiku` na demo web repu (prošlo).

## Další kroky
- Android a desktop recepty ověřit na skutečném projektu (adb tu není v PATH, Android netestován naživo).
- Případně ikonu a licenci pluginu (validator: ICON_MISSING, LICENSE_MISSING; vadí jen při odeslání do oficiálního adresáře).
- Živá session s čekáním na pozadí (`wait`) a reakcí na Odeslat AI zatím neověřena, jen testy skriptu.

## Rozhodnutí a poznámky
- AI se na screenshoty nedívá (šetří tokeny); viditelnost hlídá porovnání pixelů + `expectText`; exit 2 = změna není vidět.
- Před/po se oba fotí až ve `finish` (přepnutím větví) → recept jde opravit a finish zopakovat; stojí to 2 buildy.
- `window` recept: dřív CopyFromScreen fotil i cizí okna navrchu (únik soukromého obsahu) → nahrazeno PrintWindow.
- `launch` příkaz běží v cwd testovaného repa: `npx electron` tam selže tiše → používat absolutní cesty; výstup jde do `<phase>.log`.

## Log
- 2026-12-10 14:13 — jedna review na zadání, verdikty po screenshotech jen jako feedback, merge/drop dělá AI, README → hotovo, 18 testů.
- 2026-12-10 12:28 — komentáře + Odeslat AI dávkově + čekání AI na pozadí + revise → hotovo, 19 testů zelených.
- 2026-12-10 12:16 — zabalení pluginu → marketplace + SKILL.md (disable-model-invocation), skill přejmenován na review.
- 2026-12-10 12:13 — zadání: review před/po v aplikaci + plugin na vyžádání → hotová review část aplikace + skript, testy zelené.
