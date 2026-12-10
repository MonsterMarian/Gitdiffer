# GitDiffer

Desktopový git klient ve stylu GitHub Desktopu (Electron + React). Umí diff větví, historii commitů, přepínání větví
a pozná GitHub i GitLab. Navíc umí **Review**: změny od AI ukáže jako screenshoty před a po. Ty je ohodnotíš
a celou zpětnou vazbu pošleš AI najednou.

```
npm install
npm start          # build a spuštění
npm test           # testy
npm run dist:exe   # release/GitDiffer.exe (portable)
```

---

## Plugin `gitdiffer` pro Claude Code

### Instalace

V Claude Code:

```
/plugin marketplace add MonsterMarian/Gitdiffer
/plugin install gitdiffer@gitdiffer
```

Potom **jednou ručně spusť GitDiffer**. Uloží si cestu do `~/.gitdiffer/launch.json` a plugin ho pak umí sám otevřít.
Jinak nastav proměnnou `GITDIFFER_EXE` na cestu k `GitDiffer.exe`.

Plugin se spouští **jen ručně** příkazem `/gitdiffer:review`. Claude ho sám od sebe nepoužije a mimo použití nestojí
žádné tokeny.

### Jak se ovládá

1. **Zadání.** V projektu napiš:

   ```
   /gitdiffer:review tlačítko Uložit oranžové, v nastavení přidat tmavý režim a zvětšit nadpis profilu
   ```

   Všechno ze zadání udělá AI **v jedné review**, protože změny spolu často souvisí. Pracuje na vlastní větvi
   `review/<id>` a tvoje větev zůstane nedotčená. Pracovní strom musí být čistý, jinak AI skončí a řekne ti to.

2. **Screenshoty.** Každé místo, kde je změna vidět, dostane vlastní screenshot před a po. AI se na obrázky nedívá
   (šetří tokeny). Že je změna opravdu vidět, hlídá porovnání pixelů. Když vidět není, AI upraví cestu
   k obrazovce a vyfotí znovu. Pak se otevře GitDiffer na záložce **Review**. Když už běží, jen se přepne.

3. **Hodnocení v GitDifferu.** U každého screenshotu:
   - **Přijmout** nebo **Odmítnout** (druhým klikem volbu zrušíš),
   - políčko **komentář k tomuhle screenshotu**,

   nahoře je **komentář k celé změně**. Změněné místo je na obrázku orámované. Tlačítko **Kód** ukáže diff kódu.

   Hodnocení se jen **ukládá**. Nic se nemerguje, nepushuje ani nemaže a AI zatím nic nedostane.
   Klidně ohodnoť jen část a zbytek nech na později.

4. **Odeslat AI.** Pošle najednou všechno, co jsi ohodnotil **od posledního odeslání**. Neohodnocené screenshoty
   se neposílají, AI jen ví, že na ně ještě čekáš. Žlutá tečka v seznamu znamená neodeslané hodnocení.

5. **AI zareaguje.** Na tvoje odeslání čeká na pozadí bez tokenů a pak:

   | co pošleš | co AI udělá |
   |---|---|
   | všechno přijato | sloučí větev do tvé větve a pushne (pokud to pravidla projektu dovolují) |
   | něco odmítnuto nebo okomentováno | přepracuje jen tyhle části, přijaté nechá být a pošle nové screenshoty |
   | část neohodnocená | počká, až ji ohodnotíš |
   | „tohle celé zahoď“ | smaže review větev, do tvé větve se nic nedostane |

   Při dalším `/gitdiffer:review` v tom samém projektu AI dostane tvoje poslední komentáře, ať neopakuje stejné chyby.

### Co umí fotit

AI si pro každou obrazovku uloží **recept**, jak se na ni dostat. Recepty leží v `.git/gitdiffer/recipes.json`
daného projektu, necommitují se a příště se použijí znovu.

| typ | jak | poznámka |
|---|---|---|
| `web` | headless Edge nebo Chrome | nic ti nevyskočí na plochu |
| `android` | `adb` (emulátor i telefon) | kontrola textu na obrazovce, zamrzlý status bar |
| `window` | jedno okno ve Windows (PrintWindow) | aplikace se spustí na tvé ploše |
| `command` | libovolný příkaz, který uloží PNG | Blender, hry, CLI… |

Před a po se fotí až na konci, vždy po sestavení obou verzí, takže každé kolo stojí dva buildy.

### Kde jsou data

Všechno leží v `.git/gitdiffer/` daného projektu, nikdy se to necommituje:
`recipes.json`, `reviews/<id>/` (screenshoty, `review.json`, logy buildů) a `feedback/` (odeslaná hodnocení).
Podrobný návod pro AI je v [plugin/skills/review/SKILL.md](plugin/skills/review/SKILL.md).
