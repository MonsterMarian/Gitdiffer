# gitdiffer: plugin pro Claude Code

`/gitdiffer:review <co změnit>` provede změnu ve vlastní větvi `review/<id>`, vyfotí obrazovku před a po
a otevře GitDiffer na záložce **Review**. Tam změnu přijmeš (merge + push) nebo odmítneš (větev se smaže).

Spouští se **jen ručně** (`disable-model-invocation: true`). Claude ho sám nepoužije a mimo použití nestojí žádné tokeny.

## Instalace

```
/plugin marketplace add MonsterMarian/Gitdiffer
/plugin install gitdiffer@gitdiffer
```

GitDiffer spusť aspoň jednou ručně. Zapíše si cestu do `~/.gitdiffer/launch.json` a plugin ho pak umí otevřít.
Jinak nastav `GITDIFFER_EXE`.

## Co umí fotit

| typ | jak | poznámka |
|---|---|---|
| `web` | headless Edge/Chrome | nic nevyskočí na plochu |
| `android` | `adb` (emulátor i telefon) | kontrola `expectText` přes uiautomator, zamrzlý status bar |
| `window` | jedno okno Windows (PrintWindow) | spouští aplikaci na tvé ploše |
| `command` | libovolný příkaz, který uloží PNG do `{out}` | Blender, hry, CLI… |

Recepty (jak se dostat na obrazovku) leží v `.git/gitdiffer/recipes.json` daného projektu a necommitují se.
Podrobnosti najdeš v [skills/review/SKILL.md](skills/review/SKILL.md).
